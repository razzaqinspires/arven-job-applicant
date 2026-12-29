import "dotenv/config";
import express from "express";
import helmet from "helmet";
import fs from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import db, { logEvent } from "./db.js";
import { getAuthUrl, exchangeCode } from "./gmail.js";
import { sendApprovedBatch, emailContent } from "./worker.js";

const app = express();
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3080);
const token = process.env.ADMIN_TOKEN;
if (!token || token.length < 24) {
  console.error("ADMIN_TOKEN wajib diisi dengan minimal 24 karakter. Salin .env.example menjadi .env.");
  process.exit(1);
}
fs.mkdirSync("uploads", { recursive: true });
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));

function auth(req, res, next) {
  const supplied = req.get("x-admin-token") || req.query.token || req.body?.token;
  if (supplied !== token) return res.status(401).json({ error: "Unauthorized. Masukkan ADMIN_TOKEN." });
  next();
}
app.get("/", (_req, res) => res.type("html").send(fs.readFileSync("public/index.html", "utf8")));
app.get("/api/health", auth, (_req, res) => res.json({ ok: true, gmailConfigured: Boolean(process.env.GOOGLE_REFRESH_TOKEN), sender: process.env.SENDER_EMAIL || null }));

app.get("/auth/google", auth, (_req, res) => {
  try { res.json({ url: getAuthUrl() }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
app.get("/auth/google/callback", async (req, res) => {
  try {
    if (!req.query.code) throw new Error("Kode otorisasi tidak ditemukan.");
    const tokens = await exchangeCode(String(req.query.code));
    if (!tokens.refresh_token) throw new Error("Google tidak mengembalikan refresh token. Cabut akses aplikasi di akun Google lalu hubungkan ulang dengan consent.");
    const envPath = path.resolve(".env");
    let env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
    if (/^GOOGLE_REFRESH_TOKEN=.*/m.test(env)) env = env.replace(/^GOOGLE_REFRESH_TOKEN=.*/m, `GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}`);
    else env += `\nGOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`;
    fs.writeFileSync(envPath, env, { mode: 0o600 });
    res.send("Gmail berhasil dihubungkan. Tutup halaman ini, lalu restart ARVEN JOB APPLICANT.");
  } catch (e) { res.status(400).send(`Gagal menghubungkan Gmail: ${e.message}`); }
});

app.get("/api/applications", auth, (req, res) => {
  const status = String(req.query.status || "");
  const rows = status
    ? db.prepare("SELECT * FROM applications WHERE status=? ORDER BY id DESC LIMIT 500").all(status)
    : db.prepare("SELECT * FROM applications ORDER BY id DESC LIMIT 500").all();
  res.json(rows);
});
app.post("/api/applications", auth, (req, res) => {
  const { company, recipient_email, position, contact_name = "", source_url = "", notes = "" } = req.body || {};
  if (![company, recipient_email, position].every(v => typeof v === "string" && v.trim())) return res.status(400).json({ error: "company, recipient_email, dan position wajib diisi." });
  const email = recipient_email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Format email penerima tidak valid." });
  try {
    const result = db.prepare(`INSERT INTO applications(company,recipient_email,position,contact_name,source_url,notes)
      VALUES(?,?,?,?,?,?)`).run(company.trim(), email, position.trim(), contact_name, source_url, notes);
    logEvent(result.lastInsertRowid, "created", "Lamaran ditambahkan.");
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e) { res.status(409).json({ error: e.message.includes("UNIQUE") ? "Lamaran untuk penerima/perusahaan/posisi ini sudah ada." : e.message }); }
});
app.post("/api/import", auth, (req, res) => {
  if (typeof req.body.csv !== "string" || !req.body.csv.trim()) return res.status(400).json({ error: "Isi CSV kosong." });
  try {
    const records = parse(req.body.csv, { columns: true, skip_empty_lines: true, trim: true, bom: true });
    const insert = db.prepare(`INSERT OR IGNORE INTO applications(company,recipient_email,position,contact_name,source_url,notes)
      VALUES(@company,@recipient_email,@position,@contact_name,@source_url,@notes)`);
    let added = 0;
    const tx = db.transaction(rows => { for (const row of rows) {
      if (!row.company || !row.recipient_email || !row.position || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.recipient_email)) continue;
      added += insert.run({ contact_name: "", source_url: "", notes: "", ...row }).changes;
    }});
    tx(records);
    res.json({ imported: added, rows: records.length });
  } catch (e) { res.status(400).json({ error: `CSV tidak valid: ${e.message}` }); }
});
app.post("/api/applications/:id/approve", auth, (req, res) => {
  const row = db.prepare("SELECT * FROM applications WHERE id=?").get(req.params.id);
  if (!row || !["draft", "failed"].includes(row.status)) return res.status(409).json({ error: "Hanya lamaran draft/gagal yang dapat disetujui." });
  db.prepare("UPDATE applications SET status='approved', approved_at=CURRENT_TIMESTAMP, error_message=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
  logEvent(row.id, "approved", "Disetujui secara manual oleh pemilik akun.");
  res.json({ ok: true });
});
app.post("/api/applications/:id/reject", auth, (req, res) => {
  const result = db.prepare("UPDATE applications SET status='rejected', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('draft','approved','failed')").run(req.params.id);
  if (!result.changes) return res.status(409).json({ error: "Lamaran tidak dapat ditolak pada status saat ini." });
  logEvent(Number(req.params.id), "rejected", "Ditolak oleh pemilik akun.");
  res.json({ ok: true });
});
app.post("/api/applications/:id/preview", auth, (req, res) => {
  const row = db.prepare("SELECT * FROM applications WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Lamaran tidak ditemukan." });
  res.json(emailContent(row));
});
let sending = false;
app.post("/api/send-approved", auth, async (_req, res) => {
  if (sending) return res.status(409).json({ error: "Proses pengiriman sedang berjalan." });
  const cv = path.resolve(process.env.DEFAULT_CV_PATH || "./uploads/CV.png");
  if (!fs.existsSync(cv)) return res.status(400).json({ error: `CV tidak ditemukan: ${cv}. Letakkan file CV di lokasi tersebut.` });
  if (!process.env.GOOGLE_REFRESH_TOKEN) return res.status(400).json({ error: "Gmail belum terhubung." });
  sending = true;
  try { res.json(await sendApprovedBatch()); }
  catch (e) { res.status(500).json({ error: e.message }); }
  finally { sending = false; }
});
app.get("/api/report", auth, (_req, res) => {
  const totals = db.prepare(`SELECT status, COUNT(*) AS count FROM applications GROUP BY status`).all();
  const sentToday = db.prepare("SELECT COUNT(*) AS count FROM applications WHERE status='sent' AND date(sent_at,'localtime')=date('now','localtime')").get().count;
  const recent = db.prepare(`SELECT a.id,a.company,a.position,a.recipient_email,a.status,a.sent_at,a.error_message,
    a.created_at FROM applications a ORDER BY a.id DESC LIMIT 20`).all();
  const events = db.prepare("SELECT * FROM activity_log ORDER BY id DESC LIMIT 30").all();
  res.json({ totals, sentToday, dailyLimit: Number(process.env.DAILY_SEND_LIMIT || 15), recent, events });
});

app.listen(port, host, () => console.log(`ARVEN JOB APPLICANT berjalan di http://${host}:${port}`));
