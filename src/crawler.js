import axios from "axios";
import * as cheerio from "cheerio";
import iconv from "iconv-lite";
import { logger } from "./logger.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36 CrabFestivalMonitor/1.0";

const REQUEST_TIMEOUT = Number(process.env.REQUEST_TIMEOUT_MS || 15000);

/**
 * URL 을 요청하고, 인코딩(EUC-KR 등)에 맞춰 디코딩한 HTML 문자열을 반환.
 */
async function fetchHtml(url, encoding = "utf-8") {
  const res = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: REQUEST_TIMEOUT,
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    // 지자체 사이트 중 SSL 체인이 불완전한 곳 대비 (필요 시 .env 로 제어)
    maxRedirects: 5,
    validateStatus: (s) => s >= 200 && s < 400,
  });

  const enc = (encoding || "utf-8").toLowerCase();
  if (enc === "utf-8" || enc === "utf8") {
    return Buffer.from(res.data).toString("utf-8");
  }
  return iconv.decode(Buffer.from(res.data), enc);
}

/**
 * 상대 경로 링크를 절대 URL 로 변환.
 */
function toAbsoluteUrl(href, baseUrl) {
  if (!href) return null;
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return null;
  }
}

/**
 * 게시글 목록에서 (제목/링크/날짜) 항목들을 추출.
 * @param {object} site - target_sites.json 의 한 항목
 * @returns {Promise<Array<{id:string,title:string,url:string,date:string,site:object}>>}
 */
export async function crawlSite(site) {
  const { selectors } = site;
  if (!selectors || !selectors.listRow || !selectors.title) {
    logger.warn(`[${site.id}] selectors 설정이 없어 건너뜁니다.`);
    return [];
  }

  const html = await fetchHtml(site.boardUrl, site.encoding);
  const $ = cheerio.load(html);

  const items = [];
  $(selectors.listRow).each((_, row) => {
    const $row = $(row);
    const $title = $row.find(selectors.title).first();
    if ($title.length === 0) return;

    const title = $title.text().trim();
    if (!title) return;

    const rawHref = $title.attr(selectors.linkAttr || "href");
    const url = toAbsoluteUrl(rawHref, site.boardUrl);
    if (!url) return;

    const date = selectors.date
      ? $row.find(selectors.date).first().text().trim()
      : "";

    items.push({
      id: url, // URL 을 고유 식별자로 사용 (중복 방지 키)
      title,
      url,
      date,
      site,
    });
  });

  logger.debug(`[${site.id}] 목록 ${items.length}건 파싱`);
  return items;
}

/**
 * (선택) 상세 페이지 본문 텍스트를 가져온다. detailContent selector 가 지정된 경우에만 사용.
 */
export async function fetchDetailText(url, site) {
  const sel = site?.selectors?.detailContent;
  if (!sel) return "";
  try {
    const html = await fetchHtml(url, site.encoding);
    const $ = cheerio.load(html);
    return $(sel).text().replace(/\s+/g, " ").trim();
  } catch (err) {
    logger.warn(`[${site.id}] 상세 본문 요청 실패: ${url} (${err.message})`);
    return "";
  }
}

export { fetchHtml };
