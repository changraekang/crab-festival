import axios from "axios";
import * as cheerio from "cheerio";
import iconv from "iconv-lite";
import https from "node:https";
import { logger } from "./logger.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT = Number(process.env.REQUEST_TIMEOUT_MS || 15000);
const ALLOW_INSECURE_TLS_GLOBAL = process.env.ALLOW_INSECURE_TLS === "true";

// 인증서 체인이 불완전한 지자체 사이트 대비용 agent (재사용)
const insecureAgent = new https.Agent({ rejectUnauthorized: false });

const MAX_RETRIES = Number(process.env.REQUEST_RETRIES || 2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 재시도할 가치가 있는 일시적 오류인지 판단 (WAF 차단/과부하/타임아웃 등)
function isRetryable(err) {
  const status = err?.response?.status;
  if (status && [403, 408, 429, 500, 502, 503, 504].includes(status)) return true;
  const code = err?.code;
  return ["ECONNRESET", "ETIMEDOUT", "ECONNABORTED", "EAI_AGAIN"].includes(code);
}

/**
 * URL 을 요청하고, 인코딩(EUC-KR 등)에 맞춰 디코딩한 HTML 문자열을 반환.
 * 일시적 오류(403/429/5xx/네트워크)는 지연 후 재시도한다.
 */
async function fetchHtml(url, { encoding = "utf-8", insecureTLS = false } = {}) {
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {
    /* noop */
  }

  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await axios.get(url, {
        responseType: "arraybuffer",
        timeout: REQUEST_TIMEOUT,
        headers: {
          "User-Agent": USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
          // 일부 지자체 WAF 는 Referer 가 없으면 차단 → 자기 도메인으로 지정
          ...(origin ? { Referer: origin } : {}),
          Connection: "keep-alive",
        },
        maxRedirects: 5,
        validateStatus: (s) => s >= 200 && s < 400,
        httpsAgent:
          insecureTLS || ALLOW_INSECURE_TLS_GLOBAL ? insecureAgent : undefined,
      });

      const enc = (encoding || "utf-8").toLowerCase();
      if (enc === "utf-8" || enc === "utf8") {
        return Buffer.from(res.data).toString("utf-8");
      }
      return iconv.decode(Buffer.from(res.data), enc);
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        const wait = 1000 * (attempt + 1); // 1s, 2s ... 백오프
        logger.debug(
          `요청 재시도(${attempt + 1}/${MAX_RETRIES}) ${wait}ms 후: ${url} (${err.message})`
        );
        await sleep(wait);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function toAbsoluteUrl(href, baseUrl) {
  if (!href) return null;
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.toLowerCase().startsWith("javascript")
  ) {
    return null;
  }
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return null;
  }
}

const DATE_REGEX = /(20\d{2})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})/;

// 목록/네비게이션에서 흔히 나오는 비-게시글 링크 제외용
const NAV_STOPWORDS = [
  "바로가기",
  "메뉴",
  "로그인",
  "회원가입",
  "다음",
  "이전",
  "처음",
  "마지막",
  "검색",
  "홈으로",
  "사이트맵",
  "페이스북",
  "트위터",
  "인스타",
  "top",
  "prev",
  "next",
];

function looksLikeNav(text) {
  const t = text.toLowerCase();
  return NAV_STOPWORDS.some((w) => t.includes(w.toLowerCase()));
}

// 첨부파일/다운로드 링크는 제목이 아니므로 제외
const ATTACH_TEXT_RE = /^(파일명|첨부|다운로드|download|바로보기|미리보기)/i;
const FILE_EXT_RE = /\.(pdf|hwp|hwpx|zip|xlsx?|docx?|pptx?|jpe?g|png|gif|bmp|txt)\b/i;
function isAttachmentAnchor($a) {
  const text = $a.text().replace(/\s+/g, " ").trim();
  const href = ($a.attr("href") || "").toLowerCase();
  if (ATTACH_TEXT_RE.test(text)) return true;
  if (FILE_EXT_RE.test(text)) return true;
  if (/download|filedown|atchfile|fileview|\/file\//.test(href)) return true;
  return false;
}

/**
 * 명시적 selector 기반 파싱.
 */
function parseWithSelectors($, site) {
  const { selectors } = site;
  const items = [];
  $(selectors.listRow).each((_, row) => {
    const $row = $(row);
    const $title = $row.find(selectors.title).first();
    if ($title.length === 0) return;
    const title = $title.text().replace(/\s+/g, " ").trim();
    if (!title) return;
    const url = toAbsoluteUrl(
      $title.attr(selectors.linkAttr || "href"),
      site.boardUrl
    );
    const date = selectors.date
      ? $row.find(selectors.date).first().text().replace(/\s+/g, " ").trim()
      : "";
    items.push({ id: url || `${site.id}:${title}`, title, url: url || site.boardUrl, date, site });
  });
  return items;
}

/**
 * 제너릭 파서: 게시판 구조를 몰라도 게시글 링크를 최대한 추출.
 *  - 표(tr) / 목록(li) 안에서 실제 href 를 가진 앵커를 찾고,
 *  - 앵커 텍스트를 제목, 같은 행의 날짜 패턴을 등록일로 사용.
 *  - 링크가 javascript/onclick 형태면 상세 URL 을 못 얻으므로 boardUrl 로 대체.
 */
function parseGeneric($, site) {
  const seen = new Set();
  const withDate = []; // 등록일이 있는 행 = 실제 게시글로 간주
  const withoutDate = []; // 날짜 없는 후보 (폴백용)

  $("table tr, ul li, ol li").each((_, row) => {
    const $row = $(row);

    // 헤더/네비/푸터/사이드 영역의 메뉴 링크는 게시글이 아니므로 제외
    if ($row.closest("nav, header, footer, aside").length > 0) return;

    const anchors = $row.find("a");
    if (anchors.length === 0) return;

    // 행 안에서 (첨부/다운로드 링크를 제외한) 가장 긴 텍스트 앵커를 제목으로 선택
    let best = null;
    let bestLen = 0;
    anchors.each((_, a) => {
      const $a = $(a);
      if (isAttachmentAnchor($a)) return;
      const text = $a.text().replace(/\s+/g, " ").trim();
      if (text.length > bestLen) {
        bestLen = text.length;
        best = a;
      }
    });
    if (!best) return;

    const title = $(best).text().replace(/\s+/g, " ").trim();
    if (title.length < 6 || looksLikeNav(title)) return;

    const url = toAbsoluteUrl($(best).attr("href"), site.boardUrl) || site.boardUrl;

    const rowText = $row.text().replace(/\s+/g, " ").trim();
    const dm = rowText.match(DATE_REGEX);
    const date = dm
      ? `${dm[1]}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}`
      : "";

    const key = `${title}::${url}`;
    if (seen.has(key)) return;
    seen.add(key);

    const item = {
      id: url === site.boardUrl ? `${site.id}:${title}` : url,
      title,
      url,
      date,
      site,
    };
    if (date) withDate.push(item);
    else withoutDate.push(item);
  });

  // 날짜 있는 행(=게시글)을 우선 사용. 하나도 없으면 폴백(날짜 없는 목록형 게시판 대응).
  return withDate.length > 0 ? withDate : withoutDate;
}

/** HTML 문자열을 파싱해 게시글 목록으로 변환. */
function parseHtml(html, site) {
  const $ = cheerio.load(html);
  const hasSelectors =
    site.selectors && site.selectors.listRow && site.selectors.title;
  if (hasSelectors) {
    const items = parseWithSelectors($, site);
    if (items.length > 0) return items;
    logger.debug(`[${site.id}] selector 결과 0건 → 제너릭 파서로 폴백`);
  }
  return parseGeneric($, site);
}

// 전역/사이트별로 puppeteer 폴백 허용 여부
function puppeteerAllowed(site) {
  if (site.render === "static") return false; // 명시적으로 정적만
  return process.env.USE_PUPPETEER !== "false"; // 기본 허용
}

/** puppeteer 로 렌더링한 HTML 을 가져온다 (지연 로딩). */
async function renderWithPuppeteer(site) {
  const { renderHtml } = await import("./browser.js");
  return renderHtml(site.boardUrl, {
    waitSelector: site.waitSelector, // 선택: 목록이 그려질 때까지 대기할 selector
    waitMs: site.waitMs,
  });
}

/**
 * 게시글 목록 추출.
 *  - site.render === "puppeteer" 이면 처음부터 puppeteer 사용.
 *  - 그 외에는 정적(axios) 우선, 실패하거나 0건이면 puppeteer 로 폴백(허용 시).
 * @returns {Promise<Array<{id,title,url,date,site}>>}
 */
export async function crawlSite(site) {
  let items = [];
  let via = "static";

  if (site.render === "puppeteer") {
    const html = await renderWithPuppeteer(site);
    items = parseHtml(html, site);
    via = "puppeteer";
  } else {
    try {
      const html = await fetchHtml(site.boardUrl, {
        encoding: site.encoding,
        insecureTLS: site.insecureTLS,
      });
      items = parseHtml(html, site);
    } catch (err) {
      if (puppeteerAllowed(site)) {
        logger.warn(
          `[${site.id}] 정적 요청 실패(${err.message}) → puppeteer 폴백 시도`
        );
        try {
          const html = await renderWithPuppeteer(site);
          items = parseHtml(html, site);
          via = "puppeteer";
        } catch (perr) {
          logger.error(`[${site.id}] puppeteer 폴백도 실패: ${perr.message}`);
          throw err;
        }
      } else {
        throw err;
      }
    }

    // 정적 결과가 비었거나 '날짜 있는 게시글'이 하나도 없으면(=메뉴/네비만 잡힌 경우)
    // JS 렌더링 게시판일 가능성이 높으므로 puppeteer 로 재시도.
    const staticHasDated = items.some((it) => it.date);
    if (!staticHasDated && puppeteerAllowed(site)) {
      logger.debug(
        `[${site.id}] 정적 결과에 날짜 있는 게시글 없음 → puppeteer 폴백 시도`
      );
      try {
        const html = await renderWithPuppeteer(site);
        const rendered = parseHtml(html, site);
        const renderedHasDated = rendered.some((it) => it.date);
        if (renderedHasDated || (items.length === 0 && rendered.length > 0)) {
          items = rendered;
          via = "puppeteer";
        }
      } catch (perr) {
        logger.warn(`[${site.id}] puppeteer 폴백 실패: ${perr.message}`);
      }
    }
  }

  logger.debug(`[${site.id}] 목록 ${items.length}건 파싱 (${via})`);
  items.slice(0, 5).forEach((it, i) => {
    logger.debug(
      `[${site.id}]   #${i + 1} ${it.title}${it.date ? ` (${it.date})` : ""}`
    );
  });
  if (items.length === 0) {
    logger.warn(
      `[${site.id}] 게시글을 추출하지 못했습니다. boardUrl 확인 또는 waitSelector 지정이 필요할 수 있습니다.`
    );
  }
  return items;
}

/**
 * (선택) 상세 페이지 본문 텍스트. detailContent selector 지정 시에만 사용.
 */
export async function fetchDetailText(url, site) {
  const sel = site?.selectors?.detailContent;
  if (!sel) return "";
  try {
    const html = await fetchHtml(url, {
      encoding: site.encoding,
      insecureTLS: site.insecureTLS,
    });
    const $ = cheerio.load(html);
    return $(sel).text().replace(/\s+/g, " ").trim();
  } catch (err) {
    logger.warn(`[${site.id}] 상세 본문 요청 실패: ${url} (${err.message})`);
    return "";
  }
}

export { fetchHtml };
