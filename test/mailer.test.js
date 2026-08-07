/**
 * mailer.js 테스트.
 *
 * sendNotification 을 sendMail 위로 옮겼으므로, 기존 게 축제 알림이
 * 그대로 동작하는지(회귀)와 뉴스 브리핑이 같은 경로를 타는지 확인한다.
 * SES 는 실제로 부르지 않고 SDK 를 목으로 갈아끼운다.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mock } from "node:test";

/**
 * @aws-sdk/client-ses 를 목으로 대체한 뒤 mailer 를 새로 import 한다.
 * (모듈 캐시를 피하려고 쿼리스트링으로 매번 다른 스펙시파이어를 만든다)
 */
async function loadMailerWithMock() {
  const sent = [];
  mock.module("@aws-sdk/client-ses", {
    namedExports: {
      SESClient: class {
        constructor(cfg) {
          this.cfg = cfg;
        }
        async send(cmd) {
          sent.push({ input: cmd.input, clientConfig: this.cfg });
          return { MessageId: "0100-fake-id" };
        }
      },
      SendEmailCommand: class {
        constructor(input) {
          this.input = input;
        }
      },
    },
  });
  const mod = await import(`../src/mailer.js?t=${Date.now()}${Math.random()}`);
  return { sent, ...mod };
}

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const BASE_ENV = {
  SES_FROM_EMAIL: "brief@example.com",
  SES_TO_EMAIL: "me@example.com",
  AWS_ACCESS_KEY_ID: undefined,
  AWS_SECRET_ACCESS_KEY: undefined,
};

test("sendMail: SES 페이로드 구조와 UTF-8 Charset", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(BASE_ENV, () =>
    sendMail({
      subject: "[뉴스 브리핑] 8/6 코스피 급등",
      html: "<html><body>한글 본문</body></html>",
      text: "한글 평문",
    })
  );

  assert.equal(sent.length, 1);
  const p = sent[0].input;
  assert.equal(p.Source, "brief@example.com");
  assert.deepEqual(p.Destination.ToAddresses, ["me@example.com"]);
  // Charset 을 빼면 한글 제목이 물음표로 깨져서 나갑니다.
  assert.equal(p.Message.Subject.Charset, "UTF-8");
  assert.equal(p.Message.Body.Html.Charset, "UTF-8");
  assert.equal(p.Message.Body.Text.Charset, "UTF-8");
  assert.equal(p.Message.Subject.Data, "[뉴스 브리핑] 8/6 코스피 급등");
});

test("sendMail: 인스턴스 역할을 쓰도록 credentials 를 넘기지 않는다", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(BASE_ENV, () => sendMail({ subject: "s", html: "<p>h</p>" }));
  assert.equal(sent[0].clientConfig.credentials, undefined);
});

test("sendMail: .env 예시값이 남아 있으면 무시하고 인스턴스 역할을 쓴다", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(
    {
      ...BASE_ENV,
      AWS_ACCESS_KEY_ID: "your-access-key-id",
      AWS_SECRET_ACCESS_KEY: "your-secret-access-key",
    },
    () => sendMail({ subject: "s", html: "<p>h</p>" })
  );
  assert.equal(sent[0].clientConfig.credentials, undefined, "placeholder 로 요청하면 실패합니다");
});

test("sendMail: text 를 안 주면 Text 파트를 넣지 않는다", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(BASE_ENV, () => sendMail({ subject: "s", html: "<p>h</p>" }));
  assert.ok(sent[0].input.Message.Body.Html);
  assert.ok(!("Text" in sent[0].input.Message.Body));
});

test("sendMail: mail.to 가 SES_TO_EMAIL 을 덮어쓴다", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(BASE_ENV, () =>
    sendMail({ subject: "s", html: "<p>h</p>", to: "news@example.com, extra@example.com" })
  );
  assert.deepEqual(sent[0].input.Destination.ToAddresses, [
    "news@example.com",
    "extra@example.com",
  ]);
});

test("sendMail: to 가 없으면 SES_TO_EMAIL 로 폴백", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv({ ...BASE_ENV, SES_TO_EMAIL: "a@x.com,b@x.com" }, () =>
    sendMail({ subject: "s", html: "<p>h</p>" })
  );
  assert.deepEqual(sent[0].input.Destination.ToAddresses, ["a@x.com", "b@x.com"]);
});

test("sendMail: dryRun 이면 SES 를 부르지 않는다", async (t) => {
  const { sent, sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  const res = await withEnv(BASE_ENV, () =>
    sendMail({ subject: "s", html: "<p>h</p>" }, { dryRun: true })
  );
  assert.equal(sent.length, 0);
  assert.equal(res.dryRun, true);
});

test("sendMail: 설정이 없으면 던진다", async (t) => {
  const { sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await assert.rejects(
    () =>
      withEnv({ SES_FROM_EMAIL: undefined, SES_TO_EMAIL: undefined }, () =>
        sendMail({ subject: "s", html: "<p>h</p>" })
      ),
    /SES_FROM_EMAIL/
  );
});

test("sendMail: 제목이나 본문이 비면 던진다", async (t) => {
  const { sendMail } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await assert.rejects(
    () => withEnv(BASE_ENV, () => sendMail({ html: "<p>h</p>" })),
    /제목과 HTML/
  );
  await assert.rejects(
    () => withEnv(BASE_ENV, () => sendMail({ subject: "s" })),
    /제목과 HTML/
  );
});

/* ------------------------------------------------ 기존 게 축제 알림 회귀 */

test("sendNotification: 감지 건이 있을 때 제목과 본문 (회귀)", async (t) => {
  const { sent, sendNotification } = await loadMailerWithMock();
  t.after(() => mock.reset());

  const matches = [
    {
      site: { id: "gangwon", name: "강릉시청", region: "강원" },
      title: "2026 대게 축제 셀러 모집 공고",
      url: "https://gn.go.kr/notice/1",
      date: "2026-08-06",
      kind: "board",
      matched: { crab: ["대게"], event: ["셀러 모집"] },
    },
  ];

  await withEnv(BASE_ENV, () => sendNotification(matches));

  const p = sent[0].input;
  assert.match(p.Message.Subject.Data, /신규 공고 1건 감지/);
  assert.equal(p.Message.Subject.Charset, "UTF-8");
  const html = p.Message.Body.Html.Data;
  assert.ok(html.includes("2026 대게 축제 셀러 모집 공고"));
  assert.ok(html.includes("강릉시청"));
  assert.ok(html.includes("대게"));
});

test("sendNotification: 감지 0건이면 heartbeat 제목 (회귀)", async (t) => {
  const { sent, sendNotification } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(BASE_ENV, () => sendNotification([]));
  assert.match(sent[0].input.Message.Subject.Data, /오늘 신규 공고 없음/);
  assert.ok(sent[0].input.Message.Body.Html.Data.includes("조건에 맞는 신규 공고가 없습니다"));
});

test("sendNotification: 뉴스 항목은 매체·검색어로 표기 (회귀)", async (t) => {
  const { sent, sendNotification } = await loadMailerWithMock();
  t.after(() => mock.reset());

  await withEnv(BASE_ENV, () =>
    sendNotification([
      {
        site: { name: "네이버뉴스" },
        title: "영덕 대게 축제 개최",
        url: "https://news/1",
        kind: "news",
        query: "대게 축제",
        matched: { crab: ["대게"], event: ["축제"] },
      },
    ])
  );
  const html = sent[0].input.Message.Body.Html.Data;
  assert.ok(html.includes("네이버뉴스"));
  assert.ok(html.includes("검색어: 대게 축제"));
});

test("sendNotification: dryRun 이 그대로 동작 (회귀)", async (t) => {
  const { sent, sendNotification } = await loadMailerWithMock();
  t.after(() => mock.reset());

  const res = await withEnv(BASE_ENV, () => sendNotification([], { dryRun: true }));
  assert.equal(sent.length, 0);
  assert.equal(res.dryRun, true);
});
