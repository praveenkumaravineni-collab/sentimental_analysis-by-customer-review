import {
  AlertCircle,
  Download,
  FileSpreadsheet,
  Filter,
  Layers,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { analyzeReview } from '../lib/nlpEngine.ts';
import { ReviewRecord, Sentiment } from '../types/nlp.ts';

interface BatchAnalysisTabProps {
  dataset: ReviewRecord[];
  onAddReviews: (reviews: ReviewRecord[]) => void;
  onSetReviews?: (reviews: ReviewRecord[]) => void;
  onClearReviews: () => void;
  onDeleteReview?: (id: string) => void;
  onNavigate?: (tab: string) => void;
}

export const BatchAnalysisTab: React.FC<BatchAnalysisTabProps> = ({
  dataset,
  onAddReviews,
  onSetReviews,
  onClearReviews,
  onDeleteReview,
  onNavigate,
}) => {
  const [corpusFilter, setCorpusFilter] = useState<'all' | 'Electronics' | 'Software' | 'Customer Support' | 'Home' | 'Books'>('all');
  const [sentimentFilter, setSentimentFilter] = useState<'all' | 'positive' | 'neutral' | 'negative'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFlagFilter, setActiveFlagFilter] = useState<string>('all');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Compute live sentence-by-sentence analysis for all records
  const analyzedDataset = useMemo(() => {
    return dataset.map((item) => {
      const dual = analyzeReview(item.text);
      return {
        ...item,
        baselineSentiment: dual.baseline.sentiment,
        baselineConfidence: dual.baseline.confidence,
        baselineLatency: dual.baseline.latencyMs,
        transformerSentiment: dual.transformer.sentiment,
        transformerConfidence: dual.transformer.confidence,
        transformerLatency: dual.transformer.latencyMs,
        flags: dual.linguisticFlags,
      };
    });
  }, [dataset]);

  // Filtered dataset
  const filteredList = useMemo(() => {
    return analyzedDataset.filter((item) => {
      if (corpusFilter !== 'all' && item.category !== corpusFilter) return false;
      if (sentimentFilter !== 'all' && item.transformerSentiment !== sentimentFilter) return false;
      if (activeFlagFilter === 'sarcasm' && !item.flags.sarcasmDetected) return false;
      if (activeFlagFilter === 'negation' && !item.flags.negationInverted) return false;
      if (activeFlagFilter === 'contrastive' && !item.flags.contrastiveResolved) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const textMatch = item.text.toLowerCase().includes(q);
        const authorMatch = item.authorName.toLowerCase().includes(q);
        if (!textMatch && !authorMatch) return false;
      }
      return true;
    });
  }, [analyzedDataset, corpusFilter, sentimentFilter, activeFlagFilter, searchQuery]);

  // RFC 4180-compliant CSV Export
  const handleExportCsv = () => {
    const headers = [
      'id',
      'authorName',
      'category',
      'rating',
      'text',
      'baselineModel',
      'baselineSentiment',
      'baselineConfidence',
      'baselineLatencyMs',
      'transformerModel',
      'transformerSentiment',
      'transformerConfidence',
      'transformerLatencyMs',
      'sarcasmDetected',
      'negationInverted',
      'contrastiveResolved',
      'createdAt',
    ];

    const escapeCsvField = (field: any): string => {
      if (field === null || field === undefined) return '""';
      const str = String(field).replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = filteredList.map((item) => [
      escapeCsvField(item.id),
      escapeCsvField(item.authorName),
      escapeCsvField(item.category),
      escapeCsvField(item.rating),
      escapeCsvField(item.text),
      escapeCsvField('TF-IDF + Logistic Regression'),
      escapeCsvField(item.baselineSentiment),
      escapeCsvField(item.baselineConfidence),
      escapeCsvField(item.baselineLatency),
      escapeCsvField('DistilBERT Transformer'),
      escapeCsvField(item.transformerSentiment),
      escapeCsvField(item.transformerConfidence),
      escapeCsvField(item.transformerLatency),
      escapeCsvField(item.flags.sarcasmDetected ? 'true' : 'false'),
      escapeCsvField(item.flags.negationInverted ? 'true' : 'false'),
      escapeCsvField(item.flags.contrastiveResolved ? 'true' : 'false'),
      escapeCsvField(item.createdAt),
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `sentix_dual_model_export_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // CSV File Upload Handler
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadError(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
        if (lines.length < 2) {
          throw new Error('CSV must contain a header row and at least one data row.');
        }

        const newRecords: ReviewRecord[] = [];
        for (let i = 1; i < lines.length; i++) {
          const line = lines[i];
          const parts = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map(p => p.replace(/^"|"$/g, '').trim());
          const reviewText = parts[0] || parts[1] || '';
          if (!reviewText) continue;

          const dual = analyzeReview(reviewText);
          newRecords.push({
            id: `csv_${Date.now()}_${i}`,
            userId: 'uploaded_user',
            authorName: parts[1] || `Reviewer ${i}`,
            text: reviewText,
            rating: Math.min(5, Math.max(1, parseInt(parts[2], 10) || 4)),
            category: parts[3] || 'Electronics',
            sentiment: dual.transformer.sentiment,
            confidence: dual.transformer.confidence,
            model: 'DistilBERT Transformer',
            linguisticFlags: [
              ...(dual.linguisticFlags.sarcasmDetected ? ['Sarcasm & Irony'] : []),
              ...(dual.linguisticFlags.negationInverted ? ['Negation Inversion'] : []),
              ...(dual.linguisticFlags.contrastiveResolved ? ['Contrastive Clause'] : []),
            ],
            createdAt: new Date().toISOString(),
          });
        }

        if (newRecords.length === 0) {
          throw new Error('No valid reviews could be parsed from the uploaded CSV file.');
        }

        if (onSetReviews) {
          onSetReviews(newRecords);
        } else {
          onAddReviews(newRecords);
        }
      } catch (err: any) {
        setUploadError(err.message || 'Failed to parse CSV file');
      } finally {
        setIsUploading(false);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-100">
            Batch Analysis & Corpus Intelligence
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Compare TF-IDF and DistilBERT across preloaded corpora and custom CSV imports
          </p>
        </div>

        {/* Action Buttons: Clear Reviews, CSV Export & Upload */}
        <div className="flex items-center gap-2">
          {dataset.length > 0 ? (
            <button
              onClick={onClearReviews}
              className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition-colors"
              title="Remove all reviews from active memory and Firestore database"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-400" />
              <span>Remove Stored Reviews</span>
            </button>
          ) : (
            onNavigate && (
              <button
                onClick={() => onNavigate('url')}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                <span>Extract from Product URL</span>
              </button>
            )
          )}

          <label className="flex items-center gap-1.5 cursor-pointer rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-750 transition-colors">
            <Upload className="h-3.5 w-3.5 text-indigo-400" />
            <span>Upload CSV</span>
            <input
              type="file"
              accept=".csv"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>

          <button
            onClick={handleExportCsv}
            disabled={filteredList.length === 0}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors disabled:opacity-50 shadow-sm"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{uploadError}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search reviews or author..."
            className="w-full rounded-md border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Category Filter */}
        <div>
          <select
            value={corpusFilter}
            onChange={(e: any) => setCorpusFilter(e.target.value)}
            className="w-full rounded-md border border-slate-800 bg-slate-950 py-1.5 px-2.5 text-xs text-slate-300 focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">All Product Categories</option>
            <option value="Electronics">Electronics</option>
            <option value="Software">Software</option>
            <option value="Customer Support">Customer Support</option>
            <option value="Home">Home</option>
            <option value="Books">Books</option>
          </select>
        </div>

        {/* Sentiment Filter */}
        <div>
          <select
            value={sentimentFilter}
            onChange={(e: any) => setSentimentFilter(e.target.value)}
            className="w-full rounded-md border border-slate-800 bg-slate-950 py-1.5 px-2.5 text-xs text-slate-300 focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">All Sentiment Polarity</option>
            <option value="positive">Positive Only</option>
            <option value="neutral">Neutral Only</option>
            <option value="negative">Negative Only</option>
          </select>
        </div>

        {/* Nuance Flag Filter */}
        <div>
          <select
            value={activeFlagFilter}
            onChange={(e) => setActiveFlagFilter(e.target.value)}
            className="w-full rounded-md border border-slate-800 bg-slate-950 py-1.5 px-2.5 text-xs text-slate-300 focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">All Linguistic Nuances</option>
            <option value="sarcasm">Sarcasm & Irony Only</option>
            <option value="negation">Negation Inversion Only</option>
            <option value="contrastive">Contrastive Clause Only</option>
          </select>
        </div>
      </div>

      {/* Dataset Metrics Bar */}
      <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
        <div>
          Showing <span className="text-slate-200 font-semibold tabular-nums">{filteredList.length}</span> of{' '}
          <span className="text-slate-200 font-semibold tabular-nums">{analyzedDataset.length}</span> stored records
        </div>
        <div className="flex items-center gap-3">
          <span className="text-emerald-400">
            Pos: {filteredList.filter(f => f.transformerSentiment === 'positive').length}
          </span>
          <span className="text-slate-400">
            Neu: {filteredList.filter(f => f.transformerSentiment === 'neutral').length}
          </span>
          <span className="text-rose-400">
            Neg: {filteredList.filter(f => f.transformerSentiment === 'negative').length}
          </span>
        </div>
      </div>

      {/* High-Density Data Grid / Sentence-by-Sentence Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
        <table className="w-full text-left text-xs text-slate-300 border-collapse">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/80 font-mono text-[11px] text-slate-400">
              <th className="py-3 px-4">Review Text & Context</th>
              <th className="py-3 px-3">Rating</th>
              <th className="py-3 px-3">Category</th>
              <th className="py-3 px-3">TF-IDF (Baseline)</th>
              <th className="py-3 px-3">DistilBERT (Deep)</th>
              <th className="py-3 px-3">Linguistic Nuances</th>
              <th className="py-3 px-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {filteredList.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-slate-500 italic">
                  <div className="space-y-2">
                    <div>No stored reviews in dataset.</div>
                    {onNavigate && (
                      <button
                        onClick={() => onNavigate('url')}
                        className="text-xs text-emerald-400 hover:underline inline-flex items-center gap-1 font-semibold"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Extract reviews from a product page URL</span>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredList.map((item) => {
                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-800/40 transition-colors group"
                  >
                    {/* Review Text */}
                    <td className="py-3 px-4 max-w-md">
                      <div className="font-normal text-slate-200 leading-relaxed">
                        "{item.text}"
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                        <span>{item.authorName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[10px]">
                          {new Date(item.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                        </span>
                      </div>
                    </td>

                    {/* Star Rating */}
                    <td className="py-3 px-3 font-mono font-medium text-amber-400 whitespace-nowrap">
                      {'★'.repeat(item.rating)}{'☆'.repeat(5 - item.rating)}
                    </td>

                    {/* Category */}
                    <td className="py-3 px-3 text-slate-400 whitespace-nowrap text-[11px]">
                      {item.category}
                    </td>

                    {/* TF-IDF Baseline Prediction */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-semibold capitalize text-xs ${
                            item.baselineSentiment === 'positive'
                              ? 'text-emerald-400'
                              : item.baselineSentiment === 'negative'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {item.baselineSentiment}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                          ({(item.baselineConfidence * 100).toFixed(0)}%)
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                        {item.baselineLatency}ms
                      </div>
                    </td>

                    {/* DistilBERT Transformer Prediction */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-semibold capitalize text-xs ${
                            item.transformerSentiment === 'positive'
                              ? 'text-emerald-400'
                              : item.transformerSentiment === 'negative'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {item.transformerSentiment}
                        </span>
                        <span className="font-mono text-[10px] text-indigo-400 tabular-nums">
                          ({(item.transformerConfidence * 100).toFixed(0)}%)
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                        {item.transformerLatency}ms
                      </div>
                    </td>

                    {/* Linguistic Nuance Flags */}
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap gap-1">
                        {item.flags.sarcasmDetected && (
                          <span className="text-[10px] font-medium font-mono text-amber-400 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded">
                            Sarcasm
                          </span>
                        )}
                        {item.flags.negationInverted && (
                          <span className="text-[10px] font-medium font-mono text-indigo-400 bg-indigo-500/10 border border-indigo-500/30 px-1.5 py-0.5 rounded">
                            Negation
                          </span>
                        )}
                        {item.flags.contrastiveResolved && (
                          <span className="text-[10px] font-medium font-mono text-cyan-400 bg-cyan-500/10 border border-cyan-500/30 px-1.5 py-0.5 rounded">
                            Contrast
                          </span>
                        )}
                        {!item.flags.sarcasmDetected && !item.flags.negationInverted && !item.flags.contrastiveResolved && (
                          <span className="text-[10px] text-slate-600">Standard</span>
                        )}
                      </div>
                    </td>

                    {/* Delete Single Row Action */}
                    <td className="py-3 px-3 text-right">
                      {onDeleteReview && (
                        <button
                          onClick={() => onDeleteReview(item.id)}
                          className="p-1 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded transition-colors"
                          title="Remove review"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
