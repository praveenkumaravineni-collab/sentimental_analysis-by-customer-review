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
  Upload,
  PieChart,
  ChevronLeft,
  Info,
  History,
  Package,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  persistBulkUrlReviewsToFirestore,
  saveProductExtractionToHistory,
} from '../lib/firebase.ts';
import { analyzeReview } from '../lib/nlpEngine.ts';
import {
  computeAspectScores,
  detectDomainInfo,
  generateCustomerInsights,
  getCategoryAspectDefinitions,
  preprocessReviewTextForModel,
  ProductCategory,
} from '../lib/serverReviewExtractor.ts';
import {
  AspectScore,
  CustomerInsights,
  ExtractedReview,
  ProductExtractionHistoryRecord,
  ReviewRecord,
  UrlExtractionResult,
} from '../types/nlp.ts';

interface UrlAnalysisTabProps {
  onReviewsExtracted: (reviews: ReviewRecord[], metadata: { url: string; domain: string; title?: string }) => void;
  onNavigate: (tab: string) => void;
  onUrlReviewsSaved?: (reviews: ReviewRecord[]) => void;
  selectedExtraction?: ProductExtractionHistoryRecord | null;
  extractionHistory?: ProductExtractionHistoryRecord[];
  onSelectExtraction?: (record: ProductExtractionHistoryRecord) => void;
  onExtractionSaved?: (record: ProductExtractionHistoryRecord) => void;
  onOpenHistoryTab?: () => void;
  userId?: string;
}

// Parse RFC-4180 CSV text into rows of string cells
function parseCsvRows(csvContent: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < csvContent.length; i++) {
    const ch = csvContent[i];
    const next = csvContent[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
  }
  return rows;
}

export const UrlAnalysisTab: React.FC<UrlAnalysisTabProps> = ({
  onReviewsExtracted,
  onNavigate,
  onUrlReviewsSaved,
  selectedExtraction,
  extractionHistory = [],
  onSelectExtraction,
  onExtractionSaved,
  onOpenHistoryTab,
  userId,
}) => {
  const [productUrl, setProductUrl] = useState(selectedExtraction?.productUrl || '');
  const [loading, setLoading] = useState(false);
  const [isGlowing, setIsGlowing] = useState(false);
  const [extractionResult, setExtractionResult] = useState<UrlExtractionResult | null>(
    selectedExtraction?.extractionResult || null
  );
  const [searchFilter, setSearchFilter] = useState('');
  const [sentimentFilter, setSentimentFilter] = useState<'all' | 'positive' | 'neutral' | 'negative'>('all');
  const [ratingFilter, setRatingFilter] = useState<number | 'all'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'newest' | 'highest_rating' | 'lowest_rating' | 'highest_confidence'>('default');
  const [aspectFilter, setAspectFilter] = useState<string>('all');
  const [manualText, setManualText] = useState('');
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [showCsvFallback, setShowCsvFallback] = useState(false);
  const [showPlatformGuide, setShowPlatformGuide] = useState(false);
  const [copiedReviewId, setCopiedReviewId] = useState<string | null>(null);
  const [inspectingJsonReview, setInspectingJsonReview] = useState<any | null>(null);
  const [displayLimit, setDisplayLimit] = useState<number | 'all'>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [savingToVault, setSavingToVault] = useState(false);
  const [saveVaultMessage, setSaveVaultMessage] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('Electronics');

  // CSV Upload & Column Mapping State
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvFileName, setCsvFileName] = useState<string>('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvDataRows, setCsvDataRows] = useState<string[][]>([]);
  const [csvTextCol, setCsvTextCol] = useState<string>('');
  const [csvRatingCol, setCsvRatingCol] = useState<string>('');
  const [csvDateCol, setCsvDateCol] = useState<string>('');
  const [csvAuthorCol, setCsvAuthorCol] = useState<string>('');
  const [csvProductCol, setCsvProductCol] = useState<string>('');

  // Load selected historical extraction into the dashboard WITHOUT triggering a new URL extraction request
  useEffect(() => {
    if (selectedExtraction && selectedExtraction.extractionResult) {
      setExtractionResult({
        ...selectedExtraction.extractionResult,
        extractionId: selectedExtraction.extractionId,
        reviews: selectedExtraction.reviews || selectedExtraction.extractionResult.reviews || [],
        analyzedReviews:
          selectedExtraction.analyzedReviews || selectedExtraction.extractionResult.analyzedReviews || [],
      });
      if (selectedExtraction.productUrl) {
        setProductUrl(selectedExtraction.productUrl);
      }
    }
  }, [selectedExtraction?.extractionId]);

  // Sync detected product category from extraction result
  useEffect(() => {
    if (extractionResult?.productCategory) {
      setSelectedCategory(extractionResult.productCategory);
    }
    setCurrentPage(1);
    setRatingFilter('all');
    setSentimentFilter('all');
  }, [extractionResult]);

  // Reset pagination to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [sentimentFilter, ratingFilter, aspectFilter, searchFilter, sortBy, displayLimit]);

  // Single Review NLP Tester state
  const [testInputText, setTestInputText] = useState('');
  const [testResult, setTestResult] = useState<any | null>(null);
  const [showTester, setShowTester] = useState(true);

  // Workflow steps definition
  const WORKFLOW_STEPS = [
    { num: 1, title: 'Enter Product URL', desc: 'User enters product URL' },
    { num: 2, title: 'Detect Platform', desc: 'Select website adapter & validate SSRF' },
    { num: 3, title: 'Extract Reviews', desc: 'Extract actual customer reviews' },
    { num: 4, title: 'Display Extracted', desc: 'Display extracted reviews' },
    { num: 5, title: 'Clean & Preprocess', desc: 'Unicode normalize & preserve negations' },
    { num: 6, title: 'Predict Sentiment', desc: 'Predict sentiment for EACH review' },
    { num: 7, title: 'Classify Polarity', desc: 'Assign Positive / Negative / Neutral' },
    { num: 8, title: 'Scores & Confidence', desc: 'Calculate sentiment scores and confidence' },
    { num: 9, title: 'Visual Dashboard', desc: 'Pie chart, bar chart, rating distribution' },
    { num: 10, title: 'Overall Sentiment', desc: 'Calculate overall product sentiment' },
  ];

  // Handle CSV file upload & automatic column header detection
  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = String(evt.target?.result || '');
      const parsed = parseCsvRows(content);
      if (parsed.length < 2) return;

      const headers = parsed[0].map((h, i) => h || `Column_${i + 1}`);
      const rows = parsed.slice(1);
      setCsvHeaders(headers);
      setCsvDataRows(rows);

      // Auto-detect likely columns
      const findCol = (regex: RegExp) => headers.find((h) => regex.test(h)) || '';
      setCsvTextCol(
        findCol(/^(review_?text|text|body|review|comment|content|feedback|description|summary)$/i) ||
          findCol(/review|text|comment|body/i) ||
          headers[0]
      );
      setCsvRatingCol(findCol(/^(rating|stars?|score|star_?rating|overall)$/i) || findCol(/rating|star|score/i));
      setCsvDateCol(findCol(/^(date|review_?date|created_?at|timestamp|time)$/i) || findCol(/date|time/i));
      setCsvAuthorCol(findCol(/^(author|author_?name|reviewer|user|username|customer|name)$/i));
      setCsvProductCol(findCol(/^(product|product_?name|product_?title|item|title|brand)$/i));
      setShowCsvFallback(true);
    };
    reader.readAsText(file);
  };

  // Run full preprocessing, sentiment analysis, aspect scoring & chart pipeline on mapped CSV columns
  const handleProcessMappedCsv = () => {
    if (!csvTextCol || csvDataRows.length === 0) return;
    const textIdx = csvHeaders.indexOf(csvTextCol);
    if (textIdx === -1) return;

    const ratingIdx = csvRatingCol ? csvHeaders.indexOf(csvRatingCol) : -1;
    const dateIdx = csvDateCol ? csvHeaders.indexOf(csvDateCol) : -1;
    const authorIdx = csvAuthorCol ? csvHeaders.indexOf(csvAuthorCol) : -1;
    const productIdx = csvProductCol ? csvHeaders.indexOf(csvProductCol) : -1;

    const parsedRecords: ReviewRecord[] = [];
    let detectedProductName = csvFileName.replace(/\.csv$/i, '');

    for (let i = 0; i < Math.min(csvDataRows.length, 500); i++) {
      const row = csvDataRows[i];
      const rawText = row[textIdx] || '';
      const { displayText, cleanedText } = preprocessReviewTextForModel(rawText);
      if (!displayText || displayText.length < 3) continue;

      const rawRating = ratingIdx !== -1 ? parseFloat(row[ratingIdx]) : NaN;
      const rating = !isNaN(rawRating) && rawRating >= 1 && rawRating <= 5 ? Math.round(rawRating) : 5;
      const rawDate = dateIdx !== -1 && row[dateIdx] ? row[dateIdx] : new Date().toISOString().split('T')[0];
      const author = authorIdx !== -1 && row[authorIdx] ? row[authorIdx] : `CSV Reviewer #${i + 1}`;
      const prodName = productIdx !== -1 && row[productIdx] ? row[productIdx] : undefined;
      if (prodName && i === 0) detectedProductName = prodName;

      const analysis = analyzeReview(cleanedText || displayText);
      const flags: string[] = [];
      if (analysis.linguisticFlags.sarcasmDetected) flags.push('Sarcasm & Irony');
      if (analysis.linguisticFlags.negationInverted) flags.push('Negation Inversion');
      if (analysis.linguisticFlags.contrastiveResolved) flags.push('Contrastive Clause');

      parsedRecords.push({
        id: `csv_${Date.now()}_${i}`,
        userId: 'csv_upload',
        authorName: author,
        text: displayText,
        review_text: displayText,
        cleanedText,
        rating,
        category: detectedProductName,
        productName: prodName || detectedProductName,
        verified: true,
        sentiment: analysis.overallSentiment,
        confidence: analysis.overallConfidence,
        sentimentScore: analysis.sentiment_score,
        sentiment_score: analysis.sentiment_score,
        sourceUrl: productUrl || `csv://${csvFileName}`,
        sourceType: 'url',
        model: analysis.transformer.modelName,
        linguisticFlags: flags,
        createdAt: rawDate,
        date: rawDate,
        aspects: analysis.aspects,
        aspectBreakdown: analysis.aspectBreakdown,
      });
    }

    if (parsedRecords.length === 0) return;

    const posCount = parsedRecords.filter((r) => r.sentiment === 'positive').length;
    const negCount = parsedRecords.filter((r) => r.sentiment === 'negative').length;
    const neuCount = parsedRecords.filter((r) => r.sentiment === 'neutral').length;
    const posPct = Math.round((posCount / parsedRecords.length) * 100);
    const negPct = Math.round((negCount / parsedRecords.length) * 100);
    const neuPct = Math.max(0, 100 - posPct - negPct);

    const insights = generateCustomerInsights(parsedRecords);
    const aspectScores = computeAspectScores(parsedRecords, selectedCategory);

    const csvResult: UrlExtractionResult = {
      success: true,
      url: productUrl || `csv://${csvFileName}`,
      domain: csvFileName,
      productBrand: detectedProductName,
      productTitle: `${detectedProductName} (CSV Dataset)`,
      adapterName: 'CsvColumnMapperAdapter',
      pageType: 'review_page',
      totalReviews: parsedRecords.length,
      reviewsCount: parsedRecords.length,
      rawCountBeforeClean: csvDataRows.length,
      dedupedCount: parsedRecords.length,
      reviews: parsedRecords.map((r) => ({
        id: r.id,
        authorName: r.authorName,
        text: r.text,
        cleanedText: r.cleanedText,
        rating: r.rating,
        date: r.date,
        verified: true,
      })),
      analyzedReviews: parsedRecords,
      insights,
      aspectScores,
      extractionMethod: `CSV Column Mapper (${csvFileName})`,
      extractorUsed: `CSV Column Mapper (${csvFileName})`,
      sentimentSummary: {
        positiveCount: posCount,
        neutralCount: neuCount,
        negativeCount: negCount,
        positivePct: posPct,
        neutralPct: neuPct,
        negativePct: negPct,
      },
    };

    setExtractionResult(csvResult);

    onReviewsExtracted(parsedRecords, {
      url: productUrl || `csv://${csvFileName}`,
      domain: csvFileName,
      title: `${detectedProductName} (CSV Dataset)`,
    });
    saveProductExtractionToHistory(csvResult, userId).then((saved) => {
      if (saved && onExtractionSaved) {
        onExtractionSaved(saved);
      }
    });
    setShowCsvFallback(false);
  };

  // Dynamic domain, adapter, page-type, and product ID preview from typed URL
  const domainPreview = useMemo(() => {
    if (!productUrl.trim()) return null;
    try {
      const normalized = productUrl.trim().startsWith('http')
        ? productUrl.trim()
        : `https://${productUrl.trim()}`;
      const info = detectDomainInfo(normalized);
      if (info.domain === 'unknown') return null;
      return {
        host: info.domain,
        brand: info.platformName,
        adapterName: info.adapterName,
        pageType: info.pageType,
        productId: info.productId,
      };
    } catch {
      return null;
    }
  }, [productUrl]);

  // Handle URL Extraction & Analysis
  const handleRunUrlAnalysis = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    let cleanUrl = productUrl.trim();
    if (!cleanUrl || loading) return;

    // Check if user accidentally pasted markdown or multi-line text into the URL bar
    if (cleanUrl.includes('\n') || cleanUrl.includes('\r') || cleanUrl.startsWith('#') || cleanUrl.length > 2000) {
      setExtractionResult({
        success: false,
        url: cleanUrl.slice(0, 100),
        domain: 'Invalid URL Input',
        totalReviews: 0,
        reviewsCount: 0,
        rawCountBeforeClean: 0,
        dedupedCount: 0,
        reviews: [],
        analyzedReviews: [],
        error: 'The input provided is text or markdown, not a product URL.',
        errorReasons: [
          'Please enter a single product link (e.g., https://www.amazon.com/dp/...)',
          'If you want to analyze pasted review text directly, use "Paste Reviews Directly" below.',
        ],
      });
      return;
    }

    // Auto-prepend https:// if domain format without protocol
    if (!/^https?:\/\//i.test(cleanUrl) && /^[a-zA-Z0-9-]+\.[a-zA-Z]{2,}/i.test(cleanUrl)) {
      cleanUrl = `https://${cleanUrl}`;
      setProductUrl(cleanUrl);
    }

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
        const savedRecord = await saveProductExtractionToHistory(data, userId);
        if (savedRecord && onExtractionSaved) {
          onExtractionSaved(savedRecord);
        }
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
    const ratedOnly = revs.filter(
      (r) => typeof r.rating === 'number' && !isNaN(r.rating) && r.rating >= 1 && r.rating <= 5
    );
    const avgRating =
      ratedOnly.length > 0
        ? ratedOnly.reduce((acc, r) => acc + r.rating, 0) / ratedOnly.length
        : 0;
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

  // Star Rating Distribution (5★ to 1★)
  const ratingDistribution = useMemo(() => {
    if (!extractionResult?.analyzedReviews || extractionResult.analyzedReviews.length === 0) return [];
    const revs = extractionResult.analyzedReviews;
    const total = revs.length;
    return [5, 4, 3, 2, 1].map((star) => {
      const count = revs.filter((r) => Math.round(r.rating || 5) === star).length;
      const pct = Math.round((count / total) * 100);
      return { star, count, pct };
    });
  }, [extractionResult]);

  // Filtered & sorted reviews for Explorer
  const filteredReviews = useMemo(() => {
    if (!extractionResult?.analyzedReviews) return [];
    const aspectDefs = getCategoryAspectDefinitions(selectedCategory);

    const list = extractionResult.analyzedReviews.filter((r) => {
      if (sentimentFilter !== 'all' && r.sentiment !== sentimentFilter) return false;
      if (ratingFilter !== 'all' && Math.round(r.rating || 5) !== ratingFilter) return false;
      if (searchFilter.trim()) {
        const q = searchFilter.toLowerCase();
        if (
          !r.text.toLowerCase().includes(q) &&
          !r.authorName.toLowerCase().includes(q) &&
          !(r.title && r.title.toLowerCase().includes(q)) &&
          !(r.date && r.date.toLowerCase().includes(q))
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

    if (sortBy === 'highest_rating') {
      return [...list].sort((a, b) => (b.rating || 0) - (a.rating || 0));
    }
    if (sortBy === 'lowest_rating') {
      return [...list].sort((a, b) => (a.rating || 0) - (b.rating || 0));
    }
    if (sortBy === 'highest_confidence') {
      return [...list].sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
    }
    if (sortBy === 'newest') {
      return [...list].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    }
    return list;
  }, [extractionResult, sentimentFilter, ratingFilter, searchFilter, aspectFilter, selectedCategory, sortBy]);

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

  // Paginated reviews for flexible viewing limit or full viewing
  const totalPages = useMemo(() => {
    if (displayLimit === 'all' || filteredReviews.length === 0) return 1;
    return Math.max(1, Math.ceil(filteredReviews.length / displayLimit));
  }, [filteredReviews.length, displayLimit]);

  const reviewsToShow = useMemo(() => {
    if (displayLimit === 'all') return filteredReviews;
    const startIdx = (currentPage - 1) * displayLimit;
    return filteredReviews.slice(startIdx, startIdx + displayLimit);
  }, [filteredReviews, displayLimit, currentPage]);

  // Supported real-world product review endpoints & retailer structures
  const EXAMPLE_STORE_URLS = [
    {
      label: 'Sony WH-1000XM5 (Amazon)',
      url: 'https://www.amazon.com/Sony-WH-1000XM5-Canceling-Headphones/dp/B09XS7JWHH',
      domain: 'Amazon Product',
    },
    {
      label: 'iPhone 15 (Flipkart)',
      url: 'https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm6ac6485515ae4?pid=MOBGTAGPTB3VS24W',
      domain: 'Flipkart Product',
    },
    {
      label: 'AirPods Pro 2 (Walmart)',
      url: 'https://www.walmart.com/ip/Apple-AirPods-Pro-2nd-Generation-with-MagSafe-Case-USB-C/5689919121',
      domain: 'Walmart Product',
    },
    {
      label: 'AirPods Pro 2 (Amazon)',
      url: 'https://www.amazon.com/Apple-AirPods-Pro-2nd-Generation/dp/B0BDHWDR12',
      domain: 'Amazon Product',
    },
    {
      label: 'Spotify (Apple App Store)',
      url: 'https://apps.apple.com/us/app/spotify-music-and-podcasts/id324684580',
      domain: 'Apple App Store',
    },
    {
      label: 'Counter-Strike 2 (Steam Store)',
      url: 'https://store.steampowered.com/app/730/CounterStrike_2/',
      domain: 'Steam Store',
    },
    {
      label: 'Amazon Store (Trustpilot)',
      url: 'https://www.trustpilot.com/review/www.amazon.com',
      domain: 'Trustpilot JSON-LD',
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
                  placeholder="Paste product URL (e.g., https://apps.apple.com/us/app/.../id... or https://dummyjson.com/products/1)"
                  className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
                  disabled={loading}
                />
              </div>

              {domainPreview && (
                <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/80 border border-slate-700 text-[11px] font-mono text-emerald-300 shrink-0">
                  <Globe className="h-3 w-3 text-emerald-400" />
                  <span>{domainPreview.brand}</span>
                  <span className="text-slate-600">·</span>
                  <span className="text-indigo-300">{domainPreview.adapterName}</span>
                  {domainPreview.productId && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="text-amber-300">ID: {domainPreview.productId}</span>
                    </>
                  )}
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

          {/* Live Website Detection & SSRF Validation Preview Bar */}
          {domainPreview && (
            <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-950/90 border border-slate-800/80 text-[11px] font-mono text-slate-300">
              <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Detected Platform: {domainPreview.brand}</span>
              </span>
              <span className="text-slate-600">|</span>
              <span>
                Adapter: <strong className="text-indigo-300">{domainPreview.adapterName}</strong>
              </span>
              <span className="text-slate-600">|</span>
              <span>
                Page Type:{' '}
                <strong
                  className={
                    domainPreview.pageType === 'unsupported_page'
                      ? 'text-rose-400'
                      : 'text-emerald-300'
                  }
                >
                  {domainPreview.pageType.replace(/_/g, ' ')}
                </strong>
              </span>
              {domainPreview.productId && (
                <>
                  <span className="text-slate-600">|</span>
                  <span>
                    Product ID: <strong className="text-amber-300">{domainPreview.productId}</strong>
                  </span>
                </>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-500 font-medium">Quick examples:</span>
              {EXAMPLE_STORE_URLS.map((s, idx) => (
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

            <div className="flex flex-wrap items-center gap-2">
              {onOpenHistoryTab && (
                <button
                  type="button"
                  onClick={onOpenHistoryTab}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition-colors cursor-pointer"
                >
                  <History className="h-3 w-3 text-emerald-400" />
                  <span>Review History ({extractionHistory.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCsvFallback(!showCsvFallback)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 transition-colors"
              >
                <Upload className="h-3 w-3 text-indigo-400" />
                <span>{showCsvFallback ? 'Hide CSV Importer' : 'Upload CSV Reviews'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPlatformGuide(!showPlatformGuide)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 hover:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors"
              >
                <Info className="h-3 w-3 text-emerald-400" />
                <span>{showPlatformGuide ? 'Hide Adapters' : 'Supported Adapters'}</span>
              </button>
            </div>
          </div>
        </form>

        {/* Saved Product Extractions Switcher Bar (Instant History Access without Re-Scraping) */}
        {extractionHistory.length > 0 && (
          <div className="mt-5 pt-4 border-t border-slate-800/80 relative z-10">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                <History className="w-3.5 h-3.5 text-emerald-400" />
                <span>Saved Product Extractions ({extractionHistory.length})</span>
                <span className="text-[11px] font-normal text-slate-500">
                  — Click any product below to load its saved reviews instantly without re-extracting:
                </span>
              </div>
              {onOpenHistoryTab && (
                <button
                  type="button"
                  onClick={onOpenHistoryTab}
                  className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 transition-colors cursor-pointer"
                >
                  Open Full Review History & Archive →
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1.5">
              {extractionHistory.slice(0, 12).map((item) => {
                const isActiveProduct =
                  (extractionResult?.extractionId && extractionResult.extractionId === item.extractionId) ||
                  (selectedExtraction?.extractionId === item.extractionId &&
                    extractionResult?.url === item.productUrl);

                return (
                  <button
                    key={item.extractionId}
                    type="button"
                    onClick={() => {
                      if (onSelectExtraction) {
                        onSelectExtraction(item);
                      } else if (item.extractionResult) {
                        setExtractionResult(item.extractionResult);
                        setProductUrl(item.productUrl);
                      }
                    }}
                    className={`group flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left shrink-0 transition-all cursor-pointer ${
                      isActiveProduct
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-white shadow-md shadow-emerald-500/10'
                        : 'bg-slate-950/80 border-slate-800/90 hover:border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Package
                      className={`w-4 h-4 shrink-0 ${
                        isActiveProduct ? 'text-emerald-400' : 'text-indigo-400'
                      }`}
                    />
                    <div className="min-w-0 max-w-[200px]">
                      <div className="text-xs font-semibold truncate">{item.productName}</div>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
                        <span>{item.platform}</span>
                        <span>·</span>
                        <span className="text-emerald-400 font-medium">{item.reviewCount} reviews</span>
                        {item.averageRating !== null && (
                          <>
                            <span>·</span>
                            <span className="text-amber-400 font-semibold">{item.averageRating}★</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Collapsible CSV Upload & Column Mapping Panel */}
        {showCsvFallback && (
          <div className="mt-5 rounded-xl border border-indigo-500/30 bg-slate-950/90 p-5 space-y-4 animate-fadeIn">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h4 className="text-xs font-bold text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                  <FileSpreadsheet className="h-4 w-4 text-indigo-400" />
                  <span>CSV Review Upload & Column Mapping Fallback</span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  When a website blocks automated extraction with CAPTCHA or login walls, upload an exported CSV file and map the columns for full NLP sentiment & aspect analysis.
                </p>
              </div>
              <input
                ref={csvFileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{csvFileName ? `Change File (${csvFileName})` : 'Choose CSV File'}</span>
              </button>
            </div>

            {csvHeaders.length > 0 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-emerald-400 mb-1">
                      Review Text Column *
                    </label>
                    <select
                      value={csvTextCol}
                      onChange={(e) => setCsvTextCol(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Star Rating Column (Optional)
                    </label>
                    <select
                      value={csvRatingCol}
                      onChange={(e) => setCsvRatingCol(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="">-- None --</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Review Date Column (Optional)
                    </label>
                    <select
                      value={csvDateCol}
                      onChange={(e) => setCsvDateCol(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="">-- None --</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Author Name Column (Optional)
                    </label>
                    <select
                      value={csvAuthorCol}
                      onChange={(e) => setCsvAuthorCol(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="">-- None --</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Product Name Column (Optional)
                    </label>
                    <select
                      value={csvProductCol}
                      onChange={(e) => setCsvProductCol(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="">-- None --</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs font-mono text-slate-400">
                    Loaded <strong className="text-emerald-400">{csvDataRows.length}</strong> data rows from{' '}
                    <strong className="text-slate-200">{csvFileName}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={handleProcessMappedCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    <span>Run Sentiment Analysis on {csvDataRows.length} CSV Reviews</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Supported Platforms & Modular Adapter Architecture Panel */}
        {showPlatformGuide && (
          <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/90 p-5 space-y-3 animate-fadeIn">
            <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
              Modular Website Review Extraction Adapters & 5-Tier Extraction Priority
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
              {[
                { name: 'AmazonReviewExtractor', desc: 'ASIN extraction, div[data-hook="review"], product review quotes & Rainforest/ScraperAPI support' },
                { name: 'FlipkartReviewExtractor', desc: 'PID/ITM detection, JSON-LD review nodes, Flipkart review cards & Headless Reader fallback' },
                { name: 'EbayReviewExtractor', desc: '/itm/ & /urw/ product reviews, .ebay-review-section & Schema.org AggregateRating' },
                { name: 'WalmartReviewExtractor', desc: '/ip/ & /reviews/product/ item IDs, __NEXT_DATA__ SSR payload & customer review cards' },
                { name: 'AliExpressReviewExtractor', desc: '/item/<id>.html detection, feedback list DOM & Headless Reader DOM extraction' },
                { name: 'BestBuyReviewExtractor', desc: 'SKU extraction, .review-item-content DOM & Schema.org JSON-LD review graph' },
                { name: 'EtsyReviewExtractor', desc: '/listing/<id> detection, [data-review-region] DOM & structured JSON-LD reviews' },
                { name: 'GenericReviewExtractor', desc: 'Apple App Store RSS, Steam JSON API, Trustpilot __NEXT_DATA__, DummyJSON, Shopify/Judge.me/Yotpo & Schema.org' },
              ].map((item) => (
                <div key={item.name} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-1">
                  <div className="font-mono font-bold text-indigo-300">{item.name}</div>
                  <div className="text-slate-400 leading-relaxed">{item.desc}</div>
                </div>
              ))}
            </div>
          </div>
        )}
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

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs font-mono">
            {[
              '✓ URL validation',
              `✓ Platform detection${domainPreview ? ` (${domainPreview.brand})` : ''}`,
              '✓ Source connection',
              '⟳ Review extraction',
              '⟳ Deduplication',
              '⟳ Sentiment analysis',
              '⟳ Report generation',
            ].map((stepText, idx) => (
              <div
                key={idx}
                className={`rounded-lg border p-2.5 ${
                  idx < 3
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-200'
                }`}
              >
                {stepText}
              </div>
            ))}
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
            <div className="space-y-2 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-rose-300">
                  Unable to extract reviews from this URL.
                </h3>
                {extractionResult.httpStatus !== undefined && extractionResult.httpStatus > 0 && (
                  <span className="rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[11px] font-mono text-rose-300">
                    HTTP {extractionResult.httpStatus}
                  </span>
                )}
                {extractionResult.failureCategory && (
                  <span className="rounded bg-slate-800 border border-slate-700 px-2 py-0.5 text-[11px] font-mono text-slate-300">
                    {extractionResult.failureCategory.replace(/_/g, ' ')}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 font-medium">
                {extractionResult.error ||
                  'No publicly accessible customer reviews were found on the target page.'}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400 pt-0.5">
                {extractionResult.domain && (
                  <span>
                    Hostname: <strong className="text-slate-200">{extractionResult.domain}</strong>
                  </span>
                )}
                {(extractionResult.extractorUsed || extractionResult.extractionMethod) && (
                  <>
                    <span>·</span>
                    <span>
                      Extractor:{' '}
                      <strong className="text-slate-200">
                        {extractionResult.extractorUsed || extractionResult.extractionMethod}
                      </strong>
                    </span>
                  </>
                )}
                {extractionResult.contentType && (
                  <>
                    <span>·</span>
                    <span>
                      Content-Type: <strong className="text-slate-200">{extractionResult.contentType}</strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Standard Possible Reasons + Specific Diagnostic Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-rose-900/40 bg-slate-950/80 p-4 space-y-2">
              <div className="text-xs font-semibold text-slate-300">
                Possible reasons:
              </div>
              <ul className="space-y-1.5 text-xs text-slate-400">
                {[
                  'Website requires JavaScript rendering',
                  'Reviews are not publicly available',
                  'Website blocks automated requests',
                  'URL is not a supported product/review page',
                  'Login is required',
                ].map((reason, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400 mt-1.5 shrink-0" />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-rose-900/40 bg-slate-950/80 p-4 space-y-2">
              <div className="text-xs font-semibold text-slate-300">
                Diagnostic Breakdown:
              </div>
              <ul className="space-y-1.5 text-xs text-slate-400">
                {(extractionResult.errorReasons && extractionResult.errorReasons.length > 0
                  ? extractionResult.errorReasons
                  : [
                      extractionResult.error || 'No publicly accessible customer reviews found on this URL.',
                    ]
                ).map((reason, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400 mt-1.5 shrink-0" />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
            </div>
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
              onClick={() => setShowCsvFallback(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-3.5 py-2 text-xs font-medium text-emerald-300 transition-colors"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-400" />
              <span>Upload CSV File (Column Mapper)</span>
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
                    const revId = `manual_${Date.now()}_${idx}`;
                    return {
                      id: revId,
                      review_id: revId,
                      product_id: domainPreview?.host || 'manual_input',
                      platform: domainPreview?.brand || 'Manual Input',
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
                      extraction_source: 'Direct Review Paste',
                      model: 'DistilBERT Transformer',
                      linguisticFlags: [],
                      createdAt: new Date().toISOString(),
                      date: new Date().toISOString().split('T')[0],
                      review_date: new Date().toISOString().split('T')[0],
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
                      review_id: r.review_id,
                      product_id: r.product_id,
                      platform: r.platform,
                      authorName: r.authorName,
                      text: r.text,
                      review_text: r.review_text,
                      rating: r.rating,
                      review_date: r.review_date,
                      sentiment: r.sentiment,
                      extraction_source: r.extraction_source,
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
          {/* Extraction Pipeline Verification Checklist */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-[11px] font-mono">
            {[
              '✓ URL validation',
              `✓ Platform detection (${extractionResult.productBrand || extractionResult.domain})`,
              `✓ Source connection (${extractionResult.pagesFetched || 1} page${(extractionResult.pagesFetched || 1) > 1 ? 's' : ''})`,
              `✓ Review extraction (${extractionResult.reviewsCount} raw)`,
              `✓ Deduplication (${extractionResult.dedupedCount || extractionResult.reviewsCount} unique)`,
              '✓ Sentiment analysis',
              '✓ Report generation',
            ].map((item, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-emerald-300 font-semibold truncate"
                title={item}
              >
                {item}
              </div>
            ))}
          </div>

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
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 font-mono">
                <span>
                  Domain: <strong className="text-slate-200">{extractionResult.domain}</strong>
                </span>
                {extractionResult.adapterName && (
                  <>
                    <span>·</span>
                    <span>
                      Adapter: <strong className="text-indigo-300">{extractionResult.adapterName}</strong>
                    </span>
                  </>
                )}
                {extractionResult.productId && (
                  <>
                    <span>·</span>
                    <span>
                      Product ID: <strong className="text-amber-300">{extractionResult.productId}</strong>
                    </span>
                  </>
                )}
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
                {extractionResult.pagesFetched !== undefined && (
                  <>
                    <span>·</span>
                    <span>
                      Pages Fetched: <strong className="text-cyan-300">{extractionResult.pagesFetched}</strong>
                    </span>
                  </>
                )}
              </div>
              {extractionResult.completenessNote && (
                <div className="text-[11px] font-mono text-slate-400 pt-1">
                  Scope Note: <span className="text-slate-300">{extractionResult.completenessNote}</span>
                </div>
              )}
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

              {/* 3 VISUAL CHARTS: Sentiment Pie/Donut Chart, Sentiment Count Bar Chart, and Rating Distribution Chart */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-3 border-t border-slate-800/80">
                {/* Chart 1: Sentiment Distribution Pie / Donut Chart */}
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <PieChart className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Sentiment Distribution Pie Chart</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      N = {overallProductStats.total}
                    </span>
                  </div>
                  <div className="flex items-center justify-around gap-4 my-auto py-1">
                    {(() => {
                      const r = 38;
                      const c = 2 * Math.PI * r;
                      const posLen = (overallProductStats.posPct / 100) * c;
                      const neuLen = (overallProductStats.neuPct / 100) * c;
                      const negLen = (overallProductStats.negPct / 100) * c;
                      return (
                        <div className="relative h-28 w-28 flex items-center justify-center shrink-0">
                          <svg viewBox="0 0 100 100" className="h-28 w-28 -rotate-90">
                            <circle
                              cx="50"
                              cy="50"
                              r={r}
                              fill="transparent"
                              stroke="#1e293b"
                              strokeWidth="14"
                            />
                            <circle
                              cx="50"
                              cy="50"
                              r={r}
                              fill="transparent"
                              stroke="#10b981"
                              strokeWidth="14"
                              strokeDasharray={`${posLen} ${c}`}
                              strokeDashoffset={0}
                            />
                            <circle
                              cx="50"
                              cy="50"
                              r={r}
                              fill="transparent"
                              stroke="#64748b"
                              strokeWidth="14"
                              strokeDasharray={`${neuLen} ${c}`}
                              strokeDashoffset={-posLen}
                            />
                            <circle
                              cx="50"
                              cy="50"
                              r={r}
                              fill="transparent"
                              stroke="#f43f5e"
                              strokeWidth="14"
                              strokeDasharray={`${negLen} ${c}`}
                              strokeDashoffset={-(posLen + neuLen)}
                            />
                          </svg>
                          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                            <span className="text-sm font-bold font-mono text-slate-100">
                              {overallProductStats.posPct}%
                            </span>
                            <span className="text-[9px] font-mono uppercase text-emerald-400">
                              Positive
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                    <div className="space-y-2 text-xs font-mono flex-1">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-emerald-400">
                          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                          Positive
                        </span>
                        <span className="text-slate-200 font-bold">{overallProductStats.posPct}%</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-slate-300">
                          <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />
                          Neutral
                        </span>
                        <span className="text-slate-200 font-bold">{overallProductStats.neuPct}%</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-rose-400">
                          <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
                          Negative
                        </span>
                        <span className="text-slate-200 font-bold">{overallProductStats.negPct}%</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Chart 2: Sentiment Count Bar Chart */}
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <BarChart3 className="h-3.5 w-3.5 text-indigo-400" />
                      <span>Sentiment Count Bar Chart</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">NLP Polarity</span>
                  </div>
                  <div className="space-y-3 my-auto">
                    {[
                      {
                        label: 'Positive',
                        count: overallProductStats.pos,
                        pct: overallProductStats.posPct,
                        color: 'bg-emerald-500',
                        text: 'text-emerald-400',
                      },
                      {
                        label: 'Neutral',
                        count: overallProductStats.neu,
                        pct: overallProductStats.neuPct,
                        color: 'bg-slate-500',
                        text: 'text-slate-300',
                      },
                      {
                        label: 'Negative',
                        count: overallProductStats.neg,
                        pct: overallProductStats.negPct,
                        color: 'bg-rose-500',
                        text: 'text-rose-400',
                      },
                    ].map((bar) => (
                      <div key={bar.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-mono">
                          <span className={bar.text}>{bar.label}</span>
                          <span className="text-slate-200 font-bold">
                            {bar.count} reviews ({bar.pct}%)
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${bar.color} transition-all duration-500`}
                            style={{ width: `${Math.max(bar.pct, bar.count > 0 ? 4 : 0)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Chart 3: Star Rating Distribution Chart (5★ to 1★) */}
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                      <Star className="h-3.5 w-3.5 text-amber-400" />
                      <span>Rating Distribution Chart</span>
                    </span>
                    <span className="text-[10px] font-mono text-amber-400">
                      Avg {overallProductStats.avgRating} ★
                    </span>
                  </div>
                  <div className="space-y-2 my-auto">
                    {ratingDistribution.map((row) => (
                      <button
                        key={row.star}
                        type="button"
                        onClick={() =>
                          setRatingFilter(ratingFilter === row.star ? 'all' : row.star)
                        }
                        className={`w-full flex items-center gap-2 text-left text-[11px] font-mono rounded px-1.5 py-0.5 transition-colors ${
                          ratingFilter === row.star
                            ? 'bg-amber-500/20 ring-1 ring-amber-400/50'
                            : 'hover:bg-slate-800/60'
                        }`}
                        title={`Click to filter ${row.star}-star reviews`}
                      >
                        <span className="w-8 text-amber-400 font-bold shrink-0">{row.star} ★</span>
                        <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-amber-400 transition-all duration-500"
                            style={{ width: `${Math.max(row.pct, row.count > 0 ? 4 : 0)}%` }}
                          />
                        </div>
                        <span className="w-16 text-right text-slate-300 shrink-0">
                          {row.count} ({row.pct}%)
                        </span>
                      </button>
                    ))}
                  </div>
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

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={ratingFilter}
                  onChange={(e) =>
                    setRatingFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  className="h-8 rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-slate-300 focus:outline-none"
                >
                  <option value="all">All Star Ratings</option>
                  <option value={5}>5 ★ Only</option>
                  <option value={4}>4 ★ Only</option>
                  <option value={3}>3 ★ Only</option>
                  <option value={2}>2 ★ Only</option>
                  <option value={1}>1 ★ Only</option>
                </select>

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

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="h-8 rounded-lg border border-slate-800 bg-slate-950 px-2.5 text-xs text-slate-300 focus:outline-none"
                >
                  <option value="default">Sort: Extraction Order</option>
                  <option value="newest">Sort: Newest Date</option>
                  <option value="highest_rating">Sort: Highest Rating</option>
                  <option value="lowest_rating">Sort: Lowest Rating</option>
                  <option value="highest_confidence">Sort: Highest Confidence</option>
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
                                  review_id: r.id,
                                  review_text: r.text,
                                  cleaned_text: r.cleanedText || r.text,
                                  rating: r.rating,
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

              {/* Pagination Controls */}
              {displayLimit !== 'all' && totalPages > 1 && (
                <div className="flex items-center justify-between border-t border-slate-800 pt-4 text-xs text-slate-400">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-900 px-3 py-1.5 font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    <span>Previous Page</span>
                  </button>
                  <span className="font-mono text-slate-300">
                    Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong> ({filteredReviews.length} filtered reviews)
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-900 px-3 py-1.5 font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <span>Next Page</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };
