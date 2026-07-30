import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import { logger } from "./logger.js";

let _client = null;
function getClient() {
  if (_client) return _client;
  _client = new SESClient({
    region: process.env.AWS_REGION || "ap-northeast-2",
    credentials:
      process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
        ? {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          }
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

/**
 * 감지된 공고 목록을 HTML 테이블로 렌더링.
 * @param {Array} matches - { site, title, url, date, matched:{crab,event} }
 */
export function renderEmailHtml(matches) {
  const detectedAt = new Date().toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul",
  });

  const isEmpty = !matches || matches.length === 0;

  const emptyRow = `
      <tr>
        <td style="padding:28px 20px;text-align:center;color:#999;font-size:14px;line-height:1.6;">
          오늘은 조건에 맞는 신규 공고가 없습니다.<br>
          <span style="font-size:12px;color:#bbb;">모니터링은 정상 동작 중입니다. 🦀</span>
        </td>
      </tr>`;

  const rows = isEmpty
    ? emptyRow
    : matches
    .map((m, i) => {
      const kw = [...(m.matched?.crab || []), ...(m.matched?.event || [])]
        .map((k) => `<span style="display:inline-block;background:#eef6ff;color:#1b6fc4;border-radius:10px;padding:1px 8px;margin:1px;font-size:12px;">${escapeHtml(k)}</span>`)
        .join(" ");
      return `
      <tr style="border-bottom:1px solid #eee;">
        <td style="padding:12px 10px;vertical-align:top;color:#888;font-size:13px;">${i + 1}</td>
        <td style="padding:12px 10px;vertical-align:top;">
          <div style="font-size:12px;color:#e2711d;font-weight:600;margin-bottom:2px;">${escapeHtml(m.site.region)} · ${escapeHtml(m.site.name)}</div>
          <a href="${escapeHtml(m.url)}" style="font-size:15px;color:#111;font-weight:700;text-decoration:none;">${escapeHtml(m.title)}</a>
          <div style="margin-top:6px;">${kw}</div>
          <div style="margin-top:6px;font-size:12px;color:#aaa;">${escapeHtml(m.date || "")}</div>
        </td>
      </tr>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8"></head>
<body style="margin:0;background:#f5f6f8;font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;">
  <div style="max-width:640px;margin:0 auto;padding:24px 16px;">
    <div style="background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.06);">
      <div style="background:linear-gradient(135deg,#e2711d,#f2a65a);padding:22px 24px;color:#fff;">
        <div style="font-size:20px;font-weight:800;">🦀 게 축제·셀러 모집 알림</div>
        <div style="font-size:13px;opacity:0.9;margin-top:4px;">감지 ${isEmpty ? 0 : matches.length}건 · ${escapeHtml(detectedAt)} KST</div>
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
 * SES 로 알림 메일 발송.
 * @param {Array} matches
 * @param {object} [opts] - { dryRun }
 */
export async function sendNotification(matches, opts = {}) {
  const list = matches || [];
  const count = list.length;

  const from = process.env.SES_FROM_EMAIL;
  const to = (process.env.SES_TO_EMAIL || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!from || to.length === 0) {
    throw new Error("SES_FROM_EMAIL / SES_TO_EMAIL 환경변수가 설정되지 않았습니다.");
  }

  const subject =
    count > 0
      ? `🦀 [게 축제 알림] 신규 공고 ${count}건 감지`
      : `🦀 [게 축제 알림] 오늘 신규 공고 없음`;
  const html = renderEmailHtml(list);

  if (opts.dryRun) {
    logger.info(`[DRY-RUN] 메일 발송 생략. 대상 ${to.join(", ")} / 제목: ${subject}`);
    return { dryRun: true, subject, to };
  }

  const command = new SendEmailCommand({
    Source: from,
    Destination: { ToAddresses: to },
    Message: {
      Subject: { Data: subject, Charset: "UTF-8" },
      Body: { Html: { Data: html, Charset: "UTF-8" } },
    },
  });

  const result = await getClient().send(command);
  logger.info(`메일 발송 완료 (MessageId: ${result.MessageId})`);
  return result;
}
