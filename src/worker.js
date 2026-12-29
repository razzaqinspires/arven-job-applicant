import db, { logEvent } from "./db.js";
import { sendApplication } from "./gmail.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const dailyLimit = Math.max(1, Number(process.env.DAILY_SEND_LIMIT || 15));
const minDelay = Math.max(30, Number(process.env.MIN_DELAY_SECONDS || 90));
const maxDelay = Math.max(minDelay, Number(process.env.MAX_DELAY_SECONDS || 180));

export function emailContent(app) {
  const greeting = app.contact_name ? `Yth. Bapak/Ibu ${app.contact_name},` : "Yth. Bapak/Ibu HRD,";
  const subject = `Lamaran Pekerjaan – ${app.position} | Arifi Razzaq`;
  const text = `${greeting}

Dengan hormat,

Perkenalkan, saya Arifi Razzaq. Melalui email ini, saya bermaksud mengajukan lamaran pekerjaan untuk posisi ${app.position} di ${app.company}.

Sebagai bahan pertimbangan, bersama email ini saya lampirkan Curriculum Vitae (CV) yang memuat informasi mengenai data diri, riwayat pendidikan, pengalaman kerja, serta kemampuan yang saya miliki.

Saya memiliki semangat belajar yang tinggi, disiplin, bertanggung jawab, serta mampu bekerja secara mandiri maupun dalam tim. Saya juga terbuka untuk mempelajari hal-hal baru dan beradaptasi dengan lingkungan serta kebutuhan pekerjaan.

Besar harapan saya untuk diberikan kesempatan mengikuti proses seleksi dan wawancara agar dapat menjelaskan lebih lanjut mengenai kualifikasi dan potensi yang saya miliki.

Demikian lamaran pekerjaan ini saya sampaikan. Atas perhatian dan kesempatan yang diberikan, saya mengucapkan terima kasih.

Hormat saya,
Arifi Razzaq
${process.env.SENDER_EMAIL || ""}`;
  return { subject, text };
}

export async function sendApprovedBatch({ onProgress = () => {} } = {}) {
  const sentToday = db.prepare(`
    SELECT COUNT(*) AS n FROM applications
    WHERE status='sent' AND date(sent_at, 'localtime')=date('now','localtime')
  `).get().n;
  let remaining = Math.max(0, dailyLimit - sentToday);
  if (!remaining) return { sent: 0, failed: 0, skipped: true, reason: "Batas harian tercapai." };

  const queue = db.prepare("SELECT * FROM applications WHERE status='approved' ORDER BY approved_at, id LIMIT ?").all(remaining);
  let sent = 0, failed = 0;
  for (const app of queue) {
    db.prepare("UPDATE applications SET status='sending', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(app.id);
    logEvent(app.id, "sending_started", "Pengiriman dimulai setelah persetujuan.");
    try {
      const { subject, text } = emailContent(app);
      const result = await sendApplication({
        to: app.recipient_email,
        subject,
        text,
        attachmentPath: process.env.DEFAULT_CV_PATH || "./uploads/CV.png"
      });
      db.prepare(`UPDATE applications SET status='sent', sent_at=CURRENT_TIMESTAMP,
        gmail_message_id=?, error_message=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
        .run(result.id || null, app.id);
      logEvent(app.id, "sent", `Gmail message ID: ${result.id || "tidak tersedia"}`);
      sent++;
    } catch (error) {
      db.prepare("UPDATE applications SET status='failed', error_message=?, updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(String(error.message || error).slice(0, 1000), app.id);
      logEvent(app.id, "failed", error.message || String(error));
      failed++;
    }
    onProgress({ company: app.company, status: failed && app.status === "failed" ? "failed" : "processed", sent, failed });
    if (sent + failed < queue.length) {
      const delay = minDelay + Math.floor(Math.random() * (maxDelay - minDelay + 1));
      await sleep(delay * 1000);
    }
  }
  return { sent, failed, processed: sent + failed, queued: queue.length };
}
