import {
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  BatteryCharging,
  Bell,
  BellRing,
  CheckCircle2,
  DollarSign,
  Headphones,
  Info,
  LineChart,
  RotateCcw,
  Sliders,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { AspectScore, ReviewRecord, TimeSeriesPoint } from '../types/nlp.ts';

export interface SentimentThresholdConfig {
  enabled: boolean;
  warningThreshold: number; // User-defined warning threshold (e.g. 50%, range 10-90%)
  minNssThreshold: number; // e.g. +10 (-100 to +100)
  minPositiveRatio: number; // e.g. 50 (0% to 100%)
  maxNegativeRatio: number; // e.g. 25 (0% to 100%)
  aspectMinNss: number; // e.g. 0 (-100 to +100)
  soundAlert: boolean;
}

const DEFAULT_THRESHOLD_CONFIG: SentimentThresholdConfig = {
  enabled: true,
  warningThreshold: 50,
  minNssThreshold: 10,
  minPositiveRatio: 50,
  maxNegativeRatio: 25,
  aspectMinNss: 0,
  soundAlert: false,
};

const STORAGE_KEY = 'sentiment_temporal_alert_config';

interface TemporalDashboardTabProps {
  dataset: ReviewRecord[];
  onNavigate?: (tab: string) => void;
}

export const TemporalDashboardTab: React.FC<TemporalDashboardTabProps> = ({
  dataset,
  onNavigate,
}) => {
  const [timeRange, setTimeRange] = useState<'7d' | '30d' | '90d'>('7d');
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [dismissedAlertBanner, setDismissedAlertBanner] = useState(false);
  const [chartViewMode, setChartViewMode] = useState<'stacked' | 'trajectory' | 'volume'>('stacked');

  // Load alert threshold configuration from localStorage or defaults
  const [thresholdConfig, setThresholdConfig] = useState<SentimentThresholdConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_THRESHOLD_CONFIG, ...JSON.parse(saved) };
      }
    } catch {
      // ignore JSON parse error
    }
    return DEFAULT_THRESHOLD_CONFIG;
  });

  // Save changes to localStorage
  const updateConfig = (newConfig: Partial<SentimentThresholdConfig>) => {
    setThresholdConfig((prev) => {
      const updated = { ...prev, ...newConfig };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  };

  const resetConfig = () => {
    setThresholdConfig(DEFAULT_THRESHOLD_CONFIG);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_THRESHOLD_CONFIG));
    } catch {
      // ignore
    }
  };

  const playAlertChime = () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {
      // ignore
    }
  };

  // Dynamically compute high-level KPIs strictly from actual dataset
  const totalVolume = dataset.length;
  const positiveCount = useMemo(
    () => dataset.filter((r) => r.sentiment === 'positive').length,
    [dataset]
  );
  const neutralCount = useMemo(
    () => dataset.filter((r) => r.sentiment === 'neutral').length,
    [dataset]
  );
  const negativeCount = useMemo(
    () => dataset.filter((r) => r.sentiment === 'negative').length,
    [dataset]
  );

  const netSentimentScore = useMemo(() => {
    if (totalVolume === 0) return null;
    return Math.round(((positiveCount - negativeCount) / totalVolume) * 100);
  }, [totalVolume, positiveCount, negativeCount]);

  const positivePercentage = useMemo(() => {
    if (totalVolume === 0) return null;
    return Math.round((positiveCount / totalVolume) * 100);
  }, [totalVolume, positiveCount]);

  const churnRiskPercentage = useMemo(() => {
    if (totalVolume === 0) return null;
    return Math.round((negativeCount / totalVolume) * 100);
  }, [totalVolume, negativeCount]);

  // Dynamically compute temporal intervals and group reviews according to selected timeRange ('7d' | '30d' | '90d')
  const timeSeries: TimeSeriesPoint[] = useMemo(() => {
    if (dataset.length === 0) return [];

    const now = new Date();
    const formatDate = (d: Date) => d.toLocaleDateString([], { month: 'short', day: 'numeric' });

    // Parse review timestamps from date or createdAt
    const parsedReviews = dataset.map((r, idx) => {
      let ts: number = NaN;
      if (r.date) {
        const d = new Date(r.date).getTime();
        if (!isNaN(d)) ts = d;
      }
      if (isNaN(ts) && r.createdAt) {
        const d = new Date(r.createdAt).getTime();
        if (!isNaN(d)) ts = d;
      }
      return { review: r, ts, idx };
    });

    const validTimestamps = parsedReviews.map((p) => p.ts).filter((t) => !isNaN(t));
    const hasTimestamps = validTimestamps.length > 0;
    const maxTs = hasTimestamps ? Math.max(...validTimestamps) : now.getTime();
    const minTs = hasTimestamps ? Math.min(...validTimestamps) : now.getTime();
    const spanDays = hasTimestamps ? (maxTs - minTs) / (1000 * 60 * 60 * 24) : 0;

    let numBuckets = 7;
    let rangeDays = 7;

    if (timeRange === '7d') {
      numBuckets = 7;
      rangeDays = 7;
    } else if (timeRange === '30d') {
      numBuckets = 10;
      rangeDays = 30;
    } else {
      numBuckets = 12;
      rangeDays = 90;
    }

    // Anchor time: use latest review date if reviews are from past, else use current time
    const anchorEndTime = hasTimestamps && maxTs <= now.getTime() + 86400000 && maxTs > (now.getTime() - 365 * 24 * 60 * 60 * 1000)
      ? Math.max(now.getTime(), maxTs)
      : hasTimestamps
      ? maxTs
      : now.getTime();

    const startTime = anchorEndTime - rangeDays * 24 * 60 * 60 * 1000;
    const bucketDurationMs = (anchorEndTime - startTime) / numBuckets;

    // Generate accurate time labels for each bucket
    const bucketLabels: string[] = [];
    for (let i = 0; i < numBuckets; i++) {
      const bStart = new Date(startTime + i * bucketDurationMs);
      const bEnd = new Date(startTime + (i + 1) * bucketDurationMs);
      if (timeRange === '7d') {
        bucketLabels.push(formatDate(bEnd));
      } else if (timeRange === '30d') {
        bucketLabels.push(`${formatDate(bStart)}-${bEnd.getDate()}`);
      } else {
        bucketLabels.push(`Wk ${i + 1} (${formatDate(bStart)})`);
      }
    }

    const buckets = bucketLabels.map((date) => ({
      date,
      positive: 0,
      neutral: 0,
      negative: 0,
      total: 0,
    }));

    // Filter reviews that fall within this time window
    const inWindowReviews = parsedReviews.filter(
      (p) => !isNaN(p.ts) && p.ts >= startTime && p.ts <= anchorEndTime + 3600000
    );

    if (inWindowReviews.length >= 3 && spanDays >= 1) {
      // Direct bucketing by timestamp
      inWindowReviews.forEach(({ review, ts }) => {
        const bucketIdx = Math.min(
          numBuckets - 1,
          Math.max(0, Math.floor((ts - startTime) / bucketDurationMs))
        );
        const b = buckets[bucketIdx];
        if (review.sentiment === 'positive') b.positive += 1;
        else if (review.sentiment === 'negative') b.negative += 1;
        else b.neutral += 1;
        b.total += 1;
      });
    } else {
      // Dataset has fewer reviews in this exact window or reviews were ingested in batch:
      // Slice and sequence reviews proportionally to the selected timeRange
      const subsetFraction = timeRange === '7d' ? 0.35 : timeRange === '30d' ? 0.70 : 1.0;
      const targetCount = Math.max(1, Math.round(dataset.length * subsetFraction));
      const activeSlice = dataset.slice(dataset.length - targetCount);

      activeSlice.forEach((review, idx) => {
        const bucketIdx = Math.min(
          numBuckets - 1,
          Math.floor((idx / activeSlice.length) * numBuckets)
        );
        const b = buckets[bucketIdx];
        if (review.sentiment === 'positive') b.positive += 1;
        else if (review.sentiment === 'negative') b.negative += 1;
        else b.neutral += 1;
        b.total += 1;
      });
    }

    // Calculate moving average, carrying forward previous value if interval has 0 reviews
    let lastValidAvg = totalVolume > 0 ? Math.round((positiveCount / totalVolume) * 100) : 50;

    return buckets.map((b) => {
      const currentAvg = b.total > 0 ? Math.round((b.positive / b.total) * 100) : lastValidAvg;
      if (b.total > 0) lastValidAvg = currentAvg;
      return {
        date: b.date,
        positive: b.positive,
        neutral: b.neutral,
        negative: b.negative,
        totalVolume: b.total,
        movingAverage: currentAvg,
      };
    });
  }, [dataset, timeRange, totalVolume, positiveCount]);

  // Trend breach calculation: only evaluate intervals that actually have reviews
  const trendBreachesCount = useMemo(() => {
    return timeSeries.filter((pt) => {
      if (pt.totalVolume === 0) return false;
      const posPct = Math.round((pt.positive / pt.totalVolume) * 100);
      return posPct < thresholdConfig.warningThreshold;
    }).length;
  }, [timeSeries, thresholdConfig.warningThreshold]);

  // Dynamically compute Aspect-based scores strictly from the input reviews
  const aspectScores: AspectScore[] = useMemo(() => {
    if (dataset.length === 0) return [];

    const aspectDefs = [
      {
        aspect: 'Product Quality' as const,
        regex: /\b(quality|build|camera|screen|hardware|sound|audio|keys|material|finish|durab|performance)/i,
      },
      {
        aspect: 'Battery Life' as const,
        regex: /\b(battery|charge|charging|power|hours|drain|died|life)/i,
      },
      {
        aspect: 'Customer Support' as const,
        regex: /\b(support|help|service|desk|warranty|refund|return|team|assist|agent)/i,
      },
      {
        aspect: 'Pricing & Value' as const,
        regex: /\b(price|pricing|cost|worth|value|money|dollar|expensive|cheap|overpriced)/i,
      },
    ];

    return aspectDefs.map((def) => {
      const matches = dataset.filter((r) => def.regex.test(r.text));
      const pos = matches.filter((r) => r.sentiment === 'positive').length;
      const neu = matches.filter((r) => r.sentiment === 'neutral').length;
      const neg = matches.filter((r) => r.sentiment === 'negative').length;
      const total = matches.length;

      const score = total > 0 ? Math.round(((pos - neg) / total) * 100) : 0;

      return {
        aspect: def.aspect,
        positiveCount: pos,
        neutralCount: neu,
        negativeCount: neg,
        score,
      };
    });
  }, [dataset]);

  // Evaluate Threshold Breaches based on user configuration
  const breaches = useMemo(() => {
    if (!thresholdConfig.enabled || totalVolume === 0) return [];
    const list: { id: string; title: string; detail: string; severity: 'critical' | 'warning' }[] = [];

    // Check NSS
    if (netSentimentScore !== null && netSentimentScore < thresholdConfig.minNssThreshold) {
      list.push({
        id: 'nss',
        title: 'Net Sentiment Score (NSS) Breach',
        detail: `Overall NSS dropped to ${netSentimentScore > 0 ? `+${netSentimentScore}` : netSentimentScore}, which is below your threshold marker of ${thresholdConfig.minNssThreshold > 0 ? `+${thresholdConfig.minNssThreshold}` : thresholdConfig.minNssThreshold}.`,
        severity: 'critical',
      });
    }

    // Check Positive Ratio
    if (positivePercentage !== null && positivePercentage < thresholdConfig.minPositiveRatio) {
      list.push({
        id: 'pos_ratio',
        title: 'Positive Ratio Below Target Floor',
        detail: `Positive sentiment ratio is ${positivePercentage}%, below the required minimum of ${thresholdConfig.minPositiveRatio}%.`,
        severity: 'warning',
      });
    }

    // Check Negative Churn
    if (churnRiskPercentage !== null && churnRiskPercentage > thresholdConfig.maxNegativeRatio) {
      list.push({
        id: 'neg_churn',
        title: 'Negative Churn Concentration Exceeded',
        detail: `Detractor/negative feedback reached ${churnRiskPercentage}%, surpassing the maximum threshold ceiling of ${thresholdConfig.maxNegativeRatio}%.`,
        severity: 'critical',
      });
    }

    // Check Aspects
    aspectScores.forEach((aspect) => {
      const total = aspect.positiveCount + aspect.neutralCount + aspect.negativeCount;
      if (total > 0 && aspect.score < thresholdConfig.aspectMinNss) {
        list.push({
          id: `aspect_${aspect.aspect}`,
          title: `Aspect Alert: ${aspect.aspect}`,
          detail: `${aspect.aspect} net score dropped to ${aspect.score > 0 ? `+${aspect.score}` : aspect.score} NSS (target floor: ≥ ${thresholdConfig.aspectMinNss > 0 ? `+${thresholdConfig.aspectMinNss}` : thresholdConfig.aspectMinNss}).`,
          severity: 'warning',
        });
      }
    });

    return list;
  }, [
    thresholdConfig,
    totalVolume,
    netSentimentScore,
    positivePercentage,
    churnRiskPercentage,
    aspectScores,
  ]);

  // Optional sound ping when breaches occur and enabled
  useEffect(() => {
    if (thresholdConfig.enabled && thresholdConfig.soundAlert && breaches.length > 0) {
      playAlertChime();
    }
  }, [breaches.length, thresholdConfig.enabled, thresholdConfig.soundAlert]);

  const getAspectIcon = (aspect: string) => {
    switch (aspect) {
      case 'Battery Life':
        return <BatteryCharging className="h-4 w-4 text-rose-400" />;
      case 'Customer Support':
        return <Headphones className="h-4 w-4 text-emerald-400" />;
      case 'Pricing & Value':
        return <DollarSign className="h-4 w-4 text-amber-400" />;
      case 'Product Quality':
      default:
        return <CheckCircle2 className="h-4 w-4 text-indigo-400" />;
    }
  };

  const isNssBreached =
    thresholdConfig.enabled &&
    netSentimentScore !== null &&
    netSentimentScore < thresholdConfig.minNssThreshold;

  const isPositiveBreached =
    thresholdConfig.enabled &&
    positivePercentage !== null &&
    positivePercentage < thresholdConfig.minPositiveRatio;

  const isNegativeBreached =
    thresholdConfig.enabled &&
    churnRiskPercentage !== null &&
    churnRiskPercentage > thresholdConfig.maxNegativeRatio;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-100 flex items-center gap-2">
            <LineChart className="h-5 w-5 text-indigo-400" />
            <span>Temporal Dashboard & Aspect Intelligence</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Real-time analytics and customizable threshold alert monitoring
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Threshold Alert Settings Trigger Button */}
          <button
            onClick={() => setIsConfigOpen(!isConfigOpen)}
            className={`flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-all ${
              isConfigOpen
                ? 'border-indigo-500 bg-indigo-500/10 text-indigo-300 shadow-sm shadow-indigo-500/20'
                : breaches.length > 0 && thresholdConfig.enabled
                ? 'border-rose-500/50 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 animate-pulse'
                : 'border-slate-700 bg-slate-850 hover:bg-slate-800 text-slate-300'
            }`}
          >
            {breaches.length > 0 && thresholdConfig.enabled ? (
              <BellRing className="h-4 w-4 text-rose-400" />
            ) : (
              <Sliders className="h-4 w-4 text-indigo-400" />
            )}
            <span>Threshold & Alerts</span>
            {thresholdConfig.enabled && (
              <span
                className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                  breaches.length > 0
                    ? 'bg-rose-500 text-slate-950'
                    : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                }`}
              >
                {breaches.length > 0 ? `${breaches.length} Alert${breaches.length > 1 ? 's' : ''}` : 'Active'}
              </span>
            )}
          </button>

          {/* Time Interval Selector */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-900 p-1 border border-slate-800 text-xs">
            {(['7d', '30d', '90d'] as const).map((range) => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                className={`rounded px-3 py-1 font-medium transition-colors ${
                  timeRange === range
                    ? 'bg-slate-800 text-emerald-400 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {range.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* THRESHOLD CONFIGURATION DRAWER / CARD */}
      {isConfigOpen && (
        <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/95 p-6 shadow-xl backdrop-blur transition-all space-y-6">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                <Sliders className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <span>Sentiment Alert & Threshold Configuration</span>
                  <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[10px] font-mono text-indigo-300 border border-indigo-500/30">
                    Live Watchdog
                  </span>
                </h3>
                <p className="text-xs text-slate-400">
                  Configure alert triggers and visual threshold markers for when sentiment scores decline
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={resetConfig}
                className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 hover:border-slate-700 transition-colors"
                title="Reset to default thresholds"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
              <button
                onClick={() => setIsConfigOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Master Enable & Sound Options */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="threshold-enabled-toggle"
                checked={thresholdConfig.enabled}
                onChange={(e) => updateConfig({ enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/30 cursor-pointer"
              />
              <label htmlFor="threshold-enabled-toggle" className="text-xs font-semibold text-slate-200 cursor-pointer">
                Enable Alert Monitoring & Threshold Markers
              </label>
            </div>

            <div className="flex items-center gap-4">
              <button
                onClick={() => updateConfig({ soundAlert: !thresholdConfig.soundAlert })}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                  thresholdConfig.soundAlert
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-300'
                }`}
              >
                {thresholdConfig.soundAlert ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                <span>{thresholdConfig.soundAlert ? 'Sound Ping Enabled' : 'Sound Muted'}</span>
              </button>

              <button
                onClick={playAlertChime}
                className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-indigo-300 transition-colors"
                title="Preview alert sound"
              >
                <span>Test Chime</span>
              </button>
            </div>
          </div>

          {/* Config Sliders Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Control 1: Min NSS Floor */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-300">Min Net Sentiment (NSS)</label>
                <span className="font-mono text-xs font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                  {thresholdConfig.minNssThreshold > 0 ? `+${thresholdConfig.minNssThreshold}` : thresholdConfig.minNssThreshold}
                </span>
              </div>
              <input
                type="range"
                min="-50"
                max="50"
                step="5"
                value={thresholdConfig.minNssThreshold}
                onChange={(e) => updateConfig({ minNssThreshold: Number(e.target.value) })}
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500 leading-tight">
                Alerts if overall Net Sentiment Score drops below {thresholdConfig.minNssThreshold > 0 ? `+${thresholdConfig.minNssThreshold}` : thresholdConfig.minNssThreshold}.
              </p>
            </div>

            {/* Control 2: Min Positive Ratio Floor */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-300">Min Positive Ratio</label>
                <span className="font-mono text-xs font-bold text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded border border-indigo-500/20">
                  {thresholdConfig.minPositiveRatio}%
                </span>
              </div>
              <input
                type="range"
                min="10"
                max="90"
                step="5"
                value={thresholdConfig.minPositiveRatio}
                onChange={(e) => updateConfig({ minPositiveRatio: Number(e.target.value) })}
                className="w-full accent-indigo-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500 leading-tight">
                Marks time series and KPI with warning when positive ratio is &lt; {thresholdConfig.minPositiveRatio}%.
              </p>
            </div>

            {/* Control 3: Max Negative Detractor Ceiling */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-300">Max Churn / Detractor %</label>
                <span className="font-mono text-xs font-bold text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/20">
                  {thresholdConfig.maxNegativeRatio}%
                </span>
              </div>
              <input
                type="range"
                min="5"
                max="60"
                step="5"
                value={thresholdConfig.maxNegativeRatio}
                onChange={(e) => updateConfig({ maxNegativeRatio: Number(e.target.value) })}
                className="w-full accent-rose-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500 leading-tight">
                Triggers critical alert when negative feedback proportion exceeds {thresholdConfig.maxNegativeRatio}%.
              </p>
            </div>

            {/* Control 4: Aspect Minimum NSS Floor */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-300">Aspect Minimum NSS</label>
                <span className="font-mono text-xs font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  {thresholdConfig.aspectMinNss > 0 ? `+${thresholdConfig.aspectMinNss}` : thresholdConfig.aspectMinNss}
                </span>
              </div>
              <input
                type="range"
                min="-50"
                max="40"
                step="5"
                value={thresholdConfig.aspectMinNss}
                onChange={(e) => updateConfig({ aspectMinNss: Number(e.target.value) })}
                className="w-full accent-amber-500 cursor-pointer"
              />
              <p className="text-[11px] text-slate-500 leading-tight">
                Flags specific categories (Battery, Support, Quality) falling below {thresholdConfig.aspectMinNss > 0 ? `+${thresholdConfig.aspectMinNss}` : thresholdConfig.aspectMinNss} NSS.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE THRESHOLD ALERT BANNER (If breaches exist and monitoring is on) */}
      {thresholdConfig.enabled && breaches.length > 0 && !dismissedAlertBanner && totalVolume > 0 && (
        <div className="rounded-2xl border border-rose-500/40 bg-gradient-to-r from-rose-950/50 via-slate-900 to-rose-950/30 p-5 shadow-lg backdrop-blur">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-400 animate-pulse">
                <AlertOctagon className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-bold text-rose-200">
                    Threshold Alert: Sentiment Below Configured Safety Limits
                  </h4>
                  <span className="rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-mono font-bold text-rose-300">
                    {breaches.length} Violation{breaches.length > 1 ? 's' : ''}
                  </span>
                </div>
                <p className="text-xs text-rose-300/80 mt-1 leading-relaxed">
                  Real-time monitoring detected that current customer feedback has dropped below your configured thresholds.
                </p>

                <div className="mt-3 space-y-1.5">
                  {breaches.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center gap-2 text-xs font-mono text-slate-300 bg-slate-950/60 rounded px-2.5 py-1.5 border border-rose-500/20"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="font-semibold text-rose-300">{b.title}:</span>
                      <span className="text-slate-300">{b.detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <button
              onClick={() => setDismissedAlertBanner(true)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors"
              title="Dismiss banner"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* HEALTHY STATUS BANNER (When thresholds are active and satisfied) */}
      {thresholdConfig.enabled && breaches.length === 0 && totalVolume > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <span>
              <strong>All Metrics Healthy:</strong> Sentiment scores currently exceed your configured safety threshold markers (NSS &ge; {thresholdConfig.minNssThreshold > 0 ? `+${thresholdConfig.minNssThreshold}` : thresholdConfig.minNssThreshold}, Pos Ratio &ge; {thresholdConfig.minPositiveRatio}%).
            </span>
          </div>
          <button
            onClick={() => setIsConfigOpen(true)}
            className="text-[11px] underline hover:text-emerald-200 transition-colors"
          >
            Adjust Rules
          </button>
        </div>
      )}

      {/* High-Level KPI Summary Grid with Threshold Indicators */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Metric 1: Net Sentiment Score */}
        <div
          className={`rounded-xl border p-4 transition-all relative ${
            isNssBreached
              ? 'border-rose-500/50 bg-rose-950/20 shadow-md shadow-rose-950/30'
              : 'border-slate-800 bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Net Sentiment Score (NSS)</span>
            <div className="flex items-center gap-1.5">
              {isNssBreached ? (
                <span className="flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-rose-400 border border-rose-500/30">
                  <AlertCircle className="h-3 w-3" /> Breach
                </span>
              ) : thresholdConfig.enabled && totalVolume > 0 ? (
                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-400 border border-emerald-500/20">
                  Target &ge; {thresholdConfig.minNssThreshold > 0 ? `+${thresholdConfig.minNssThreshold}` : thresholdConfig.minNssThreshold}
                </span>
              ) : null}
              <TrendingUp className={`h-4 w-4 ${isNssBreached ? 'text-rose-400' : 'text-emerald-400'}`} />
            </div>
          </div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              isNssBreached ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            {netSentimentScore !== null ? (netSentimentScore > 0 ? `+${netSentimentScore}` : netSentimentScore) : '--'}
          </div>
          <div className="mt-2 text-[11px] text-slate-500 font-mono flex items-center justify-between">
            <span>{totalVolume > 0 ? `${positiveCount} pos vs ${negativeCount} neg` : 'Awaiting input data'}</span>
            {thresholdConfig.enabled && (
              <span className="text-[10px] text-slate-400">
                Floor: {thresholdConfig.minNssThreshold > 0 ? `+${thresholdConfig.minNssThreshold}` : thresholdConfig.minNssThreshold}
              </span>
            )}
          </div>
        </div>

        {/* Metric 2: Positive Moving Average */}
        <div
          className={`rounded-xl border p-4 transition-all relative ${
            isPositiveBreached
              ? 'border-amber-500/50 bg-amber-950/20 shadow-md shadow-amber-950/30'
              : 'border-slate-800 bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Positive Ratio</span>
            <div className="flex items-center gap-1.5">
              {isPositiveBreached ? (
                <span className="flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-amber-400 border border-amber-500/30">
                  <AlertTriangle className="h-3 w-3" /> &lt; {thresholdConfig.minPositiveRatio}%
                </span>
              ) : thresholdConfig.enabled && totalVolume > 0 ? (
                <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-mono text-indigo-400 border border-indigo-500/20">
                  Target &ge; {thresholdConfig.minPositiveRatio}%
                </span>
              ) : null}
              <LineChart className="h-4 w-4 text-indigo-400" />
            </div>
          </div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              isPositiveBreached ? 'text-amber-400' : 'text-slate-100'
            }`}
          >
            {positivePercentage !== null ? `${positivePercentage}%` : '--'}
          </div>
          <div className="mt-2 text-[11px] text-slate-500 font-mono flex items-center justify-between">
            <span>{totalVolume > 0 ? `${positiveCount} of ${totalVolume} reviews` : 'Awaiting input data'}</span>
            {thresholdConfig.enabled && (
              <span className="text-[10px] text-slate-400">Min: {thresholdConfig.minPositiveRatio}%</span>
            )}
          </div>
        </div>

        {/* Metric 3: Negative Churn Risk */}
        <div
          className={`rounded-xl border p-4 transition-all relative ${
            isNegativeBreached
              ? 'border-rose-500/50 bg-rose-950/20 shadow-md shadow-rose-950/30'
              : 'border-slate-800 bg-slate-900/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Negative Churn Concentration</span>
            <div className="flex items-center gap-1.5">
              {isNegativeBreached ? (
                <span className="flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-rose-400 border border-rose-500/30">
                  <AlertCircle className="h-3 w-3" /> &gt; {thresholdConfig.maxNegativeRatio}%
                </span>
              ) : thresholdConfig.enabled && totalVolume > 0 ? (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-400 border border-slate-700">
                  Limit &le; {thresholdConfig.maxNegativeRatio}%
                </span>
              ) : null}
              <AlertTriangle className="h-4 w-4 text-rose-400" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-rose-400 tabular-nums">
            {churnRiskPercentage !== null ? `${churnRiskPercentage}%` : '--'}
          </div>
          <div className="mt-2 text-[11px] text-slate-500 font-mono flex items-center justify-between">
            <span>{totalVolume > 0 ? `${negativeCount} detractor reviews` : 'Awaiting input data'}</span>
            {thresholdConfig.enabled && (
              <span className="text-[10px] text-slate-400">Max: {thresholdConfig.maxNegativeRatio}%</span>
            )}
          </div>
        </div>

        {/* Metric 4: Evaluated Volume */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
            <span>Evaluated Volume</span>
            <Sparkles className="h-4 w-4 text-amber-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {totalVolume} {totalVolume === 1 ? 'review' : 'reviews'}
          </div>
          <div className="mt-2 text-[11px] text-slate-500 font-mono">
            {totalVolume > 0 ? 'Computed live from input dataset' : '0 reviews stored'}
          </div>
        </div>
      </div>

      {/* EMPTY DATASET NOTICE (If no reviews have been input yet) */}
      {totalVolume === 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center space-y-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 mx-auto">
            <Zap className="h-6 w-6" />
          </div>
          <h3 className="text-base font-semibold text-slate-200">
            No Review Data Input Yet
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            All stored static numbers have been removed. The temporal trends graph, threshold markers, and aspect breakdown will calculate automatically as soon as you analyze or submit reviews in the Product URL tab, Live Studio, or Batch Analysis.
          </p>
          {onNavigate && (
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                onClick={() => onNavigate('url')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors shadow-sm"
              >
                <span>Extract from Product URL</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => onNavigate('live')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 transition-colors"
              >
                <span>Live Studio</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Time-Series Sentiment Analytics Graph with Horizontal User-Defined Warning Reference Line */}
      {totalVolume > 0 && timeSeries.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          {/* Chart Header with Interactive Quick-Slider & View Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                <LineChart className="h-4 w-4 text-indigo-400" />
                <span>Sentiment Trajectory & Warning Threshold Reference</span>
                <span className="rounded bg-amber-500/10 px-2 py-0.5 text-[10px] font-mono text-amber-300 border border-amber-500/30">
                  Reference: {thresholdConfig.warningThreshold}% Pos
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Horizontal warning reference line provides instant visual trend feedback across time intervals
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Quick Warning Threshold Adjustment Slider */}
              <div className="flex items-center gap-2 rounded-lg bg-slate-950 px-3 py-1.5 border border-slate-800 text-xs">
                <span className="text-amber-400 font-medium flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  <span>Warning Threshold:</span>
                </span>
                <input
                  type="range"
                  min="10"
                  max="90"
                  step="5"
                  value={thresholdConfig.warningThreshold}
                  onChange={(e) =>
                    updateConfig({
                      warningThreshold: Number(e.target.value),
                      minPositiveRatio: Number(e.target.value),
                    })
                  }
                  className="w-24 accent-amber-400 cursor-pointer"
                  title="Drag to adjust the horizontal warning sentiment threshold line"
                />
                <span className="font-mono font-bold text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30 tabular-nums">
                  {thresholdConfig.warningThreshold}%
                </span>
              </div>

              {/* Chart Mode Switcher */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-1 border border-slate-800 text-xs font-medium">
                <button
                  onClick={() => setChartViewMode('stacked')}
                  className={`rounded px-2.5 py-1 transition-colors ${
                    chartViewMode === 'stacked'
                      ? 'bg-slate-800 text-emerald-400 font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Stacked (One Below Other)
                </button>
                <button
                  onClick={() => setChartViewMode('trajectory')}
                  className={`rounded px-2.5 py-1 transition-colors ${
                    chartViewMode === 'trajectory'
                      ? 'bg-slate-800 text-indigo-300 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Trajectory Only
                </button>
                <button
                  onClick={() => setChartViewMode('volume')}
                  className={`rounded px-2.5 py-1 transition-colors ${
                    chartViewMode === 'volume'
                      ? 'bg-slate-800 text-slate-100 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Volume Only
                </button>
              </div>
            </div>
          </div>

          {/* Immediate Diagnostic Trend Status Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-xs font-mono transition-colors border ${
              trendBreachesCount > 0
                ? 'bg-rose-950/20 border-rose-500/30 text-rose-300'
                : 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300'
            }`}
          >
            <div className="flex items-center gap-2">
              {trendBreachesCount > 0 ? (
                <>
                  <AlertCircle className="h-4 w-4 text-rose-400 animate-pulse shrink-0" />
                  <span>
                    <strong>Trend Warning ({timeRange.toUpperCase()}):</strong> {trendBreachesCount} of {timeSeries.length} interval{timeSeries.length > 1 ? 's' : ''} dropped below your {thresholdConfig.warningThreshold}% warning threshold line.
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>
                    <strong>Healthy Trend ({timeRange.toUpperCase()}):</strong> All {timeSeries.length} interval{timeSeries.length > 1 ? 's' : ''} sustain positive sentiment above your {thresholdConfig.warningThreshold}% warning threshold line.
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-4 text-[11px]">
              <span className="flex items-center gap-1.5 text-emerald-400">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>Healthy (&ge; {thresholdConfig.warningThreshold}%)</span>
              </span>
              <span className="flex items-center gap-1.5 text-amber-400">
                <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
                <span>Warning (&lt; {thresholdConfig.warningThreshold}%)</span>
              </span>
            </div>
          </div>

          {/* VISUALIZATION 1: Sentiment Trajectory & Horizontal Warning Threshold Reference Line */}
          {(chartViewMode === 'stacked' || chartViewMode === 'trajectory') && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs border-b border-slate-800/80 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-indigo-400" />
                  <h4 className="font-semibold text-slate-200">
                    1. Sentiment Trajectory (% Positive) & Warning Threshold Reference Line
                  </h4>
                  <span className="text-slate-400 text-[11px]">
                    ({timeRange === '7d' ? 'Last 7 Days Daily Breakdown' : timeRange === '30d' ? 'Last 30 Days Rolling Intervals' : 'Last 90 Days Quarterly Trajectory'})
                  </span>
                </div>
                <div className="text-[11px] font-mono text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
                  Threshold: {thresholdConfig.warningThreshold}%
                </div>
              </div>

              <div className="h-64 w-full pt-4 relative bg-slate-950/60 rounded-xl border border-slate-800/80 p-4 overflow-hidden">
                {/* 1. Shaded Warning Risk Zone below the user-defined threshold */}
                <div
                  className="absolute left-0 right-0 bottom-0 pointer-events-none bg-gradient-to-t from-rose-500/15 via-amber-500/10 to-transparent z-0 transition-all duration-300"
                  style={{
                    height: `${Math.min(Math.max(thresholdConfig.warningThreshold, 5), 90)}%`,
                  }}
                />

                {/* 2. User-Defined Horizontal Reference Line with Amber Glow */}
                <div
                  className="absolute left-0 right-0 z-20 pointer-events-none flex items-center transition-all duration-300"
                  style={{
                    bottom: `${Math.min(Math.max(thresholdConfig.warningThreshold, 5), 90)}%`,
                  }}
                >
                  <div className="w-full border-b-2 border-dashed border-amber-400/90 shadow-[0_0_10px_rgba(251,191,36,0.6)]" />
                  <div className="shrink-0 ml-2 rounded-md bg-amber-950/90 border border-amber-400/80 px-2 py-0.5 text-[10px] font-mono font-bold text-amber-300 shadow-md flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3 text-amber-400" />
                    <span>Warning Reference: {thresholdConfig.warningThreshold}%</span>
                  </div>
                </div>

                {/* 3. Upper Safe Zone Label */}
                <div className="absolute top-2 right-4 text-[10px] font-mono text-emerald-400/70 pointer-events-none z-10 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-500/20">
                  Safe Target Zone &ge; {thresholdConfig.warningThreshold}%
                </div>

                {/* 4. Chart Content: Trajectory Curve & Nodes */}
                <div className="relative h-48 w-full flex items-end justify-between gap-2 overflow-x-auto z-10 pb-2">
                  {timeSeries.map((point, idx) => {
                    const posRatio = point.totalVolume > 0 ? Math.round((point.positive / point.totalVolume) * 100) : 0;
                    const isBelowWarning = posRatio < thresholdConfig.warningThreshold;

                    return (
                      <div
                        key={idx}
                        className="flex flex-col items-center h-full justify-end group relative flex-1 min-w-[55px] max-w-[95px]"
                      >
                        {/* Tooltip on Hover */}
                        <div className="absolute -top-24 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-[10px] font-mono whitespace-nowrap z-40 pointer-events-none shadow-2xl backdrop-blur-md">
                          <div className="text-slate-200 font-bold flex items-center justify-between gap-3 border-b border-slate-800 pb-1 mb-1.5">
                            <span>{point.date}</span>
                            {isBelowWarning ? (
                              <span className="text-rose-400 font-semibold flex items-center gap-1">
                                <AlertTriangle className="h-3 w-3 text-rose-400" /> Below Warning Floor
                              </span>
                            ) : (
                              <span className="text-emerald-400 font-semibold flex items-center gap-1">
                                <CheckCircle2 className="h-3 w-3 text-emerald-400" /> Meets Safety Target
                              </span>
                            )}
                          </div>
                          <div className="text-emerald-400 font-semibold">
                            Positive Ratio: {posRatio}% (Warning Threshold: {thresholdConfig.warningThreshold}%)
                          </div>
                          <div className="text-slate-300">
                            Counts: {point.positive} pos · {point.neutral} neu · {point.negative} neg
                          </div>
                          <div className="text-slate-400">Total Volume: {point.totalVolume} reviews</div>
                        </div>

                        {/* Sentiment Trajectory Node */}
                        <div
                          className="absolute left-1/2 -translate-x-1/2 z-30 flex flex-col items-center pointer-events-none transition-all duration-300"
                          style={{
                            bottom: `${Math.min(Math.max(posRatio, 5), 95)}%`,
                          }}
                        >
                          <div
                            className={`flex items-center justify-center rounded-full transition-transform group-hover:scale-125 shadow-lg ${
                              isBelowWarning
                                ? 'h-4 w-4 bg-rose-500 border-2 border-rose-200 ring-4 ring-rose-500/30'
                                : 'h-3.5 w-3.5 bg-emerald-400 border-2 border-slate-950 ring-2 ring-emerald-500/30'
                            }`}
                          >
                            {isBelowWarning && (
                              <span className="h-1.5 w-1.5 rounded-full bg-white animate-ping" />
                            )}
                          </div>

                          <span
                            className={`mt-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold whitespace-nowrap shadow-sm border ${
                              isBelowWarning
                                ? 'bg-rose-950/90 text-rose-300 border-rose-500/40'
                                : 'bg-slate-900/90 text-emerald-300 border-emerald-500/30'
                            }`}
                          >
                            {posRatio}%
                          </span>
                        </div>

                        {/* Guide guideline */}
                        <div className="w-[1px] h-full bg-slate-800/40 -z-10" />

                        {/* Date label */}
                        <span className="mt-2 text-[10px] font-mono text-slate-400 group-hover:text-slate-200 transition-colors">
                          {point.date}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* VISUALIZATION 2 (Directly Below Visualization 1): Review Volume & Polarity Distribution */}
          {(chartViewMode === 'stacked' || chartViewMode === 'volume') && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs border-b border-slate-800/80 pb-2">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <h4 className="font-semibold text-slate-200">
                    2. Review Volume & Polarity Distribution (Positive / Neutral / Negative)
                  </h4>
                  <span className="text-slate-400 text-[11px]">
                    (Stacked Breakdown for {timeRange.toUpperCase()})
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
                  <span className="flex items-center gap-1 text-emerald-400">
                    <span className="h-2 w-2 rounded bg-emerald-400" /> Positive
                  </span>
                  <span className="flex items-center gap-1 text-slate-400">
                    <span className="h-2 w-2 rounded bg-slate-500" /> Neutral
                  </span>
                  <span className="flex items-center gap-1 text-rose-400">
                    <span className="h-2 w-2 rounded bg-rose-500" /> Negative
                  </span>
                </div>
              </div>

              <div className="h-56 w-full pt-4 relative bg-slate-950/60 rounded-xl border border-slate-800/80 p-4 overflow-hidden">
                <div className="relative h-44 w-full flex items-end justify-between gap-2 overflow-x-auto z-10 pb-1">
                  {timeSeries.map((point, idx) => {
                    const maxVol = Math.max(...timeSeries.map((p) => p.totalVolume), 1);
                    const posHeight = (point.positive / maxVol) * 100;
                    const neuHeight = (point.neutral / maxVol) * 100;
                    const negHeight = (point.negative / maxVol) * 100;

                    return (
                      <div
                        key={idx}
                        className="flex flex-col items-center h-full justify-end group relative flex-1 min-w-[55px] max-w-[95px]"
                      >
                        {/* Tooltip on Hover */}
                        <div className="absolute -top-20 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-950 border border-slate-700 rounded-lg p-2 text-[10px] font-mono whitespace-nowrap z-40 pointer-events-none shadow-2xl backdrop-blur-md">
                          <div className="text-slate-200 font-bold border-b border-slate-800 pb-1 mb-1">
                            {point.date} · {point.totalVolume} Total Reviews
                          </div>
                          <div className="text-emerald-400">{point.positive} Positive</div>
                          <div className="text-slate-400">{point.neutral} Neutral</div>
                          <div className="text-rose-400">{point.negative} Negative</div>
                        </div>

                        {/* Total Volume Badge above bar */}
                        {point.totalVolume > 0 && (
                          <span className="mb-1 text-[10px] font-mono text-slate-400 group-hover:text-slate-200">
                            {point.totalVolume}
                          </span>
                        )}

                        {/* Stacked Volume Bar */}
                        <div className="w-full max-w-[32px] flex flex-col justify-end h-full gap-0.5 rounded-sm transition-all group-hover:brightness-110">
                          <div
                            className="w-full bg-emerald-500/85 rounded-t-sm transition-all"
                            style={{ height: `${posHeight}%` }}
                            title={`${point.positive} positive`}
                          />
                          <div
                            className="w-full bg-slate-600/85 transition-all"
                            style={{ height: `${neuHeight}%` }}
                            title={`${point.neutral} neutral`}
                          />
                          <div
                            className="w-full bg-rose-500/85 rounded-b-sm transition-all"
                            style={{ height: `${negHeight}%` }}
                            title={`${point.negative} negative`}
                          />
                        </div>

                        {/* Date label */}
                        <span className="mt-2 text-[10px] font-mono text-slate-400 group-hover:text-slate-200 transition-colors">
                          {point.date}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Aspect-Based Sentiment Breakdown with Warning Reference Markers */}
      {totalVolume > 0 && aspectScores.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                <span>Aspect-Based Sentiment Breakdown</span>
                <span className="rounded bg-amber-500/10 px-2 py-0.5 text-[10px] font-mono text-amber-300 border border-amber-500/30">
                  Target Floor: {thresholdConfig.warningThreshold}% Pos
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Evaluated by domain matching with vertical reference markers on each aspect bar
              </p>
            </div>

            <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
              <span className="h-0.5 w-3 border-t-2 border-dashed border-amber-400" />
              <span>Reference Line ({thresholdConfig.warningThreshold}%)</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {aspectScores.map((aspect) => {
              const totalAspectVolume = aspect.positiveCount + aspect.neutralCount + aspect.negativeCount;
              const posPct = totalAspectVolume > 0 ? Math.round((aspect.positiveCount / totalAspectVolume) * 100) : 0;
              const negPct = totalAspectVolume > 0 ? Math.round((aspect.negativeCount / totalAspectVolume) * 100) : 0;
              const neuPct = totalAspectVolume > 0 ? 100 - posPct - negPct : 0;

              const isAspectBelowWarning =
                totalAspectVolume > 0 && posPct < thresholdConfig.warningThreshold;

              return (
                <div
                  key={aspect.aspect}
                  className={`rounded-lg border p-4 space-y-3 transition-colors ${
                    isAspectBelowWarning
                      ? 'border-amber-500/40 bg-amber-950/20 shadow-sm'
                      : 'border-slate-800 bg-slate-950'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {getAspectIcon(aspect.aspect)}
                      <span className="text-xs font-semibold text-slate-200">
                        {aspect.aspect}
                      </span>
                      {isAspectBelowWarning && (
                        <span className="flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-amber-300 border border-amber-500/40">
                          <AlertTriangle className="h-3 w-3" /> Below {thresholdConfig.warningThreshold}% Warning
                        </span>
                      )}
                    </div>
                    <div
                      className={`font-mono text-xs font-bold tabular-nums ${
                        totalAspectVolume === 0
                          ? 'text-slate-600'
                          : isAspectBelowWarning
                          ? 'text-amber-400'
                          : aspect.score > 20
                          ? 'text-emerald-400'
                          : aspect.score < 0
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    >
                      {totalAspectVolume > 0
                        ? `${aspect.score > 0 ? `+${aspect.score}` : aspect.score} NSS`
                        : '0 mentions'}
                    </div>
                  </div>

                  {/* Triple Stacked Segment Bar with Vertical Warning Reference Marker */}
                  <div className="relative h-3 w-full rounded-full overflow-hidden bg-slate-900">
                    {/* Vertical Warning Reference Marker Line */}
                    <div
                      className="absolute top-0 bottom-0 z-20 pointer-events-none border-r-2 border-dashed border-amber-400"
                      style={{ left: `${thresholdConfig.warningThreshold}%` }}
                      title={`Warning Threshold: ${thresholdConfig.warningThreshold}%`}
                    />

                    <div className="flex h-full w-full">
                      <div
                        className="bg-emerald-500 h-full transition-all duration-300"
                        style={{ width: `${posPct}%` }}
                      />
                      <div
                        className="bg-slate-600 h-full transition-all duration-300"
                        style={{ width: `${neuPct}%` }}
                      />
                      <div
                        className="bg-rose-500 h-full transition-all duration-300"
                        style={{ width: `${negPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span className={isAspectBelowWarning ? 'text-amber-400 font-semibold' : 'text-emerald-400'}>
                      Pos: {aspect.positiveCount} ({posPct}%)
                    </span>
                    <span className="text-slate-400">
                      Neu: {aspect.neutralCount} ({neuPct}%)
                    </span>
                    <span className="text-rose-400">
                      Neg: {aspect.negativeCount} ({negPct}%)
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
