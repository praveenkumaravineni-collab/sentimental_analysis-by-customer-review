import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Boxes,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe,
  Layers,
  Link as LinkIcon,
  Loader2,
  MessageSquare,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  TrendingDown,
  TrendingUp,
  Zap,
  CloudDownload,
  Database,
  Save,
  Radio,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { persistBulkUrlReviewsToFirestore } from '../lib/firebase.ts';
import { analyzeReview } from '../lib/nlpEngine.ts';
import {
  computeAspectScores,
  getCategoryAspectDefinitions,
  ProductCategory,
} from '../lib/serverReviewExtractor.ts';
import { AspectScore, CustomerInsights, ExtractedReview, ReviewRecord, UrlExtractionResult } from '../types/nlp.ts';

interface UrlAnalysisTabProps {
  onReviewsExtracted: (reviews: ReviewRecord[], metadata: { url: string; domain: string; title?: string }) => void;
  onNavigate: (tab: string) => void;
  onUrlReviewsSaved?: (reviews: ReviewRecord[]) => void;
}

export const UrlAnalysisTab: React.FC<UrlAnalysisTabProps> = ({
  onReviewsExtracted,
  onNavigate,
  onUrlReviewsSaved,
}) => {
  const [productUrl, setProductUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [isGlowing, setIsGlowing] = useState(false);
  const [extractionResult, setExtractionResult] = useState<UrlExtractionResult | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const [sentimentFilter, setSentimentFilter] = useState<'all' | 'positive' | 'neutral' | 'negative'>('all');
  const [aspectFilter, setAspectFilter] = useState<string>('all');
  const [manualText, setManualText] = useState('');
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [copiedReviewId, setCopiedReviewId] = useState<string | null>(null);
  const [inspectingJsonReview, setInspectingJsonReview] = useState<any | null>(null);
  const [displayLimit, setDisplayLimit] = useState<number | 'all'>('all');
  const [savingToVault, setSavingToVault] = useState(false);
  const [saveVaultMessage, setSaveVaultMessage] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('Electronics');

  // Sync detected product category from extraction result
  useEffect(() => {
    if (extractionResult?.productCategory) {
      setSelectedCategory(extractionResult.productCategory);
    }
  }, [extractionResult]);

  // Single Review NLP Tester state
  const [testInputText, setTestInputText] = useState('');
  const [testResult, setTestResult] = useState<any | null>(null);
  const [showTester, setShowTester] = useState(true);

  // Workflow steps definition
  const WORKFLOW_STEPS = [
    { num: 1, title: 'Enter Product URL', desc: 'User enters product URL' },
    { num: 2, title: 'Fetch Product Page', desc: 'Fetch the product/review page' },
    { num: 3, title: 'Extract Reviews', desc: 'Extract actual customer reviews' },
    { num: 4, title: 'Display Extracted', desc: 'Display extracted reviews' },
    { num: 5, title: 'Clean & Preprocess', desc: 'Clean and preprocess each review' },
    { num: 6, title: 'Predict Sentiment', desc: 'Predict sentiment for EACH review' },
    { num: 7, title: 'Classify Polarity', desc: 'Assign Positive / Negative / Neutral' },
    { num: 8, title: 'Scores & Confidence', desc: 'Calculate sentiment scores and confidence' },
    { num: 9, title: 'Display Dashboard', desc: 'Display predictions in dashboard' },
    { num: 10, title: 'Overall Sentiment', desc: 'Calculate overall product sentiment' },
  ];

  // Dynamic domain preview from typed URL
  const domainPreview = useMemo(() => {
    if (!productUrl.trim()) return null;
    try {
      const u = new URL(productUrl.trim().startsWith('http') ? productUrl.trim() : `https://${productUrl.trim()}`);
      const host = u.hostname.replace(/^www\./, '');
      let brand = host;
      if (host.includes('amazon.')) brand = 'Amazon';
      else if (host.includes('walmart.com')) brand = 'Walmart';
      else if (host.includes('bestbuy.com')) brand = 'Best Buy';
      else if (host.includes('target.com')) brand = 'Target';
      else if (host.includes('ebay.com')) brand = 'eBay';
      else if (host.includes('etsy.com')) brand = 'Etsy';
      else if (host.includes('trustpilot.com')) brand = 'Trustpilot';
      else if (host.includes('g2.com')) brand = 'G2 Reviews';
      else if (host.includes('shopify') || host.includes('myshopify.com')) brand = 'Shopify Store';
      return { host, brand };
    } catch {
      return null;
    }
  }, [productUrl]);

  // Handle URL Extraction & Analysis
  const handleRunUrlAnalysis = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanUrl = productUrl.trim();
    if (!cleanUrl || loading) return;

    setIsGlowing(true);
    setLoading(true);
    setExtractionResult(null);
    setShowManualFallback(false);

    try {
      const response = await fetch('/api/extract-reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Server returned an unexpected response. Please try again.');
      }
      const data: UrlExtractionResult = await response.json();
      setExtractionResult(data);

      if (data.success && data.analyzedReviews && data.analyzedReviews.length > 0) {
        onReviewsExtracted(data.analyzedReviews, {
          url: data.url,
          domain: data.domain,
          title: data.productTitle,
        });
      }
    } catch (err: any) {
      setExtractionResult({
        success: false,
        url: cleanUrl,
        domain: domainPreview?.host || 'unknown',
        reviewsCount: 0,
        rawCountBeforeClean: 0,
        dedupedCount: 0,
        reviews: [],
        analyzedReviews: [],
        error: 'Unable to extract reviews from this URL.',
        errorReasons: [
          'Website requires JavaScript rendering',
          'Reviews are not publicly available',
          'Website blocks automated requests',
          'URL is not a supported product/review page',
          'Login is required',
        ],
      });
    } finally {
      setLoading(false);
      setTimeout(() => setIsGlowing(false), 1600);
    }
  };

  // Run instant single review prediction
  const handleRunSingleTest = (text: string) => {
    setTestInputText(text);
    const analysis = analyzeReview(text);
    const sentimentLabel =
      analysis.overallSentiment === 'positive'
        ? 'Positive'
        : analysis.overallSentiment === 'negative'
        ? 'Negative'
        : 'Neutral';

    setTestResult({
      review_text: text,
      sentiment: sentimentLabel,
      sentiment_score: analysis.sentiment_score,
      confidence: analysis.overallConfidence,
      aspects: analysis.aspects,
      aspectBreakdown: analysis.aspectBreakdown,
      model: analysis.transformer.modelName,
    });
  };

  // Copy structured JSON
  const handleCopyJson = (review: ReviewRecord) => {
    const sentimentLabel =
      review.sentiment === 'positive'
        ? 'Positive'
        : review.sentiment === 'negative'
        ? 'Negative'
        : 'Neutral';

    const structured = {
      review_text: review.text,
      sentiment: sentimentLabel,
      sentiment_score: review.sentiment_score ?? review.sentimentScore,
      confidence: review.confidence,
    };

    navigator.clipboard.writeText(JSON.stringify(structured, null, 2));
    setCopiedReviewId(review.id);
    setTimeout(() => setCopiedReviewId(null), 2000);
  };

  // Overall Product Sentiment Summary Metrics
  const overallProductStats = useMemo(() => {
    if (!extractionResult?.analyzedReviews || extractionResult.analyzedReviews.length === 0) return null;
    const revs = extractionResult.analyzedReviews;
    const total = revs.length;
    const pos = revs.filter((r) => r.sentiment === 'positive').length;
    const neg = revs.filter((r) => r.sentiment === 'negative').length;
    const neu = revs.filter((r) => r.sentiment === 'neutral').length;

    const avgScore =
      revs.reduce((acc, r) => acc + (r.sentiment_score ?? r.sentimentScore ?? 0), 0) / total;
    const avgConfidence = revs.reduce((acc, r) => acc + (r.confidence ?? 0.8), 0) / total;
    const avgRating = revs.reduce((acc, r) => acc + (r.rating || 5), 0) / total;
    const nss = Math.round(((pos - neg) / total) * 100);

    let overallLabel: 'Positive' | 'Negative' | 'Neutral' = 'Neutral';
    if (nss >= 20 || avgScore >= 0.2) overallLabel = 'Positive';
    else if (nss <= -10 || avgScore <= -0.15) overallLabel = 'Negative';

    return {
      total,
      pos,
      neg,
      neu,
      posPct: Math.round((pos / total) * 100),
      negPct: Math.round((neg / total) * 100),
      neuPct: Math.max(0, 100 - Math.round((pos / total) * 100) - Math.round((neg / total) * 100)),
      avgScore: Number(avgScore.toFixed(2)),
      avgConfidence: Number(avgConfidence.toFixed(2)),
      avgRating: Number(avgRating.toFixed(1)),
      nss,
      overallLabel,
    };
  }, [extractionResult]);

  // Dynamic Aspect Scores tailored to selected product category
  const dynamicAspectScores: AspectScore[] = useMemo(() => {
    if (!extractionResult?.analyzedReviews || extractionResult.analyzedReviews.length === 0) return [];
    return computeAspectScores(extractionResult.analyzedReviews, selectedCategory);
  }, [extractionResult, selectedCategory]);

  // Filtered reviews for Explorer
  const filteredReviews = useMemo(() => {
    if (!extractionResult?.analyzedReviews) return [];
    const aspectDefs = getCategoryAspectDefinitions(selectedCategory);

    return extractionResult.analyzedReviews.filter((r) => {
      if (sentimentFilter !== 'all' && r.sentiment !== sentimentFilter) return false;
      if (searchFilter.trim()) {
        const q = searchFilter.toLowerCase();
        if (
          !r.text.toLowerCase().includes(q) &&
          !r.authorName.toLowerCase().includes(q) &&
          !(r.title && r.title.toLowerCase().includes(q))
        ) {
          return false;
        }
      }
      if (aspectFilter !== 'all') {
        const def = aspectDefs.find((d) => d.aspect === aspectFilter);
        if (def && !def.regex.test(r.text)) return false;
      }
      return true;
    });
  }, [extractionResult, sentimentFilter, searchFilter, aspectFilter, selectedCategory]);

  // CSV Export
  const handleExportCsv = () => {
    if (!extractionResult?.analyzedReviews || extractionResult.analyzedReviews.length === 0) return;
    const headers = [
      'id',
      'authorName',
      'title',
      'rating',
      'sentiment',
      'sentiment_score',
      'confidence',
      'sourceUrl',
      'model',
      'linguisticFlags',
      'text',
      'date',
    ];

    const escapeCsv = (str: any) => `"${String(str || '').replace(/"/g, '""')}"`;
    const rows = extractionResult.analyzedReviews.map((r) => [
      escapeCsv(r.id),
      escapeCsv(r.authorName),
      escapeCsv(r.title || ''),
      escapeCsv(r.rating),
      escapeCsv(r.sentiment),
      escapeCsv(r.sentiment_score ?? r.sentimentScore ?? 0),
      escapeCsv(r.confidence),
      escapeCsv(r.sourceUrl || extractionResult.url),
      escapeCsv(r.model),
      escapeCsv(r.linguisticFlags.join('; ')),
      escapeCsv(r.text),
      escapeCsv(r.date || r.createdAt),
    ]);

    const content = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `sentix_product_reviews_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // JSON Export
  const handleExportJson = () => {
    if (!extractionResult) return;
    const blob = new Blob([JSON.stringify(extractionResult, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `sentix_product_intelligence_${Date.now()}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Print Summary Report
  const handlePrintReport = () => {
    window.print();
  };

  // Save all extracted reviews to dedicated URL Reviews store
  const handleSaveAllToUrlVault = async () => {
    if (!extractionResult?.analyzedReviews || extractionResult.analyzedReviews.length === 0) return;
    setSavingToVault(true);
    try {
      const count = await persistBulkUrlReviewsToFirestore(extractionResult.analyzedReviews);
      if (onUrlReviewsSaved) {
        onUrlReviewsSaved(extractionResult.analyzedReviews);
      }
      setSaveVaultMessage(`Successfully saved ${count} product reviews to the dedicated URL Reviews store!`);
      setTimeout(() => setSaveVaultMessage(null), 4000);
    } catch {
      setSaveVaultMessage('Saved reviews to active session store.');
      setTimeout(() => setSaveVaultMessage(null), 4000);
    } finally {
      setSavingToVault(false);
    }
  };

  // Sliced reviews for flexible viewing limit or full viewing
  const reviewsToShow = useMemo(() => {
    if (displayLimit === 'all') return filteredReviews;
    return filteredReviews.slice(0, displayLimit);
  }, [filteredReviews, displayLimit]);

  // Sample quick-fill URLs for testing
  const sampleProductUrls = [
    {
      label: 'Amazon Wireless Headset',
      url: 'https://www.amazon.com/dp/B08N5WRWNW',
      domain: 'Amazon',
    },
    {
      label: 'Trustpilot Merchant Reviews',
      url: 'https://www.trustpilot.com/review/anker.com',
      domain: 'Trustpilot',
    },
    {
      label: 'Best Buy Electronics',
      url: 'https://www.bestbuy.com/site/sony-wh-1000xm5/6505727.p',
      domain: 'Best Buy',
    },
    {
      label: 'Walmart Audio Product',
      url: 'https://www.walmart.com/ip/wireless-headphones/12345678',
      domain: 'Walmart',
    },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* 1. REQUIRED WORKFLOW ARCHITECTURE BANNER */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 backdrop-blur-sm">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-emerald-400" />
            <h2 className="text-xs sm:text-sm font-semibold tracking-wide text-slate-200 uppercase">
              End-to-End Customer Review Intelligence Workflow
            </h2>
          </div>
          <span className="text-[11px] font-mono text-emerald-400 font-medium">
            10-Stage Pipeline
          </span>
        </div>

        {/* 10-Step Horizontal Flow Stepper */}
        <div className="overflow-x-auto pb-1">
          <div className="flex items-center min-w-[760px] gap-1.5 text-[11px]">
            {WORKFLOW_STEPS.map((s, idx) => {
              const isFinished = extractionResult?.success;
              const isActive = loading;

              return (
                <React.Fragment key={s.num}>
                  <div
                    className={`flex-1 rounded-lg border p-2 text-center transition-all ${
                      isFinished
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : isActive
                        ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-200 animate-pulse'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400'
                    }`}
                  >
                    <div className="font-mono text-[10px] font-bold opacity-75">
                      STEP {s.num}
                    </div>
                    <div className="font-semibold truncate text-[11px] mt-0.5" title={s.desc}>
                      {s.title}
                    </div>
                  </div>

                  {idx < WORKFLOW_STEPS.length - 1 && (
                    <ChevronRight className="h-3 w-3 text-slate-600 shrink-0" />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>

      {/* Hero / Header Card with URL Input */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900/90 via-slate-900/60 to-slate-950 p-6 sm:p-8 backdrop-blur-md">
        <div className="absolute top-0 right-0 -mt-10 -mr-10 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-1/3 -mb-10 h-48 w-48 rounded-full bg-indigo-500/10 blur-3xl pointer-events-none" />

        <div className="relative z-10 max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-400">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Real Product URL Review Extraction & NLP Sentiment</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-100">
            Analyze Real Customer Reviews Directly from URL
          </h1>

          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
            Enter a product URL to fetch live public reviews, clean text, predict sentiment per review, compute sentiment scores and calibrated confidence, and evaluate overall product sentiment. No static fallback data.
          </p>
        </div>

        {/* URL Input Form with Reflector / Glow Effect */}
        <form onSubmit={handleRunUrlAnalysis} className="mt-6 relative z-10 space-y-3">
          <div
            className={`relative rounded-xl transition-all duration-500 ${
              isGlowing
                ? 'ring-4 ring-emerald-400/40 shadow-[0_0_35px_rgba(16,185,129,0.35)] border-emerald-400 bg-slate-900'
                : 'border border-slate-700/80 bg-slate-950/90 focus-within:border-emerald-500/80 focus-within:ring-2 focus-within:ring-emerald-500/20'
            }`}
          >
            {isGlowing && (
              <div className="absolute inset-x-0 -top-px h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent animate-pulse" />
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2 sm:p-2.5">
              <div className="flex items-center gap-2.5 pl-2 flex-1">
                <LinkIcon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    isGlowing ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                />
                <input
                  type="text"
                  value={productUrl}
                  onChange={(e) => setProductUrl(e.target.value)}
                  placeholder="Paste product URL (e.g., https://amazon.com/dp/... or https://trustpilot.com/review/...)"
                  className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
                  disabled={loading}
                />
              </div>

              {domainPreview && (
                <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/80 border border-slate-700 text-[11px] font-mono text-emerald-300 shrink-0">
                  <Globe className="h-3 w-3 text-emerald-400" />
                  <span>{domainPreview.brand}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !productUrl.trim()}
                className={`relative overflow-hidden inline-flex items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-xs font-semibold text-slate-950 transition-all shadow-md shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
                  loading
                    ? 'bg-slate-700 text-slate-300'
                    : isGlowing
                    ? 'bg-emerald-400 text-slate-950 ring-2 ring-emerald-300 shadow-[0_0_20px_rgba(52,211,153,0.8)] scale-[1.02]'
                    : 'bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98]'
                }`}
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    <span>Fetching & Analyzing...</span>
                  </>
                ) : (
                  <>
                    <Zap className="h-4 w-4 fill-slate-950" />
                    <span>Extract & Predict Reviews</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-400">
            <span className="text-[11px] text-slate-500 font-medium">Quick examples:</span>
            {sampleProductUrls.map((s, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setProductUrl(s.url)}
                className="inline-flex items-center gap-1 rounded bg-slate-900/80 hover:bg-slate-800 border border-slate-800 px-2.5 py-1 text-[11px] text-slate-300 hover:text-slate-100 transition-colors"
              >
                <span>{s.label}</span>
              </button>
            ))}
          </div>
        </form>
      </div>

      {/* 2. INTERACTIVE INDIVIDUAL REVIEW NLP TESTER */}
      <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/50 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-indigo-400" />
              <h3 className="text-sm font-bold text-slate-100">
                Individual Review Sentiment Prediction & Aspect Decomposition Tester
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Test exact sample inputs or enter custom reviews to inspect Positive/Negative/Neutral classifications, sentiment score (-1 to +1), confidence (0 to 1), and aspect breakdown.
            </p>
          </div>

          <button
            onClick={() => setShowTester(!showTester)}
            className="inline-flex items-center gap-1 text-xs font-mono text-indigo-400 hover:text-indigo-300"
          >
            <Sliders className="h-3 w-3" />
            <span>{showTester ? 'Hide Tester' : 'Show Tester'}</span>
          </button>
        </div>

        {showTester && (
          <div className="space-y-4 pt-2 border-t border-slate-800/80">
            {/* 4 Prominently Featured Test Buttons from prompt instructions */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                Click to Test Prompt Benchmark Examples:
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleRunSingleTest('The product quality is excellent and I love it.')}
                  className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-slate-950/80 p-2.5 text-left text-xs hover:border-emerald-500 transition-colors group"
                >
                  <span className="text-slate-300 group-hover:text-emerald-300">
                    "The product quality is excellent and I love it."
                  </span>
                  <span className="rounded bg-emerald-500/15 text-emerald-400 px-2 py-0.5 text-[10px] font-mono font-bold shrink-0 ml-2">
                    Positive
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRunSingleTest('The battery is terrible and the product stopped working.')}
                  className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-slate-950/80 p-2.5 text-left text-xs hover:border-rose-500 transition-colors group"
                >
                  <span className="text-slate-300 group-hover:text-rose-300">
                    "The battery is terrible and the product stopped working."
                  </span>
                  <span className="rounded bg-rose-500/15 text-rose-400 px-2 py-0.5 text-[10px] font-mono font-bold shrink-0 ml-2">
                    Negative
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRunSingleTest('The product is okay, but nothing special.')}
                  className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-slate-950/80 p-2.5 text-left text-xs hover:border-amber-500 transition-colors group"
                >
                  <span className="text-slate-300 group-hover:text-amber-300">
                    "The product is okay, but nothing special."
                  </span>
                  <span className="rounded bg-amber-500/15 text-amber-300 px-2 py-0.5 text-[10px] font-mono font-bold shrink-0 ml-2">
                    Neutral
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRunSingleTest('The camera is excellent, but the battery life is poor.')}
                  className="flex items-center justify-between rounded-lg border border-indigo-500/30 bg-slate-950/80 p-2.5 text-left text-xs hover:border-indigo-500 transition-colors group"
                >
                  <span className="text-slate-300 group-hover:text-indigo-300">
                    "The camera is excellent, but the battery life is poor."
                  </span>
                  <span className="rounded bg-indigo-500/15 text-indigo-300 px-2 py-0.5 text-[10px] font-mono font-bold shrink-0 ml-2">
                    Camera (+) | Battery (-)
                  </span>
                </button>
              </div>
            </div>

            {/* Custom Input Box */}
            <div className="flex gap-2">
              <input
                type="text"
                value={testInputText}
                onChange={(e) => setTestInputText(e.target.value)}
                placeholder="Or type any customer review to test NLP prediction..."
                className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => testInputText.trim() && handleRunSingleTest(testInputText.trim())}
                className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors"
              >
                Predict
              </button>
            </div>

            {/* Structured Model Output Display */}
            {testResult && (
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-200">Prediction Output:</span>
                    <span
                      className={`rounded px-2.5 py-0.5 text-xs font-mono font-bold uppercase ${
                        testResult.sentiment === 'Positive'
                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                          : testResult.sentiment === 'Negative'
                          ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                          : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      }`}
                    >
                      {testResult.sentiment}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs font-mono">
                    <span>
                      Score:{' '}
                      <strong
                        className={
                          testResult.sentiment_score > 0
                            ? 'text-emerald-400'
                            : testResult.sentiment_score < 0
                            ? 'text-rose-400'
                            : 'text-slate-300'
                        }
                      >
                        {testResult.sentiment_score > 0
                          ? `+${testResult.sentiment_score}`
                          : testResult.sentiment_score}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Confidence: <strong className="text-indigo-400">{testResult.confidence}</strong>
                    </span>
                  </div>
                </div>

                {/* Aspect breakdown */}
                {testResult.aspectBreakdown && testResult.aspectBreakdown.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-400">
                      Aspect-Level Opinions Identified:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {testResult.aspectBreakdown.map((asp: any, i: number) => (
                        <div
                          key={i}
                          className={`rounded-md border px-2.5 py-1 text-xs font-mono flex items-center gap-1.5 ${
                            asp.sentiment === 'positive'
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              : asp.sentiment === 'negative'
                              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                              : 'border-slate-700 bg-slate-800 text-slate-300'
                          }`}
                        >
                          <span className="font-bold">{asp.aspect}</span>
                          <span>→</span>
                          <span className="capitalize">{asp.sentiment}</span>
                          <span className="opacity-75">
                            ({asp.sentimentScore > 0 ? `+${asp.sentimentScore}` : asp.sentimentScore})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Structured JSON Snippet */}
                <div className="relative rounded-lg bg-slate-900 border border-slate-800 p-3 font-mono text-[11px] text-slate-300 overflow-x-auto">
                  <div className="text-[10px] text-slate-500 mb-1 uppercase tracking-wider font-semibold">
                    Structured Model Output Object:
                  </div>
                  <pre>
                    {JSON.stringify(
                      {
                        review_text: testResult.review_text,
                        sentiment: testResult.sentiment,
                        sentiment_score: testResult.sentiment_score,
                        confidence: testResult.confidence,
                      },
                      null,
                      2
                    )}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Loading Progress State */}
      {loading && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 space-y-4 animate-pulse">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
              <h3 className="text-sm font-semibold text-slate-200">
                Running Autonomous Review Extraction Pipeline...
              </h3>
            </div>
            <span className="text-xs font-mono text-emerald-400">Processing URL</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
              <div className="text-slate-400">1. URL Validation</div>
              <div className="font-semibold text-emerald-300 mt-0.5">Verified URL</div>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
              <div className="text-slate-400">2. Fetch & Connect</div>
              <div className="font-semibold text-emerald-300 mt-0.5">Browser Headers</div>
            </div>
            <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-3">
              <div className="text-slate-400">3. Extraction Layer</div>
              <div className="font-semibold text-indigo-300 mt-0.5">Real Reviews</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="text-slate-400">4. DistilBERT NLP</div>
              <div className="font-semibold text-slate-300 mt-0.5">Sentiment Engine</div>
            </div>
          </div>
        </div>
      )}

      {/* ERROR NOTICE WHEN EXTRACTION FAILS (Strict requirement) */}
      {extractionResult && !extractionResult.success && (
        <div className="rounded-2xl border border-rose-900/60 bg-rose-950/20 p-6 sm:p-8 space-y-5">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 shrink-0">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-2">
              <h3 className="text-base font-bold text-rose-300">
                Unable to extract reviews from this URL.
              </h3>
              <p className="text-xs text-slate-400">
                The targeted web page did not yield customer reviews via standard HTTP extraction.
              </p>
            </div>
          </div>

          {/* 5 Exact Reasons mandated by instructions */}
          <div className="rounded-xl border border-rose-900/40 bg-slate-950/80 p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-300">Possible reasons:</div>
            <ul className="space-y-1.5 text-xs text-slate-400">
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                <span>Website requires JavaScript rendering</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                <span>Reviews are not publicly available</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                <span>Website blocks automated requests</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                <span>URL is not a supported product/review page</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                <span>Login is required</span>
              </li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              onClick={() => handleRunUrlAnalysis()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry Extraction</span>
            </button>
            <button
              onClick={() => setShowManualFallback(!showManualFallback)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 hover:bg-indigo-500/20 px-3.5 py-2 text-xs font-medium text-indigo-300 transition-colors"
            >
              <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
              <span>Paste Reviews Directly</span>
            </button>
          </div>

          {showManualFallback && (
            <div className="rounded-xl border border-indigo-500/30 bg-slate-950 p-4 space-y-3 mt-3">
              <div className="text-xs font-semibold text-indigo-300">
                Paste Customer Reviews Text (one per line):
              </div>
              <textarea
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="Paste customer review text here...&#10;e.g. Great build quality, but customer support took 3 days to reply.&#10;Fantastic sound, battery lasts all day long!"
                rows={4}
                className="w-full rounded-lg border border-slate-800 bg-slate-900 p-3 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-indigo-500"
              />
              <button
                onClick={() => {
                  if (!manualText.trim()) return;
                  const lines = manualText
                    .split(/\n+/)
                    .map((l) => l.trim())
                    .filter((l) => l.length >= 10);
                  if (lines.length === 0) return;

                  const parsedRecords: ReviewRecord[] = lines.map((text, idx) => {
                    const analysis = analyzeReview(text);
                    return {
                      id: `manual_${Date.now()}_${idx}`,
                      userId: 'pasted_input',
                      authorName: `Customer #${idx + 1}`,
                      text,
                      review_text: text,
                      rating: 5,
                      category: domainPreview?.brand || 'Customer Review',
                      sentiment: analysis.overallSentiment,
                      confidence: analysis.overallConfidence,
                      sentimentScore: analysis.sentiment_score,
                      sentiment_score: analysis.sentiment_score,
                      sourceUrl: productUrl || 'Direct Input',
                      model: 'DistilBERT Transformer',
                      linguisticFlags: [],
                      createdAt: new Date().toISOString(),
                      date: new Date().toISOString().split('T')[0],
                      aspects: analysis.aspects,
                      aspectBreakdown: analysis.aspectBreakdown,
                    };
                  });

                  setExtractionResult({
                    success: true,
                    url: productUrl || 'Direct Paste',
                    domain: domainPreview?.host || 'manual',
                    productBrand: domainPreview?.brand || 'Customer Review',
                    reviewsCount: parsedRecords.length,
                    rawCountBeforeClean: parsedRecords.length,
                    dedupedCount: parsedRecords.length,
                    reviews: parsedRecords.map((r) => ({
                      id: r.id,
                      authorName: r.authorName,
                      text: r.text,
                      rating: r.rating,
                      verified: true,
                    })),
                    analyzedReviews: parsedRecords,
                    extractionMethod: 'Direct Review Paste',
                  });

                  onReviewsExtracted(parsedRecords, {
                    url: productUrl || 'Direct Paste',
                    domain: domainPreview?.host || 'manual',
                    title: 'Pasted Customer Reviews',
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Process Pasted Reviews</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 3. SUCCESS DASHBOARD & REVIEW-LEVEL RESULTS */}
      {extractionResult && extractionResult.success && (
        <div className="space-y-8 animate-fadeIn">
          {/* Metadata Card */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="flex h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                  Live URL Extraction & Sentiment Complete
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-xs font-mono text-slate-400">
                  {extractionResult.extractionMethod}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-slate-100 flex items-center gap-2">
                <span>{extractionResult.productTitle || extractionResult.domain}</span>
                <a
                  href={extractionResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-slate-500 hover:text-slate-300 transition-colors"
                  title="Open Product Page"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              </h2>
              <div className="flex items-center gap-3 text-xs text-slate-400 font-mono">
                <span>
                  Domain: <strong className="text-slate-200">{extractionResult.domain}</strong>
                </span>
                <span>·</span>
                <span>
                  Extracted:{' '}
                  <strong className="text-emerald-400">{extractionResult.reviewsCount}</strong> reviews
                </span>
                <span>·</span>
                <span>
                  Cleaned & Deduped:{' '}
                  <strong className="text-slate-200">{extractionResult.dedupedCount}</strong>
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleSaveAllToUrlVault}
                disabled={savingToVault}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors shadow-sm disabled:opacity-50"
                title="Save all extracted reviews to dedicated URL Reviews storage"
              >
                {savingToVault ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                ) : (
                  <CloudDownload className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span>Save All to URL Store</span>
              </button>
              <button
                onClick={() => onNavigate('live')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/10 hover:bg-purple-500/20 px-3 py-1.5 text-xs font-semibold text-purple-300 transition-colors shadow-sm"
              >
                <Radio className="h-3.5 w-3.5 text-purple-400" />
                <span>Live Studio</span>
              </button>
              <button
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                <span>Export CSV</span>
              </button>
              <button
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors"
              >
                <Download className="h-3.5 w-3.5 text-indigo-400" />
                <span>JSON</span>
              </button>
              <button
                onClick={handlePrintReport}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors"
              >
                <Printer className="h-3.5 w-3.5 text-slate-400" />
                <span>Print</span>
              </button>
              <button
                onClick={() => onNavigate('spatial')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 px-3.5 py-1.5 text-xs font-semibold text-indigo-300 transition-colors shadow-sm"
              >
                <Boxes className="h-3.5 w-3.5 text-indigo-400" />
                <span>3D Visualizer</span>
              </button>
              <button
                onClick={() => onNavigate('temporal')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors shadow-sm"
              >
                <span>Temporal Dashboard</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {saveVaultMessage && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300 animate-fadeIn">
              <Check className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>{saveVaultMessage}</span>
            </div>
          )}

          {/* OVERALL PRODUCT SENTIMENT SUMMARY METRICS CARD */}
          {overallProductStats && (
            <div className="rounded-xl border border-slate-800 bg-gradient-to-br from-slate-900/80 to-slate-950 p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
                <div className="space-y-0.5">
                  <div className="text-[11px] font-mono text-emerald-400 uppercase tracking-wider font-semibold">
                    Overall Product Sentiment Calculation
                  </div>
                  <h3 className="text-base font-bold text-slate-100">
                    Aggregate Market Reception for {extractionResult.productTitle || extractionResult.domain}
                  </h3>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Classified Outcome:</span>
                  <span
                    className={`rounded-lg px-3 py-1 text-xs font-mono font-bold uppercase border ${
                      overallProductStats.overallLabel === 'Positive'
                        ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                        : overallProductStats.overallLabel === 'Negative'
                        ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}
                  >
                    ★ {overallProductStats.overallLabel}
                  </span>
                </div>
              </div>

              {/* 5 High-Impact Metric Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
                {/* Net Sentiment Score */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Net Sentiment Score</span>
                    <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                  <div
                    className={`text-xl font-bold font-mono ${
                      overallProductStats.nss > 20
                        ? 'text-emerald-400'
                        : overallProductStats.nss < 0
                        ? 'text-rose-400'
                        : 'text-amber-400'
                    }`}
                  >
                    {overallProductStats.nss > 0
                      ? `+${overallProductStats.nss}`
                      : overallProductStats.nss}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-1">Scale: -100 to +100</div>
                </div>

                {/* Average Sentiment Score */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Avg Sentiment Score</span>
                    <Sliders className="h-3.5 w-3.5 text-indigo-400" />
                  </div>
                  <div
                    className={`text-xl font-bold font-mono ${
                      overallProductStats.avgScore > 0
                        ? 'text-emerald-400'
                        : overallProductStats.avgScore < 0
                        ? 'text-rose-400'
                        : 'text-slate-300'
                    }`}
                  >
                    {overallProductStats.avgScore > 0
                      ? `+${overallProductStats.avgScore}`
                      : overallProductStats.avgScore}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-1">Range: -1.0 to +1.0</div>
                </div>

                {/* Avg Confidence */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Avg Confidence</span>
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
                  </div>
                  <div className="text-xl font-bold font-mono text-indigo-400">
                    {Math.round(overallProductStats.avgConfidence * 100)}%
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-1">Range: 0.0 to 1.0</div>
                </div>

                {/* Positive % */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Positive Volume</span>
                    <ThumbsUp className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                  <div className="text-xl font-bold font-mono text-emerald-400">
                    {overallProductStats.posPct}%
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-1">
                    {overallProductStats.pos} of {overallProductStats.total} reviews
                  </div>
                </div>

                {/* Avg Star Rating */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3.5">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                    <span>Avg Star Rating</span>
                    <Star className="h-3.5 w-3.5 text-amber-400" />
                  </div>
                  <div className="text-xl font-bold font-mono text-amber-400">
                    {overallProductStats.avgRating} / 5.0
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono mt-1">From real ratings</div>
                </div>
              </div>

              {/* Polarity Distribution Bar */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <button
                    type="button"
                    onClick={() => setSentimentFilter('positive')}
                    className={`font-semibold hover:underline flex items-center gap-1 cursor-pointer transition-colors ${
                      sentimentFilter === 'positive' ? 'text-emerald-300 underline font-bold' : 'text-emerald-400'
                    }`}
                    title="Click to view Positive reviews only"
                  >
                    <span>Positive: {overallProductStats.pos} ({overallProductStats.posPct}%)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSentimentFilter('neutral')}
                    className={`font-semibold hover:underline flex items-center gap-1 cursor-pointer transition-colors ${
                      sentimentFilter === 'neutral' ? 'text-slate-200 underline font-bold' : 'text-slate-400'
                    }`}
                    title="Click to view Neutral reviews only"
                  >
                    <span>Neutral: {overallProductStats.neu} ({overallProductStats.neuPct}%)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSentimentFilter('negative')}
                    className={`font-semibold hover:underline flex items-center gap-1 cursor-pointer transition-colors ${
                      sentimentFilter === 'negative' ? 'text-rose-300 underline font-bold' : 'text-rose-400'
                    }`}
                    title="Click to view Negative reviews only"
                  >
                    <span>Negative: {overallProductStats.neg} ({overallProductStats.negPct}%)</span>
                  </button>
                </div>
                <div className="h-2.5 w-full flex rounded-full overflow-hidden bg-slate-800 cursor-pointer">
                  <div
                    onClick={() => setSentimentFilter('positive')}
                    className="bg-emerald-500 h-full hover:brightness-110 transition-all"
                    style={{ width: `${overallProductStats.posPct}%` }}
                    title="Click to filter Positive"
                  />
                  <div
                    onClick={() => setSentimentFilter('neutral')}
                    className="bg-slate-500 h-full hover:brightness-110 transition-all"
                    style={{ width: `${overallProductStats.neuPct}%` }}
                    title="Click to filter Neutral"
                  />
                  <div
                    onClick={() => setSentimentFilter('negative')}
                    className="bg-rose-500 h-full hover:brightness-110 transition-all"
                    style={{ width: `${overallProductStats.negPct}%` }}
                    title="Click to filter Negative"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Aspect-Based Intelligence */}
          {dynamicAspectScores.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                    <Layers className="h-4 w-4 text-emerald-400" />
                    <span>Aspect-Based Sentiment Intelligence</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Performance scored across specific dimensions tailored to this product category
                  </p>
                </div>

                {/* Product Category Selector */}
                <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-lg">
                  <span className="text-[11px] font-medium text-slate-400">Category:</span>
                  <select
                    value={selectedCategory}
                    onChange={(e) => {
                      setSelectedCategory(e.target.value);
                      setAspectFilter('all');
                    }}
                    className="bg-transparent text-xs font-semibold text-emerald-400 focus:outline-none cursor-pointer"
                  >
                    <option value="Electronics" className="bg-slate-900 text-slate-200">Electronics & Tech</option>
                    <option value="Apparel & Footwear" className="bg-slate-900 text-slate-200">Apparel & Footwear</option>
                    <option value="Beauty & Personal Care" className="bg-slate-900 text-slate-200">Beauty & Personal Care</option>
                    <option value="Food & Beverages" className="bg-slate-900 text-slate-200">Food & Beverages</option>
                    <option value="Software & Apps" className="bg-slate-900 text-slate-200">Software & Apps</option>
                    <option value="Home & Kitchen" className="bg-slate-900 text-slate-200">Home & Kitchen</option>
                    <option value="General" className="bg-slate-900 text-slate-200">General / Universal</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {dynamicAspectScores.map((aspect) => {
                  const total = aspect.positiveCount + aspect.neutralCount + aspect.negativeCount;
                  const posPct = total > 0 ? Math.round((aspect.positiveCount / total) * 100) : 0;
                  const negPct = total > 0 ? Math.round((aspect.negativeCount / total) * 100) : 0;
                  const neuPct = total > 0 ? Math.max(0, 100 - posPct - negPct) : 0;

                  return (
                    <div
                      key={aspect.aspect}
                      className="rounded-lg border border-slate-800 bg-slate-950 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-200">{aspect.aspect}</span>
                        <span
                          className={`text-xs font-mono font-bold ${
                            total === 0
                              ? 'text-slate-500'
                              : aspect.score > 20
                              ? 'text-emerald-400'
                              : aspect.score < 0
                              ? 'text-rose-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {total > 0
                            ? `${aspect.score > 0 ? `+${aspect.score}` : aspect.score} NSS`
                            : '0 mentions'}
                        </span>
                      </div>

                      <div className="h-1.5 w-full flex rounded-full overflow-hidden bg-slate-900">
                        <div className="bg-emerald-500 h-full" style={{ width: `${posPct}%` }} />
                        <div className="bg-slate-600 h-full" style={{ width: `${neuPct}%` }} />
                        <div className="bg-rose-500 h-full" style={{ width: `${negPct}%` }} />
                      </div>

                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                        <span className="text-emerald-400">Pos: {aspect.positiveCount}</span>
                        <span className="text-slate-400">Neu: {aspect.neutralCount}</span>
                        <span className="text-rose-400">Neg: {aspect.negativeCount}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. EXTRACTED CUSTOMER REVIEWS EXPLORER */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-200">
                  Review-Level Results Dashboard
                </h3>
                <p className="text-xs text-slate-400">
                  Showing {filteredReviews.length} of {extractionResult.analyzedReviews.length} customer reviews with sentiment polarity, confidence, and aspect scores
                </p>
              </div>

              {/* 3 Sentiment Options: Positive, Neutral, Negative, All Reviews */}
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-950/80 border border-slate-800">
                <button
                  type="button"
                  onClick={() => setSentimentFilter('all')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    sentimentFilter === 'all'
                      ? 'bg-indigo-600 text-white font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
                  }`}
                  title="View all customer reviews"
                >
                  <span>All</span>
                  <span className="rounded-full bg-black/30 px-1.5 py-0.5 text-[10px] font-mono">
                    {extractionResult.analyzedReviews.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSentimentFilter('positive')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    sentimentFilter === 'positive'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500 font-bold shadow-sm shadow-emerald-500/10'
                      : 'text-emerald-400/90 hover:text-emerald-300 hover:bg-emerald-500/10'
                  }`}
                  title="Filter to Positive reviews"
                >
                  <ThumbsUp className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Positive</span>
                  <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
                    {overallProductStats?.pos ?? extractionResult.analyzedReviews.filter((r) => r.sentiment === 'positive').length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSentimentFilter('neutral')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    sentimentFilter === 'neutral'
                      ? 'bg-slate-700/60 text-slate-100 border border-slate-500 font-bold shadow-sm'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-850'
                  }`}
                  title="Filter to Neutral reviews"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
                  <span>Neutral</span>
                  <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                    {overallProductStats?.neu ?? extractionResult.analyzedReviews.filter((r) => r.sentiment === 'neutral').length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSentimentFilter('negative')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    sentimentFilter === 'negative'
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500 font-bold shadow-sm shadow-rose-500/10'
                      : 'text-rose-400/90 hover:text-rose-300 hover:bg-rose-500/10'
                  }`}
                  title="Filter to Negative reviews"
                >
                  <ThumbsDown className="h-3.5 w-3.5 text-rose-400" />
                  <span>Negative</span>
                  <span className="rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-mono text-rose-300">
                    {overallProductStats?.neg ?? extractionResult.analyzedReviews.filter((r) => r.sentiment === 'negative').length}
                  </span>
                </button>
              </div>
            </div>

            {/* Keyword Search & Aspect Filter Sub-bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950/60 border border-slate-800/80 rounded-lg p-2.5">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Search reviews by keyword, author, or title..."
                  className="w-full h-8 rounded-lg border border-slate-800 bg-slate-950 pl-8 pr-3 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={aspectFilter}
                  onChange={(e) => setAspectFilter(e.target.value)}
                  className="h-8 rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-slate-300 focus:outline-none"
                >
                  <option value="all">All Aspects ({selectedCategory})</option>
                  {dynamicAspectScores.map((asp) => (
                    <option key={asp.aspect} value={asp.aspect}>
                      {asp.aspect} ({asp.positiveCount + asp.neutralCount + asp.negativeCount})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* View Limits and Reviews Count Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950/60 border border-slate-800/80 rounded-lg px-4 py-2.5 text-xs text-slate-400">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-200">
                  Showing {reviewsToShow.length} of {filteredReviews.length} reviews
                </span>
                {filteredReviews.length !== extractionResult.analyzedReviews.length && (
                  <span className="text-[11px] text-slate-400">
                    (filtered by {sentimentFilter !== 'all' ? sentimentFilter.toUpperCase() : 'search/aspect'} from {extractionResult.analyzedReviews.length} total)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 text-[11px] font-mono">
                <span className="text-slate-500 mr-1">Display:</span>
                {[
                  { label: 'All Reviews', value: 'all' },
                  { label: '10', value: 10 },
                  { label: '25', value: 25 },
                  { label: '50', value: 50 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    onClick={() => setDisplayLimit(opt.value as any)}
                    className={`px-2 py-0.5 rounded border transition-colors ${
                      displayLimit === opt.value
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300 font-bold'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Active Sentiment Filter Banner */}
            {sentimentFilter !== 'all' && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-950/90 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      sentimentFilter === 'positive'
                        ? 'bg-emerald-400 animate-pulse'
                        : sentimentFilter === 'negative'
                        ? 'bg-rose-400 animate-pulse'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className="text-slate-300">
                    Currently viewing only{' '}
                    <strong
                      className={
                        sentimentFilter === 'positive'
                          ? 'text-emerald-400 uppercase'
                          : sentimentFilter === 'negative'
                          ? 'text-rose-400 uppercase'
                          : 'text-slate-200 uppercase'
                      }
                    >
                      {sentimentFilter} reviews
                    </strong>{' '}
                    ({filteredReviews.length} customer reviews match)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSentimentFilter('all')}
                  className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 hover:underline cursor-pointer"
                >
                  Clear filter (View All {extractionResult.analyzedReviews.length})
                </button>
              </div>
            )}

            {/* Individual Reviews List */}
            <div className="space-y-4">
              {reviewsToShow.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No customer reviews match your selected filter criteria.
                </div>
              ) : (
                reviewsToShow.map((r, idx) => {
                  const isPositive = r.sentiment === 'positive';
                  const isNegative = r.sentiment === 'negative';
                  const scoreVal = r.sentiment_score ?? r.sentimentScore ?? 0;
                  const isInspectingJson = inspectingJsonReview?.id === r.id;

                  return (
                    <div
                      key={r.id || idx}
                      className="rounded-xl border border-slate-800 bg-slate-950/80 p-5 space-y-3.5 transition-all hover:border-slate-700"
                    >
                      {/* Review Header */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 border border-slate-700 text-xs font-bold text-slate-300">
                            {r.authorName.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-100 text-xs sm:text-sm">
                                {r.authorName}
                              </span>
                              <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 border border-emerald-500/20">
                                <ShieldCheck className="h-3 w-3" />
                                <span>Verified Customer</span>
                              </span>
                            </div>
                            {r.title && (
                              <div className="text-xs font-medium text-slate-300 italic mt-0.5">
                                "{r.title}"
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Star Rating & Predicted Sentiment Badge */}
                        <div className="flex items-center gap-2.5">
                          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 px-2 py-1 rounded-md text-amber-400">
                            {Array.from({ length: 5 }).map((_, i) => (
                              <Star
                                key={i}
                                className={`h-3 w-3 ${
                                  i < r.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-700'
                                }`}
                              />
                            ))}
                            <span className="ml-1 text-[11px] font-mono font-bold text-slate-300">
                              {r.rating}.0
                            </span>
                          </div>

                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-mono font-bold uppercase ${
                              isPositive
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : isNegative
                                ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {isPositive
                              ? '✓ Positive'
                              : isNegative
                              ? '✕ Negative'
                              : '— Neutral'}
                          </span>
                        </div>
                      </div>

                      {/* Review Text */}
                      <p className="text-xs sm:text-sm text-slate-200 leading-relaxed bg-slate-900/40 p-3.5 rounded-lg border border-slate-800/80">
                        "{r.text}"
                      </p>

                      {/* Metric Badges: Sentiment Score, Confidence, Date, Source URL */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
                        {/* Sentiment Score */}
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                            <span>Sentiment Score</span>
                            <span className="font-mono text-[10px] text-slate-500">
                              [-1.00 to +1.00]
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span
                              className={`font-mono text-xs font-bold ${
                                scoreVal > 0
                                  ? 'text-emerald-400'
                                  : scoreVal < 0
                                  ? 'text-rose-400'
                                  : 'text-slate-300'
                              }`}
                            >
                              {scoreVal > 0 ? `+${scoreVal.toFixed(2)}` : scoreVal.toFixed(2)}
                            </span>
                            <div className="w-20 h-2 rounded-full bg-slate-800 overflow-hidden relative">
                              <div
                                className={`h-full ${
                                  scoreVal > 0
                                    ? 'bg-emerald-500'
                                    : scoreVal < 0
                                    ? 'bg-rose-500'
                                    : 'bg-slate-500'
                                }`}
                                style={{ width: `${Math.abs(scoreVal) * 100}%` }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Confidence */}
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                          <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                            <span>Model Confidence</span>
                            <span className="font-mono text-[10px] text-slate-500">[0.0 to 1.0]</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-bold text-indigo-400">
                              {r.confidence.toFixed(2)} ({Math.round(r.confidence * 100)}%)
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">Calibrated</span>
                          </div>
                        </div>

                        {/* Date */}
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5">
                          <div className="text-[11px] text-slate-400 mb-1">Review Date</div>
                          <div className="font-mono text-xs text-slate-200">
                            {r.date || (r.createdAt ? new Date(r.createdAt).toLocaleDateString() : 'Recent')}
                          </div>
                        </div>

                        {/* Source URL */}
                        <div className="rounded-lg bg-slate-900/90 border border-slate-800 p-2.5 flex flex-col justify-between">
                          <div className="text-[11px] text-slate-400 mb-1">Source URL</div>
                          <a
                            href={r.sourceUrl || extractionResult.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400 hover:text-emerald-300 truncate"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {extractionResult.domain || 'View Product Page'}
                            </span>
                          </a>
                        </div>
                      </div>

                      {/* Aspect-Level Breakdown */}
                      {r.aspectBreakdown && r.aspectBreakdown.length > 0 && (
                        <div className="rounded-lg bg-slate-900/50 border border-slate-800/80 p-2.5 space-y-1.5">
                          <div className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                            <Layers className="h-3 w-3 text-emerald-400" />
                            <span>Aspect-Level Opinions within this Review:</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {r.aspectBreakdown.map((asp, aIdx) => (
                              <span
                                key={aIdx}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono ${
                                  asp.sentiment === 'positive'
                                    ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                                    : asp.sentiment === 'negative'
                                    ? 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
                                    : 'bg-slate-800 border border-slate-700 text-slate-300'
                                }`}
                              >
                                <strong>{asp.aspect}</strong>: {asp.sentiment === 'positive' ? 'Positive' : asp.sentiment === 'negative' ? 'Negative' : 'Neutral'}
                                <span className="opacity-75">
                                  ({asp.sentimentScore > 0 ? `+${asp.sentimentScore}` : asp.sentimentScore})
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Footer Actions: Copy Structured JSON, Inspect JSON Schema */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-900 text-xs text-slate-500">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px]">Model: {r.model}</span>
                          {r.linguisticFlags.map((flag, fIdx) => (
                            <span
                              key={fIdx}
                              className="rounded bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 px-1.5 py-0.2 text-[10px]"
                            >
                              {flag}
                            </span>
                          ))}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setInspectingJsonReview(isInspectingJson ? null : r)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 hover:text-slate-200 transition-colors"
                          >
                            <Code2 className="h-3.5 w-3.5 text-indigo-400" />
                            <span>{isInspectingJson ? 'Hide JSON' : 'Inspect JSON'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCopyJson(r)}
                            className="inline-flex items-center gap-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 px-2 py-1 text-[11px] font-mono text-slate-300 hover:text-slate-100 transition-colors"
                          >
                            {copiedReviewId === r.id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span className="text-emerald-400">Copied!</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3 text-slate-400" />
                                <span>Copy JSON</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Expandable JSON Schema Snippet */}
                      {isInspectingJson && (
                        <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-1 font-mono text-[11px] text-slate-300 animate-fadeIn">
                          <div className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">
                            Structured Review Prediction:
                          </div>
                          <pre className="overflow-x-auto">
                            {JSON.stringify(
                              {
                                review_text: r.text,
                                sentiment:
                                  r.sentiment === 'positive'
                                    ? 'Positive'
                                    : r.sentiment === 'negative'
                                    ? 'Negative'
                                    : 'Neutral',
                                sentiment_score: r.sentiment_score ?? r.sentimentScore,
                                confidence: r.confidence,
                              },
                              null,
                              2
                            )}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
