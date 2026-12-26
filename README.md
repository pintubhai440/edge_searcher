# J.A.R.V.I.S. Edge Assistant

> **Voice-interactive Chrome Command HUD + Local Windows Microsoft Edge Multi-Profile Automation Bridge powered by Google Gemini AI (`@google/genai`).**

J.A.R.V.I.S. Edge Assistant connects a sleek browser-based **Command HUD** (running in Google Chrome on `http://localhost:3000`) to a lightweight **Windows Local Edge Bridge** (`http://127.0.0.1:8765`). Together, they switch cleanly across your signed-in Microsoft Edge profiles (`Default`, `Profile 1`, `Profile 2`, ...), generate fresh non-repeating searches via Gemini, verify Microsoft Rewards coins and search meters, pause automatically when user confirmation is needed (login, captcha, locked Edge, or slow internet), and monitor Gemini API authenticity & quota in real time.

---

## Table of Contents

1. [How It Works (Architecture & Flow)](#1-how-it-works-architecture--flow)
2. [Core Capabilities](#2-core-capabilities)
3. [Prerequisites (Windows Laptop)](#3-prerequisites-windows-laptop)
4. [Gemini API Key Format & Setup (Complete Guide)](#4-gemini-api-key-format--setup-complete-guide)
5. [Step-by-Step Installation & Launch](#5-step-by-step-installation--launch)
6. [How to Use the Chrome HUD Step by Step](#6-how-to-use-the-chrome-hud-step-by-step)
7. [Automatic 3-Tier Model Fallback & Without-Key Behavior](#7-automatic-3-tier-model-fallback--without-key-behavior)
8. [Project Structure](#8-project-structure)
9. [Troubleshooting & FAQ](#9-troubleshooting--faq)

---

## 1. How It Works (Architecture & Flow)

Because web browsers cannot directly control desktop applications or switch Windows Edge profiles for security reasons, the project runs **two synchronized local layers** from a single command (`start_web.bat`):

```text
+-----------------------------------------------------------------------+
|                      Chrome Browser (Web HUD)                         |
|                  http://localhost:3000  (React + Vite)                |
|  - Arc Reactor Core & Voice Link (Web Speech API: Hindi/Hinglish/EN)  |
|  - Profile Matrix, Search Queue, AI Vision Inspector, API Telemetry   |
+-------------------+----------------------------------+----------------+
                    |                                  |
      HTTP REST     |                                  | Local Bridge HTTP
     /api/jarvis/*  |                                  | 127.0.0.1:8765
                    v                                  v
+-----------------------------------+   +-------------------------------+
|  Express Backend (server.ts)      |   | Windows Edge Agent (Python)   |
|  - Serves HUD on Port 3000        |   | .jarvis_local_agent/          |
|  - Calls Google Gemini API safely |   | - Reads Edge "Local State"    |
|  - Tracks real-time API telemetry |   | - Switches Edge profiles via  |
|  - Auto-spawns Python Bridge      |   |   msedge.exe --profile-dir    |
|  - Auto-opens Chrome HUD          |   | - UI Automation (comtypes)    |
+-------------------+---------------+   | - Bing search box + Rewards   |
                    |                   | - Slow internet & doubt guard |
                    v                   +---------------+---------------+
+-----------------------------------+                   |
| Google Gemini API (@google/genai) |                   v
| - Query generation (JSON schema)  |   +-------------------------------+
| - Voice/chat intent reasoning     |   | Signed-In Microsoft Edge      |
| - Multimodal Vision Eyes & Audit  |   | Profiles (Default, Profile 1+)|
+-----------------------------------+   +-------------------------------+
```

### End-to-End Execution Lifecycle

1. **One-Click Boot (`start_web.bat`)**: Starts the Express + Vite server on port `3000`, spawns the Windows Python Edge Bridge on `127.0.0.1:8765`, and automatically opens Chrome to `http://localhost:3000`.
2. **Profile Discovery**: The Python agent inspects `%LOCALAPPDATA%\Microsoft\Edge\User Data\Local State` to list all real Microsoft Edge profiles on your laptop (without touching passwords or uploading profile data anywhere).
3. **Unique Query Planning**: Gemini generates 100% unique, human-like search phrases per profile while excluding previously run queries stored in your browser history.
4. **Sequential Edge Automation**: For each enabled profile, the agent launches `msedge.exe --profile-directory="<dir>"`, checks page load health (detecting slow internet/network errors cleanly), locates the classic Bing search box (`#sb_form_q`) via Windows UI Automation + Vision Eyes fallback, types queries with natural irregular pacing (default `6–11s` to clear Microsoft Rewards' 5-second cooldown), and captures proof screenshots.
5. **Doubt & Pause Protection**: If Edge hits a sign-in prompt, captcha, locked profile, or slow/offline internet, J.A.R.V.I.S. pauses safely, announces the issue in Hindi/English voice, and shows a decision card in the HUD (`Retry`, `Continue`, `Skip Profile`, or `Abort`). Progress checkpoints are saved automatically so you can **Pause / Resume** anytime.
6. **AI Vision Inspection & Auto-Fix**: After completion (or anytime via **AI Audit** / **Live Eye Check**), Gemini inspects screenshots and telemetry per profile and provides one-click fixes (**Apply Safe Pacing**, **Sync Laptop Profiles**, **Generate Fresh Queries**, **Enable Rewards Check**, or **Apply All Fixes**).

---

## 2. Core Capabilities

- **All-In-One Windows Launcher (`start_web.bat`)**: Installs Node + Python dependencies on first run and starts both Web HUD and Edge Bridge inside a single terminal window.
- **Voice-First J.A.R.V.I.S. Command Link**: Speaks and listens in **Hindi (`hi-IN`)**, **Hinglish (`en-IN`)**, or **British English (`en-GB`)**, with a single-speaker toggle (`Web HUD` vs `Terminal`) so two voices never overlap.
- **Live Gemini API Authenticity & Real-Time Quota Console**: Tests your configured `GEMINI_API_KEY` directly against Google's servers, announces in voice whether the key is real/working/placeholder/invalid/rate-limited, and shows live request counts, **429 rate-limit hits**, model cooldown timers, recent request logs, and a **Midnight Pacific Time (PT)** quota reset countdown.
- **Slow Internet & Spinner Guard**: Detects stalled Edge loading spinners or browser network errors, retries reload once cleanly, and pauses to inform you (*"Aapka internet slow hai"*) instead of wasting searches blindly.
- **Pause / Resume Checkpoints**: Saves exact profile and search index progress so interrupted runs resume cleanly from where they stopped.

---

## 3. Prerequisites (Windows Laptop)

Install these before running on Windows 10 or Windows 11:

| Requirement | Minimum Version | Download & Notes |
| --- | --- | --- |
| **Node.js (includes npm)** | `18.x LTS` or `20.x+` | [nodejs.org](https://nodejs.org/) — restart terminal after installing |
| **Python** | `3.10+` | [python.org/downloads](https://www.python.org/downloads/) — **MUST check "Add Python to PATH"** during setup |
| **Google Chrome** | Latest | Used to open and display the J.A.R.V.I.S. Web HUD |
| **Microsoft Edge** | Latest | Signed into your Microsoft / Bing profiles |
| **Gemini API Key** | Free or Paid tier | Created in [Google AI Studio](https://aistudio.google.com/apikey) |

Verify Node and Python in Command Prompt (`cmd`):

```bat
node -v
npm -v
python --version
```

---

## 4. Gemini API Key Format & Setup (Complete Guide)

### Step 1: Create Your Real Gemini API Key

1. Open **[Google AI Studio — API Keys](https://aistudio.google.com/apikey)** and sign in with your Google account.
2. Click **Create API key**.
3. Choose an existing Google Cloud project (or create a new project) and copy the generated key immediately.

### Step 2: Understand the Valid Gemini API Key Format

Every real personal Google AI Studio Gemini API key follows this exact format:

- **Prefix**: Always starts with **`AIza`** (4 characters).
- **Total Length**: Typically **39 characters** (sometimes 35–45 characters).
- **Allowed Characters**: Letters (`A–Z`, `a–z`), digits (`0–9`), underscore (`_`), and hyphen (`-`). No spaces!
- **Validation Pattern**: `^AIza[0-9A-Za-z_-]{30,}$`

#### Examples (Fake Illustrations for Format Reference Only)

```env
# VALID FORMAT (Real Google AI Studio key structure)
GEMINI_API_KEY="AIzaSyB9xK4mN2pQ7vR1tL8wZ3cF6hJ0dE5aU8g"

# INVALID / DUMMY EXAMPLES (Will NOT work)
GEMINI_API_KEY="MY_GEMINI_API_KEY"        # Placeholder string left unchanged
GEMINI_API_KEY="AIzaSyB9x..."             # Truncated / incomplete copy
GEMINI_API_KEY="AIza SyB9x..."            # Contains spaces
GEMINI_API_KEY="sk-proj-xxxxxxxxxxxx"     # Wrong provider format (OpenAI, not Google)
```

> **Security Rule**:
> - Store your key **only** inside your local `.env` file (which `.gitignore` already ignores).
> - **Never** hardcode your API key in `.ts`, `.tsx`, or `.py` files, and **never** commit `.env` to GitHub.
> - The Web HUD never asks you to type an API key into a webpage form and never exposes your full key to the browser—only a masked preview like `AIza••••••••U8g` is shown.

### Step 3: Put Your Key in `.env`

In the root folder of this project (same folder as `package.json` and `start_web.bat`), create or edit `.env`:

```env
GEMINI_API_KEY="AIzaYourRealGoogleAIStudioKeyHere"
APP_URL="http://localhost:3000"
```

### Step 4: Live Authenticity & Quota Check Inside HUD

Once the app is running:

1. Click **Verify API Key** in the top workspace toolbar (or go to **AI Inspector → Verify Live API & Speak**).
2. The server runs a lightweight live handshake against Google Gemini:
   - **`Verified Live & Authentic`**: Key is genuine and responding; displays round-trip latency (`ms`), active model, and speaks confirmation aloud.
   - **`Dummy Placeholder Detected`**: `.env` still has `MY_GEMINI_API_KEY` or sample text.
   - **`Fake / Rejected Key` (`400` / `403`)**: Google rejected the key because it is invalid, expired, revoked, or malformed.
   - **`Authentic · Rate Limited (429)`**: Key is real, but current RPM/RPD quota is exhausted; shows live **Cooldown countdown** and **Midnight Pacific Time (PT)** daily reset countdown.

---

## 5. Step-by-Step Installation & Launch

### Option A: One-Click All-In-One Launch (Recommended for Windows)

1. **Download or Clone the Repository**:
   ```bat
   git clone <your-github-repo-url>
   cd <repo-folder-name>
   ```
   *(Or click **Code → Download ZIP** on GitHub and extract it to a clean folder such as `C:\Users\<YourName>\Downloads\jarvis-edge-assistant`.)*

2. **Configure `.env`**:
   - Copy `.env.example` to `.env` (or double-click `start_web.bat` once—it creates `.env` automatically if missing).
   - Open `.env` in Notepad and replace `"MY_GEMINI_API_KEY"` with your real `AIza...` key, then save (`Ctrl+S`).

3. **Run the All-In-One Launcher**:
   - Double-click **`start_web.bat`**.
   - On the **first run**, `start_web.bat` automatically:
     1. Installs Node.js dependencies (`npm install`, retrying with `--legacy-peer-deps` automatically if peer dependency resolution needs it).
     2. Creates a private Python virtual environment (`.jarvis_venv`) and installs `pyttsx3` + `comtypes`.
     3. Starts the Web HUD server (`http://localhost:3000`) and integrated Windows Edge Bridge (`http://127.0.0.1:8765`).
     4. Launches Google Chrome pointing to `http://localhost:3000`.
   - On every **next run**, dependencies are skipped and Chrome opens in seconds.
   - Closing the launcher terminal window cleanly stops both the server and the Python Edge bridge.

### Option B: Manual Terminal Setup (Developers)

```bat
:: 1. Install Node packages
npm install

:: 2. Create .env from template and add your real GEMINI_API_KEY
copy .env.example .env

:: 3. Start Express + Vite dev server (and Windows Edge Bridge on win32)
npm run dev
```

Useful developer checks:

```bat
npm run lint     :: Run TypeScript typecheck (tsc --noEmit)
npm run build    :: Build production frontend bundle into dist/
npm run start    :: Serve production app via node server.ts
```

---

## 6. How to Use the Chrome HUD Step by Step

1. **Check API & Bridge Status**:
   - Open `http://localhost:3000` in Chrome.
   - Click **Verify API Key** so J.A.R.V.I.S. confirms your Gemini key is live and speaks the verdict.
   - Verify the header subtitle shows **Laptop Bridge Connected** (if offline, click **Connect Bridge** or inspect `Local Setup`).
2. **Sync Your Laptop Edge Profiles (`Profiles` Tab)**:
   - Click **Sync Laptop IDs** to auto-map your real Microsoft Edge profiles (`Default`, `Profile 1`, etc.).
   - Toggle which profiles to run, adjust `Searches` per profile (`1–30`), or click **Add Profile Slot** for additional profiles.
3. **Prepare Fresh Searches (`Search Queue` Tab)**:
   - Select a topic focus (or keep *Mixed Everyday Curiosity*).
   - Click **Generate Meaningful Searches** so Gemini generates duplicate-free human queries for each active slot.
4. **Confirm Rewards-Safe Settings (`Local Setup` Tab)**:
   - Keep **Min/Max Delay** at **`6–11s`** (Microsoft Rewards enforces ~5s cooldown between credited searches).
   - Keep **Verify Rewards coins & search meter** enabled.
   - Pick your preferred J.A.R.V.I.S. voice (`Hindi Voice`, `Hinglish`, or `English`) and single-speaker source (`Web HUD` or `Terminal`).
5. **Run & Control (`Command` Tab)**:
   - Click **Start Profiles** (top-right or under *Mission Controls*).
   - Watch live progress across each profile slot on the sequence rail.
   - Use **Pause** / **Resume** / **Stop** anytime, or resolve any Doubt card (e.g., slow internet or sign-in prompt) by voice or button click.
6. **Audit Results & Auto-Fix (`AI Inspector` Tab)**:
   - Click **Live Eye Check** to capture and analyze the active Edge window immediately.
   - Click **Run AI Inspection** for a full per-ID visual + Rewards meter report.
   - If findings include quick fixes (**Apply Safe Pacing**, **Sync Laptop Profiles**, **Generate Fresh Queries**, **Enable Rewards Check**), click them individually or use **Apply All Fixes Automatically**.

---

## 7. Automatic 3-Tier Model Fallback & Without-Key Behavior

J.A.R.V.I.S. routes Gemini requests through a resilience pipeline with persistent `.jarvis_api_telemetry.json` tracking:

1. **`gemini-4-hydrogen`** *(Primary · Balanced Reasoning)*
2. **`gemini-3.5-flash-lite`** *(Secondary · High-Throughput Fallback)*
3. **`gemini-helium`** *(Reserve · Economy Fallback)*

- If any tier returns **`429 RESOURCE_EXHAUSTED`**, the server records the exact retry cooldown window, shifts immediately to the next ready tier, and displays live cooldown countdowns in **AI Inspector**.
- Daily free-tier quotas on Google AI Studio reset at **00:00 Pacific Time (`America/Los_Angeles`)**—tracked via the live **Daily Reset (Midnight PT)** timer.
- **Note on Offline / Missing API Key**: Basic Edge switching and built-in fallback query pools can still run locally via the Python bridge, and the browser's built-in Speech Synthesis can still speak static prompts—however, **custom query generation, intelligent voice conversation, live Edge screen reading (Vision Eyes), and AI Mission Audit require a valid live `GEMINI_API_KEY`**.

---

## 8. Project Structure

```text
.
├── .env.example                 # Template for GEMINI_API_KEY and APP_URL
├── .gitignore                   # Excludes .env*, node_modules, .jarvis_venv, telemetry JSON
├── start_web.bat                # 1-click Windows launcher (HUD + Edge Bridge + Chrome)
├── package.json                 # Node scripts & dependencies
├── server.ts                    # Express + Vite server, API routes, Win32 bridge spawner
├── server/
│   ├── gemini.ts                # @google/genai Interactions client, fallback & live telemetry
│   ├── windowsAgentBuilder.ts   # Generates Python UIA Edge bridge, .bat, and README bundle
│   └── zipBuilder.ts            # Pure Node ZIP packager for standalone agent download
├── index.html                   # Chrome HUD HTML shell & Google Fonts (Outfit, Jakarta, Mono)
└── src/
    ├── App.tsx                  # Main J.A.R.V.I.S. Command HUD & orchestration logic
    ├── index.css                # Tailwind v4 theme, glass surfaces & GPU animations
    ├── types/jarvis.ts          # Shared TypeScript models for profiles, bridge & telemetry
    ├── utils/speech.ts          # Web Speech API synthesis & voice recognition helpers
    └── components/
        ├── ArcReactorCore.tsx   # Kinetic SVG Arc Reactor & acoustic spectrum readout
        ├── ApiTelemetryPanel.tsx# Live API authenticity, 429 hits & PT reset console
        ├── DoubtPromptCard.tsx  # Interactive clarification & slow-internet pause card
        ├── InspectorPanel.tsx   # Vision Eyes, proof frames, per-ID table & 1-click fixes
        ├── LocalSetupPanel.tsx  # Bridge setup, pacing controls & source code viewer
        ├── ProfileMatrix.tsx    # Multi-profile Edge directory & search target editor
        ├── ProfileSequenceRail.tsx # Real-time execution progress rail across slots
        └── SearchQueuePanel.tsx # Topic presets & per-profile non-repeating query queue
```

---

## 9. Troubleshooting & FAQ

- **`'tsx' is not recognized` on Windows**: Delete `node_modules` if incomplete and re-run `start_web.bat` (or run `npm install --legacy-peer-deps`). Ensure you do not rename files while `npm install` is running.
- **`Python is not installed or not in PATH`**: Reinstall Python 3.10+ from python.org and check **"Add Python to PATH"** on the first installer screen.
- **`GEMINI_API_KEY is still a placeholder string`**: Open `.env` in the project root and replace `MY_GEMINI_API_KEY` with your real `AIza...` key from Google AI Studio, then restart `start_web.bat`.
- **Port `3000` already in use**: Close any previous `start_web.bat` or Node terminal window listening on port `3000` and launch again.
- **Frequent `429` Rate-Limit errors**: Free-tier Gemini keys have per-minute (RPM) and per-day (RPD) caps. Open **AI Inspector** to watch the live cooldown timer and Midnight PT reset countdown, or wait a minute between heavy Vision/Audit checks.
- **Edge profile fails to open or searches stall**: Make sure that Microsoft Edge profile is signed in, close hung Edge windows if requested by the Doubt card, and check your internet speed when J.A.R.V.I.S. pauses for slow loading.
