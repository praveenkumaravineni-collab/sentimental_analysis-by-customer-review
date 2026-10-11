import {
  ArrowRight,
  BarChart3,
  Bot,
  CheckCircle2,
  ChevronRight,
  Cpu,
  Globe,
  Layers,
  Link as LinkIcon,
  MessageSquare,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
  Zap,
} from 'lucide-react';
import React from 'react';
import { AppUser } from '../lib/firebase.ts';

interface HomeTabProps {
  onNavigate: (tab: string) => void;
  currentUser: AppUser | null;
  onOpenAuth: () => void;
  totalReviewsCount?: number;
}

export const HomeTab: React.FC<HomeTabProps> = ({
  onNavigate,
  currentUser,
  onOpenAuth,
  totalReviewsCount = 0,
}) => {
  const steps = [
    {
      num: '01',
      title: 'Enter Product URL',
      desc: 'Provide a supported product or review page.',
      icon: LinkIcon,
    },
    {
      num: '02',
      title: 'Extract Reviews',
      desc: 'Retrieve publicly accessible customer feedback.',
      icon: Globe,
    },
    {
      num: '03',
      title: 'Predict Sentiment',
      desc: 'Analyze each review individually.',
      icon: Cpu,
    },
    {
      num: '04',
      title: 'Discover Insights',
      desc: 'View sentiment distribution and customer opinions.',
      icon: BarChart3,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-16 text-slate-100 font-sans">
      {/* ========================================================================= */}
      {/* 1. HERO SECTION                                                           */}
      {/* ========================================================================= */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-gradient-to-b from-slate-900/95 via-slate-900/60 to-slate-950 p-6 sm:p-10 lg:p-14 shadow-2xl">
        {/* Subtle Background Glow Ambience */}
        <div className="pointer-events-none absolute -top-24 -left-24 h-96 w-96 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="pointer-events-none absolute top-1/2 -right-24 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Hero Content (7 Columns) */}
          <div className="lg:col-span-7 space-y-6">
            {/* Small Label */}
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="tracking-wider uppercase font-mono text-[11px]">
                AI-POWERED CUSTOMER INTELLIGENCE
              </span>
            </div>

            {/* Main Heading */}
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-50 leading-[1.15] text-balance">
              Understand Every Customer.{' '}
              <span className="bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 bg-clip-text text-transparent">
                Transform Every Review.
              </span>
            </h1>

            {/* Description */}
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Turn real customer feedback into meaningful insights with URL-based review extraction, individual sentiment prediction, aspect-level analysis, and AI-powered summaries.
            </p>

            {/* Two Action Buttons */}
            <div className="pt-2 flex flex-wrap items-center gap-3.5">
              <button
                onClick={() => onNavigate('live')}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 px-6 py-3 text-xs sm:text-sm font-bold text-slate-950 transition-all shadow-lg shadow-emerald-500/25 cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                <span>Analyze Customer Reviews</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                onClick={() => onNavigate('live')}
                className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 hover:bg-slate-750 hover:border-slate-600 px-5 py-3 text-xs sm:text-sm font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                <Zap className="h-4 w-4 text-emerald-400" />
                <span>Explore Live Studio</span>
              </button>
            </div>

            {/* Platform Highlights */}
            <div className="pt-4 flex flex-wrap items-center gap-4 text-xs text-slate-400 border-t border-slate-800/60">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>Real URL Review Extraction</span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>DistilBERT & TF-IDF Dual Inference</span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>Zero Fabricated Metrics</span>
              </div>
            </div>
          </div>

          {/* Right Hero Dashboard Illustration (5 Columns) */}
          <div className="lg:col-span-5">
            <div className="relative rounded-2xl border border-slate-800 bg-slate-950/80 p-5 shadow-2xl backdrop-blur-xl space-y-4">
              {/* Header Badge & Mock Status */}
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <div className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-xs font-bold text-slate-200">
                    Sentiment Intelligence Feed
                  </span>
                </div>
                <span className="rounded bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 text-[10px] font-mono text-indigo-300">
                  Dual-Model V4.2
                </span>
              </div>

              {/* Illustrative Sentiment Distribution Bar */}
              <div className="space-y-2 rounded-xl border border-slate-800/70 bg-slate-900/60 p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Sentiment Distribution (Sample)</span>
                  <span className="font-mono text-emerald-400 font-semibold">+0.68 Net Score</span>
                </div>
                {/* 3-Color Ratio Bar */}
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800 flex">
                  <div className="h-full bg-emerald-400 w-[74%]" title="Positive: 74%" />
                  <div className="h-full bg-slate-400 w-[16%]" title="Neutral: 16%" />
                  <div className="h-full bg-rose-400 w-[10%]" title="Negative: 10%" />
                </div>
                {/* Metric Badges */}
                <div className="flex items-center justify-between text-[10px] font-mono pt-1">
                  <span className="text-emerald-400 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    74% Positive
                  </span>
                  <span className="text-slate-400 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                    16% Neutral
                  </span>
                  <span className="text-rose-400 flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                    10% Negative
                  </span>
                </div>
              </div>

              {/* Illustrative Review Snippet 1 (Positive) */}
              <div className="rounded-xl border border-slate-800/70 bg-slate-900/40 p-3 space-y-1.5 transition-all hover:border-emerald-500/40">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className="flex text-amber-400">
                      {[...Array(5)].map((_, i) => (
                        <Star key={i} className="h-3 w-3 fill-amber-400" />
                      ))}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-300">
                      Verified Buyer
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                    <ThumbsUp className="h-2.5 w-2.5" />
                    Positive (98%)
                  </span>
                </div>
                <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">
                  "The active noise cancellation is stunning on flights, and battery life exceeded 30 hours without recharging."
                </p>
                <div className="flex items-center gap-2 pt-1 text-[10px] text-slate-500 font-mono">
                  <span>Aspect: Audio Quality (+0.95)</span>
                  <span>·</span>
                  <span>Battery (+0.92)</span>
                </div>
              </div>

              {/* Illustrative Review Snippet 2 (Contrastive / Nuance) */}
              <div className="rounded-xl border border-slate-800/70 bg-slate-900/40 p-3 space-y-1.5 transition-all hover:border-cyan-500/40">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className="flex text-amber-400">
                      {[...Array(3)].map((_, i) => (
                        <Star key={i} className="h-3 w-3 fill-amber-400" />
                      ))}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-300">
                      Tech Reviewer
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-cyan-500/10 border border-cyan-500/30 px-2 py-0.5 text-[10px] font-semibold text-cyan-400">
                    Contrastive Clause
                  </span>
                </div>
                <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">
                  "The display clarity is gorgeous, but the companion desktop app constantly logs out."
                </p>
                <div className="flex items-center gap-2 pt-1 text-[10px] text-slate-500 font-mono">
                  <span>Display: +0.96</span>
                  <span>·</span>
                  <span>Software: -0.65</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 2. FEATURE CARDS                                                          */}
      {/* ========================================================================= */}
      <section className="space-y-6">
        <div className="text-center max-w-2xl mx-auto space-y-2">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100">
            Everything You Need to Understand Customer Feedback
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
            Engineered NLP tools to extract, classify, and discover granular consumer insights from authentic buyer opinions.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {/* Card 1: URL Review Analyzer */}
          <div className="group rounded-2xl border border-slate-800 bg-slate-900/50 p-6 hover:border-emerald-500/50 hover:bg-slate-900/80 transition-all flex flex-col justify-between space-y-5 shadow-lg">
            <div className="space-y-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 group-hover:scale-105 transition-transform">
                <Globe className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-slate-100 group-hover:text-emerald-400 transition-colors">
                URL Review Analyzer
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Extract publicly accessible customer reviews from supported product URLs and predict sentiment for each review.
              </p>
            </div>

            <button
              onClick={() => onNavigate('live')}
              className="w-full flex items-center justify-between rounded-xl border border-slate-700/80 bg-slate-800/60 px-4 py-2.5 text-xs font-semibold text-slate-200 group-hover:bg-emerald-500 group-hover:text-slate-950 group-hover:border-emerald-400 transition-all cursor-pointer"
            >
              <span>Analyze Product URL</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          {/* Card 2: Sentiment Intelligence */}
          <div className="group rounded-2xl border border-slate-800 bg-slate-900/50 p-6 hover:border-indigo-500/50 hover:bg-slate-900/80 transition-all flex flex-col justify-between space-y-5 shadow-lg">
            <div className="space-y-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 group-hover:scale-105 transition-transform">
                <Sparkles className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-slate-100 group-hover:text-indigo-400 transition-colors">
                Sentiment Intelligence
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Classify customer reviews as Positive, Neutral, or Negative with model-generated scores where supported.
              </p>
            </div>

            <button
              onClick={() => onNavigate('live')}
              className="w-full flex items-center justify-between rounded-xl border border-slate-700/80 bg-slate-800/60 px-4 py-2.5 text-xs font-semibold text-slate-200 group-hover:bg-indigo-600 group-hover:text-white group-hover:border-indigo-500 transition-all cursor-pointer"
            >
              <span>Test Sentiment Live</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          {/* Card 3: Aspect-Based Analysis */}
          <div className="group rounded-2xl border border-slate-800 bg-slate-900/50 p-6 hover:border-amber-500/50 hover:bg-slate-900/80 transition-all flex flex-col justify-between space-y-5 shadow-lg">
            <div className="space-y-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 group-hover:scale-105 transition-transform">
                <Layers className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-slate-100 group-hover:text-amber-400 transition-colors">
                Aspect-Based Analysis
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Discover what customers think about quality, price, battery, performance, delivery, and other product aspects.
              </p>
            </div>

            <button
              onClick={() => onNavigate('temporal')}
              className="w-full flex items-center justify-between rounded-xl border border-slate-700/80 bg-slate-800/60 px-4 py-2.5 text-xs font-semibold text-slate-200 group-hover:bg-amber-500 group-hover:text-slate-950 group-hover:border-amber-400 transition-all cursor-pointer"
            >
              <span>Explore Aspects</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>

          {/* Card 4: Customer Insights */}
          <div className="group rounded-2xl border border-slate-800 bg-slate-900/50 p-6 hover:border-cyan-500/50 hover:bg-slate-900/80 transition-all flex flex-col justify-between space-y-5 shadow-lg">
            <div className="space-y-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 group-hover:scale-105 transition-transform">
                <TrendingUp className="h-5 w-5" />
              </div>
              <h3 className="text-base font-bold text-slate-100 group-hover:text-cyan-400 transition-colors">
                Customer Insights
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Summarize positive feedback, identify common complaints, and understand overall customer opinion.
              </p>
            </div>

            <button
              onClick={() => onNavigate('temporal')}
              className="w-full flex items-center justify-between rounded-xl border border-slate-700/80 bg-slate-800/60 px-4 py-2.5 text-xs font-semibold text-slate-200 group-hover:bg-cyan-500 group-hover:text-slate-950 group-hover:border-cyan-400 transition-all cursor-pointer"
            >
              <span>View Trend Insights</span>
              <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
            </button>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. HOW IT WORKS                                                           */}
      {/* ========================================================================= */}
      <section className="space-y-8 rounded-3xl border border-slate-800 bg-slate-900/40 p-8 sm:p-12">
        <div className="text-center max-w-xl mx-auto space-y-2">
          <div className="text-xs font-mono font-semibold uppercase text-emerald-400 tracking-wider">
            WORKFLOW OVERVIEW
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100">
            How It Works
          </h2>
          <p className="text-xs sm:text-sm text-slate-400">
            Four simple steps to transform raw customer reviews into actionable intelligence
          </p>
        </div>

        {/* 4 Steps with Connecting Progression Line */}
        <div className="relative">
          {/* Horizontal connecting line for desktop */}
          <div className="hidden lg:block absolute top-1/2 left-12 right-12 h-0.5 -translate-y-5 bg-gradient-to-r from-emerald-500/30 via-indigo-500/30 to-cyan-500/30 z-0" />

          <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {steps.map((step, idx) => {
              const StepIcon = step.icon;
              return (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-800 bg-slate-950/80 p-6 space-y-4 hover:border-slate-700 transition-all shadow-md relative"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-bold">
                      <StepIcon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-xs font-bold text-slate-500">
                      STEP {step.num}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="text-sm font-bold text-slate-100">
                      {step.title}
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 4. LIVE STUDIO CALL-TO-ACTION                                             */}
      {/* ========================================================================= */}
      <section className="relative overflow-hidden rounded-3xl border border-emerald-500/30 bg-gradient-to-r from-slate-900 via-emerald-950/20 to-slate-900 p-8 sm:p-12 text-center shadow-2xl">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(#10b981_1px,transparent_1px)] [background-size:20px_20px] opacity-10" />

        <div className="relative z-10 max-w-2xl mx-auto space-y-4">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 mx-auto">
            <Zap className="h-5 w-5" />
          </div>

          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-50">
            Ready to Understand Your Customers?
          </h2>

          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Open Live Studio to extract real product reviews and analyze their sentiment in real time.
          </p>

          <div className="pt-2">
            <button
              onClick={() => onNavigate('live')}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-7 py-3.5 text-xs sm:text-sm font-bold text-slate-950 transition-all shadow-lg shadow-emerald-500/25 cursor-pointer"
            >
              <span>Open Live Intelligence Studio</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 5. FOOTER                                                                 */}
      {/* ========================================================================= */}
      <footer className="border-t border-slate-800/80 pt-10 pb-6 space-y-6 text-xs text-slate-500">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          {/* Branding & Short Description */}
          <div className="space-y-1 text-center sm:text-left">
            <div className="flex items-center justify-center sm:justify-start gap-2">
              <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                <Sparkles className="h-3.5 w-3.5" />
              </div>
              <span className="font-bold text-slate-200 text-sm">
                Sentix NLP Studio
              </span>
            </div>
            <p className="text-slate-400 max-w-md">
              AI-powered customer sentiment intelligence with real product review extraction and nuance resolvers.
            </p>
          </div>

          {/* Navigation Links */}
          <div className="flex items-center gap-6 font-medium text-slate-400">
            <button
              onClick={() => onNavigate('home')}
              className="hover:text-emerald-400 transition-colors cursor-pointer"
            >
              Home
            </button>
            <button
              onClick={() => onNavigate('live')}
              className="hover:text-emerald-400 transition-colors cursor-pointer"
            >
              Live Studio
            </button>
            <button
              onClick={() => onNavigate('batch')}
              className="hover:text-emerald-400 transition-colors cursor-pointer"
            >
              Batch Analysis
            </button>
            <button
              onClick={() => onNavigate('temporal')}
              className="hover:text-emerald-400 transition-colors cursor-pointer"
            >
              Temporal Trends
            </button>
            <button
              onClick={() => onNavigate('spatial')}
              className="hover:text-emerald-400 transition-colors cursor-pointer"
            >
              3D Visualizer
            </button>
          </div>
        </div>

        {/* Subtle Copyright Notice */}
        <div className="border-t border-slate-800/50 pt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <div>
            © {new Date().getFullYear()} Sentix NLP Studio. All rights reserved.
          </div>
          <div className="flex items-center gap-3">
            <span>DistilBERT 6-Layer & TF-IDF Logistic Regression</span>
            <span>·</span>
            <span>Sub-3ms & 40ms Latency</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
