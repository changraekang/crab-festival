/** 아주 가벼운 타임스탬프 로거 */
function ts() {
  return new Date().toISOString();
}

export const logger = {
  info: (...args) => console.log(`[INFO ] ${ts()}`, ...args),
  warn: (...args) => console.warn(`[WARN ] ${ts()}`, ...args),
  error: (...args) => console.error(`[ERROR] ${ts()}`, ...args),
  debug: (...args) => {
    if (process.env.DEBUG === "true") console.log(`[DEBUG] ${ts()}`, ...args);
  },
};
