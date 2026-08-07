/**
 * 뉴스 RSS 피드 수집.
 *
 * crawler.js 와 같은 axios 규약(타임아웃·재시도·백오프)을 씁니다.
 * 게시판 크롤링과 달리 RSS 는 매체가 기계 수집을 허용하려고 직접 공개한
 * 통로이므로 puppeteer 나 WAF 우회가 필요 없습니다.
 */

import axios from "axios";
import iconv from "iconv-lite";
import { logger } from "../logger.js";
import { parseFeed, sniffEncoding } from "./rssParser.js";

const USER_AGENT = "news-brief/1.0 (personal RSS reader)";

const REQUEST_TIMEOUT = Number(process.env.NEWS_TIMEOUT_MS || 15000);
const MAX_RETRIES = Number(process.env.REQUEST_RETRIES || 2);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isRetryable(err) {
  const status = err?.response?.status;
  if (status && [408, 429, 500, 502, 503, 504].includes(status)) return true;
  return ["ECONNRESET", "ETIMEDOUT", "ECONNABORTED", "EAI_AGAIN"].includes(err?.code);
}

/**
 * 피드가 속한 언론사. config 의 "outlet" 이 우선이고, 없으면 호스트명에서 뽑는다.
 *
 * 화제성 순위가 "몇 개 편집국이 이 사건을 다뤘나"를 재려면 반드시 필요합니다.
 * CNBC Tech / CNBC Markets / CNBC Top News 를 3개로 세면 CNBC 기사가
 * 무조건 상위를 독식합니다.
 */
export function outletOf(spec) {
  if (spec.outlet) return spec.outlet;
  try {
    const host = new URL(spec.url).hostname.replace(
      /^(www|feeds?|rss|api|search)\./,
      ""
    );
    const parts = host.split(".");
    const core = parts.length > 2 ? parts[parts.length - 3] ?? parts[0] : parts[0];
    return core.charAt(0).toUpperCase() + core.slice(1);
  } catch {
    return spec.name;
  }
}

/** 피드 하나를 받아 문자열로. 인코딩 선언을 보고 EUC-KR 등도 디코딩. */
async function fetchFeedText(url) {
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await axios.get(url, {
        responseType: "arraybuffer",
        timeout: REQUEST_TIMEOUT,
        maxRedirects: 5,
        headers: {
          "User-Agent": USER_AGENT,
          Accept:
            "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
          "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
        },
        validateStatus: (s) => s >= 200 && s < 400,
      });

      const buf = Buffer.from(res.data);
      const declared = sniffEncoding(buf);
      const fromHeader = /charset=([\w-]+)/i.exec(res.headers?.["content-type"] ?? "");
      const enc = (declared || fromHeader?.[1] || "utf-8").toLowerCase();

      if (enc === "utf-8" || enc === "utf8") return buf.toString("utf-8");
      if (!iconv.encodingExists(enc)) {
        logger.warn(`알 수 없는 인코딩 "${enc}", UTF-8 로 처리합니다: ${url}`);
        return buf.toString("utf-8");
      }
      return iconv.decode(buf, enc);
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        const wait = 1000 * (attempt + 1);
        logger.debug(`피드 재시도(${attempt + 1}/${MAX_RETRIES}) ${wait}ms 후: ${url}`);
        await sleep(wait);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/** 에러를 로그에서 바로 읽히는 한 줄로. */
function describeError(err) {
  const status = err?.response?.status;
  if (status) return `HTTP ${status}`;
  if (err?.code === "ECONNABORTED") return `시간 초과 (${REQUEST_TIMEOUT}ms)`;
  if (err?.code) return `연결 실패: ${err.code}`;
  return err?.message ?? String(err);
}

/** 피드 하나를 받아 파싱까지. 실패해도 throw 하지 않고 결과 객체로 돌려준다. */
export async function loadFeed(spec, topic) {
  const { name, url } = spec;
  try {
    const text = await fetchFeedText(url);
    const articles = parseFeed(
      text,
      name,
      topic,
      Number(spec.weight ?? 1),
      outletOf(spec)
    );
    if (articles.length === 0) {
      return { name, url, ok: false, articles: [], error: "항목 0건 (피드 형식 변경 의심)" };
    }
    return { name, url, ok: true, articles, error: "" };
  } catch (err) {
    return { name, url, ok: false, articles: [], error: describeError(err) };
  }
}

/** 동시 실행 개수를 제한하는 워커 풀. */
async function pooled(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      for (;;) {
        const idx = cursor++;
        if (idx >= items.length) return;
        results[idx] = await worker(items[idx]);
      }
    }
  );
  await Promise.all(runners);
  return results;
}

/** 설정에 있는 모든 피드를 동시에 가져온다. */
export async function fetchAllFeeds(config, { topic: onlyTopic } = {}) {
  const jobs = [];
  for (const [topic, cfg] of Object.entries(config.topics)) {
    if (onlyTopic && topic !== onlyTopic) continue;
    for (const spec of cfg.feeds) jobs.push({ spec, topic });
  }
  if (jobs.length === 0) throw new Error(`주제를 찾을 수 없습니다: ${onlyTopic}`);

  const limit = Number(config.max_workers ?? process.env.NEWS_CONCURRENCY ?? 12);
  return pooled(jobs, limit, ({ spec, topic }) => loadFeed(spec, topic));
}
