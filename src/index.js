import "dotenv/config";
import cron from "node-cron";
import { runMonitor } from "./monitor.js";
import { closeBrowser } from "./browser.js";
import { logger } from "./logger.js";

const args = process.argv.slice(2);
const RUN_ONCE = args.includes("--once");
const DRY_RUN = args.includes("--dry-run");

// 기본: 매일 아침 8시 50분 (Asia/Seoul). .env 의 CRON_SCHEDULE 로 재정의 가능.
const CRON_SCHEDULE = process.env.CRON_SCHEDULE || "50 8 * * *";
const TIMEZONE = process.env.CRON_TIMEZONE || "Asia/Seoul";

async function safeRun() {
  try {
    await runMonitor({ dryRun: DRY_RUN });
  } catch (err) {
    logger.error(`실행 중 예기치 못한 오류: ${err.stack || err.message}`);
  }
}

if (RUN_ONCE) {
  // 1회 실행 후 종료 (테스트 / 수동 실행용)
  safeRun()
    .then(() => closeBrowser())
    .then(() => process.exit(0));
} else {
  if (!cron.validate(CRON_SCHEDULE)) {
    logger.error(`잘못된 CRON_SCHEDULE: "${CRON_SCHEDULE}"`);
    process.exit(1);
  }
  logger.info(`스케줄러 등록: "${CRON_SCHEDULE}" (${TIMEZONE})`);
  cron.schedule(CRON_SCHEDULE, safeRun, { timezone: TIMEZONE });

  // 시작 시 즉시 1회 실행하려면 .env 에 RUN_ON_START=true
  if (process.env.RUN_ON_START === "true") {
    logger.info("RUN_ON_START=true → 시작과 동시에 1회 실행");
    safeRun();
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
