import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crawlSite, fetchDetailText } from "./crawler.js";
import { matchKeywords } from "../config/keywords.js";
import { loadStore, saveStore, isNotified, markNotified } from "./store.js";
import { sendNotification } from "./mailer.js";
import { collectNaverNews } from "./sources/naverNews.js";
import { logger } from "./logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITES_PATH = path.resolve(__dirname, "..", "config", "target_sites.json");
const NAVER_QUERIES_PATH = path.resolve(
  __dirname,
  "..",
  "config",
  "naver_queries.json"
);

async function loadSites() {
  const raw = await fs.readFile(SITES_PATH, "utf-8");
  const parsed = JSON.parse(raw);
  return (parsed.sites || []).filter((s) => s.enabled !== false);
}

async function loadNaverQueries() {
  try {
    const raw = await fs.readFile(NAVER_QUERIES_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.queries) ? parsed.queries.filter(Boolean) : [];
  } catch (err) {
    logger.warn(`naver_queries.json 로드 실패: ${err.message}`);
    return [];
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 전체 모니터링 1회 실행.
 * @param {object} [opts] - { dryRun: boolean }
 */
export async function runMonitor(opts = {}) {
  const startedAt = Date.now();
  logger.info(`모니터링 시작${opts.dryRun ? " (DRY-RUN)" : ""}`);

  const sites = await loadSites();
  const store = await loadStore();
  const politeDelay = Number(process.env.SITE_DELAY_MS || 1500);

  const newMatches = [];

  for (const site of sites) {
    try {
      const items = await crawlSite(site);
      for (const item of items) {
        // 1차 필터: 제목 기준 키워드 검사
        let match = matchKeywords(item.title);

        // 제목에서 못 잡았고 상세 본문 selector 가 있으면 본문까지 검사
        if (!match.matched && site.selectors?.detailContent) {
          const detail = await fetchDetailText(item.url, site);
          if (detail) match = matchKeywords(`${item.title} ${detail}`);
        }

        if (!match.matched) continue;
        if (isNotified(store, item)) {
          logger.debug(`[${site.id}] 이미 알림됨: ${item.title}`);
          continue;
        }

        logger.info(`[${site.id}] 신규 감지: ${item.title}`);
        newMatches.push({ ...item, kind: "board", matched: match });
        markNotified(store, item); // 발송 전 표기 (중복 방지) — 발송 실패 시 롤백
      }
    } catch (err) {
      logger.error(`[${site.id}] 크롤링 실패: ${err.message}`);
    }
    await sleep(politeDelay); // 서버 부하 방지를 위한 사이트 간 지연
  }

  // ===== 네이버 뉴스 소스 =====
  // .env 의 NAVER_NEWS_ENABLED=false 로 끌 수 있음 (기본 on)
  if (process.env.NAVER_NEWS_ENABLED !== "false") {
    const queries = await loadNaverQueries();
    if (queries.length > 0) {
      logger.info(`네이버 뉴스 검색 시작 (검색어 ${queries.length}개)`);
      try {
        const articles = await collectNaverNews(queries, { delayMs: politeDelay });
        for (const item of articles) {
          const match = matchKeywords(item.title); // 뉴스도 동일 strict 필터
          if (!match.matched) continue;
          if (isNotified(store, item)) {
            logger.debug(`[naver_news] 이미 알림됨: ${item.title}`);
            continue;
          }
          logger.info(`[naver_news] 신규 감지: ${item.title}`);
          newMatches.push({ ...item, kind: "news", matched: match });
          markNotified(store, item);
        }
      } catch (err) {
        logger.error(`네이버 뉴스 수집 실패: ${err.message}`);
      }
    }
  }

  // 신규 공고가 없을 때도 상태 확인용(heartbeat) 메일 발송 여부.
  // .env 의 NOTIFY_WHEN_EMPTY=false 로 끌 수 있음 (기본 true).
  const notifyWhenEmpty = process.env.NOTIFY_WHEN_EMPTY !== "false";

  if (newMatches.length === 0) {
    logger.info("신규 공고 없음.");
    if (notifyWhenEmpty) {
      try {
        await sendNotification([], opts); // 빈 결과 알림 메일
      } catch (err) {
        logger.error(`빈 결과 알림 메일 발송 실패: ${err.message}`);
      }
    }
    await saveStore(store);
    return { count: 0, matches: [] };
  }

  try {
    await sendNotification(newMatches, opts);
    await saveStore(store); // 발송 성공 후에만 저장 확정
  } catch (err) {
    logger.error(`메일 발송 실패, 이번 감지 건은 저장하지 않습니다: ${err.message}`);
    // 발송 실패 시 markNotified 를 반영하지 않고 종료 → 다음 실행 때 재시도
    return { count: newMatches.length, matches: newMatches, error: err.message };
  }

  logger.info(
    `모니터링 완료: 신규 ${newMatches.length}건 (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`
  );
  return { count: newMatches.length, matches: newMatches };
}
