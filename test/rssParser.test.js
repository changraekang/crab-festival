/**
 * RSS/Atom 파서 테스트 — 네트워크 없이 파싱만 검증.
 * 실행: npm test
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  decodeEntities,
  extractPoints,
  findAll,
  localName,
  normalizeTitle,
  parseDate,
  parseFeed,
  parseXml,
  pickText,
  sniffEncoding,
  stripHtml,
  truncate,
} from "../src/sources/rssParser.js";

const RSS20 = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Test Feed</title>
    <link>https://example.com</link>
    <item>
      <title>Anthropic is hiring an AI chip design team</title>
      <link>https://example.com/a</link>
      <description>&lt;p&gt;The company said it would &lt;b&gt;co-design&lt;/b&gt; hardware.&lt;/p&gt;</description>
      <pubDate>Wed, 05 Aug 2026 18:30:00 GMT</pubDate>
    </item>
    <item>
      <title>Missing link should be skipped</title>
      <description>no link here</description>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Feed</title>
  <link rel="self" href="https://example.com/feed.xml"/>
  <entry>
    <title>Google reshuffles its AI leadership</title>
    <link rel="alternate" href="https://example.com/c"/>
    <link rel="replies" href="https://example.com/c/comments"/>
    <summary>Jeff Dean departs.</summary>
    <published>2026-08-05T20:15:00Z</published>
  </entry>
</feed>`;

const RSS10 = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
         xmlns="http://purl.org/rss/1.0/"
         xmlns:dc="http://purl.org/dc/elements/1.1/">
  <item rdf:about="https://example.com/d">
    <title>Kospi rallies on chip demand</title>
    <link>https://example.com/d</link>
    <description>Semiconductor stocks led gains.</description>
    <dc:date>2026-08-06T02:00:00Z</dc:date>
  </item>
</rdf:RDF>`;

/* --------------------------------------------------------------- XML 파서 */

test("decodeEntities: 명명/십진/십육진 엔티티", () => {
  assert.equal(decodeEntities("a &amp; b &lt;c&gt;"), "a & b <c>");
  assert.equal(decodeEntities("&#39;quoted&#39;"), "'quoted'");
  assert.equal(decodeEntities("&#x27;hex&#x27;"), "'hex'");
  assert.equal(decodeEntities("&unknown;"), "&unknown;", "모르는 엔티티는 그대로");
});

test("localName: 네임스페이스 접두사 제거", () => {
  assert.equal(localName("dc:date"), "date");
  assert.equal(localName("title"), "title");
});

test("parseXml: CDATA 안의 마크업이 태그로 오인되지 않는다", () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[Q&A: why <b>markets</b> fell]]></title>
    <link>https://x.com/1</link>
  </item></channel></rss>`;
  const items = findAll(parseXml(xml), "item");
  assert.equal(items.length, 1);
  assert.equal(pickText(items[0], ["title"]), "Q&A: why <b>markets</b> fell");
});

test("parseXml: 주석과 DOCTYPE 을 건너뛴다", () => {
  const xml = `<?xml version="1.0"?><!DOCTYPE rss><!-- <item>fake</item> -->
    <rss><channel><item><title>Real</title><link>https://x.com/1</link></item></channel></rss>`;
  assert.equal(findAll(parseXml(xml), "item").length, 1, "주석 속 item 은 세면 안 됨");
});

test("parseXml: DOCTYPE 내부 서브셋을 건너뛴다", () => {
  const xml = `<!DOCTYPE rss PUBLIC "-//W3C//DTD" "http://x.dtd" [ <!ENTITY foo "bar"> ]>
    <rss><channel><item><title>Real</title><link>https://x.com/1</link></item></channel></rss>`;
  assert.equal(findAll(parseXml(xml), "item").length, 1);
});

test("parseXml: 속성값 안의 '>' 가 태그를 끊지 않는다", () => {
  const xml = `<feed><entry><title a="x > y">Ok</title><link href="https://x.com/1"/></entry></feed>`;
  const e = findAll(parseXml(xml), "entry")[0];
  assert.equal(pickText(e, ["title"]), "Ok");
});

test("parseXml: 셀프클로징 태그가 스택을 망가뜨리지 않는다", () => {
  const xml = `<feed><entry><link href="https://x.com/1"/><title>After</title></entry>
    <entry><title>Second</title><link href="https://x.com/2"/></entry></feed>`;
  assert.equal(findAll(parseXml(xml), "entry").length, 2);
});

test("parseXml: 피드가 아닌 입력은 throw", () => {
  assert.throws(() => parseXml("just plain text, no markup"));
});

/* ------------------------------------------------------------- 텍스트 유틸 */

test("stripHtml: 태그 제거 + 엔티티 복원", () => {
  assert.equal(stripHtml("<p>Hello &amp; <b>world</b></p>"), "Hello & world");
  assert.equal(stripHtml(""), "");
  assert.equal(stripHtml(null), "");
});

test("truncate: 한계 이하는 그대로, 초과는 말줄임", () => {
  assert.equal(truncate("short", 10), "short");
  assert.ok(truncate("a".repeat(50) + " tail", 20).endsWith("…"));
});

test("normalizeTitle: 대소문자·구두점 변형을 흡수", () => {
  assert.equal(
    normalizeTitle("Anthropic Is Hiring an AI Chip Team!"),
    normalizeTitle("anthropic is hiring   an ai chip team")
  );
});

test("normalizeTitle: 한글 제목도 보존", () => {
  assert.equal(normalizeTitle("삼성전자, 반도체 실적!"), "삼성전자 반도체 실적");
});

test("parseDate: RFC 822 / ISO 8601 / 나노초 / 실패", () => {
  assert.equal(
    parseDate("Wed, 05 Aug 2026 18:30:00 GMT").toISOString(),
    "2026-08-05T18:30:00.000Z"
  );
  assert.equal(parseDate("2026-08-05T20:15:00Z").toISOString(), "2026-08-05T20:15:00.000Z");
  assert.ok(!Number.isNaN(parseDate("2026-08-05T20:15:00.123456789Z")?.getTime()));
  assert.equal(parseDate("not a date at all"), null);
  assert.equal(parseDate(null), null);
});

/* -------------------------------------------------------------- 피드 파싱 */

test("parseFeed: RSS 2.0 — 링크 없는 항목은 걸러진다", () => {
  const arts = parseFeed(RSS20, "Test", "경제·투자", 1.0, "TestOutlet");
  assert.equal(arts.length, 1);
  assert.equal(arts[0].title, "Anthropic is hiring an AI chip design team");
  assert.equal(arts[0].summary, "The company said it would co-design hardware.");
  assert.equal(arts[0].published.toISOString(), "2026-08-05T18:30:00.000Z");
  assert.equal(arts[0].outlet, "TestOutlet");
  assert.deepEqual(arts[0].sources, ["TestOutlet"]);
});

test("parseFeed: Atom — rel='alternate' 링크를 고른다", () => {
  const arts = parseFeed(ATOM, "Atom", "AI·기술", 1.2);
  assert.equal(arts.length, 1);
  assert.equal(arts[0].url, "https://example.com/c", "replies/self 를 고르면 안 됨");
  assert.equal(arts[0].weight, 1.2);
});

test("parseFeed: RSS 1.0 (RDF) + dc:date", () => {
  const arts = parseFeed(RSS10, "RDF", "한국 증시", 1.0);
  assert.equal(arts.length, 1);
  assert.equal(arts[0].published.toISOString(), "2026-08-06T02:00:00.000Z");
});

test("parseFeed: 채널 레벨 <link> 를 기사로 오인하지 않는다", () => {
  const arts = parseFeed(RSS20, "Test", "t", 1.0);
  assert.ok(!arts.some((a) => a.url === "https://example.com"));
});

test("parseFeed: outlet 을 안 주면 피드명이 곧 언론사", () => {
  const [a] = parseFeed(ATOM, "Solo Feed", "T", 1);
  assert.equal(a.outlet, "Solo Feed");
  assert.deepEqual(a.sources, ["Solo Feed"]);
});

/* --------------------------------------------------------------- HN 점수 */

test("extractPoints: Hacker News 의 Points 를 읽는다", () => {
  const hn = `<rss version="2.0"><channel><item>
    <title>Show HN: a thing</title><link>https://news.ycombinator.com/item?id=1</link>
    <description>&lt;p&gt;Points: 342&lt;/p&gt;</description>
  </item></channel></rss>`;
  assert.equal(parseFeed(hn, "HN", "AI·기술", 1)[0].points, 342);
});

test("extractPoints: 이스케이프 안 된 raw HTML 에서도 읽는다", () => {
  // 회귀 테스트: <p> 가 XML 자식으로 파싱되면 얕은 조회는 아무것도 못 찾는다.
  const raw = `<rss version="2.0"><channel><item>
    <title>Show HN</title><link>https://news.ycombinator.com/item?id=1</link>
    <description><p>Points: 640</p><p># Comments: 120</p></description>
  </item></channel></rss>`;
  assert.equal(parseFeed(raw, "HN", "AI·기술", 1)[0].points, 640);
});

test("본문도 이스케이프 안 된 HTML 에서 살려낸다", () => {
  const raw = `<rss version="2.0"><channel><item>
    <title>Story</title><link>https://x.com/1</link>
    <description><p>The actual body text.</p></description>
  </item></channel></rss>`;
  assert.equal(parseFeed(raw, "F", "경제·투자", 1)[0].summary, "The actual body text.");
});

test("extractPoints: 점수가 없으면 0", () => {
  assert.equal(parseFeed(RSS20, "F", "T", 1)[0].points, 0);
});

/* --------------------------------------------------------------- 인코딩 */

test("sniffEncoding: XML 선언에서 인코딩을 읽는다", () => {
  assert.equal(sniffEncoding(Buffer.from('<?xml version="1.0" encoding="EUC-KR"?><rss/>')), "euc-kr");
  assert.equal(sniffEncoding(Buffer.from('<?xml version="1.0" encoding="UTF-8"?><rss/>')), "utf-8");
});

test("sniffEncoding: 선언이 없으면 null", () => {
  assert.equal(sniffEncoding(Buffer.from("<rss><channel/></rss>")), null);
});

test("EUC-KR 로 인코딩된 피드가 한글까지 정상 파싱된다", async () => {
  const iconv = (await import("iconv-lite")).default;
  const xml =
    '<?xml version="1.0" encoding="EUC-KR"?><rss version="2.0"><channel><title>한국</title>' +
    "<item><title>코스피 사상 최고치 경신</title><link>https://x.kr/1</link>" +
    "<description>반도체주가 상승을 이끌었다.</description></item></channel></rss>";
  const buf = iconv.encode(xml, "euc-kr");

  assert.equal(sniffEncoding(buf), "euc-kr");
  assert.notEqual(buf.toString("utf-8"), xml, "UTF-8 로 읽으면 깨져야 정상 (전제 확인)");

  const [a] = parseFeed(iconv.decode(buf, "euc-kr"), "F", "한국 증시", 1);
  assert.equal(a.title, "코스피 사상 최고치 경신");
  assert.equal(a.summary, "반도체주가 상승을 이끌었다.");
});
