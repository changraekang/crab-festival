import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import { logger } from "./logger.js";

// .env 예시값(placeholder)이 그대로 남아있는지 판별.
// 이런 값이 설정되어 있으면 무효 토큰으로 요청이 실패하므로 무시하고
// 기본 자격증명 체인(EC2/ECS IAM Role 등)을 사용한다.
function isPlaceholder(v = "") {
  const s = v.trim();
  if (!s) return true;
  return /^your-|^changeme|^xxx|access-key-id|secret-access-key/i.test(s);
}

let _client = null;
function getClient() {
  if (_client) return _client;

  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  // 두 값이 "진짜"일 때만 명시적 자격증명 사용, 아니면 IAM Role 등 기본 체인 사용
  const useExplicit =
    !isPlaceholder(accessKeyId) && !isPlaceholder(secretAccessKey);

  if (accessKeyId && !useExplicit) {
    logger.warn(
      "AWS_ACCESS_KEY_ID 가 예시/빈 값으로 보여 무시합니다. IAM Role 등 기본 자격증명을 사용합니다."
    );
  }

  _client = new SESClient({
    region: process.env.AWS_REGION || "ap-northeast-2",
    credentials: useExplicit
      ? { accessKeyId, secretAccessKey }
      : undefined, // 미지정 시 기본 자격증명 체인(IAM Role 등) 사용
  });
  return _client;
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderRow(m, i) {
  const kw = [...(m.matched?.crab || []), ...(m.matched?.event || [])]
    .map(
      (k) =>
        `<span style="display:inline-block;background:#eef6ff;color:#1b6fc4;border-radius:10px;padding:1px 8px;margin:1px;font-size:12px;">${escapeHtml(k)}</span>`
    )
    .join(" ");

  // 게시판 항목은 지역·기관명, 뉴스 항목은 매체(네이버뉴스)·검색어 표기
  const label =
    m.kind === "news"
      ? `${escapeHtml(m.site.name)}${m.query ? ` · 검색어: ${escapeHtml(m.query)}` : ""}`
      : `${escapeHtml(m.site.region)} · ${escapeHtml(m.site.name)}`;

  return `
      <tr style="border-bottom:1px solid #eee;">
        <td style="padding:12px 10px;vertical-align:top;color:#888;font-size:13px;">${i + 1}</td>
        <td style="padding:12px 10px;vertical-align:top;">
          <div style="font-size:12px;color:#e2711d;font-weight:600;margin-bottom:2px;">${label}</div>
          <a href="${escapeHtml(m.url)}" style="font-size:15px;color:#111;font-weight:700;text-decoration:none;">${escapeHtml(m.title)}</a>
          <div style="margin-top:6px;">${kw}</div>
          <div style="margin-top:6px;font-size:12px;color:#aaa;">${escapeHtml(m.date || "")}</div>
        </td>
      </tr>`;
}

function renderSection(title, list) {
  if (!list || list.length === 0) return "";
  const rows = list.map((m, i) => renderRow(m, i)).join("");
  return `
      <tr>
        <td colspan="2" style="padding:14px 16px 6px;font-size:14px;font-weight:800;color:#444;background:#faf7f2;border-top:1px solid #eee;">
          ${escapeHtml(title)} <span style="color:#e2711d;">${list.length}</span>
        </td>
      </tr>
      ${rows}`;
}

/**
 * 감지된 공고/뉴스 목록을 HTML 테이블로 렌더링.
 * @param {Array} matches - { site, title, url, date, kind, query, matched:{crab,event} }
 */
export function renderEmailHtml(matches) {
  const detectedAt = new Date().toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
  });

  const list = matches || [];
  const isEmpty = list.length === 0;

  const boardItems = list.filter((m) => m.kind !== "news");
  const newsItems = list.filter((m) => m.kind === "news");

  const emptyRow = `
      <tr>
        <td style="padding:28px 20px;text-align:center;color:#999;font-size:14px;line-height:1.6;">
          오늘은 조건에 맞는 신규 공고가 없습니다.<br>
          <span style="font-size:12px;color:#bbb;">모니터링은 정상 동작 중입니다. 🦀</span>
        </td>
      </tr>`;

  const rows = isEmpty
    ? emptyRow
    : renderSection("📋 지자체·기관 공고", boardItems) +
      renderSection("📰 네이버 뉴스", newsItems);

  return `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8"></head>
<body style="margin:0;background:#f5f6f8;font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;">
  <div style="max-width:640px;margin:0 auto;padding:24px 16px;">
    <div style="background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.06);">
      <div style="background:linear-gradient(135deg,#e2711d,#f2a65a);padding:22px 24px;color:#fff;">
        <div style="font-size:20px;font-weight:800;">🦀 게 축제·셀러 모집 알림</div>
        <div style="font-size:13px;opacity:0.9;margin-top:4px;">감지 ${list.length}건 · ${escapeHtml(detectedAt)} KST</div>
      </div>
      <table style="width:100%;border-collapse:collapse;">
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div style="text-align:center;color:#aaa;font-size:11px;margin-top:16px;">
      Crab Festival Monitor · 자동 발송 메일입니다.
    </div>
  </div>
</body>
</html>`;
}

/**
 * 범용 SES 발송. 자격증명 처리(placeholder 무시 → IAM Role)를 한 곳에 모으기 위해
 * 게 축제 알림과 뉴스 브리핑이 모두 이 함수를 거칩니다.
 *
 * @param {object} mail - { subject, html, text?, to? }
 *   to 를 주지 않으면 SES_TO_EMAIL 로 폴백합니다.
 * @param {object} [opts] - { dryRun }
 */
export async function sendMail(mail, opts = {}) {
  const from = process.env.SES_FROM_EMAIL;
  const to = (mail.to || process.env.SES_TO_EMAIL || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!from || to.length === 0) {
    throw new Error("SES_FROM_EMAIL / SES_TO_EMAIL 환경변수가 설정되지 않았습니다.");
  }
  if (!mail.subject || !mail.html) {
    throw new Error("메일 제목과 HTML 본문이 필요합니다.");
  }

  if (opts.dryRun) {
    logger.info(
      `[DRY-RUN] 메일 발송 생략. 대상 ${to.join(", ")} / 제목: ${mail.subject}`
    );
    return { dryRun: true, subject: mail.subject, to };
  }

  // Charset 을 빼면 한글 제목·본문이 깨집니다.
  const Body = { Html: { Data: mail.html, Charset: "UTF-8" } };
  if (mail.text) Body.Text = { Data: mail.text, Charset: "UTF-8" };

  const command = new SendEmailCommand({
    Source: from,
    Destination: { ToAddresses: to },
    Message: {
      Subject: { Data: mail.subject, Charset: "UTF-8" },
      Body,
    },
  });

  const result = await getClient().send(command);
  logger.info(`메일 발송 완료 (MessageId: ${result.MessageId})`);
  return result;
}

/**
 * SES 로 알림 메일 발송.
 * @param {Array} matches
 * @param {object} [opts] - { dryRun }
 */
export async function sendNotification(matches, opts = {}) {
  const list = matches || [];
  const count = list.length;

  const subject =
    count > 0
      ? `🦀 [게 축제 알림] 신규 공고 ${count}건 감지`
      : `🦀 [게 축제 알림] 오늘 신규 공고 없음`;

  return sendMail({ subject, html: renderEmailHtml(list) }, opts);
}
