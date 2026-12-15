# MYLANGAM GOPALASWAMY — Automated Google Drive Portfolio

Automated portfolio website with **Dexter** chatbot, auto-synced with Google Drive (`gopalaswamy portfolio`).

## Google Drive Folder Structure

Inside your Google Drive folder **`gopalaswamy portfolio`**:
- **`certificates/`**: Drop or rename certificate images (`.jpg`, `.png`, `.webp`, or `.pdf`). Click **Sync** inside the Certificates modal (or refresh) — the certificate name card appears automatically in the same style, and clicking it displays the certificate photo.
- **`profile/`**: Upload or replace your profile picture. Opening the website (or clicking **Sync**) automatically updates the website's profile photo.
- **`resume/`**: Upload or replace your resume PDF. Opening the website (or clicking **Sync**) automatically updates the **Resume** link and extracts the latest PDF text for **Dexter**.

## Quick Setup (Google Drive Auto-Sync)

1. Copy `.env.example` to `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Deploy `google-apps-script/Code.gs` as a Google Apps Script Web App (`Execute as: Me`, `Who has access: Anyone`) and paste the `/exec` Web App URL into `.env` as `DRIVE_SYNC_URL=...` (already pre-configured with your `gopalaswamy portfolio` folder ID!).
3. Optional: add `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY` in `.env` (without a key, Dexter still answers dynamically from your live portfolio and synced resume PDF).
4. Start the automated server:
   ```powershell
   node server.js
   ```
   Open `http://127.0.0.1:3000`.

## Deploy to Vercel

1. Push this repository to GitHub and import into **Vercel**.
2. Add environment variables in Vercel Project Settings:
   - `DRIVE_SYNC_URL` (your deployed Google Apps Script `/exec` URL)
   - `DRIVE_CACHE_SECONDS` (e.g. `30`)
   - Optional: `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY`
3. Deploy — `/api/portfolio`, `/api/chat`, `/api/drive-file`, and `/api/resume` run automatically as Vercel Serverless Functions via `vercel.json`.
