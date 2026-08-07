/**
 * 뉴스 브리핑 선별·화제성 순위·렌더링 테스트.
 *
 * 핵심 주장: "여러 언론사가 같은 사건을 다뤘다"가 순위의 1차 신호다.
 * 그 주장이 실제로 성립하는지, 집계 과정에서 정보가 새지 않는지 확인한다.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  buzzScore,
  dedupe,
  escapeHtml,
  firstLine,
  fmtHeaderDate,
  fmtTime,
  renderBriefHtml,
  renderBriefText,
  renderSubject,
  score,
  selectByTopic,
  topStories,
} from "../src/newsBrief.js";
import { outletOf } from "../src/sources/newsFeeds.js";

const NOW = new Date("2026-08-06T12:00:00Z");
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3.6e6);

const art = (o = {}) => {
  const a = {
    title: "t", url: "https://x/1", source: "S", topic: "T",
    published: NOW, summary: "", weight: 1, score: 0, matched: [],
    points: 0, outlet: o.outlet ?? o.source ?? "S", ...o,
  };
  a.outlet = o.outlet ?? a.source;
  a.sources = o.sources ?? [a.outlet];
  a.sourceCount = o.sourceCount ?? a.sources.length;
  return a;
};

/* ------------------------------------------------------- 언론사 단위 집계 */

test("outletOf: config 의 outlet 이 우선한다", () => {
  assert.equal(
    outletOf({ name: "CNBC Tech", url: "https://search.cnbc.com/x", outlet: "CNBC" }),
    "CNBC"
  );
});

test("outletOf: 없으면 호스트명에서 뽑고, URL 이 깨졌으면 이름으로", () => {
  assert.equal(outletOf({ name: "X", url: "https://feeds.arstechnica.com/i" }), "Arstechnica");
  assert.equal(outletOf({ name: "Fallback", url: "not a url" }), "Fallback");
});

test("한 언론사의 여러 섹션 피드는 1개로 센다", () => {
  // 회귀: 이걸 3개로 세면 섹션 피드가 많은 CNBC 가 순위를 독식한다.
  const out = dedupe([
    art({ title: "SoftBank posts profit beat", source: "CNBC Tech", outlet: "CNBC", score: 5 }),
    art({ title: "softbank posts profit beat", source: "CNBC Markets", outlet: "CNBC", score: 3 }),
    art({ title: "SOFTBANK POSTS PROFIT BEAT", source: "CNBC Top News", outlet: "CNBC", score: 1 }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].sourceCount, 1, "한 편집국이 3개 매체로 부풀려졌습니다");
});

test("서로 다른 언론사는 제대로 합산된다", () => {
  const out = dedupe([
    art({ title: "Fed holds", source: "CNBC Markets", outlet: "CNBC", score: 5 }),
    art({ title: "fed holds", source: "CNBC Economy", outlet: "CNBC", score: 4 }),
    art({ title: "FED HOLDS", source: "WSJ Markets", outlet: "WSJ", score: 3 }),
    art({ title: "Fed Holds!", source: "FT Home", outlet: "FT", score: 2 }),
  ]);
  assert.equal(out[0].sourceCount, 3, "CNBC 2개 섹션은 1개로, 총 CNBC+WSJ+FT");
  assert.deepEqual(out[0].sources.sort(), ["CNBC", "FT", "WSJ"]);
});

/* ------------------------------------------------------------ dedupe 집계 */

test("dedupe: 대표 기사가 바뀌어도 집계가 유지된다", () => {
  const out = dedupe([
    art({ title: "Big news", source: "A", score: 1 }),
    art({ title: "big news", source: "B", score: 2 }),
    art({ title: "BIG NEWS", source: "C", score: 99 }),
  ]);
  assert.equal(out[0].source, "C");
  assert.equal(out[0].sourceCount, 3, "갈아끼울 때 집계가 날아가면 안 됨");
});

test("dedupe: 두 번 돌려도 집계가 초기화되지 않는다 (멱등)", () => {
  // 회귀: selectByTopic 이 주제별로 한 번, topStories 가 다시 한 번 dedupe 한다.
  // 두 번째 호출이 sourceCount 를 1로 되돌리면 화제성 순위가 통째로 무너진다.
  const once = dedupe([
    art({ title: "Fed signals hike", source: "WSJ", score: 5 }),
    art({ title: "fed signals hike", source: "FT", score: 3 }),
    art({ title: "FED SIGNALS HIKE", source: "CNBC", score: 1 }),
  ]);
  assert.equal(once[0].sourceCount, 3);
  assert.equal(dedupe(once)[0].sourceCount, 3, "재실행에 집계가 날아갔습니다");
  assert.equal(dedupe(dedupe(once))[0].sourceCount, 3);
});

test("dedupe: 이미 병합된 두 묶음을 합치면 매체 목록이 합쳐진다", () => {
  const a = art({ title: "Fed signals hike", source: "WSJ", score: 5, sources: ["WSJ", "FT", "CNBC"] });
  const b = art({ title: "fed signals hike", source: "KED", score: 2, sources: ["KED", "Yonhap"] });
  const [merged] = dedupe([a, b]);
  assert.equal(merged.sourceCount, 5);
});

test("dedupe: 겹치는 매체는 두 번 세지 않는다", () => {
  const a = art({ title: "Story", source: "WSJ", score: 5, sources: ["WSJ", "FT"] });
  const b = art({ title: "story", source: "FT", score: 1, sources: ["FT", "CNBC"] });
  assert.equal(dedupe([a, b])[0].sourceCount, 3, "FT 가 두 번 세어졌습니다");
});

test("dedupe: HN 점수는 최댓값, 서로 다른 기사는 안 합친다", () => {
  const merged = dedupe([
    art({ title: "S", source: "A", points: 50, score: 9 }),
    art({ title: "s", source: "B", points: 400, score: 1 }),
  ]);
  assert.equal(merged[0].points, 400);
  assert.equal(dedupe([art({ title: "Fed" }), art({ title: "Oil" })]).length, 2);
});

/* ----------------------------------------------------------------- score */

test("score: 제목 매치가 본문 매치보다 무겁다", () => {
  const inTitle = score(art({ title: "Nvidia earnings" }), ["nvidia"], NOW);
  const inBody = score(art({ title: "Earnings roundup", summary: "Nvidia reported" }), ["nvidia"], NOW);
  assert.ok(inTitle.score > inBody.score);
});

test("score: 최신성·매체 가중치가 반영되고 날짜 없어도 안 죽는다", () => {
  const fresh = score(art({ title: "AI news", published: hoursAgo(1) }), ["ai"], NOW);
  const stale = score(art({ title: "AI news", published: hoursAgo(40) }), ["ai"], NOW);
  assert.ok(fresh.score > stale.score);

  const heavy = score(art({ title: "AI story", weight: 1.3 }), ["ai"], NOW);
  const light = score(art({ title: "AI story", weight: 0.9 }), ["ai"], NOW);
  assert.ok(heavy.score > light.score);

  assert.ok(score(art({ title: "AI", published: null }), ["ai"], NOW).score > 0);
});

/* ------------------------------------------------------------- buzzScore */

test("buzzScore: 매체 수가 최신성보다 무겁다", () => {
  const oldWide = buzzScore(art({ sourceCount: 3, sources: ["A", "B", "C"], published: hoursAgo(40) }), NOW);
  const freshSolo = buzzScore(art({ sourceCount: 1, published: NOW }), NOW);
  assert.ok(oldWide.buzz > freshSolo.buzz, "큰 뉴스가 신선함에 밀리면 안 됨");
});

test("buzzScore: HN 점수는 로그로 눌린다", () => {
  const none = buzzScore(art({ points: 0 }), NOW);
  const some = buzzScore(art({ points: 100 }), NOW);
  const huge = buzzScore(art({ points: 10000 }), NOW);
  assert.ok(some.buzz > none.buzz && huge.buzz > some.buzz);
  assert.ok(
    huge.buzz - some.buzz < some.buzz - none.buzz,
    "증가폭이 줄어야 한 기사가 목록을 독점하지 않습니다"
  );
});

/* ------------------------------------------------------------ topStories */

test("topStories: 주제를 가로질러 병합하고 화제성 순으로", () => {
  const byTopic = {
    "경제·투자": [
      art({ title: "Fed holds rates steady", source: "WSJ", published: hoursAgo(5) }),
      art({ title: "Minor market note", source: "WSJ", url: "https://x/2", published: hoursAgo(1) }),
    ],
    "한국 증시": [art({ title: "FED HOLDS RATES STEADY", source: "KED", published: hoursAgo(4) })],
    "AI·기술": [art({ title: "fed holds rates steady!", source: "TechCrunch", published: hoursAgo(6) })],
  };
  const top = topStories(byTopic, 10, NOW);
  assert.equal(top.length, 2, "주제 사이에 걸친 중복도 병합되어야 함");
  assert.equal(top[0].sourceCount, 3);
  assert.ok(top[0].buzz > top[1].buzz);
});

test("topStories: N 을 넘지 않고, 빈 입력도 견딘다", () => {
  const many = {
    T: Array.from({ length: 25 }, (_, i) => art({ title: `Story ${i}`, url: `https://x/${i}` })),
  };
  assert.equal(topStories(many, 10, NOW).length, 10);
  assert.deepEqual(topStories({}, 10, NOW), []);
  assert.deepEqual(topStories({ T: [] }, 10, NOW), []);
});

/* ---------------------------------------------------------- selectByTopic */

const CONFIG = {
  topics: {
    "경제·투자": { emoji: "📈", keywords: ["fed", "oil", "market"] },
    "한국 증시": { emoji: "🇰🇷", keywords: ["kospi", "samsung"] },
  },
};

test("selectByTopic: 시간창 밖 기사를 버린다", () => {
  const results = [{
    ok: true,
    articles: [
      art({ title: "Fed holds", topic: "경제·투자", published: hoursAgo(3) }),
      art({ title: "Ancient fed story", topic: "경제·투자", url: "https://x/old", published: hoursAgo(200) }),
    ],
  }];
  // NOW 가 아니라 실제 현재 시각 기준이므로, 상대 시각으로 다시 만든다
  const now = Date.now();
  results[0].articles[0].published = new Date(now - 3 * 3.6e6);
  results[0].articles[1].published = new Date(now - 200 * 3.6e6);

  const out = selectByTopic(results, CONFIG, { hours: 24, maxPerTopic: 10 });
  const titles = out["경제·투자"].map((a) => a.title);
  assert.ok(titles.includes("Fed holds"));
  assert.ok(!titles.includes("Ancient fed story"));
});

test("selectByTopic: 키워드 없는 기사를 버린다", () => {
  const now = Date.now();
  const results = [{
    ok: true,
    articles: [
      art({ title: "Fed holds rates", topic: "경제·투자", published: new Date(now - 3.6e6) }),
      art({ title: "A gardening column", topic: "경제·투자", url: "https://x/g", published: new Date(now - 3.6e6) }),
    ],
  }];
  const out = selectByTopic(results, CONFIG, { hours: 24, maxPerTopic: 10 });
  const titles = out["경제·투자"].map((a) => a.title);
  assert.ok(titles.includes("Fed holds rates"));
  assert.ok(!titles.includes("A gardening column"), "비경제 기사가 섞이면 안 됩니다");
});

test("selectByTopic: 실패한 피드는 무시하고 나머지를 진행한다", () => {
  const now = Date.now();
  const results = [
    { ok: false, articles: [], error: "HTTP 404" },
    { ok: true, articles: [art({ title: "Fed holds", topic: "경제·투자", published: new Date(now - 3.6e6) })] },
  ];
  const out = selectByTopic(results, CONFIG, { hours: 24, maxPerTopic: 10 });
  assert.equal(out["경제·투자"].length, 1);
});

test("selectByTopic: maxPerTopic 을 지킨다", () => {
  const now = Date.now();
  const results = [{
    ok: true,
    articles: Array.from({ length: 20 }, (_, i) =>
      art({ title: `Fed story ${i}`, url: `https://x/${i}`, topic: "경제·투자", published: new Date(now - 3.6e6) })
    ),
  }];
  const out = selectByTopic(results, CONFIG, { hours: 24, maxPerTopic: 5 });
  assert.equal(out["경제·투자"].length, 5);
});

/* ---------------------------------------------------------------- 시각 표시 */

test("KST 로 표시한다 — 서버 TZ 가 UTC 여도", () => {
  // 2026-08-06T22:00Z = 2026-08-07 07:00 KST
  assert.equal(fmtTime(new Date("2026-08-06T22:00:00Z")), "08/07 07:00");
  assert.match(fmtHeaderDate(new Date("2026-08-06T22:00:00Z")), /2026년 08월 07일 \(금\) 07:00 KST/);
});

test("fmtTime: 날짜가 없으면 '시각 미상'", () => {
  assert.equal(fmtTime(null), "시각 미상");
});

/* --------------------------------------------------------------- firstLine */

test("firstLine: 첫 문장만, 영문 약어는 문장 끝이 아님", () => {
  assert.equal(firstLine("Markets rallied. Investors cheered."), "Markets rallied.");
  assert.equal(firstLine("The U.S. economy grew. Analysts disagreed."), "The U.S. economy grew.");
  assert.equal(firstLine("Dr. Kim of Acme Inc. spoke. Then left."), "Dr. Kim of Acme Inc. spoke.");
});

test("firstLine: 약어 보호가 공백이나 널 문자를 남기지 않는다", () => {
  const out = firstLine("The U.S. Federal Reserve held rates steady today.");
  assert.equal(out, "The U.S. Federal Reserve held rates steady today.");
  assert.ok(!out.includes(" "), "널 문자가 남으면 안 됩니다");
});

test("firstLine: 한국어 문장부호와 빈 입력", () => {
  assert.equal(firstLine("코스피가 올랐다. 외국인이 순매수했다."), "코스피가 올랐다.");
  assert.equal(firstLine(""), "");
  assert.equal(firstLine(null), "");
  assert.equal(firstLine("   \n  "), "");
});

/* ---------------------------------------------------------------- 렌더링 */

const TOP = [
  art({
    title: "Fed signals rate hike as inflation persists",
    url: "https://wsj/1", source: "WSJ Markets", outlet: "WSJ",
    sources: ["WSJ", "FT", "CNBC"], summary: "Rates may rise. Second sentence.",
  }),
  art({ title: "Show HN: dashboard", url: "https://hn/1", source: "Hacker News", points: 640 }),
];
const BY_TOPIC = {
  "경제·투자": [art({ title: "Oil slips", url: "https://c/1", source: "CNBC Markets" })],
  "한국 증시": [],
};
const RESULTS = [
  { name: "Dead Feed", ok: false, articles: [], error: "HTTP 404" },
  { name: "Good", ok: true, articles: [], error: "" },
];

test("renderBriefHtml: 인라인 스타일만 (메일 클라이언트가 <style> 을 자름)", () => {
  const html = renderBriefHtml(TOP, BY_TOPIC, RESULTS, CONFIG, 24);
  assert.ok(!/<style[\s>]/i.test(html), "<style> 블록이 있으면 Outlook 에서 깨집니다");
  assert.ok(!html.includes("color-mix"), "메일 클라이언트가 최신 CSS 를 모릅니다");
  assert.ok(!html.includes("var(--"));
  assert.ok(html.includes('style="'));
});

test("renderBriefHtml: 화제 순위와 주제별 브리핑이 모두 들어간다", () => {
  const html = renderBriefHtml(TOP, BY_TOPIC, RESULTS, CONFIG, 24);
  assert.ok(html.includes("화제의 기사"));
  assert.ok(html.includes("Fed signals rate hike"));
  assert.ok(html.includes("3개 매체"));
  assert.ok(html.includes("HN 640"));
  assert.ok(html.includes("Oil slips"));
  assert.ok(html.includes("새 항목이 없습니다"), "빈 주제 표시");
  assert.ok(html.includes("대리 지표"), "지표의 한계를 반드시 표시");
  assert.ok(html.includes("Dead Feed"), "실패한 피드 보고");
});

test("renderBriefHtml: 제목의 HTML 을 이스케이프한다", () => {
  const evil = [art({ title: "<script>alert(1)</script>", url: "https://x/'\"" })];
  const html = renderBriefHtml(evil, {}, [], CONFIG, 24);
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});

test("renderBriefText: HTML 태그 없는 평문", () => {
  const text = renderBriefText(TOP, BY_TOPIC, RESULTS, CONFIG, 24);
  assert.ok(!/<[a-z][^>]*>/i.test(text), `태그가 남았습니다:\n${text}`);
  assert.ok(text.includes("3개 매체: WSJ, FT, CNBC"));
  assert.ok(text.includes("https://wsj/1"));
  assert.ok(text.includes("Rates may rise."));
  assert.ok(!text.includes("Second sentence."), "요약은 첫 문장만");
});

test("renderSubject: 1순위 제목을 넣고, 길면 자른다", () => {
  const s = renderSubject(TOP, BY_TOPIC, "뉴스 브리핑");
  assert.ok(s.includes("[뉴스 브리핑]"));
  assert.ok(s.includes("Fed signals rate hike"));

  const long = renderSubject([art({ title: "A".repeat(120) })], {}, "브리핑");
  assert.ok(long.length < 80, `제목줄이 너무 깁니다: ${long.length}자`);
  assert.ok(long.endsWith("…"));

  assert.ok(renderSubject([], BY_TOPIC, "브리핑").includes("1건"));
});

test("escapeHtml: 다섯 가지 특수문자", () => {
  assert.equal(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
});
