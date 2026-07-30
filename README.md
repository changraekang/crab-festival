# 🦀 Crab Festival Monitor

전국 지자체·유관기관 게시판을 주기적으로 크롤링하여 **'게(꽃게·대게·홍게 등)' 관련 축제/행사 및 부스·플리마켓·셀러 모집 공고**를 감지하고, 조건에 맞으면 **Amazon SES**로 개인 메일 알림을 보내는 Node.js 모니터링 스크립트입니다.

## 주요 기능

- `axios` + `cheerio` 기반 게시판 크롤링 (EUC-KR 등 인코딩 자동 처리, `iconv-lite`)
- **(게 키워드) AND (모집/행사 키워드)** 정규식 필터링
- `notified_ids.json` 기반 중복 알림 방지 (해시 키)
- Amazon SES v3(`@aws-sdk/client-ses`)로 깔끔한 HTML 템플릿 메일 발송
- `node-cron` 으로 매일 아침 9시 자동 실행

## 프로젝트 구조

```
crab-festival/
├── package.json
├── .env.example          # 환경변수 예시 (복사해서 .env 로 사용)
├── .gitignore
├── README.md
├── config/
│   ├── target_sites.json  # 크롤링 대상 사이트/게시판 URL/Selector/키워드
│   ├── naver_queries.json # 네이버 뉴스 검색어 목록
│   └── keywords.js        # 게 / 모집 키워드 사전 및 매칭 로직
├── data/
│   └── notified_ids.json # 발송 완료 게시글 기록 (중복 방지)
└── src/
    ├── index.js          # 진입점 + cron 스케줄러 + CLI 플래그
    ├── monitor.js        # 크롤 → 필터 → 중복검사 → 발송 오케스트레이션
    ├── crawler.js        # HTML fetch(axios) + 파싱 + puppeteer 폴백
    ├── browser.js        # puppeteer 브라우저(싱글턴) 렌더링
    ├── sources/
    │   └── naverNews.js  # 네이버 뉴스 검색 수집기
    ├── store.js          # 중복 방지 저장소
    ├── mailer.js         # SES 발송 + HTML 템플릿
    └── logger.js         # 로거
```

## 설치 및 실행

```bash
# 1. 의존성 설치
npm install

# 2. 환경변수 설정
cp .env.example .env   # Windows: copy .env.example .env
#   → .env 파일에서 AWS 자격증명, SES 발신/수신 이메일 입력

# 3. 실행
npm start          # cron 스케줄러 상주 실행 (매일 09:00)
npm run once       # 지금 즉시 1회 실행 후 종료
npm run dry-run    # 메일 발송 없이 감지만 (테스트)
```

## 대상 사이트 설정 (`config/target_sites.json`)

각 사이트 항목의 필드:

| 필드 | 설명 |
|------|------|
| `id` | 고유 식별자 |
| `region` / `name` | 지역 / 기관명 (메일에 표기) |
| `noticeUrl` | 기관 대표 URL |
| `boardUrl` | **실제 크롤링할 게시판 목록 페이지 URL** |
| `type` | 분류 (`west_crab` / `east_snow_crab` / `south_sea`) |
| `keywords` | 사이트별 추가 참고 키워드 |
| `encoding` | `utf-8` 또는 `euc-kr` |
| `enabled` | `false` 면 크롤링 제외 |
| `selectors.listRow` | 게시글 목록의 각 행 selector |
| `selectors.title` | 행 내부의 제목 링크(a) selector |
| `selectors.linkAttr` | 링크 속성명 (기본 `href`) |
| `selectors.date` | 등록일 selector (없으면 `""`) |
| `selectors.detailContent` | (선택) 상세 본문 selector — 지정 시 본문까지 키워드 검사 |

> ⚠️ **중요:** `target_sites.json` 의 `boardUrl` 과 `selectors` 는 각 지자체 게시판의 실제 HTML 구조에 맞춰 **검증·수정이 필요합니다.** 현재 값은 일반적인 지자체 게시판 형태를 가정한 예시(placeholder)입니다. `npm run dry-run` 과 `DEBUG=true` 로 파싱 결과(건수)를 확인하며 selector 를 맞추세요.

## 키워드 필터링 (`config/keywords.js`)

- **게 관련:** 꽃게, 대게, 홍게, 붉은대게, 박달게, 수산물, 해양 …
- **모집/행사 관련:** 축제, 모집, 부스, 플리마켓, 셀러, 입점, 참가, 공모, 팝업, 마켓 …
- 제목(+본문)에서 두 그룹이 **모두** 매칭될 때만 알림 대상이 됩니다.

## 네이버 뉴스 소스 (`config/naver_queries.json`)

지자체/기관 공고 외에 **네이버 뉴스 검색 결과**도 함께 수집합니다. 민간·상권 주최 행사나 셀러 모집 소식까지 폭넓게 잡기 위한 보조 소스입니다.

- **동작 방식**: `config/naver_queries.json` 의 검색어별로 최신순 뉴스를 가져온 뒤, 게시판과 **동일한 strict 필터**((게 키워드) AND (모집/행사 키워드))로 기사 제목을 한 번 더 걸러 알림에 포함합니다.
- **검색어 관리**: 검색어는 `게 키워드 + 행사/모집 키워드` 조합으로 두어야 필터를 통과합니다. (예: `"대게 축제 부스 모집"`)
- **알림 표시**: 감지 메일에서 `📋 지자체·기관 공고` 와 `📰 네이버 뉴스` 섹션으로 나뉘어 표시됩니다.
- **끄기**: `.env` 의 `NAVER_NEWS_ENABLED=false`.
- **주의**: 네이버 검색 페이지는 마크업이 자주 바뀌고 봇 차단이 있을 수 있습니다. 정적 요청이 0건이면 puppeteer 로 폴백하지만(설정 시), 그래도 실패할 수 있어 `DEBUG=true` 로 `[naver_news] "검색어" N건` 로그를 확인하세요. 안정적인 운영이 필요하면 [네이버 검색 API](https://developers.naver.com/docs/serviceapi/search/news/news.md) 전환을 권장합니다.

## Amazon SES 사전 준비

1. SES 콘솔에서 발신 이메일(또는 도메인) **검증(verify)**.
2. **샌드박스** 상태라면 수신 이메일도 검증해야 발송됩니다. 운영 시 프로덕션 액세스 요청.
3. IAM 사용자에 `ses:SendEmail` 권한 부여 후 키를 `.env` 에 입력 (또는 EC2/ECS IAM Role 사용 시 키 생략 가능).

## puppeteer (JS 렌더링 / WAF 우회)

일부 지자체 게시판은 JS로 목록을 그리는 SPA이거나(예: 속초), WAF가 봇 요청을 차단합니다(예: 남동구 eminwon). 이런 사이트는 puppeteer로 실제 브라우저 렌더링을 사용합니다.

- **동작 방식**
  - `target_sites.json` 에서 `"render": "puppeteer"` 인 사이트는 처음부터 브라우저로 렌더링합니다.
  - 그 외 사이트는 **정적(axios) 우선**, 요청 실패하거나 결과가 0건이면 자동으로 **puppeteer 폴백**합니다.
  - `"render": "static"` 이면 폴백 없이 정적만 사용합니다.
  - `.env` 의 `USE_PUPPETEER=false` 로 폴백을 전역 비활성화할 수 있습니다.
- **선택 옵션(사이트별)**: `waitSelector`(목록이 그려질 때까지 대기할 CSS selector), `waitMs`(추가 대기 ms).
- **리눅스 서버 설치** (Ubuntu/Debian). `npm install` 시 puppeteer가 Chromium 을 내려받아 압축 해제하므로 `unzip` 이 필요합니다. 실행에는 시스템 라이브러리도 필요합니다.

```bash
# 1) 압축 해제 도구(없으면 "no zip archiver is available" 에러) + 실행 라이브러리
#    Ubuntu 24.04(noble) 은 일부 패키지가 t64 접미사입니다.
sudo apt-get update
sudo apt-get install -y unzip \
  libnss3 libatk-bridge2.0-0t64 libatk1.0-0t64 libcups2t64 libdrm2 libxkbcommon0 \
  libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2t64 \
  libpango-1.0-0 libcairo2 libatspi2.0-0t64 fonts-nanum

# 2) 이전 설치 실패로 남은 부분 다운로드 캐시 제거
rm -rf ~/.cache/puppeteer

# 3) 의존성 설치 (puppeteer가 번들 Chromium 다운로드)
npm install
# 만약 puppeteer 브라우저만 다시 받으려면:
npx puppeteer browsers install chrome
```

- **대안: 시스템 크로미움 사용** (번들 다운로드가 계속 실패할 때)

```bash
sudo apt-get install -y chromium-browser   # 또는 chromium
# .env 에 실행파일 경로 지정
echo "PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser" >> .env
# npm install 시 브라우저 다운로드를 건너뛰려면:
PUPPETEER_SKIP_DOWNLOAD=true npm install
```

## 참고

- 대량 알림 방지를 위해 발송 실패 시 해당 감지 건은 저장하지 않고 다음 실행 때 재시도합니다.
