import { google } from "googleapis";
import fs from "node:fs";
import path from "node:path";
import mime from "mime-types";

function oauthClient() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, GOOGLE_REFRESH_TOKEN } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) {
    throw new Error("Gmail OAuth belum dikonfigurasi. Isi GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, dan GOOGLE_REDIRECT_URI.");
  }
  const client = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);
  if (GOOGLE_REFRESH_TOKEN) client.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });
  return client;
}

export function getAuthUrl() {
  const client = oauthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: ["https://www.googleapis.com/auth/gmail.send"]
  });
}

export async function exchangeCode(code) {
  const client = oauthClient();
  const { tokens } = await client.getToken(code);
  return tokens;
}

function encodeHeader(value) {
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")} ?=`.replace(" ?=", "?=");
}
function base64url(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function safeHeader(value) {
  return String(value ?? "").replace(/[\r\n]/g, " ").trim();
}
function buildRawMessage({ to, subject, text, attachmentPath, senderName, senderEmail }) {
  const boundary = `arven_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const from = `${encodeHeader(senderName)} <${safeHeader(senderEmail)}>`;
  const headers = [
    `From: ${from}`,
    `To: ${safeHeader(to)}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`
  ];
  let body = headers.join("\r\n") + "\r\n\r\n";
  body += `--${boundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n`;
  body += Buffer.from(text, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n") + "\r\n";
  if (attachmentPath) {
    const absolute = path.resolve(attachmentPath);
    if (!fs.existsSync(absolute)) throw new Error(`File CV tidak ditemukan: ${absolute}`);
    const filename = path.basename(absolute).replace(/["\r\n]/g, "_");
    const contentType = mime.lookup(absolute) || "application/octet-stream";
    const data = fs.readFileSync(absolute).toString("base64").replace(/.{1,76}/g, "$&\r\n");
    body += `--${boundary}\r\nContent-Type: ${contentType}; name="${filename}"\r\n`;
    body += `Content-Disposition: attachment; filename="${filename}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${data}\r\n`;
  }
  body += `--${boundary}--`;
  return base64url(body);
}

export async function sendApplication({ to, subject, text, attachmentPath }) {
  const auth = oauthClient();
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    throw new Error("Gmail belum terhubung. Hubungkan akun melalui tombol Connect Gmail.");
  }
  const gmail = google.gmail({ version: "v1", auth });
  const raw = buildRawMessage({
    to, subject, text, attachmentPath,
    senderName: process.env.SENDER_NAME || "Arifi Razzaq",
    senderEmail: process.env.SENDER_EMAIL
  });
  if (!process.env.SENDER_EMAIL) throw new Error("SENDER_EMAIL belum diisi di .env.");
  const result = await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
  return result.data;
}
