import "dotenv/config";
import cron from "node-cron";
import { runMonitor } from "./monitor.js";
import { runNewsBrief } from "./newsBrief.js";
import { closeBrowser } from "./browser.js";
import { logger } from "./logger.js";

const args = process.argv.slice(2);
const RUN_ONCE = args.includes("--once");
const DRY_RUN = args.includes("--dry-run");
// 어떤 작업을 돌릴지. 아무것도 안 주면 둘 다.
const ONLY_NEWS = args.includes("--news");
const ONLY_CRAB = args.includes("--crab");

// 게 축제 모니터링 — 기본 매일 아침 8시 50분
const CRON_SCHEDULE = process.env.CRON_SCHEDULE || "50 8 * * *";
// 뉴스 브리핑 — 기본 평일 아침 7시
const NEWS_CRON_SCHEDULE = process.env.NEWS_CRON_SCHEDULE || "0 7 * * 1-5";
// node-cron 이 타임존을 직접 처리하므로 서버가 UTC 여도 OS 설정을 건드릴 필요가 없습니다.
const TIMEZONE = process.env.CRON_TIMEZONE || "Asia/Seoul";

const NEWS_ENABLED = process.env.NEWS_BRIEF_ENABLED !== "false";

// 하루 1~2번만 도는 배치라 크롤링이 끝나면 크롬을 바로 내려서
// 다음 스케줄까지 ~400mb를 붙잡고 있지 않게 한다 (재기동 비용은 몇 초 수준).
async function safeRunCrab() {
  try {
    await runMonitor({ dryRun: DRY_RUN });
  } catch (err) {
    logger.error(`게 축제 모니터링 오류: ${err.stack || err.message}`);
  } finally {
    await closeBrowser();
  }
}

async function safeRunNews() {
  try {
    await runNewsBrief({ dryRun: DRY_RUN });
  } catch (err) {
    logger.error(`뉴스 브리핑 오류: ${err.stack || err.message}`);
  } finally {
    await closeBrowser();
  }
}

/** --news / --crab 플래그에 따라 이번에 돌릴 작업을 고른다. */
function selectedJobs() {
  if (ONLY_NEWS && !ONLY_CRAB) return [safeRunNews];
  if (ONLY_CRAB && !ONLY_NEWS) return [safeRunCrab];
  return [safeRunCrab, safeRunNews];
}

if (RUN_ONCE) {
  // 1회 실행 후 종료 (테스트 / 수동 실행용)
  (async () => {
    for (const job of selectedJobs()) await job();
    await closeBrowser();
    process.exit(0);
  })();
} else {
  if (!cron.validate(CRON_SCHEDULE)) {
    logger.error(`잘못된 CRON_SCHEDULE: "${CRON_SCHEDULE}"`);
    process.exit(1);
  }
  logger.info(`게 축제 스케줄 등록: "${CRON_SCHEDULE}" (${TIMEZONE})`);
  cron.schedule(CRON_SCHEDULE, safeRunCrab, { timezone: TIMEZONE });

  if (NEWS_ENABLED) {
    if (!cron.validate(NEWS_CRON_SCHEDULE)) {
      logger.error(`잘못된 NEWS_CRON_SCHEDULE: "${NEWS_CRON_SCHEDULE}"`);
      process.exit(1);
    }
    logger.info(`뉴스 브리핑 스케줄 등록: "${NEWS_CRON_SCHEDULE}" (${TIMEZONE})`);
    cron.schedule(NEWS_CRON_SCHEDULE, safeRunNews, { timezone: TIMEZONE });
  } else {
    logger.info("NEWS_BRIEF_ENABLED=false → 뉴스 브리핑 스케줄을 등록하지 않습니다.");
  }

  // 시작 시 즉시 1회 실행하려면 .env 에 RUN_ON_START=true
  if (process.env.RUN_ON_START === "true") {
    logger.info("RUN_ON_START=true → 시작과 동시에 1회 실행");
    (async () => {
      for (const job of selectedJobs()) await job();
    })();
  }

  // 종료 시 브라우저 정리
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, async () => {
      logger.info(`${sig} 수신 → 종료합니다.`);
      await closeBrowser();
      process.exit(0);
    });
  }
}
