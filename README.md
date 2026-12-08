# BoiPoka Studio v13 — Smart Multilingual PDF & EPUB Reader

BoiPoka Studio v13 is a multilingual PDF & EPUB reader and translation application built with Vite and an Express backend. The v13 interface includes enriched Library Dashboard shelves, PDF & EPUB reading, Bilingual Split-View, language selection and auto-detection across 24 languages, Camera/Photo OCR Scanner, Bilingual Quote Card Maker, fast streaming Bangla audiobook playback with Hands-Free AMOLED overlay, AI reading companion tools (Page AI, TQC & Glossary, Ask Your Book, Spoiler-Free Recap, Interactive Quiz), and persistent IndexedDB Wordbook & SM-2 Spaced Repetition Flashcards.

> **Project version:** `13.0.0` (see `package.json`). Some optional AI features require a configured backend API key.

## Features

- Multilingual PDF reading and source/target language selection
- Automatic source-language detection (where supported by the app)
- PDF text extraction and OCR tools
- AI-assisted translation and page actions through the backend
- Wordbook, bookmarks, and flashcard/study tools
- Light, sepia, and dark reading themes
- Responsive interface for desktop and mobile screens

Feature availability can depend on the selected language, browser capabilities, network access, and backend configuration.

## Requirements

- Node.js `>=18.18.0`
- npm (included with Node.js)

## Run locally

1. Download or clone this repository.
2. Open a terminal in the project folder.
3. Install the exact dependencies from the lockfile:

   ```bash
   npm ci
   ```

4. Create your local environment file:

   **Windows PowerShell:**
   ```powershell
   Copy-Item .env.example .env
   ```

   **macOS / Linux:**
   ```bash
   cp .env.example .env
   ```

5. Open `.env` and add your `GEMINI_API_KEY` if you want to use the server-side Gemini AI features. Keep this key private; do not put it in frontend files or commit `.env` to Git.
6. Start the backend and frontend in two separate terminals:

   **Terminal 1 — backend:**
   ```bash
   npm run server
   ```

   **Terminal 2 — frontend:**
   ```bash
   npm run dev
   ```

7. Open the local URL printed by Vite (normally `http://localhost:5173`).

## Build and run the production version

```bash
npm run build
npm start
```

The Express server serves the production build and API. Check the configured health endpoint at `/api/health` on the server's port (see `.env.example` and `backend/server.js`).

## Tests

Run the test groups separately when diagnosing a failure:

```bash
npm run test:unit
npm run test:integration
npm run test:e2e
```

Or run the configured unit and integration test suite together:

```bash
npm test
```

The end-to-end tests use Playwright. Depending on the test configuration and environment, a compatible browser may also need to be installed or made available.

## Deploy to Render

The repository includes `render.yaml` with the build, start, and health-check settings. When deploying:

1. Connect the GitHub repository to Render.
2. Confirm the service uses the settings in `render.yaml`.
3. Add `GEMINI_API_KEY` in the Render service's **Environment** settings if AI features are required.
4. Deploy and check the service logs and `/api/health` endpoint.

Never commit API keys, `.env` files, or other secrets to the repository.

## Troubleshooting

- **`npm ci` fails:** Confirm Node.js is at least `18.18.0`, then retry `npm ci`.
- **AI features do not respond:** Check that the backend is running and that `GEMINI_API_KEY` is configured in the backend environment. Review the server logs for the specific error.
- **PDF/OCR processing is slow:** Large PDFs and first-time OCR language-data downloads can take longer. Try a smaller PDF and ensure the browser has an active internet connection when language data must be downloaded.
- **Browser speech voices are missing:** Available text-to-speech voices depend on the browser and operating system.

## Project structure

```text
.
├── assets/       # Static assets and icons
├── backend/      # Express server, API routes, middleware, and services
├── css/          # Application styles
├── js/           # Frontend application modules
├── tests/        # Unit, integration, and end-to-end tests
├── index.html    # Vite application entry point
├── package.json  # Scripts and dependencies
└── render.yaml   # Render deployment configuration
```
