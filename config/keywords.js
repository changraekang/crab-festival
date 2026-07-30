/**
 * 필터링에 사용할 키워드 사전.
 *
 * 감지 조건: (게 관련 키워드 중 1개 이상) AND (모집/행사 관련 키워드 중 1개 이상)
 *   - 둘 다 매칭되어야 알림 대상이 됩니다.
 *   - 매칭 대상 텍스트: 게시글 제목 (+ 상세 본문이 있으면 본문 포함)
 */

// 게(수산물/해양) 관련 키워드
export const CRAB_KEYWORDS = [
  "꽃게",
  "대게",
  "홍게",
  "붉은대게",
  "박달게",
  "털게",
  "청게",
  "수산물",
  "해산물",
  "해양",
  "어시장",
  "수산",
];

// 축제/행사 + 부스/셀러 모집 관련 키워드
export const EVENT_KEYWORDS = [
  "축제",
  "모집",
  "부스",
  "플리마켓",
  "플리 마켓",
  "셀러",
  "입점",
  "참가",
  "공모",
  "팝업",
  "마켓",
  "먹거리",
  "행사",
  "체험",
];

/**
 * 키워드 배열을 OR 매칭 정규식으로 변환.
 * 정규식 특수문자를 이스케이프하고, 공백은 유연하게(0~n개) 매칭하도록 처리한다.
 */
function buildRegex(keywords) {
  const escaped = keywords.map((kw) =>
    kw
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&") // 정규식 특수문자 이스케이프
      .replace(/\s+/g, "\\s*") // 키워드 내 공백은 유연하게
  );
  return new RegExp(`(${escaped.join("|")})`, "i");
}

export const CRAB_REGEX = buildRegex(CRAB_KEYWORDS);
export const EVENT_REGEX = buildRegex(EVENT_KEYWORDS);

/**
 * 텍스트가 (게 키워드) AND (모집 키워드) 조건을 만족하는지 검사.
 * @param {string} text
 * @returns {{ matched: boolean, crab: string[], event: string[] }}
 */
export function matchKeywords(text = "") {
  const normalized = String(text).replace(/\s+/g, " ");
  const crabHits = CRAB_KEYWORDS.filter((kw) =>
    buildRegex([kw]).test(normalized)
  );
  const eventHits = EVENT_KEYWORDS.filter((kw) =>
    buildRegex([kw]).test(normalized)
  );
  return {
    matched: crabHits.length > 0 && eventHits.length > 0,
    crab: crabHits,
    event: eventHits,
  };
}
