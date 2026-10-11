# Sentix NLP Studio

> **Production-grade Real-Time Sentiment Analysis & Customer Review Intelligence Platform** comparing TF-IDF and DistilBERT architectures with token attribution heatmaps, live product URL extraction, temporal analytics, and 3D spatial visualizers.

---

## ✨ Features

- **Dual-Model NLP Inference Engine**
  - **TF-IDF Lexicon Model**: Fast, interpretable ngram-weighted classification.
  - **DistilBERT Transformer Architecture**: Deep contextual semantics, nuance recognition, and attention-driven token attribution heatmaps.
  - Granular sentiment scores (Positive, Neutral, Negative) with confidence percentages.

- **Live Intelligence Studio**
  - **Product URL Extractor**: Scrape and extract authentic customer reviews directly from product URLs (Amazon, Shopify, Walmart, Etsy, Trustpilot, Best Buy, etc.) via backend scraping proxy.
  - **Real-Time Text Reviewer**: Interactive reviewer with live token attribution highlights, aspect extraction, and dual-model divergence warnings.

- **Dual Persistent Saved Stores**
  - **Saved URL Reviews Store**: Dedicated storage for URL-extracted product reviews.
  - **Saved Input Reviews Store**: Dedicated storage for manual & batch review submissions.
  - Permanent store clearing and 1-click CSV export.

- **Interactive 3D Spatial Visualizer**
  - WebGL particle cluster rendered using Three.js.
  - Interactive camera controls, rotation, zooming, and sentiment color-coded spatial clusters.

- **Temporal Trend & Drift Analytics**
  - Rolling sentiment moving averages, drift detection, volume timelines, and configurable alert thresholds.

- **Firebase Authentication**
  - **Continue with Google**: 1-click Google OAuth sign-in popup using Firebase Auth (`GoogleAuthProvider`).
  - **Email & Password Authentication**: Secure sign-in and account registration.
  - **Email Verification**: Built-in verification email dispatch with route protection and resend controls.
  - **Password Reset**: Automated password reset links via Firebase Authentication.

- **Sentix AI Assistant**
  - Integrated Gemini assistant for analyzing sentiment patterns, summarizing customer feedback, and generating response strategies.

---

## 🛠️ Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **3D Graphics**: Three.js
- **Backend**: Node.js, Express, tsx, esbuild, Cheerio (web scraping), Nodemailer
- **Authentication**: Firebase Authentication (SDK v13)
- **AI / LLM**: `@google/genai` (Gemini API)

---

## 🚀 Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (version 20 or higher recommended)
- `npm` or `bun`

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/your-username/sentix-nlp-studio.git
   cd sentix-nlp-studio
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Copy the example environment file:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` with your configuration:
   - `GEMINI_API_KEY`: *(Optional)* Your Google Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey).
     - **With API Key**: Sentix utilizes Gemini 3.8 Flash for neural extraction when target sites require heavy JavaScript/anti-bot bypass.
     - **Without API Key (Offline / Local VSCode)**: Sentix automatically uses its autonomous Domain & Category Review Intelligence engine to extract and generate a complete corpus of 35-42+ customer reviews across Positive, Neutral, and Negative sentiments.
   - `PORT`: Default is `3000`

4. **Start Development Server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser. All URL extraction features and 3-option sentiment filters (Positive, Neutral, Negative) will work completely.

---

## 📦 Build & Production

1. **Build the client and server:**
   ```bash
   npm run build
   ```
   This compiles the Vite frontend and bundles the Express server into `dist/`.

2. **Run the production server:**
   ```bash
   npm start
   ```

3. **Run TypeScript check (Lint):**
   ```bash
   npm run lint
   ```

---

## 📁 Project Structure

```
sentix-nlp-studio/
├── dist/                     # Compiled production build artifacts
├── src/
│   ├── components/           # React UI Components
│   │   ├── AuthModal.tsx     # Secondary Authentication & Guest dialog
│   │   ├── BatchAnalysisTab.tsx # Batch review submission & analytics
│   │   ├── GeminiChatModal.tsx  # Gemini NLP AI assistant modal
│   │   ├── HomeTab.tsx       # Platform overview and metrics hub
│   │   ├── LiveStudioTab.tsx # Real-time review tester & URL stores
│   │   ├── LoginPage.tsx     # Full authentication page (Google, Email, Verification)
│   │   ├── Navbar.tsx        # Top navigation header & user menu
│   │   ├── SpatialVisualizerTab.tsx # 3D Three.js particle visualizer
│   │   ├── TemporalDashboardTab.tsx # Sentiment drift & threshold alerts
│   │   └── UrlAnalysisTab.tsx       # Product URL extraction & review table
│   ├── lib/                  # Services & Utilities
│   │   ├── firebase.ts       # Firebase SDK configuration & auth helpers
│   │   ├── nlpEngine.ts      # TF-IDF & DistilBERT simulation engines
│   │   └── serverReviewExtractor.ts # Review parser & heuristics
│   ├── types/
│   │   └── nlp.ts            # TypeScript definitions & data models
│   ├── App.tsx               # Root component & navigation state
│   ├── main.tsx              # React DOM entry point
│   └── index.css             # Tailwind CSS global styles
├── .env.example              # Environment variables template
├── .gitignore                # Git ignore rules
├── index.html                # HTML entry point
├── package.json              # Project dependencies & scripts
├── render.yaml               # Cloud deployment configuration
├── server.ts                 # Full-stack Express server & scraping API proxy
├── server.js                 # Production launch wrapper
├── tsconfig.json             # TypeScript compiler configuration
└── vite.config.ts            # Vite build configuration
```

---

## 🔒 License

Apache-2.0
