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
│   ├── target_sites.json # 크롤링 대상 사이트/게시판 URL/Selector/키워드
│   └── keywords.js       # 게 / 모집 키워드 사전 및 매칭 로직
├── data/
│   └── notified_ids.json # 발송 완료 게시글 기록 (중복 방지)
└── src/
    ├── index.js          # 진입점 + cron 스케줄러 + CLI 플래그
    ├── monitor.js        # 크롤 → 필터 → 중복검사 → 발송 오케스트레이션
    ├── crawler.js        # HTML fetch + 파싱
    ├── filter/keywords   # (keywords.js 에 포함)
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

## Amazon SES 사전 준비

1. SES 콘솔에서 발신 이메일(또는 도메인) **검증(verify)**.
2. **샌드박스** 상태라면 수신 이메일도 검증해야 발송됩니다. 운영 시 프로덕션 액세스 요청.
3. IAM 사용자에 `ses:SendEmail` 권한 부여 후 키를 `.env` 에 입력 (또는 EC2/ECS IAM Role 사용 시 키 생략 가능).

## 참고

- puppeteer 확장: JS 렌더링이 필요한 게시판은 `crawler.js` 의 `fetchHtml` 을 puppeteer 기반으로 교체하면 됩니다 (구조상 크롤러 모듈만 바꾸면 됨).
- 대량 알림 방지를 위해 발송 실패 시 해당 감지 건은 저장하지 않고 다음 실행 때 재시도합니다.
