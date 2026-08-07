#!/usr/bin/env node
/**
 * 뉴스 피드 헬스체크 — 어떤 피드가 죽었는지 확인.
 *
 *   npm run news:check
 *   node scripts/check-feeds.js https://후보-URL          # 후보 URL 시험
 *
 * 매체가 개편하면 피드 주소가 조용히 404 가 되거나 0건이 됩니다.
 * 며칠째 브리핑 메일이 안 오면 여기부터 돌려보세요.
 */

import "dotenv/config";
import process from "node:process";
import { loadNewsConfig } from "../src/newsBrief.js";
import { fetchAllFeeds, loadFeed } from "../src/sources/newsFeeds.js";

async function checkConfigured() {
  const config = await loadNewsConfig();
  const total = Object.values(config.topics).reduce((s, t) => s + t.feeds.length, 0);
  console.log(`피드 ${total}개 점검 중...\n`);

  const results = await fetchAllFeeds(config);
  results.sort((a, b) =>
    a.ok === b.ok ? a.name.localeCompare(b.name) : a.ok ? -1 : 1
  );

  for (const r of results) {
    const mark = r.ok ? "✓" : "✗";
    const detail = r.ok ? `${String(r.articles.length).padStart(3)}건` : r.error;
    console.log(`  ${mark} ${r.name.padEnd(20)} ${detail}`);
  }

  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n정상 ${results.length - bad} / 실패 ${bad}`);
  return bad ? 1 : 0;
}

async function probe(urls) {
  console.log(`후보 ${urls.length}개 확인 중...\n`);
  let good = 0;

  for (const url of urls) {
    console.log(`  ${url}`);
    const r = await loadFeed({ name: "probe", url, weight: 1 }, "probe");
    if (!r.ok) {
      console.log(`    ✗ ${r.error}\n`);
      continue;
    }
    good++;
    const dated = r.articles.filter((a) => a.published);
    const newest = dated.sort((a, b) => b.published - a.published)[0];
    console.log(`    ✓ ${r.articles.length}건`);
    console.log(`      샘플: ${r.articles[0].title.slice(0, 68)}`);
    if (newest) {
      const ageH = (Date.now() - newest.published) / 3.6e6;
      console.log(`      최신: ${ageH < 48 ? `${ageH.toFixed(1)}시간 전` : `${Math.round(ageH / 24)}일 전`}`);
      if (ageH > 72) console.log("      ⚠ 3일 이상 갱신 없음 — 방치된 피드일 수 있습니다");
    }
    if (dated.length === 0) {
      console.log("      ⚠ 날짜 없는 피드 — 시간창 필터가 동작하지 않습니다");
    }
    console.log();
  }

  console.log(`사용 가능 ${good} / ${urls.length}`);
  if (good) {
    console.log("\nconfig/news_feeds.json 의 feeds 배열에 추가하세요:");
    console.log('  { "name": "이름", "url": "...", "weight": 1.0, "outlet": "언론사" }');
  }
  return good === urls.length ? 0 : 1;
}

const urls = process.argv.slice(2).filter((a) => a.startsWith("http"));

(urls.length ? probe(urls) : checkConfigured())
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`오류: ${err.message}`);
    process.exit(1);
  });
