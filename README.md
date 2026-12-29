# ARVEN JOB APPLICANT

A local Node.js application for managing individualized job applications through Gmail. It is approval-based: adding/importing a contact never sends an email. A human must approve each application, then explicitly start the approved queue.

## Requirements
- Node.js 20+
- A Gmail account
- Google Cloud OAuth 2.0 credentials for a Desktop/Web application
- A published recruitment email address or contact that accepts applications

## Quick start
1. Extract the ZIP and open the project folder.
2. Run `npm install`.
3. Copy `.env.example` to `.env`.
4. Set a long random `ADMIN_TOKEN` (at least 24 characters), `SENDER_NAME`, and `SENDER_EMAIL`.
5. Place your own CV at `uploads/CV.png` (or update `DEFAULT_CV_PATH` in `.env` to point to your CV file). Personal CV files are intentionally excluded from Git.
6. In Google Cloud Console, create an OAuth consent screen and OAuth Client ID. Add this authorized redirect URI exactly:
   `http://127.0.0.1:3080/auth/google/callback`
7. Put the OAuth client ID and secret into `.env`.
8. Run `npm run check`, then `npm start`.
9. Open `http://127.0.0.1:3080`, enter your `ADMIN_TOKEN`, and choose **Connect Gmail**.
10. Complete Google consent. Restart the app after the callback saves the refresh token to `.env`.
11. Add targets individually or import CSV. Preview each application, approve only correct/relevant contacts, then click **Kirim lamaran yang disetujui**.

## CSV format
UTF-8 CSV with a header row:
```csv
company,recipient_email,position,contact_name,source_url,notes
Contoh Perusahaan,hr@example.com,Customer Service,Tim Rekrutmen,https://example.com/careers,Lowongan CS
```
Required columns: `company`, `recipient_email`, `position`. Do not import scraped, guessed, or unrelated personal email addresses.

## Safety and sending controls
- Emails are sent individually, not as CC/BCC broadcasts.
- No email is sent on import or approval alone; sending requires a separate explicit action.
- Default daily limit is 15 successful sends; default delay is 90–180 seconds. Gmail/Google limits still apply and can change.
- Use only relevant, verified recruitment contacts and respect company instructions, consent, and applicable laws. Do not send repeated unsolicited messages.
- The app binds to `127.0.0.1` by default. Do not expose it to the public internet without adding proper authentication, HTTPS, CSRF protection, and deployment hardening.
- The dashboard token is held in session storage for the current browser tab. Keep `.env` private.
- The Gmail OAuth scope is `gmail.send`; the app does not read inbox messages.
- Local SQLite database is stored at `data/arven.sqlite`. Back it up securely.
- The app logs delivery API acceptance, not inbox placement or recruiter reading. A Gmail API success does not guarantee the email was read.

## CV attachment
The repository does not include a personal CV. Add your own file locally at `uploads/CV.png`, or use a text-selectable PDF and update `DEFAULT_CV_PATH` in `.env`. Files inside `uploads/` are excluded from Git to protect personal information.

## Limitations in this starter
- No automated discovery or scraping of recruiter email addresses.
- No automatic follow-up messages.
- No inbox monitoring or reply detection.
- OAuth refresh token is written into `.env` after authorization; protect that file and revoke the app in Google Account security settings if compromised.
- The callback is intended for local use. Do not deploy this configuration unchanged to a hosted server.

## Commands
- `npm run check` — syntax check
- `npm start` — run
- `npm run dev` — development mode with Node watch
