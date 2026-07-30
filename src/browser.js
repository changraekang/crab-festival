import { logger } from "./logger.js";

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const NAV_TIMEOUT = Number(process.env.PUPPETEER_TIMEOUT_MS || 30000);

let browserPromise = null;

/**
 * 공용 puppeteer 브라우저(싱글턴)를 지연 로딩으로 실행.
 * puppeteer 미설치 시 명확한 에러를 던진다.
 */
async function getBrowser() {
  if (browserPromise) return browserPromise;

  browserPromise = (async () => {
    let puppeteer;
    try {
      puppeteer = (await import("puppeteer")).default;
    } catch {
      throw new Error(
        "puppeteer 가 설치되어 있지 않습니다. `npm install` 을 실행하세요."
      );
    }
    // 시스템에 설치된 크롬/크로미움 경로를 지정하면 puppeteer 번들 다운로드 없이 사용 가능.
    // 예) PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser
    const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;

    return puppeteer.launch({
      headless: process.env.PUPPETEER_HEADLESS !== "false",
      executablePath,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--ignore-certificate-errors",
        "--lang=ko-KR",
      ],
    });
  })();

  return browserPromise;
}

/**
 * puppeteer 로 페이지를 렌더링한 뒤 최종 HTML 을 반환.
 * @param {string} url
 * @param {object} [opts] - { waitSelector, waitMs }
 */
export async function renderHtml(url, opts = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setUserAgent(opts.userAgent || DEFAULT_UA);
    await page.setExtraHTTPHeaders({ "Accept-Language": "ko-KR,ko;q=0.9" });
    await page.goto(url, { waitUntil: "networkidle2", timeout: NAV_TIMEOUT });

    if (opts.waitSelector) {
      await page
        .waitForSelector(opts.waitSelector, { timeout: 8000 })
        .catch(() => logger.debug(`waitSelector 타임아웃: ${opts.waitSelector}`));
    }
    if (opts.waitMs) {
      await new Promise((r) => setTimeout(r, opts.waitMs));
    }
    return await page.content();
  } finally {
    await page.close().catch(() => {});
  }
}

/** 브라우저 종료 (프로세스 종료 전 호출). */
export async function closeBrowser() {
  if (!browserPromise) return;
  try {
    const browser = await browserPromise;
    await browser.close();
  } catch {
    /* noop */
  } finally {
    browserPromise = null;
  }
}
