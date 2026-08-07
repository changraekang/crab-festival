#!/usr/bin/env node
/**
 * 브리핑 미리보기 — 메일을 보내지 않고 내용만 확인.
 *
 *   npm run news:preview                 # 터미널에 평문
 *   node scripts/preview-brief.js -o brief.html   # HTML 을 파일로 (브라우저로 열어보기)
 *
 * AWS 를 전혀 건드리지 않습니다. SES 설정 전에도 돌아갑니다.
 */

import "dotenv/config";
import { writeFile } from "node:fs/promises";
import process from "node:process";
import { runNewsBrief } from "../src/newsBrief.js";

const args = process.argv.slice(2);
const outIdx = Math.max(args.indexOf("-o"), args.indexOf("--out"));
const outPath = outIdx !== -1 ? args[outIdx + 1] : null;

const { count, mail } = await runNewsBrief({ returnMail: true });

if (count === 0 || !mail) {
  console.log("\n보낼 기사가 없습니다. `npm run news:check` 로 피드 상태를 확인하세요.");
  process.exit(0);
}

console.log("\n" + "─".repeat(60));
console.log(`제목: ${mail.subject}`);
console.log(`수신: ${mail.to || process.env.SES_TO_EMAIL || "(SES_TO_EMAIL 미설정)"}`);
console.log("─".repeat(60) + "\n");
console.log(mail.text);

if (outPath) {
  await writeFile(outPath, mail.html, "utf-8");
  console.log(`\n${outPath} 저장 — 브라우저로 열어 확인하세요.`);
}
