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
  userId: string;
  authorName: string;
  title?: string;
  text: string;
  review_text?: string;
  rating: number; // 1 to 5
  category: string;
  sentiment: Sentiment;
  confidence: number; // 0.00 to 1.00
  sentimentScore?: number; // -1.00 to +1.00
  sentiment_score?: number; // -1.00 to +1.00 alias
  sourceUrl?: string;
  sourceType?: 'url' | 'input';
  productName?: string;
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
  authorName: string;
  title?: string;
  text: string;
  rating: number; // 1 to 5
  date?: string;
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

export interface UrlExtractionResult {
  success: boolean;
  url: string;
  domain: string;
  productTitle?: string;
  productBrand?: string;
  productCategory?: string;
  reviewsCount: number;
  rawCountBeforeClean: number;
  dedupedCount: number;
  reviews: ExtractedReview[];
  analyzedReviews: ReviewRecord[];
  insights?: CustomerInsights;
  aspectScores?: AspectScore[];
  error?: string;
  errorReasons?: string[];
  extractionMethod?: string;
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
