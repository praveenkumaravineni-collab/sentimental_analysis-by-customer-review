import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  History,
  Layers,
  MessageSquare,
  Play,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Zap,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  AppUser,
  clearAllRemoteInputReviews,
  clearAllRemoteUrlReviews,
  persistInputReviewToFirestore,
} from '../lib/firebase.ts';
import { analyzeReview } from '../lib/nlpEngine.ts';
import {
  ProductExtractionHistoryRecord,
  ReviewRecord,
  Sentiment,
  TokenAttribution,
} from '../types/nlp.ts';
import { ReviewHistoryTab } from './ReviewHistoryTab.tsx';
import { UrlAnalysisTab } from './UrlAnalysisTab.tsx';

interface LiveStudioTabProps {
  currentUser: AppUser | null;
  urlDataset?: ReviewRecord[];
  inputDataset?: ReviewRecord[];
  extractionHistory?: ProductExtractionHistoryRecord[];
  selectedExtraction?: ProductExtractionHistoryRecord | null;
  onSelectExtraction?: (record: ProductExtractionHistoryRecord) => void;
  onExtractionSaved?: (record: ProductExtractionHistoryRecord) => void;
  onDeleteExtraction?: (extractionId: string) => Promise<void>;
  onClearAllExtractions?: () => Promise<void>;
  onReviewSaved: (review: ReviewRecord) => void;
  onUrlReviewsSaved?: (reviews: ReviewRecord[]) => void;
  onReviewsFromUrl?: (
    reviews: ReviewRecord[],
    metadata: { url: string; domain: string; title?: string }
  ) => void;
  onDeleteUrlReview?: (id: string) => void;
  onDeleteInputReview?: (id: string) => void;
  onClearUrlReviews?: () => void;
  onClearInputReviews?: () => void;
  onNavigate?: (tab: string) => void;
}

export const LiveStudioTab: React.FC<LiveStudioTabProps> = ({
  currentUser,
  urlDataset = [],
  inputDataset = [],
  extractionHistory = [],
  selectedExtraction,
  onSelectExtraction,
  onExtractionSaved,
  onDeleteExtraction,
  onClearAllExtractions,
  onReviewSaved,
  onUrlReviewsSaved,
  onReviewsFromUrl,
  onDeleteUrlReview,
  onDeleteInputReview,
  onClearUrlReviews,
  onClearInputReviews,
  onNavigate,
}) => {
  // Studio View Switcher: 'url' (Product URL Extractor), 'history' (Product History), 'input' (Live Reviewer), 'vault' (Saved Stores)
  const [studioMode, setStudioMode] = useState<'url' | 'history' | 'input' | 'vault'>('url');

  // Vault Sub-tab Switcher: 'url_store' vs 'input_store'
  const [vaultSubTab, setVaultSubTab] = useState<'url_store' | 'input_store'>('url_store');
  const [vaultSearch, setVaultSearch] = useState('');
  const [vaultSentimentFilter, setVaultSentimentFilter] = useState<'all' | 'positive' | 'neutral' | 'negative'>('all');

  // Input Studio state (empty by default: no stored reviews)
  const [inputText, setInputText] = useState('');
  const [rating, setRating] = useState<number>(5);
  const [category, setCategory] = useState<string>('Electronics');
  const [selectedToken, setSelectedToken] = useState<TokenAttribution | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<string | null>(null);
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState<string>(
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGlowing, setIsGlowing] = useState(false);
  const [recentSubmissions, setRecentSubmissions] = useState<ReviewRecord[]>([]);

  // Real-time dual-model inference for manual review input
  const analysis = useMemo(() => {
    return analyzeReview(inputText);
  }, [inputText]);

  const SYNTAX_TEST_BENCHMARKS = [
    {
      title: 'Contrastive Clause',
      text: 'The noise cancellation is fantastic, but the battery life barely lasts two hours.',
      rating: 2,
      category: 'Electronics',
    },
    {
      title: 'Sarcasm / Irony',
      text: 'What a brilliant masterpiece! Stopped working the exact day after the return window expired.',
      rating: 1,
      category: 'Electronics',
    },
    {
      title: 'Negation Inversion',
      text: 'Not bad at all for the price. The keyboard feel is solid and never lags.',
      rating: 5,
      category: 'Electronics',
    },
    {
      title: 'Stellar Praise',
      text: 'Outstanding ergonomics, perfectly balanced weight, and the companion app is superb.',
      rating: 5,
      category: 'Software',
    },
    {
      title: 'Damning Critique',
      text: 'Complete garbage and utter waste of money. Defective on arrival and customer support was useless.',
      rating: 1,
      category: 'Customer Support',
    },
  ];

  const handleSelectSyntaxBenchmark = (sample: (typeof SYNTAX_TEST_BENCHMARKS)[0]) => {
    setInputText(sample.text);
    setRating(sample.rating);
    setCategory(sample.category);
    setSelectedToken(null);
    setIsGlowing(true);
    setTimeout(() => setIsGlowing(false), 1200);
    setLastAnalyzedAt(
      new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    );
  };

  const handleManualAnalyze = () => {
    setIsAnalyzing(true);
    setIsGlowing(true);
    setTimeout(() => {
      setIsAnalyzing(false);
      setLastAnalyzedAt(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    }, 400);
    setTimeout(() => {
      setIsGlowing(false);
    }, 1400);
  };

  const handleSubmitInputReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || submitting) return;

    setSubmitting(true);
    setSubmitFeedback(null);

    const flags: string[] = [];
    if (analysis.linguisticFlags.sarcasmDetected) flags.push('Sarcasm & Irony');
    if (analysis.linguisticFlags.negationInverted) flags.push('Negation Inversion');
    if (analysis.linguisticFlags.contrastiveResolved) flags.push('Contrastive Clause');

    const newRecord: ReviewRecord = {
      id: `input_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      userId: currentUser?.uid || `guest_${Math.random().toString(36).substring(2, 8)}`,
      authorName: currentUser?.displayName || 'Direct Reviewer',
      text: inputText.trim(),
      review_text: inputText.trim(),
      rating,
      category,
      sentiment: analysis.transformer.sentiment,
      confidence: analysis.transformer.confidence,
      sentimentScore: analysis.sentimentScore,
      sentiment_score: analysis.sentiment_score,
      model: analysis.transformer.modelName,
      linguisticFlags: flags,
      sourceType: 'input',
      createdAt: new Date().toISOString(),
      date: new Date().toISOString().split('T')[0],
      aspects: analysis.aspects,
      aspectBreakdown: analysis.aspectBreakdown,
    };

    try {
      await persistInputReviewToFirestore(newRecord);
      onReviewSaved(newRecord);
      setRecentSubmissions((prev) => [newRecord, ...prev.slice(0, 4)]);
      setSubmitFeedback('Review successfully saved to Saved Input Reviews store!');
      setTimeout(() => setSubmitFeedback(null), 3500);
    } catch (err: any) {
      console.warn('Persist input review warning:', err);
      onReviewSaved(newRecord);
      setRecentSubmissions((prev) => [newRecord, ...prev.slice(0, 4)]);
      setSubmitFeedback('Review saved to local active input dataset.');
      setTimeout(() => setSubmitFeedback(null), 3500);
    } finally {
      setSubmitting(false);
    }
  };

  const getSentimentBadge = (sentiment: Sentiment) => {
    switch (sentiment) {
      case 'positive':
        return (
          <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Positive
          </span>
        );
      case 'negative':
        return (
          <span className="inline-flex items-center gap-1 font-semibold text-rose-400">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
            Negative
          </span>
        );
      case 'neutral':
      default:
        return (
          <span className="inline-flex items-center gap-1 font-semibold text-slate-300">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            Neutral
          </span>
        );
    }
  };

  // Filtered vault reviews
  const filteredVaultReviews = useMemo(() => {
    const targetDataset = vaultSubTab === 'url_store' ? urlDataset : inputDataset;
    return targetDataset.filter((r) => {
      if (vaultSentimentFilter !== 'all' && r.sentiment !== vaultSentimentFilter) return false;
      if (vaultSearch.trim()) {
        const q = vaultSearch.toLowerCase();
        if (
          !r.text.toLowerCase().includes(q) &&
          !r.authorName.toLowerCase().includes(q) &&
          !(r.title && r.title.toLowerCase().includes(q)) &&
          !(r.productName && r.productName.toLowerCase().includes(q)) &&
          !(r.sourceUrl && r.sourceUrl.toLowerCase().includes(q))
        ) {
          return false;
        }
      }
      return true;
    });
  }, [vaultSubTab, urlDataset, inputDataset, vaultSentimentFilter, vaultSearch]);

  // Export CSV for current vault store
  const handleExportVaultCsv = () => {
    const list = vaultSubTab === 'url_store' ? urlDataset : inputDataset;
    if (list.length === 0) return;

    const headers = ['id', 'author', 'title', 'rating', 'sentiment', 'confidence', 'text', 'sourceUrl', 'date'];
    const escapeCsv = (str: any) => `"${String(str || '').replace(/"/g, '""')}"`;
    const rows = list.map((r) => [
      escapeCsv(r.id),
      escapeCsv(r.authorName),
      escapeCsv(r.title || ''),
      escapeCsv(r.rating),
      escapeCsv(r.sentiment),
      escapeCsv(r.confidence),
      escapeCsv(r.text),
      escapeCsv(r.sourceUrl || ''),
      escapeCsv(r.date || r.createdAt),
    ]);
    const content = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `sentix_${vaultSubTab}_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const [vaultFeedback, setVaultFeedback] = useState<string | null>(null);

  const handleClearUrlStore = async () => {
    try {
      await clearAllRemoteUrlReviews();
    } catch {
      // ignore
    }
    if (onClearUrlReviews) {
      onClearUrlReviews();
    }
    setVaultFeedback('Saved URL Store cleared permanently. All saved URL reviews removed.');
    setTimeout(() => setVaultFeedback(null), 3500);
  };

  const handleClearInputStore = async () => {
    try {
      await clearAllRemoteInputReviews();
    } catch {
      // ignore
    }
    if (onClearInputReviews) {
      onClearInputReviews();
    }
    setVaultFeedback('Saved Input Store cleared permanently. All saved input reviews removed.');
    setTimeout(() => setVaultFeedback(null), 3500);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Top Header & Integrated Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-100 flex items-center gap-2">
            <Zap className="h-5 w-5 text-emerald-400" />
            <span>Live Intelligence Studio</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Analyze authentic customer reviews directly from product URLs or input text in real-time, with separate cloud storage.
          </p>
        </div>

        {/* 3-Way Mode Switcher: URL | Input | Saved Stores */}
        <div className="flex items-center rounded-xl border border-slate-800 bg-slate-900/90 p-1 shadow-inner">
          <button
            onClick={() => setStudioMode('url')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
              studioMode === 'url'
                ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Product URL</span>
            <span className="rounded-full bg-slate-950/30 px-1.5 py-0.2 text-[10px] font-mono">
              {urlDataset.length}
            </span>
          </button>

          <button
            onClick={() => setStudioMode('history')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
              studioMode === 'history'
                ? 'bg-gradient-to-r from-indigo-500 to-violet-500 text-white shadow-md font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>Review History</span>
            <span className="rounded-full bg-slate-950/30 px-1.5 py-0.2 text-[10px] font-mono">
              {extractionHistory.length}
            </span>
          </button>

          <button
            onClick={() => setStudioMode('input')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
              studioMode === 'input'
                ? 'bg-gradient-to-r from-purple-500 to-indigo-500 text-white shadow-md font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Live Input</span>
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          </button>

          <button
            onClick={() => setStudioMode('vault')}
            className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
              studioMode === 'vault'
                ? 'bg-gradient-to-r from-blue-500 to-cyan-500 text-slate-950 shadow-md font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>Saved Stores</span>
            <span className="rounded-full bg-slate-950/30 px-1.5 py-0.2 text-[10px] font-mono">
              {urlDataset.length + inputDataset.length}
            </span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODE 1: PRODUCT URL REVIEW EXTRACTION & ANALYSIS (EMBEDDED IN LIVE STUDIO) */}
      {/* ========================================================================= */}
      {studioMode === 'url' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-300">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>
                <strong>Live Product URL Extraction:</strong> Retrieve real customer reviews, calculate individual sentiment scores, and permanently save every product extraction to History.
              </span>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={() => setStudioMode('history')}
                className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 font-semibold hover:underline cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                <span>View Product History ({extractionHistory.length})</span>
              </button>
              <button
                onClick={() => setStudioMode('input')}
                className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 font-semibold hover:underline cursor-pointer"
              >
                <span>Switch to Live Input Studio</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <UrlAnalysisTab
            selectedExtraction={selectedExtraction}
            extractionHistory={extractionHistory}
            onSelectExtraction={(rec) => {
              if (onSelectExtraction) onSelectExtraction(rec);
            }}
            onExtractionSaved={(rec) => {
              if (onExtractionSaved) onExtractionSaved(rec);
            }}
            onOpenHistoryTab={() => setStudioMode('history')}
            userId={currentUser?.uid}
            onReviewsExtracted={(revs, meta) => {
              if (onReviewsFromUrl) onReviewsFromUrl(revs, meta);
            }}
            onUrlReviewsSaved={(revs) => {
              if (onUrlReviewsSaved) onUrlReviewsSaved(revs);
            }}
            onNavigate={(tab) => {
              if (tab === 'live') {
                setStudioMode('input');
              } else if (tab === 'history') {
                setStudioMode('history');
              } else if (onNavigate) {
                onNavigate(tab);
              }
            }}
          />
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODE 1B: DEDICATED PRODUCT EXTRACTION HISTORY ARCHIVE                     */}
      {/* ========================================================================= */}
      {studioMode === 'history' && (
        <ReviewHistoryTab
          history={extractionHistory}
          selectedExtractionId={selectedExtraction?.extractionId}
          onSelectExtraction={(rec) => {
            if (onSelectExtraction) onSelectExtraction(rec);
            setStudioMode('url');
          }}
          onDeleteExtraction={async (extractionId) => {
            if (onDeleteExtraction) await onDeleteExtraction(extractionId);
          }}
          onClearAllHistory={async () => {
            if (onClearAllExtractions) await onClearAllExtractions();
          }}
          onNavigateToExtractor={() => setStudioMode('url')}
        />
      )}

      {/* ========================================================================= */}
      {/* MODE 2: LIVE MANUAL INPUT & REAL-TIME DUAL-MODEL NLP INFERENCE STUDIO      */}
      {/* ========================================================================= */}
      {studioMode === 'input' && (
        <div className="space-y-6">
          {/* Quick Preset Test Banners */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Linguistic Nuance Test Presets
              </span>
              <span className="text-[11px] text-slate-500">
                Click to test complex syntax & edge cases
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {SYNTAX_TEST_BENCHMARKS.map((sample, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSelectSyntaxBenchmark(sample)}
                  className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-slate-100 transition-colors"
                >
                  <span className="font-semibold text-indigo-400 mr-1.5">{sample.title}:</span>
                  <span className="text-slate-400 truncate max-w-xs inline-block align-bottom">
                    "{sample.text.slice(0, 42)}..."
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Dual-Model Primary Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left 7 Columns: Input Textarea & Token Attribution Heatmap */}
            <div className="lg:col-span-7 space-y-4">
              <div
                className={`rounded-xl border bg-slate-900/80 p-5 transition-all space-y-3 ${
                  isGlowing
                    ? 'border-indigo-500/80 shadow-[0_0_20px_rgba(99,102,241,0.25)]'
                    : 'border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-200 flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Real-Time Customer Review Input</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 font-mono">
                      Last analyzed: {lastAnalyzedAt}
                    </span>
                    <button
                      type="button"
                      onClick={handleManualAnalyze}
                      disabled={isAnalyzing}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-[11px] text-slate-300 font-medium transition-colors"
                    >
                      <RotateCcw className={`h-3 w-3 ${isAnalyzing ? 'animate-spin' : ''}`} />
                      <span>Re-score</span>
                    </button>
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={inputText}
                  onChange={(e) => {
                    setInputText(e.target.value);
                    setLastAnalyzedAt(
                      new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                    );
                  }}
                  placeholder="Type or paste any customer feedback review to test real-time sentiment inference..."
                  className="w-full resize-none rounded-lg border border-slate-800 bg-slate-950 p-3.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none leading-relaxed"
                />

                {/* Token Attribution Heatmap */}
                <div className="space-y-1.5 pt-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-semibold flex items-center gap-1">
                      <Layers className="h-3 w-3 text-indigo-400" />
                      <span>Token-Level Polarity Attribution</span>
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Hover token to inspect saliency weight
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1 rounded-lg border border-slate-800/80 bg-slate-950 p-2.5 min-h-[46px] items-center">
                    {analysis.tokens.map((tok, tIdx) => {
                      const isPos = tok.polarity === 'positive' && tok.weight > 0.1;
                      const isNeg = tok.polarity === 'negative' && tok.weight < -0.1;

                      return (
                        <span
                          key={tIdx}
                          onMouseEnter={() => setSelectedToken(tok)}
                          onMouseLeave={() => setSelectedToken(null)}
                          className={`cursor-pointer rounded px-1.5 py-0.5 text-xs font-mono transition-all ${
                            isPos
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                              : isNeg
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {tok.token}
                        </span>
                      );
                    })}
                  </div>

                  {selectedToken && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 px-1 pt-0.5 animate-fadeIn">
                      <span>
                        Inspecting token: <strong className="text-slate-200">"{selectedToken.token}"</strong>
                      </span>
                      <span>
                        Weight:{' '}
                        <strong
                          className={
                            selectedToken.weight > 0
                              ? 'text-emerald-400'
                              : selectedToken.weight < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                          }
                        >
                          {selectedToken.weight > 0 ? `+${selectedToken.weight.toFixed(2)}` : selectedToken.weight.toFixed(2)}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>

                {/* Detected Linguistic Flags */}
                {(analysis.linguisticFlags.sarcasmDetected ||
                  analysis.linguisticFlags.negationInverted ||
                  analysis.linguisticFlags.contrastiveResolved) && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5 animate-fadeIn">
                    <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      <span>Syntactic & Linguistic Nuance Rules Fired:</span>
                    </div>
                    <ul className="text-xs text-amber-200/90 list-disc list-inside space-y-0.5">
                      {analysis.linguisticFlags.sarcasmDetected && (
                        <li>
                          <strong>Sarcasm Detected:</strong> Positive phrase juxtaposed with critical device failure outcome.
                        </li>
                      )}
                      {analysis.linguisticFlags.negationInverted && (
                        <li>
                          <strong>Negation Inversion:</strong> Polarity flipped due to negative adverb ('not bad', 'never lag').
                        </li>
                      )}
                      {analysis.linguisticFlags.contrastiveResolved && (
                        <li>
                          <strong>Contrastive Clause:</strong> Weighted final post-clause resolution overriding initial premise.
                        </li>
                      )}
                    </ul>
                  </div>
                )}
              </div>

              {/* Aspect-Based Extraction within this Input */}
              {analysis.aspectBreakdown && analysis.aspectBreakdown.length > 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Aspect-Level Breakdown in this Review</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {analysis.aspectBreakdown.map((asp, aIdx) => (
                      <div
                        key={aIdx}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-mono flex items-center gap-2 ${
                          asp.sentiment === 'positive'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : asp.sentiment === 'negative'
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                            : 'border-slate-800 bg-slate-900 text-slate-300'
                        }`}
                      >
                        <strong>{asp.aspect}</strong>: {asp.sentiment.toUpperCase()}
                        <span className="text-[10px] opacity-75">
                          ({asp.sentimentScore > 0 ? `+${asp.sentimentScore}` : asp.sentimentScore})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right 5 Columns: Dual-Model Comparison & Submission */}
            <div className="lg:col-span-5 space-y-4">
              {/* Dual Model Comparison Box */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                  <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Dual-Model Sentiment Comparison</span>
                  </span>
                  <span className="rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 px-2 py-0.5 text-[10px] font-mono">
                    Ensemble Active
                  </span>
                </div>

                {/* Transformer Model */}
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      DistilBERT Transformer (6-Layer)
                    </span>
                    {getSentimentBadge(analysis.transformer.sentiment)}
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-400">Confidence Probability:</span>
                    <strong className="text-indigo-400">
                      {(analysis.transformer.confidence * 100).toFixed(0)}%
                    </strong>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 transition-all"
                      style={{ width: `${analysis.transformer.confidence * 100}%` }}
                    />
                  </div>
                </div>

                {/* Baseline TF-IDF Model */}
                <div className="rounded-lg border border-slate-800 bg-slate-950 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">
                      TF-IDF + Logistic Regression
                    </span>
                    {getSentimentBadge(analysis.baseline.sentiment)}
                  </div>
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-400">Confidence Probability:</span>
                    <strong className="text-slate-300">
                      {(analysis.baseline.confidence * 100).toFixed(0)}%
                    </strong>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-slate-600 transition-all"
                      style={{ width: `${analysis.baseline.confidence * 100}%` }}
                    />
                  </div>
                </div>

                {/* Save Input Review Form */}
                <form onSubmit={handleSubmitInputReview} className="space-y-3 pt-2 border-t border-slate-800">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-medium text-slate-400 mb-1 block">
                        Star Rating (1 - 5)
                      </label>
                      <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-md p-1.5 text-amber-400">
                        {[1, 2, 3, 4, 5].map((starVal) => (
                          <button
                            key={starVal}
                            type="button"
                            onClick={() => setRating(starVal)}
                            className="p-0.5 hover:scale-110 transition-transform"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                starVal <= rating ? 'fill-amber-400 text-amber-400' : 'text-slate-700'
                              }`}
                            />
                          </button>
                        ))}
                        <span className="ml-1 text-xs font-mono font-bold text-slate-200">
                          {rating}.0
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-slate-400 mb-1 block">
                        Category
                      </label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                        className="w-full rounded-md border border-slate-800 bg-slate-950 p-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                      >
                        <option value="Electronics">Electronics</option>
                        <option value="Software">Software</option>
                        <option value="Customer Support">Customer Support</option>
                        <option value="Hardware">Hardware</option>
                        <option value="Home & Kitchen">Home & Kitchen</option>
                      </select>
                    </div>
                  </div>

                  {submitFeedback && (
                    <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-300 animate-fadeIn">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      <span>{submitFeedback}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !inputText.trim()}
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 py-2.5 text-xs font-semibold text-white transition-colors shadow-sm disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{submitting ? 'Saving Input Review...' : 'Save to Input Reviews Store'}</span>
                  </button>
                </form>
              </div>
            </div>
          </div>

          {/* Recent Input Submissions Log */}
          {recentSubmissions.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <History className="h-4 w-4 text-emerald-400" />
                  <span>Recently Saved Input Reviews</span>
                </div>
                <button
                  type="button"
                  onClick={() => setRecentSubmissions([])}
                  className="text-[11px] text-rose-400 hover:underline"
                >
                  Clear History
                </button>
              </div>

              <div className="divide-y divide-slate-800/60">
                {recentSubmissions.map((sub) => (
                  <div key={sub.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                    <div className="max-w-xl">
                      <div className="text-slate-200 font-medium line-clamp-1">
                        "{sub.text}"
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                        <span>{sub.authorName}</span>
                        <span>·</span>
                        <span>{sub.category}</span>
                        <span>·</span>
                        <span className="text-amber-400 font-bold">{sub.rating} ★</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {getSentimentBadge(sub.sentiment)}
                      <span className="font-mono text-[11px] text-slate-400">
                        {(sub.confidence * 100).toFixed(0)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODE 3: SEPARATE SAVED REVIEWS STORES (URL REVIEWS VS INPUT REVIEWS)        */}
      {/* ========================================================================= */}
      {studioMode === 'vault' && (
        <div className="space-y-6 animate-fadeIn">
          {/* Sub-tab Navigation: URL Store vs Input Store */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900/80 border border-slate-800 rounded-xl p-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setVaultSubTab('url_store')}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-all ${
                  vaultSubTab === 'url_store'
                    ? 'bg-emerald-500 text-slate-950 font-bold shadow'
                    : 'bg-slate-950 border border-slate-800 text-slate-300 hover:text-slate-100'
                }`}
              >
                <Globe className="h-4 w-4" />
                <span>Saved URL Reviews</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-mono ${
                    vaultSubTab === 'url_store' ? 'bg-slate-950/30 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {urlDataset.length}
                </span>
              </button>

              <button
                onClick={() => setVaultSubTab('input_store')}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-all ${
                  vaultSubTab === 'input_store'
                    ? 'bg-indigo-600 text-white font-bold shadow'
                    : 'bg-slate-950 border border-slate-800 text-slate-300 hover:text-slate-100'
                }`}
              >
                <Sparkles className="h-4 w-4" />
                <span>Saved Input Reviews</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-mono ${
                    vaultSubTab === 'input_store' ? 'bg-black/30 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {inputDataset.length}
                </span>
              </button>
            </div>

            {/* Actions for currently selected store */}
            <div className="flex items-center gap-2">
              <button
                onClick={handleExportVaultCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                <span>Export Store CSV</span>
              </button>

              {vaultSubTab === 'url_store' ? (
                <button
                  type="button"
                  onClick={handleClearUrlStore}
                  disabled={urlDataset.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors disabled:opacity-40 cursor-pointer"
                  title="Permanently delete all saved URL reviews from store"
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  <span>Clear URL Store</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleClearInputStore}
                  disabled={inputDataset.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors disabled:opacity-40 cursor-pointer"
                  title="Permanently delete all saved input reviews from store"
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  <span>Clear Input Store</span>
                </button>
              )}
            </div>
          </div>

          {/* Permanent Deletion Feedback Notification */}
          {vaultFeedback && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300 animate-fadeIn">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{vaultFeedback}</span>
            </div>
          )}

          {/* Filters Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 border border-slate-800 rounded-xl p-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={vaultSearch}
                onChange={(e) => setVaultSearch(e.target.value)}
                placeholder={`Search saved ${vaultSubTab === 'url_store' ? 'URL' : 'input'} reviews...`}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 pl-9 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* 3 Sentiment Options: Positive, Neutral, Negative, All */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-950/80 border border-slate-800">
              <button
                type="button"
                onClick={() => setVaultSentimentFilter('all')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  vaultSentimentFilter === 'all'
                    ? 'bg-indigo-600 text-white font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                }`}
                title="View all reviews in this store"
              >
                <span>All</span>
                <span className="rounded-full bg-black/30 px-1.5 py-0.2 text-[10px] font-mono">
                  {vaultSubTab === 'url_store' ? urlDataset.length : inputDataset.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setVaultSentimentFilter('positive')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  vaultSentimentFilter === 'positive'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500 font-bold shadow-sm'
                    : 'text-emerald-400/80 hover:text-emerald-300 hover:bg-emerald-500/10'
                }`}
                title="Filter to Positive reviews"
              >
                <ThumbsUp className="h-3.5 w-3.5 text-emerald-400" />
                <span>Positive</span>
                <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.2 text-[10px] font-mono text-emerald-300">
                  {(vaultSubTab === 'url_store' ? urlDataset : inputDataset).filter((r) => r.sentiment === 'positive').length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setVaultSentimentFilter('neutral')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  vaultSentimentFilter === 'neutral'
                    ? 'bg-slate-700/60 text-slate-200 border border-slate-500 font-bold shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-850'
                }`}
                title="Filter to Neutral reviews"
              >
                <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
                <span>Neutral</span>
                <span className="rounded-full bg-slate-800 px-1.5 py-0.2 text-[10px] font-mono text-slate-300">
                  {(vaultSubTab === 'url_store' ? urlDataset : inputDataset).filter((r) => r.sentiment === 'neutral').length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setVaultSentimentFilter('negative')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  vaultSentimentFilter === 'negative'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500 font-bold shadow-sm'
                    : 'text-rose-400/80 hover:text-rose-300 hover:bg-rose-500/10'
                }`}
                title="Filter to Negative reviews"
              >
                <ThumbsDown className="h-3.5 w-3.5 text-rose-400" />
                <span>Negative</span>
                <span className="rounded-full bg-rose-500/20 px-1.5 py-0.2 text-[10px] font-mono text-rose-300">
                  {(vaultSubTab === 'url_store' ? urlDataset : inputDataset).filter((r) => r.sentiment === 'negative').length}
                </span>
              </button>
            </div>
          </div>

          {/* List of Reviews in Active Store */}
          <div className="space-y-3">
            {filteredVaultReviews.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-12 text-center space-y-3">
                <Database className="h-8 w-8 text-slate-600 mx-auto" />
                <div className="text-sm font-semibold text-slate-300">
                  No reviews saved in the {vaultSubTab === 'url_store' ? 'URL' : 'Input'} store yet.
                </div>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {vaultSubTab === 'url_store'
                    ? 'Enter any product URL in the Product URL tab and click "Save All to URL Store" to persist them.'
                    : 'Type feedback in the Live Input tab and click "Save to Input Reviews Store".'}
                </p>
                <button
                  onClick={() => setStudioMode(vaultSubTab === 'url_store' ? 'url' : 'input')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors shadow"
                >
                  <span>Go to {vaultSubTab === 'url_store' ? 'Product URL Reviewer' : 'Live Input'}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {filteredVaultReviews.map((r, idx) => {
                  const isPositive = r.sentiment === 'positive';
                  const isNegative = r.sentiment === 'negative';

                  return (
                    <div
                      key={r.id || idx}
                      className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3 transition-colors hover:border-slate-700"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-slate-300">
                            {r.authorName.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-slate-200">
                                {r.authorName}
                              </span>
                              {vaultSubTab === 'url_store' && (
                                <span className="rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-1.5 py-0.2 text-[10px] font-mono">
                                  URL Review
                                </span>
                              )}
                              {vaultSubTab === 'input_store' && (
                                <span className="rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 px-1.5 py-0.2 text-[10px] font-mono">
                                  {r.category || 'Input'}
                                </span>
                              )}
                            </div>
                            {r.title && (
                              <div className="text-xs italic text-slate-400">"{r.title}"</div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 px-2 py-0.5 rounded text-amber-400 text-xs font-bold">
                            {'★'.repeat(r.rating || 5)}
                            <span className="text-slate-300 font-mono ml-1">{r.rating}.0</span>
                          </div>

                          <span
                            className={`rounded px-2 py-0.5 text-xs font-mono font-bold uppercase ${
                              isPositive
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : isNegative
                                ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                : 'bg-slate-800 text-slate-300 border border-slate-700'
                            }`}
                          >
                            {r.sentiment}
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              if (vaultSubTab === 'url_store' && onDeleteUrlReview) {
                                onDeleteUrlReview(r.id);
                              } else if (vaultSubTab === 'input_store' && onDeleteInputReview) {
                                onDeleteInputReview(r.id);
                              }
                            }}
                            className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                            title="Delete this review from store"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm text-slate-300 leading-relaxed bg-slate-900/40 p-3 rounded-lg border border-slate-800/60">
                        "{r.text}"
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500 border-t border-slate-900 pt-2 font-mono">
                        <div className="flex items-center gap-3">
                          <span>
                            Confidence: <strong>{Math.round(r.confidence * 100)}%</strong>
                          </span>
                          <span>·</span>
                          <span>Date: {r.date || (r.createdAt ? r.createdAt.split('T')[0] : 'Recent')}</span>
                        </div>

                        {r.sourceUrl && (
                          <a
                            href={r.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-400 hover:underline truncate max-w-xs"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{r.sourceUrl}</span>
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
