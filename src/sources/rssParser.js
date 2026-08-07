/**
 * RSS / Atom 파서 — 순수 함수만. 네트워크 I/O 없음.
 *
 * cheerio 를 쓰지 않는 이유: cheerio 는 HTML 파서라 XML 네임스페이스(dc:date,
 * content:encoded)와 CDATA 를 제대로 다루지 못합니다. 정규식으로 긁는 것도
 * CDATA 안의 태그와 속성값의 '>' 에서 반드시 깨집니다.
 * 그래서 필요한 만큼만 제대로 된 스캐너를 둡니다.
 *
 * 네임스페이스는 접두사를 떼고 로컬 이름으로만 비교해서
 * dc:/atom:/content: 변형을 한 번에 흡수합니다.
 */

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(s) {
  if (!s) return "";
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, body) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : m;
    }
    const hit = NAMED_ENTITIES[body.toLowerCase()];
    return hit === undefined ? m : hit;
  });
}

export function localName(name) {
  const i = name.indexOf(":");
  return i === -1 ? name : name.slice(i + 1);
}

function parseTagHead(raw) {
  const m = /^([^\s/>]+)/.exec(raw);
  const name = m ? m[1] : "";
  const attrs = {};
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let a;
  while ((a = attrRe.exec(raw)) !== null) {
    attrs[localName(a[1]).toLowerCase()] = decodeEntities(
      a[2] ?? a[3] ?? a[4] ?? ""
    );
  }
  return { name, attrs };
}

/** XML 문자열을 가벼운 트리로 변환. 요소를 하나도 못 찾으면 throw. */
export function parseXml(text) {
  if (typeof text !== "string") throw new TypeError("parseXml expects a string");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM

  const root = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const n = text.length;
  let i = 0;
  let sawElement = false;

  const top = () => stack[stack.length - 1];

  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt === -1) {
      top().text += decodeEntities(text.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(text.slice(i, lt));

    // <!-- 주석 -->
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    // <![CDATA[ ... ]]>  — 내부는 원문 그대로, 엔티티 디코딩 안 함
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      top().text += text.slice(lt + 9, end === -1 ? n : end);
      i = end === -1 ? n : end + 3;
      continue;
    }
    // <?xml ... ?>
    if (text.startsWith("<?", lt)) {
      const end = text.indexOf("?>", lt + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    // <!DOCTYPE ...>  (내부 서브셋 [ ... ] 포함 가능)
    if (text.startsWith("<!", lt)) {
      let j = lt + 2;
      let depth = 0;
      while (j < n) {
        const c = text[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
        j++;
      }
      i = j >= n ? n : j + 1;
      continue;
    }
    // </닫는태그>
    if (text.startsWith("</", lt)) {
      const end = text.indexOf(">", lt + 2);
      const name = text.slice(lt + 2, end === -1 ? n : end).trim();
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].name === name) {
          stack.length = s;
          break;
        }
      }
      i = end === -1 ? n : end + 1;
      continue;
    }

    // <여는태그> 또는 <셀프클로징/>  — 따옴표 안의 '>' 는 무시
    let j = lt + 1;
    let quote = null;
    while (j < n) {
      const c = text[j];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
      j++;
    }
    if (j >= n) break; // 잘린 태그

    let raw = text.slice(lt + 1, j);
    const selfClosing = raw.endsWith("/");
    if (selfClosing) raw = raw.slice(0, -1);

    const { name, attrs } = parseTagHead(raw);
    if (!name) {
      i = j + 1;
      continue;
    }

    sawElement = true;
    const node = { name, attrs, children: [], text: "" };
    top().children.push(node);
    if (!selfClosing) stack.push(node);
    i = j + 1;
  }

  if (!sawElement) throw new Error("XML 요소를 찾지 못했습니다 (피드가 아님)");
  return root;
}

/** 트리 전체에서 로컬 이름이 일치하는 노드를 모두 수집. */
export function findAll(node, local, out = []) {
  for (const c of node.children) {
    if (localName(c.name) === local) out.push(c);
    findAll(c, local, out);
  }
  return out;
}

/** 직계 자식 중 로컬 이름이 일치하는 첫 노드. */
export function child(node, local) {
  return node.children.find((c) => localName(c.name) === local) ?? null;
}

/** 여러 후보 태그 중 처음으로 값이 있는 것의 텍스트. */
export function pickText(node, locals) {
  for (const local of locals) {
    const c = child(node, local);
    if (c && c.text.trim()) return c.text.trim();
  }
  return "";
}

/** 노드와 모든 자손의 텍스트를 이어붙인다. */
export function deepText(node) {
  let out = node.text;
  for (const c of node.children) out += " " + deepText(c);
  return out.replace(/\s+/g, " ").trim();
}

/**
 * pickText 와 같지만 자손 텍스트까지 긁는다.
 *
 * 일부 피드는 description 안에 이스케이프하지 않은 raw HTML 을 그대로 넣습니다.
 * 그러면 <p> 가 XML 자식 노드로 파싱되어 description 자신의 text 는 비게 되고,
 * pickText 는 빈 문자열을 돌려줍니다. 그 경우를 건지기 위한 함수입니다.
 */
export function pickDeepText(node, locals) {
  for (const local of locals) {
    const c = child(node, local);
    if (!c) continue;
    const t = deepText(c);
    if (t) return t;
  }
  return "";
}

/* -------------------------------------------------------------------------- *
 * 텍스트 유틸
 * -------------------------------------------------------------------------- */

export function stripHtml(raw) {
  if (!raw) return "";
  return decodeEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function truncate(text, limit = 240) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const sp = cut.lastIndexOf(" ");
  return (sp > limit * 0.5 ? cut.slice(0, sp) : cut) + "…";
}

/** 중복 판정용 키: 유니코드 정규화 + 소문자 + 구두점/공백 정리. */
export function normalizeTitle(title) {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** RFC 822(RSS)와 ISO 8601(Atom)을 모두 처리. 실패하면 null. */
export function parseDate(value) {
  if (!value) return null;
  const v = String(value).trim();
  // 나노초 표기(.123456789)는 Date 가 못 읽으므로 밀리초로 자른다
  const cleaned = v.replace(/(\.\d{3})\d+/, "$1");
  const d = new Date(cleaned);
  if (!Number.isNaN(d.getTime())) return d;
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) {
    const d2 = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (!Number.isNaN(d2.getTime())) return d2;
  }
  return null;
}

/* -------------------------------------------------------------------------- *
 * 항목 추출
 * -------------------------------------------------------------------------- */

const BODY_TAGS = ["description", "summary", "encoded", "content"];

/** Atom 의 <link href> 와 RSS 의 <link>텍스트</link> 를 모두 해석. */
function resolveLink(entry) {
  const links = entry.children.filter((c) => localName(c.name) === "link");
  // Atom: rel="alternate" 우선, 그다음 rel 없는 것 (rel="self" 는 피드 자신)
  const alt = links.find((l) => l.attrs.rel === "alternate" && l.attrs.href);
  if (alt) return alt.attrs.href;
  const bare = links.find((l) => !l.attrs.rel && l.attrs.href);
  if (bare) return bare.attrs.href;
  const textual = links.find((l) => l.text.trim().startsWith("http"));
  if (textual) return textual.text.trim();
  const guid = child(entry, "guid");
  if (guid && guid.text.trim().startsWith("http")) return guid.text.trim();
  return "";
}

/**
 * Hacker News 피드는 description 에 "Points: 123" 을 실어 보냅니다.
 * RSS 표준에 인기 지표가 없어서, 있는 곳에서만 주워 씁니다.
 */
export function extractPoints(entry) {
  const body = pickDeepText(entry, BODY_TAGS);
  const m = /Points?:\s*(\d+)/i.exec(body);
  return m ? Number(m[1]) : 0;
}

/**
 * 피드 XML 을 기사 배열로.
 * RSS 2.0 / RSS 1.0(RDF) / Atom 을 모두 같은 형태로 변환합니다.
 *
 * @param {string} xmlText
 * @param {string} source  표시용 피드 이름 (예: "CNBC Markets")
 * @param {string} topic
 * @param {number} weight
 * @param {string} outlet  언론사 (예: "CNBC") — 화제성 집계 단위
 */
export function parseFeed(xmlText, source, topic, weight = 1.0, outlet = source) {
  const root = parseXml(xmlText);
  const entries = [...findAll(root, "item"), ...findAll(root, "entry")];

  const articles = [];
  for (const entry of entries) {
    const title = stripHtml(pickText(entry, ["title"]));
    const url = resolveLink(entry);
    if (!title || !url.startsWith("http")) continue;

    articles.push({
      title,
      url,
      source,
      topic,
      outlet,
      published: parseDate(
        pickText(entry, ["pubDate", "published", "updated", "date"])
      ),
      summary: truncate(stripHtml(pickDeepText(entry, BODY_TAGS))),
      weight,
      score: 0,
      matched: [],
      points: extractPoints(entry),
      // 중복 병합 시 채워짐 — 몇 개 "언론사"가 같은 기사를 다뤘는지.
      // 피드가 아니라 언론사 단위로 센다: CNBC Tech / Markets / Top News 는
      // 한 편집국이 자기 기사를 여러 섹션에 올린 것이라 교차 보도가 아니다.
      sourceCount: 1,
      sources: [outlet],
    });
  }
  return articles;
}

/** XML 선언에서 인코딩을 읽는다. EUC-KR 로 내려주는 국내 피드 대응. */
export function sniffEncoding(buffer) {
  // 선언부는 ASCII 범위라 latin1 로 읽어도 안전
  const head = buffer.slice(0, 200).toString("latin1");
  const m = /<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head);
  return m ? m[1].toLowerCase() : null;
}
