import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { logger } from "./logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");
const STORE_PATH = path.join(DATA_DIR, "notified_ids.json");

/**
 * 게시글 식별 키를 안정적인 해시로 변환.
 * (URL 에 세션 파라미터 등이 붙어도 최대한 동일 글로 인식되도록 정규화)
 */
export function makeKey(item) {
  const base = `${item.site?.id || ""}|${item.url || item.id || ""}|${
    item.title || ""
  }`;
  return crypto.createHash("sha1").update(base).digest("hex");
}

async function ensureStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(STORE_PATH);
  } catch {
    await fs.writeFile(STORE_PATH, JSON.stringify({ notified: {} }, null, 2));
  }
}

export async function loadStore() {
  await ensureStore();
  try {
    const raw = await fs.readFile(STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && parsed.notified
      ? parsed
      : { notified: {} };
  } catch (err) {
    logger.warn(`notified_ids.json 로드 실패, 초기화합니다: ${err.message}`);
    return { notified: {} };
  }
}

export async function saveStore(store) {
  await ensureStore();
  await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2));
}

export function isNotified(store, item) {
  return Boolean(store.notified[makeKey(item)]);
}

export function markNotified(store, item) {
  store.notified[makeKey(item)] = {
    title: item.title,
    url: item.url,
    site: item.site?.id,
    notifiedAt: new Date().toISOString(),
  };
}

export { STORE_PATH };
