import axios from "axios";
import * as cheerio from "cheerio";
import { logger } from "../logger.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT = Number(process.env.REQUEST_TIMEOUT_MS || 15000);

// 뉴스 소스 공통 메타 (store/mailer 가 site.id/name/region 을 사용)
export const NAVER_SITE = {
  id: "naver_news",
  name: "네이버뉴스",
  region: "뉴스",
  noticeUrl: "https://search.naver.com/search.naver?where=news",
};

function buildSearchUrl(query) {
  const q = encodeURIComponent(query);
  // sort=1: 최신순, pd=0: 전체기간(필요 시 최근 1개월 등으로 좁힐 수 있음)
  return `https://search.naver.com/search.naver?where=news&sort=1&query=${q}`;
}

function isNaverInternal(href = "") {
  return /(^https?:\/\/[^/]*\bnaver\.com)|(^\/)|(javascript:)|(#)/i.test(href);
}

/**
 * 네이버 뉴스 검색 결과 HTML 에서 기사 링크를 추출.
 * 네이버가 마크업을 자주 바꾸므로 여러 전략을 순차 시도한다.
 */
function parseNewsHtml(html) {
  const $ = cheerio.load(html);
  const out = [];
  const seen = new Set();

  const push = (title, url) => {
    const t = (title || "").replace(/\s+/g, " ").trim();
    const u = (url || "").trim();
    if (!t || !u) return;
    if (t.length < 6) return;
    if (isNaverInternal(u)) return;
    if (seen.has(u)) return;
    seen.add(u);
    out.push({ title: t, url: u });
  };

  // 전략 1: 구형 마크업 (a.news_tit 은 title 속성 + 기사 href)
  $("a.news_tit").each((_, a) => {
    const $a = $(a);
    push($a.attr("title") || $a.text(), $a.attr("href"));
  });

  // 전략 2: class 에 news_tit 가 포함된 앵커 (변형 대응)
  if (out.length === 0) {
    $('a[class*="news_tit"]').each((_, a) => {
      const $a = $(a);
      push($a.attr("title") || $a.text(), $a.attr("href"));
    });
  }

  // 전략 3: 신형 마크업 - 제목(headline) span 을 감싼 외부 링크
  if (out.length === 0) {
    $('a[href^="http"]').each((_, a) => {
      const $a = $(a);
      if (isNaverInternal($a.attr("href") || "")) return;
      const headline = $a
        .find('span[class*="headline"], strong[class*="headline"]')
        .first()
        .text();
      if (headline) push(headline, $a.attr("href"));
    });
  }

  // 전략 4: 최후 폴백 - 외부 도메인으로 나가는, 제목처럼 긴 텍스트 앵커
  if (out.length === 0) {
    $('a[href^="http"]').each((_, a) => {
      const $a = $(a);
      const href = $a.attr("href") || "";
      if (isNaverInternal(href)) return;
      const text = $a.text().replace(/\s+/g, " ").trim();
      if (text.length >= 14) push(text, href);
    });
  }

  return out;
}

async function fetchNewsHtmlStatic(url) {
  const res = await axios.get(url, {
    timeout: REQUEST_TIMEOUT,
    responseType: "text",
    headers: {
      "User-Agent": USER_AGENT,
      "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      Referer: "https://www.naver.com/",
    },
  });
  return res.data;
}

const puppeteerAllowed = () => process.env.USE_PUPPETEER !== "false";

/**
 * 검색어 하나로 네이버 뉴스 기사 목록을 반환.
 * @param {string} query
 * @returns {Promise<Array<{id,title,url,date,site,query}>>}
 */
export async function searchNaverNews(query) {
  const url = buildSearchUrl(query);
  let items = [];
  let via = "static";

  try {
    const html = await fetchNewsHtmlStatic(url);
    items = parseNewsHtml(html);
  } catch (err) {
    logger.warn(`[naver_news] "${query}" 정적 요청 실패: ${err.message}`);
  }

  // 정적으로 0건이면(차단/JS렌더) puppeteer 폴백
  if (items.length === 0 && puppeteerAllowed()) {
    try {
      const { renderHtml } = await import("../browser.js");
      const html = await renderHtml(url, { waitSelector: "a", waitMs: 800 });
      items = parseNewsHtml(html);
      via = "puppeteer";
    } catch (perr) {
      logger.warn(`[naver_news] "${query}" puppeteer 폴백 실패: ${perr.message}`);
    }
  }

  logger.debug(`[naver_news] "${query}" ${items.length}건 (${via})`);

  return items.map((it) => ({
    id: it.url,
    title: it.title,
    url: it.url,
    date: "",
    site: NAVER_SITE,
    query,
  }));
}

/**
 * 여러 검색어를 순회하며 뉴스 기사를 모으고, url 기준으로 중복 제거.
 * @param {string[]} queries
 * @param {object} [opts] - { delayMs }
 */
export async function collectNaverNews(queries = [], opts = {}) {
  const delayMs = Number(opts.delayMs ?? 800);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const byUrl = new Map();
  for (const query of queries) {
    let list = [];
    try {
      list = await searchNaverNews(query);
    } catch (err) {
      logger.warn(`[naver_news] "${query}" 수집 실패: ${err.message}`);
    }
    for (const it of list) {
      if (!byUrl.has(it.url)) byUrl.set(it.url, it);
    }
    if (delayMs) await sleep(delayMs);
  }
  return [...byUrl.values()];
}
