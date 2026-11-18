import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  Filter,
  Globe,
  History,
  Layers,
  Package,
  PlusCircle,
  Search,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { ProductExtractionHistoryRecord } from '../types/nlp.ts';

interface ReviewHistoryTabProps {
  history: ProductExtractionHistoryRecord[];
  selectedExtractionId?: string | null;
  onSelectExtraction: (record: ProductExtractionHistoryRecord) => void;
  onDeleteExtraction: (extractionId: string) => Promise<void>;
  onClearAllHistory: () => Promise<void>;
  onNavigateToExtractor?: () => void;
}

type SortOption = 'newest' | 'oldest' | 'most_reviews' | 'highest_rating';
type DateRangeFilter = 'all' | 'today' | '7d' | '30d' | 'custom';

export const ReviewHistoryTab: React.FC<ReviewHistoryTabProps> = ({
  history,
  selectedExtractionId,
  onSelectExtraction,
  onDeleteExtraction,
  onClearAllHistory,
  onNavigateToExtractor,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('all');
  const [customDate, setCustomDate] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [expandedPreviewId, setExpandedPreviewId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showClearAllModal, setShowClearAllModal] = useState(false);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Distinct platforms in saved history
  const platforms = useMemo(() => {
    const set = new Set<string>();
    history.forEach((rec) => {
      if (rec.platform) set.add(rec.platform);
    });
    return Array.from(set).sort();
  }, [history]);

  // Global summary metrics across all saved history
  const globalStats = useMemo(() => {
    const totalProducts = history.length;
    const totalReviews = history.reduce((sum, rec) => sum + (rec.reviewCount || 0), 0);
    const totalPositive = history.reduce((sum, rec) => sum + (rec.sentimentCounts?.positive || 0), 0);
    const totalNegative = history.reduce((sum, rec) => sum + (rec.sentimentCounts?.negative || 0), 0);
    const totalNeutral = history.reduce((sum, rec) => sum + (rec.sentimentCounts?.neutral || 0), 0);

    const recordsWithRating = history.filter(
      (rec) => typeof rec.averageRating === 'number' && !isNaN(rec.averageRating) && rec.averageRating > 0
    );
    const overallAvgRating =
      recordsWithRating.length > 0
        ? Number(
            (
              recordsWithRating.reduce((sum, rec) => sum + (rec.averageRating || 0), 0) /
              recordsWithRating.length
            ).toFixed(1)
          )
        : null;

    return {
      totalProducts,
      totalReviews,
      totalPositive,
      totalNegative,
      totalNeutral,
      overallAvgRating,
      platformsCount: platforms.length,
    };
  }, [history, platforms.length]);

  // Filtered and sorted history list
  const filteredHistory = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    const filtered = history.filter((rec) => {
      // 1. Search by product name, platform, domain, or URL
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = (rec.productName || '').toLowerCase().includes(q);
        const matchesPlatform = (rec.platform || '').toLowerCase().includes(q);
        const matchesUrl = (rec.productUrl || '').toLowerCase().includes(q);
        const matchesId = (rec.productId || '').toLowerCase().includes(q);
        if (!matchesName && !matchesPlatform && !matchesUrl && !matchesId) {
          return false;
        }
      }

      // 2. Filter by platform
      if (platformFilter !== 'all' && rec.platform !== platformFilter) {
        return false;
      }

      // 3. Filter by extraction date
      if (dateFilter !== 'all') {
        const recTime = new Date(rec.extractedAt).getTime();
        if (isNaN(recTime)) return false;

        if (dateFilter === 'today') {
          if (recTime < startOfToday) return false;
        } else if (dateFilter === '7d') {
          if (now.getTime() - recTime > 7 * 24 * 60 * 60 * 1000) return false;
        } else if (dateFilter === '30d') {
          if (now.getTime() - recTime > 30 * 24 * 60 * 60 * 1000) return false;
        } else if (dateFilter === 'custom' && customDate) {
          const recDateStr = new Date(rec.extractedAt).toISOString().split('T')[0];
          if (recDateStr !== customDate) return false;
        }
      }

      return true;
    });

    // 4. Sort newest-to-oldest, oldest-to-newest, most_reviews, highest_rating
    return [...filtered].sort((a, b) => {
      const timeA = new Date(a.extractedAt).getTime() || 0;
      const timeB = new Date(b.extractedAt).getTime() || 0;

      if (sortBy === 'newest') return timeB - timeA;
      if (sortBy === 'oldest') return timeA - timeB;
      if (sortBy === 'most_reviews') return (b.reviewCount || 0) - (a.reviewCount || 0);
      if (sortBy === 'highest_rating') return (b.averageRating || 0) - (a.averageRating || 0);
      return timeB - timeA;
    });
  }, [history, searchQuery, platformFilter, dateFilter, customDate, sortBy]);

  const formatDateTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return isoString;
      return d.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return isoString;
    }
  };

  const handleExportCsv = (rec: ProductExtractionHistoryRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    const headers = [
      'Extraction_ID',
      'Product_Name',
      'Platform',
      'Product_URL',
      'Review_ID',
      'Reviewer',
      'Rating',
      'Date',
      'Sentiment',
      'Sentiment_Score',
      'Confidence',
      'Headline',
      'Review_Text',
    ];
    const rows = (rec.analyzedReviews || []).map((r) => [
      rec.extractionId,
      `"${(rec.productName || '').replace(/"/g, '""')}"`,
      `"${(rec.platform || '').replace(/"/g, '""')}"`,
      `"${(rec.productUrl || '').replace(/"/g, '""')}"`,
      r.id,
      `"${(r.authorName || '').replace(/"/g, '""')}"`,
      r.rating ?? '',
      `"${(r.date || '').replace(/"/g, '""')}"`,
      r.sentiment.toUpperCase(),
      (r.sentimentScore ?? 0).toFixed(3),
      (r.confidence * 100).toFixed(1) + '%',
      `"${(r.title || '').replace(/"/g, '""')}"`,
      `"${(r.text || '').replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeSlug = (rec.productName || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40);
    link.href = url;
    link.setAttribute('download', `${safeSlug}_reviews_${rec.extractionId}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportJson = (rec: ProductExtractionHistoryRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    const payload = {
      extractionId: rec.extractionId,
      productName: rec.productName,
      productUrl: rec.productUrl,
      platform: rec.platform,
      extractedAt: rec.extractedAt,
      extractionStatus: rec.extractionStatus,
      reviewCount: rec.reviewCount,
      averageRating: rec.averageRating,
      sentimentCounts: rec.sentimentCounts,
      aspectScores: rec.aspectScores,
      insights: rec.insights,
      reviews: rec.analyzedReviews,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeSlug = (rec.productName || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40);
    link.href = url;
    link.setAttribute('download', `${safeSlug}_analysis_${rec.extractionId}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleConfirmDeleteSingle = async (extractionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setIsDeletingId(extractionId);
    try {
      await onDeleteExtraction(extractionId);
      setConfirmDeleteId(null);
      if (expandedPreviewId === extractionId) {
        setExpandedPreviewId(null);
      }
    } finally {
      setIsDeletingId(null);
    }
  };

  const handleConfirmClearAll = async () => {
    setIsClearingAll(true);
    try {
      await onClearAllHistory();
      setShowClearAllModal(false);
      setExpandedPreviewId(null);
      setConfirmDeleteId(null);
    } finally {
      setIsClearingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-slate-900/90 border border-slate-800/80 rounded-2xl p-6 shadow-xl relative overflow-hidden">
        <div className="absolute -right-12 -top-12 w-56 h-56 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-xs font-semibold mb-2">
              <Database className="w-3.5 h-3.5" />
              PERMANENT MULTI-PRODUCT EXTRACTION ARCHIVE
            </div>
            <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
              <History className="w-6 h-6 text-indigo-400" />
              Product Review Extraction History
            </h2>
            <p className="text-sm text-slate-400 mt-1 max-w-3xl">
              Every extracted product URL and its complete customer review dataset, sentiment breakdown, and aspect-level intelligence are permanently saved under a unique extraction ID. Click any historical product to inspect its reviews and dashboard instantly without re-scraping.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onNavigateToExtractor && (
              <button
                onClick={onNavigateToExtractor}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white text-xs font-semibold shadow-lg shadow-indigo-600/25 transition-all cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Extract New Product URL
              </button>
            )}
            {history.length > 0 && (
              <button
                onClick={() => setShowClearAllModal(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 text-xs font-semibold transition-all cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Delete All History
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-5 border-t border-slate-800/80">
          <div className="bg-slate-950/70 border border-slate-800/70 rounded-xl p-3.5">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-indigo-400" />
              Saved Products
            </div>
            <div className="text-2xl font-bold text-white mt-1">{globalStats.totalProducts}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Across {globalStats.platformsCount} {globalStats.platformsCount === 1 ? 'platform' : 'platforms'}
            </div>
          </div>

          <div className="bg-slate-950/70 border border-slate-800/70 rounded-xl p-3.5">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              Total Archived Reviews
            </div>
            <div className="text-2xl font-bold text-white mt-1">{globalStats.totalReviews.toLocaleString()}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Permanently stored in database</div>
          </div>

          <div className="bg-slate-950/70 border border-slate-800/70 rounded-xl p-3.5">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
              <ThumbsUp className="w-3.5 h-3.5 text-emerald-400" />
              Sentiment Breakdown
            </div>
            <div className="flex items-center gap-2 mt-1.5 text-xs font-semibold">
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                +{globalStats.totalPositive}
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                ~{globalStats.totalNeutral}
              </span>
              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30">
                -{globalStats.totalNegative}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1">Positive / Neutral / Negative</div>
          </div>

          <div className="bg-slate-950/70 border border-slate-800/70 rounded-xl p-3.5">
            <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 text-amber-400" />
              Average Star Rating
            </div>
            <div className="text-2xl font-bold text-white mt-1 flex items-center gap-1.5">
              {globalStats.overallAvgRating !== null ? (
                <>
                  <span>{globalStats.overallAvgRating.toFixed(1)}</span>
                  <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                </>
              ) : (
                <span className="text-sm text-slate-400">N/A</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">From available product ratings</div>
          </div>
        </div>
      </div>

      {/* Search, Filter & Sort Controls */}
      <div className="bg-slate-900/90 border border-slate-800/80 rounded-2xl p-4 shadow-lg">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          {/* Search by Product Name / URL */}
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search history by product name, website, or URL..."
              className="w-full pl-10 pr-9 py-2.5 bg-slate-950/90 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter by Website / Platform */}
          <div className="md:col-span-2 flex items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-2">
            <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="w-full bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-slate-900">
                All Platforms ({history.length})
              </option>
              {platforms.map((p) => (
                <option key={p} value={p} className="bg-slate-900">
                  {p}
                </option>
              ))}
            </select>
          </div>

          {/* Filter by Extraction Date */}
          <div className="md:col-span-3 flex items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as DateRangeFilter)}
              className="w-full bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-slate-900">
                All Extraction Dates
              </option>
              <option value="today" className="bg-slate-900">
                Extracted Today
              </option>
              <option value="7d" className="bg-slate-900">
                Last 7 Days
              </option>
              <option value="30d" className="bg-slate-900">
                Last 30 Days
              </option>
              <option value="custom" className="bg-slate-900">
                Specific Date...
              </option>
            </select>
            {dateFilter === 'custom' && (
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-[11px] text-slate-200 focus:outline-none"
              />
            )}
          </div>

          {/* Sort Order (Newest to Oldest / Oldest to Newest) */}
          <div className="md:col-span-2 flex items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-2">
            <ArrowUpDown className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="w-full bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value="newest" className="bg-slate-900">
                Newest to Oldest
              </option>
              <option value="oldest" className="bg-slate-900">
                Oldest to Newest
              </option>
              <option value="most_reviews" className="bg-slate-900">
                Most Reviews
              </option>
              <option value="highest_rating" className="bg-slate-900">
                Highest Rating
              </option>
            </select>
          </div>
        </div>
      </div>

      {/* Empty State */}
      {history.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-12 text-center">
          <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mx-auto mb-4">
            <History className="w-7 h-7 text-indigo-400" />
          </div>
          <h3 className="text-lg font-bold text-white">No Saved Product Extractions Yet</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto mt-1.5 leading-relaxed">
            When you extract customer reviews from any supported product URL (Amazon, Flipkart, Walmart, Steam, Apple App Store, Trustpilot, etc.), the product and all its analyzed reviews will be permanently saved here.
          </p>
          {onNavigateToExtractor && (
            <button
              onClick={onNavigateToExtractor}
              className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-all cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Extract Your First Product URL
            </button>
          )}
        </div>
      ) : filteredHistory.length === 0 ? (
        <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-10 text-center">
          <p className="text-sm font-semibold text-slate-300">No historical products match your current search or date filter.</p>
          <button
            onClick={() => {
              setSearchQuery('');
              setPlatformFilter('all');
              setDateFilter('all');
              setCustomDate('');
            }}
            className="mt-3 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-indigo-300 transition-colors cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        /* Saved Product History Cards */
        <div className="space-y-4">
          {filteredHistory.map((rec) => {
            const isSelected = selectedExtractionId === rec.extractionId;
            const isExpanded = expandedPreviewId === rec.extractionId;
            const isConfirmingDelete = confirmDeleteId === rec.extractionId;
            const hasValidImage = Boolean(rec.productImage && !brokenImages[rec.extractionId]);

            return (
              <div
                key={rec.extractionId}
                className={`bg-slate-900/90 border rounded-2xl p-5 transition-all shadow-lg ${
                  isSelected
                    ? 'border-indigo-500/80 ring-1 ring-indigo-500/40 bg-indigo-950/15'
                    : 'border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  {/* Left: Product Image + Product Metadata */}
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    {/* Product Thumbnail or Platform Badge */}
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden relative">
                      {hasValidImage ? (
                        <img
                          src={rec.productImage}
                          alt={rec.productName}
                          onError={() =>
                            setBrokenImages((prev) => ({ ...prev, [rec.extractionId]: true }))
                          }
                          className="w-full h-full object-contain p-1.5 bg-white/95"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center text-center p-2">
                          <Package className="w-6 h-6 text-indigo-400 mb-1" />
                          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider line-clamp-1">
                            {rec.platform.split(' ')[0]}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[11px] font-semibold">
                          <Globe className="w-3 h-3" />
                          {rec.platform}
                        </span>

                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider ${
                            rec.extractionStatus === 'success'
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {rec.extractionStatus === 'partial' ? 'Partial Scope' : 'Verified Extraction'}
                        </span>

                        {isSelected && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold uppercase tracking-wider">
                            Currently Loaded in Dashboard
                          </span>
                        )}

                        <span className="text-[11px] text-slate-500 font-mono">
                          ID: {rec.extractionId}
                        </span>
                      </div>

                      <h3
                        onClick={() => onSelectExtraction(rec)}
                        className="text-base sm:text-lg font-bold text-white hover:text-indigo-300 transition-colors cursor-pointer line-clamp-1"
                        title={rec.productName}
                      >
                        {rec.productName}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs text-slate-400">
                        <a
                          href={rec.productUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 truncate max-w-xs sm:max-w-md"
                          title={rec.productUrl}
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{rec.productUrl}</span>
                        </a>

                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <Clock className="w-3.5 h-3.5 text-slate-500" />
                          {formatDateTime(rec.extractedAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Center: Extracted Review Count, Average Rating & Sentiment Counts */}
                  <div className="grid grid-cols-3 sm:grid-cols-3 gap-2.5 lg:w-auto shrink-0 border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-800/80">
                    {/* Review Count */}
                    <div className="bg-slate-950/80 border border-slate-800/80 rounded-xl px-3.5 py-2.5 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">
                        Reviews
                      </div>
                      <div className="text-lg font-bold text-white mt-0.5">
                        {rec.reviewCount}
                      </div>
                    </div>

                    {/* Average Rating */}
                    <div className="bg-slate-950/80 border border-slate-800/80 rounded-xl px-3.5 py-2.5 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">
                        Avg Rating
                      </div>
                      <div className="text-lg font-bold text-amber-400 mt-0.5 flex items-center justify-center gap-1">
                        {rec.averageRating !== null && rec.averageRating !== undefined ? (
                          <>
                            <span>{rec.averageRating.toFixed(1)}</span>
                            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          </>
                        ) : (
                          <span className="text-xs text-slate-500">N/A</span>
                        )}
                      </div>
                    </div>

                    {/* Positive / Neutral / Negative Counts */}
                    <div className="bg-slate-950/80 border border-slate-800/80 rounded-xl px-3.5 py-2.5 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">
                        Pos / Neu / Neg
                      </div>
                      <div className="flex items-center justify-center gap-1.5 mt-1 text-xs font-bold">
                        <span className="text-emerald-400" title="Positive Reviews">
                          {rec.sentimentCounts?.positive ?? 0}
                        </span>
                        <span className="text-slate-600">/</span>
                        <span className="text-amber-300" title="Neutral Reviews">
                          {rec.sentimentCounts?.neutral ?? 0}
                        </span>
                        <span className="text-slate-600">/</span>
                        <span className="text-rose-400" title="Negative Reviews">
                          {rec.sentimentCounts?.negative ?? 0}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right: Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => onSelectExtraction(rec)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
                    >
                      <BarChart3 className="w-3.5 h-3.5" />
                      Open Product Dashboard
                    </button>

                    <button
                      onClick={() =>
                        setExpandedPreviewId(isExpanded ? null : rec.extractionId)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                      title="Quick preview of saved reviews"
                    >
                      <Eye className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Preview</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      onClick={(e) => handleExportCsv(rec, e)}
                      className="inline-flex items-center gap-1 px-2.5 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer"
                      title="Export this product's reviews as CSV"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="hidden sm:inline">CSV</span>
                    </button>

                    <button
                      onClick={(e) => handleExportJson(rec, e)}
                      className="inline-flex items-center gap-1 px-2.5 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer"
                      title="Export this product's complete analysis as JSON"
                    >
                      <FileJson className="w-3.5 h-3.5 text-cyan-400" />
                      <span className="hidden sm:inline">JSON</span>
                    </button>

                    {/* Delete Single Product Record with Confirmation */}
                    {isConfirmingDelete ? (
                      <div className="inline-flex items-center gap-1.5 bg-rose-950/60 border border-rose-500/40 rounded-xl px-2.5 py-1.5">
                        <span className="text-[11px] text-rose-200 font-semibold">Delete?</span>
                        <button
                          onClick={(e) => handleConfirmDeleteSingle(rec.extractionId, e)}
                          disabled={isDeletingId === rec.extractionId}
                          className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isDeletingId === rec.extractionId ? '...' : 'Yes'}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(rec.extractionId);
                        }}
                        className="p-2.5 rounded-xl bg-slate-800/60 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 border border-transparent hover:border-rose-500/30 transition-all cursor-pointer"
                        title="Delete this product extraction record"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Sentiment Progress Bar & Top Aspects Strip */}
                <div className="mt-4 pt-3 border-t border-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex-1 max-w-md">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                      <span className="text-emerald-400 font-medium">
                        {rec.sentimentCounts?.positivePct ?? 0}% Positive
                      </span>
                      <span className="text-amber-300 font-medium">
                        {rec.sentimentCounts?.neutralPct ?? 0}% Neutral
                      </span>
                      <span className="text-rose-400 font-medium">
                        {rec.sentimentCounts?.negativePct ?? 0}% Negative
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
                      <div
                        style={{ width: `${rec.sentimentCounts?.positivePct ?? 0}%` }}
                        className="bg-emerald-500 h-full"
                      />
                      <div
                        style={{ width: `${rec.sentimentCounts?.neutralPct ?? 0}%` }}
                        className="bg-amber-400 h-full"
                      />
                      <div
                        style={{ width: `${rec.sentimentCounts?.negativePct ?? 0}%` }}
                        className="bg-rose-500 h-full"
                      />
                    </div>
                  </div>

                  {/* Aspect Chips */}
                  {Array.isArray(rec.aspectScores) && rec.aspectScores.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {rec.aspectScores.slice(0, 4).map((asp) => {
                        const mentions =
                          (asp.positiveCount || 0) + (asp.neutralCount || 0) + (asp.negativeCount || 0);
                        const posPct = mentions > 0 ? Math.round(((asp.positiveCount || 0) / mentions) * 100) : 0;
                        return (
                          <span
                            key={asp.aspect}
                            className={`text-[10px] px-2 py-0.5 rounded-md border font-medium ${
                              asp.score > 10
                                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                                : asp.score < -10
                                ? 'bg-rose-500/10 text-rose-300 border-rose-500/20'
                                : 'bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                          >
                            {asp.aspect}: {posPct}% pos ({mentions})
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Expandable Inline Review List Preview */}
                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-800/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-2">
                        <Layers className="w-3.5 h-3.5" />
                        Saved Customer Reviews for {rec.productName} ({rec.analyzedReviews.length} total)
                      </h4>
                      <button
                        onClick={() => onSelectExtraction(rec)}
                        className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold cursor-pointer"
                      >
                        Open Full Interactive Filter & Aspect View →
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-96 overflow-y-auto pr-1">
                      {rec.analyzedReviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="bg-slate-950/90 border border-slate-800/80 rounded-xl p-3.5 flex flex-col justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-bold text-slate-200 truncate">
                                {rev.authorName}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {rev.rating && (
                                  <span className="text-[11px] font-bold text-amber-400 flex items-center gap-0.5">
                                    {rev.rating}★
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    rev.sentiment === 'positive'
                                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                      : rev.sentiment === 'negative'
                                      ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                  }`}
                                >
                                  {rev.sentiment}
                                </span>
                              </div>
                            </div>
                            {rev.title && (
                              <div className="text-xs font-semibold text-white mb-1">{rev.title}</div>
                            )}
                            <p className="text-xs text-slate-300 leading-relaxed line-clamp-3">
                              {rev.text}
                            </p>
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-900">
                            <span>{rev.date || 'Verified Review'}</span>
                            <span>Confidence: {Math.round((rev.confidence || 0.85) * 100)}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Explicit Confirmation Modal for "Delete All History" */}
      {showClearAllModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-white">Delete All Extraction History?</h3>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              This will permanently remove all <strong>{history.length}</strong> saved product extractions and their <strong>{globalStats.totalReviews}</strong> archived customer reviews from your history database. This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-3 mt-6">
              <button
                onClick={() => setShowClearAllModal(false)}
                disabled={isClearingAll}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmClearAll}
                disabled={isClearingAll}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold shadow-lg shadow-rose-600/25 transition-all cursor-pointer disabled:opacity-50"
              >
                {isClearingAll ? 'Deleting All Records...' : 'Yes, Delete All History'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
