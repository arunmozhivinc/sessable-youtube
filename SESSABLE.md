# Sessable — AI Video Clipper & Short-Form Studio

**Sessable** is an AI-powered short-form video creation platform inspired by Ssemble and Opus Clip. It automatically cuts long videos (podcasts, webinars, interviews, YouTube videos, gaming streams) into viral 9:16 Shorts, TikToks, and Instagram Reels with intelligent face-tracking, animated subtitles, and hook overlays.

---

## 🚀 Key Features

* **AI Moment Detection**: Uses Google Gemini 3.1 Flash-Lite (or local LLMs like Ollama/vLLM) to identify the 3–15 most engaging, viral moments.
* **Auto 9:16 Smart Reframing**:
  * **TRACK Mode**: Real-time face tracking via MediaPipe FaceMesh & YOLOv8 with smooth camera pans.
  * **SPLIT Mode**: Automatically stacks two speakers vertically with captions placed on the dividing seam.
  * **SCREENCAST Mode**: Positions screen recordings over a floating presenter inset.
* **Aspect Ratio Flexibility**: Render in **9:16 (Vertical)**, **1:1 (Square)**, or **16:9 (Landscape)**.
* **Animated Karaoke Subtitles**: Frame-accurate word-level timestamps powered by `faster-whisper`, rendered with customizable font styles, color pop, glow, and bounding boxes.
* **Visual Hook Overlays**: AI-generated attention-grabbing text pill overlays placed during the opening seconds of each clip.
* **Interactive Clip Studio**: Full trimming timeline with word-snapped cut markers, multi-clip re-rendering, and instant browser preview.
* **100% Permissible SaaS Architecture (`sessable_saas/`)**:
  * MIT-clean user management (Email/Password registration, JWT tokens).
  * Project & Clip organization library.
  * Quota & minute balance metering.
  * Stripe subscription checkout & webhook integration.

---

## 🛠️ Quick Start

### 1. Prerequisites
* **Docker Desktop** (with WSL 2 enabled on Windows).
* **Google Gemini API Key** ([Get your free key at AI Studio](https://aistudio.google.com/app/apikey)).

### 2. Configure Environment (`.env`)
The `.env` file is already prepared in the project root:
```ini
# Core AI Provider
GEMINI_API_KEY=your_gemini_api_key_here

# CPU-Optimized Pipeline (Default)
WHISPER_MODEL=small
WHISPER_DEVICE=cpu
WHISPER_COMPUTE=int8
FFMPEG_ENCODER=x264
TRANSCRIBE_BACKEND=whisper

# Optional: Enable Sessable SaaS Mode (User Accounts & Stripe Billing)
SESSABLE_SAAS_ENABLED=0
```

> **For NVIDIA GPU Acceleration:**
> If running on an NVIDIA GPU machine, set:
> ```ini
> WHISPER_MODEL=large-v3-turbo
> WHISPER_DEVICE=cuda
> WHISPER_COMPUTE=float16
> FFMPEG_ENCODER=auto
> ```

### 3. Launch with Docker Compose
```powershell
docker compose up --build
```

### 4. Access the Platform
* **Dashboard & Studio**: [http://localhost:5175](http://localhost:5175)
* **Backend API Documentation**: [http://localhost:8000/docs](http://localhost:8000/docs)
* **Remotion Render Engine**: [http://localhost:3100](http://localhost:3100)

---

## 📦 Directory Structure

```
sessable/
├── app.py                     # FastAPI core backend & job dispatcher
├── main.py                    # Extractive video pipeline & child worker
├── clip_selection.py          # AI moment detection & scoring
├── reframe_v2.py              # MediaPipe/YOLO face-tracking & FFmpeg sendcmd reframing
├── subtitles.py               # faster-whisper ASR & ASS subtitle generator
├── hooks.py                   # High-impact hook banner generator
├── sessable_saas/             # MIT-Clean SaaS Engine (Auth, Projects, Billing)
│   ├── config.py              # SaaS settings & environment toggles
│   ├── database.py            # SQLite / PostgreSQL async engine
│   ├── models.py              # User, Project, Clip, and ApiKey models
│   ├── auth.py                # PBKDF2 password hashing & JWT token handling
│   ├── billing.py             # Stripe Checkout & quota tracking
│   └── routes.py              # FastAPI SaaS endpoints (/api/auth, /api/me, /api/billing)
├── dashboard/                 # React 18 + Vite frontend studio
│   ├── src/App.jsx            # Studio workbench & tab navigation
│   ├── src/tokens.css         # Ssemble-inspired electric violet theme
│   └── src/components/        # ClipEditor, MediaInput, SubtitleModal, ResultCard
└── render-service/            # Remotion server for browser previews
```

---

## ⚖️ Commercial SaaS & Licensing
* **Core Application**: Licensed under the **MIT License**.
* **Sessable SaaS (`sessable_saas/`)**: Custom, clean MIT-permissible implementation. Completely bypasses the third-party proprietary `cloud/` folder so you have 100% legal rights to host and commercialize your platform.

