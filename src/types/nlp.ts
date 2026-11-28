export type Sentiment = 'positive' | 'neutral' | 'negative';

export interface TokenAttribution {
  token: string;
  weight: number; // -1.0 to +1.0
  polarity: Sentiment;
  isNegated?: boolean;
  isContrastive?: boolean;
  isSarcastic?: boolean;
}

export interface LinguisticFlags {
  sarcasmDetected: boolean;
  sarcasmReason?: string;
  negationInverted: boolean;
  negationPhrases?: string[];
  contrastiveResolved: boolean;
  contrastiveClauses?: {
    preClause: string;
    conjunction: string;
    postClause: string;
  };
}

export interface ModelInferenceResult {
  modelName: 'TF-IDF + Logistic Regression' | 'DistilBERT Transformer';
  sentiment: Sentiment;
  confidence: number; // 0.0 to 1.0
  latencyMs: number;
  probabilities: {
    positive: number;
    neutral: number;
    negative: number;
  };
  features?: string[];
  attentionScore?: number;
}

export interface DualModelAnalysis {
  text: string;
  baseline: ModelInferenceResult;
  transformer: ModelInferenceResult;
  tokens: TokenAttribution[];
  linguisticFlags: LinguisticFlags;
  overallSentiment: Sentiment;
  overallConfidence: number;
  sentimentScore: number;
  sentiment_score: number;
  aspects?: Record<string, Sentiment>;
  aspectBreakdown?: Array<{
    aspect: string;
    sentiment: Sentiment;
    sentimentScore: number;
    mention?: string;
  }>;
  timestamp: string;
}

export interface ReviewRecord {
  id: string;
  review_id?: string;
  extractionId?: string;
  product_id?: string;
  platform?: string;
  userId: string;
  authorName: string;
  title?: string;
  text: string;
  review_text?: string;
  cleanedText?: string;
  rating: number; // 1 to 5
  review_date?: string | null;
  extraction_source?: string;
  category: string;
  sentiment: Sentiment;
  confidence: number; // 0.00 to 1.00
  sentimentScore?: number; // -1.00 to +1.00
  sentiment_score?: number; // -1.00 to +1.00 alias
  sourceUrl?: string;
  sourceType?: 'url' | 'input';
  productName?: string;
  productImage?: string;
  verified?: boolean;
  model: string;
  linguisticFlags: string[];
  createdAt: string;
  date?: string;
  aspects?: Record<string, Sentiment>;
  aspectBreakdown?: Array<{
    aspect: string;
    sentiment: Sentiment;
    sentimentScore: number;
    mention?: string;
  }>;
}

export interface AspectScore {
  aspect: string;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  score: number; // -100 to +100 Net Sentiment Score
}

export interface ExtractedReview {
  id: string;
  review_id?: string;
  product_id?: string;
  platform?: string;
  authorName: string;
  title?: string;
  text: string;
  reviewText?: string;
  review_text?: string;
  cleanedText?: string;
  rating: number; // 1 to 5
  date?: string;
  reviewDate?: string | null;
  review_date?: string | null;
  sentiment?: string;
  extraction_source?: string;
  verified?: boolean;
  sourceDomain?: string;
}

export interface CustomerInsights {
  netSentimentScore: number;
  positivePercentage: number;
  negativePercentage: number;
  neutralPercentage: number;
  keyPros: string[];
  keyCons: string[];
  criticalIssues: string[];
  summary: string;
  recommendation: string;
}

export type ExtractionFailureCategory =
  | 'unsupported_domain'
  | 'invalid_url'
  | 'no_accessible_reviews'
  | 'no_reviews_found'
  | 'authentication_required'
  | 'captcha_or_access_restriction'
  | 'restricted_access'
  | 'unavailable_api'
  | 'timeout'
  | 'network_timeout'
  | 'provider_failure'
  | 'http_error'
  | 'unsupported_structure'
  | 'js_rendering_required'
  | 'security_blocked';

export interface UrlExtractionResult {
  success: boolean;
  extractionId?: string;
  extractedAt?: string;
  url: string;
  canonicalUrl?: string;
  canonicalProductKey?: string;
  sourceUrl?: string;
  resolvedReviewUrl?: string;
  domain: string;
  productTitle?: string;
  productBrand?: string;
  productId?: string;
  productImage?: string;
  productCategory?: string;
  pageType?: 'product_page' | 'review_page' | 'unsupported_page';
  adapterName?: string;
  totalReviews?: number;
  reviewsCount: number;
  rawCountBeforeClean: number;
  dedupedCount: number;
  pagesFetched?: number;
  stopReason?: 'no_more_pages' | 'source_limit_reached' | 'single_page_source' | 'failed';
  completenessNote?: string;
  hasMoreReviews?: boolean;
  isPartialExtraction?: boolean;
  reviews: ExtractedReview[];
  analyzedReviews: ReviewRecord[];
  insights?: CustomerInsights;
  aspectScores?: AspectScore[];
  error?: string;
  errorReasons?: string[];
  extractionMethod?: string;
  extractorUsed?: string;
  httpStatus?: number;
  contentType?: string;
  failureCategory?: ExtractionFailureCategory;
  sentimentSummary?: {
    positiveCount: number;
    neutralCount: number;
    negativeCount: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
  };
  product?: {
    name: string;
    id?: string;
    canonical_key?: string;
    url: string;
    canonical_url?: string;
    image?: string;
    resolved_review_url?: string;
    source: string;
    platform?: string;
    page_type?: string;
    adapter?: string;
  };
  extraction?: {
    status: 'success' | 'partial' | 'failed';
    method?: string;
    adapter?: string;
    pages_fetched?: number;
    stop_reason?: string;
    completeness_note?: string;
    reviews_fetched: number;
    reviews_analyzed: number;
    has_more_reviews: boolean;
  };
  summary?: {
    positive: number;
    negative: number;
    neutral: number;
    positive_percentage: number;
    negative_percentage: number;
    neutral_percentage: number;
    net_sentiment_score?: number;
    average_rating?: number | null;
  };
  message?: string;
}

export interface ProductExtractionHistoryRecord {
  extractionId: string;
  userId: string;
  productId: string;
  canonicalProductKey?: string;
  productUrl: string;
  canonicalUrl?: string;
  resolvedReviewUrl?: string;
  productName: string;
  productImage?: string;
  platform: string;
  domain: string;
  productCategory?: string;
  adapterName?: string;
  extractionMethod: string;
  extractionStatus: 'success' | 'partial' | 'failed';
  extractedAt: string;
  reviewCount: number;
  rawReviewCount: number;
  averageRating: number | null;
  ratedReviewsCount: number;
  sentimentCounts: {
    positive: number;
    neutral: number;
    negative: number;
    positivePct: number;
    neutralPct: number;
    negativePct: number;
    netSentimentScore: number;
    avgSentimentScore?: number;
    avgConfidence?: number;
  };
  aspectScores: AspectScore[];
  insights?: CustomerInsights;
  reviews: ExtractedReview[];
  analyzedReviews: ReviewRecord[];
  extractionResult?: UrlExtractionResult;
}

export interface TimeSeriesPoint {
  date: string;
  positive: number;
  neutral: number;
  negative: number;
  movingAverage: number;
  totalVolume: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  content: string;
  timestamp: string;
  modelUsed?: string;
  roleType?: string;
}



