/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { BatchAnalysisTab } from './components/BatchAnalysisTab.tsx';
import { GeminiChatModal } from './components/GeminiChatModal.tsx';
import { HomeTab } from './components/HomeTab.tsx';
import { LiveStudioTab } from './components/LiveStudioTab.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { Navbar } from './components/Navbar.tsx';
import { ReviewHistoryTab } from './components/ReviewHistoryTab.tsx';
import { SpatialVisualizerTab } from './components/SpatialVisualizerTab.tsx';
import { TemporalDashboardTab } from './components/TemporalDashboardTab.tsx';
import { VaultFlowWorkspace } from './components/VaultFlowWorkspace.tsx';
import {
  AppUser,
  clearAllExtractionHistory,
  clearAllRemoteInputReviews,
  clearAllRemoteReviews,
  clearAllRemoteUrlReviews,
  deleteExtractionHistoryRecord,
  deleteRemoteInputReview,
  deleteRemoteUrlReview,
  fetchExtractionHistory,
  fetchRemoteInputReviews,
  logOut,
  subscribeToAuth,
  testConnection,
} from './lib/firebase.ts';
import { ProductExtractionHistoryRecord, ReviewRecord } from './types/nlp.ts';

export default function App() {
  const [activeTab, setActiveTab] = useState<string>('home');
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);

  // Separate state for complete permanent extraction history vs currently selected product
  const [extractionHistory, setExtractionHistory] = useState<ProductExtractionHistoryRecord[]>([]);
  const [selectedExtraction, setSelectedExtraction] = useState<ProductExtractionHistoryRecord | null>(null);

  // Separate datasets for Real Product URL and Manual/Batch Input
  const [urlReviewsDataset, setUrlReviewsDataset] = useState<ReviewRecord[]>([]);
  const [inputReviewsDataset, setInputReviewsDataset] = useState<ReviewRecord[]>([]);
  const [productMetadata, setProductMetadata] = useState<{ url: string; domain: string; title?: string } | null>(null);

  // Combined dataset prioritizes live URL reviews when present
  const combinedDataset = React.useMemo(() => {
    return [...urlReviewsDataset, ...inputReviewsDataset];
  }, [urlReviewsDataset, inputReviewsDataset]);

  // Theme state: dark mode vs high-contrast light mode
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem('sentix_theme');
      if (saved === 'light' || saved === 'dark') return saved;
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('sentix_theme', theme);
    } catch {}
    if (theme === 'light') {
      document.documentElement.classList.add('light');
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.documentElement.classList.add('dark');
      document.documentElement.classList.remove('light');
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Modal states
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isChatModalOpen, setIsChatModalOpen] = useState(false);

  // App boot initialization
  useEffect(() => {
    const unsubscribe = subscribeToAuth((user) => {
      setCurrentUser(user);
    });
    testConnection();
    return () => {
      unsubscribe();
    };
  }, []);

  // Load saved product extraction history and manual input reviews when application is opened, refreshed, or user signs in
  useEffect(() => {
    let cancelled = false;
    const loadSavedHistoryAndReviews = async () => {
      const userId = currentUser?.uid || 'guest_local';
      try {
        const [savedHistory, savedInputRevs] = await Promise.all([
          fetchExtractionHistory(userId),
          fetchRemoteInputReviews(),
        ]);
        if (!cancelled) {
          setExtractionHistory(savedHistory);
          if (savedInputRevs.length > 0) {
            setInputReviewsDataset(savedInputRevs);
          }
          // If no product extraction is currently active in the session, keep urlReviewsDataset clean
          // or synchronized with the active selectedExtraction so old reviews from different products never mix together.
          if (savedHistory.length === 0) {
            setSelectedExtraction(null);
            setUrlReviewsDataset([]);
            setProductMetadata(null);
          }
        }
      } catch (err) {
        console.warn('Error loading extraction history or Firestore reviews:', err);
      }
    };
    loadSavedHistoryAndReviews();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid]);

  // When a new product URL is extracted, save it into extractionHistory WITHOUT overwriting previous products
  const handleExtractionSaved = (newRecord: ProductExtractionHistoryRecord) => {
    setExtractionHistory((prev) => {
      const filtered = prev.filter((item) => item.extractionId !== newRecord.extractionId);
      return [newRecord, ...filtered];
    });
    setSelectedExtraction(newRecord);
    setUrlReviewsDataset(newRecord.analyzedReviews || []);
    setProductMetadata({
      url: newRecord.productUrl,
      domain: newRecord.domain,
      title: newRecord.productName,
    });
  };

  // Load a previously saved product from History WITHOUT triggering a new extraction request
  const handleSelectHistoricalExtraction = (record: ProductExtractionHistoryRecord) => {
    setSelectedExtraction(record);
    setUrlReviewsDataset(record.analyzedReviews || []);
    setProductMetadata({
      url: record.productUrl,
      domain: record.domain,
      title: record.productName,
    });
    if (activeTab === 'history') {
      setActiveTab('live');
    }
  };

  // Delete a single historical product extraction after confirmation without affecting other products
  const handleDeleteHistoricalExtraction = async (extractionId: string) => {
    await deleteExtractionHistoryRecord(extractionId, currentUser?.uid);
    setExtractionHistory((prev) => {
      const remaining = prev.filter((item) => item.extractionId !== extractionId);
      if (selectedExtraction?.extractionId === extractionId) {
        const nextSelected = remaining[0] || null;
        setSelectedExtraction(nextSelected);
        setUrlReviewsDataset(nextSelected?.analyzedReviews || []);
        setProductMetadata(
          nextSelected
            ? {
                url: nextSelected.productUrl,
                domain: nextSelected.domain,
                title: nextSelected.productName,
              }
            : null
        );
      }
      return remaining;
    });
  };

  // Clear all historical product extractions after explicit confirmation
  const handleClearAllHistoricalExtractions = async () => {
    await clearAllExtractionHistory(currentUser?.uid);
    setExtractionHistory([]);
    setSelectedExtraction(null);
    setUrlReviewsDataset([]);
    setProductMetadata(null);
  };

  const handleReviewSaved = (newReview: ReviewRecord) => {
    setInputReviewsDataset((prev) => [newReview, ...prev]);
  };

  const handleAddReviews = (newReviews: ReviewRecord[]) => {
    setInputReviewsDataset((prev) => [...newReviews, ...prev]);
  };

  const handleSetReviews = (newReviews: ReviewRecord[]) => {
    setInputReviewsDataset(newReviews);
  };

  const handleClearReviews = async () => {
    setInputReviewsDataset([]);
    setUrlReviewsDataset([]);
    setProductMetadata(null);
    try {
      await clearAllRemoteReviews();
      await clearAllRemoteUrlReviews();
    } catch (err) {
      console.warn('Error clearing remote reviews:', err);
    }
  };

  const handleClearInputReviews = async () => {
    setInputReviewsDataset([]);
    try {
      await clearAllRemoteInputReviews();
    } catch (err) {
      console.warn('Error clearing remote input reviews:', err);
    }
  };

  const handleClearUrlReviews = async () => {
    setUrlReviewsDataset([]);
    setProductMetadata(null);
    try {
      await clearAllRemoteUrlReviews();
    } catch (err) {
      console.warn('Error clearing remote url reviews:', err);
    }
  };

  const handleDeleteReview = async (id: string) => {
    setInputReviewsDataset((prev) => prev.filter((r) => r.id !== id));
    setUrlReviewsDataset((prev) => prev.filter((r) => r.id !== id));
    try {
      await deleteRemoteInputReview(id);
      await deleteRemoteUrlReview(id);
    } catch (err) {
      console.warn('Error deleting remote review:', err);
    }
  };

  const handleDeleteInputReview = async (id: string) => {
    setInputReviewsDataset((prev) => prev.filter((r) => r.id !== id));
    try {
      await deleteRemoteInputReview(id);
    } catch (err) {
      console.warn('Error deleting remote input review:', err);
    }
  };

  const handleDeleteUrlReview = async (id: string) => {
    setUrlReviewsDataset((prev) => prev.filter((r) => r.id !== id));
    try {
      await deleteRemoteUrlReview(id);
    } catch (err) {
      console.warn('Error deleting remote url review:', err);
    }
  };

  const handleReviewsFromUrl = (
    newReviews: ReviewRecord[],
    metadata: { url: string; domain: string; title?: string }
  ) => {
    setProductMetadata(metadata);
    setUrlReviewsDataset(newReviews);
  };

  const handleUrlReviewsSaved = (savedList: ReviewRecord[]) => {
    setUrlReviewsDataset(savedList);
  };

  const handleLogout = async () => {
    try {
      await logOut();
    } catch {
      // ignore
    }
    setCurrentUser(null);
  };

  // Route Protection: Display modern AI SaaS Login Page when unauthenticated
  if (!currentUser) {
    return (
      <LoginPage
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          setActiveTab('home');
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0f19] text-slate-100 flex flex-col font-sans selection:bg-emerald-500/30 selection:text-emerald-300 transition-colors duration-200">
      {/* 3-Zone Navigation Header */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        currentUser={currentUser}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onOpenChat={() => setIsChatModalOpen(true)}
        onLogout={handleLogout}
        onClearAllReviews={handleClearReviews}
        totalReviewsCount={combinedDataset.length}
        historyCount={extractionHistory.length}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* Main Viewport Content */}
      <main className="flex-1">
        {activeTab === 'home' && (
          <HomeTab
            onNavigate={(tab) => setActiveTab(tab)}
            currentUser={currentUser}
            onOpenAuth={() => setIsAuthModalOpen(true)}
            totalReviewsCount={combinedDataset.length}
          />
        )}

        {(activeTab === 'live' || activeTab === 'url') && (
          <LiveStudioTab
            currentUser={currentUser}
            urlDataset={urlReviewsDataset}
            inputDataset={inputReviewsDataset}
            extractionHistory={extractionHistory}
            selectedExtraction={selectedExtraction}
            onSelectExtraction={handleSelectHistoricalExtraction}
            onExtractionSaved={handleExtractionSaved}
            onDeleteExtraction={handleDeleteHistoricalExtraction}
            onClearAllExtractions={handleClearAllHistoricalExtractions}
            onReviewSaved={handleReviewSaved}
            onUrlReviewsSaved={handleUrlReviewsSaved}
            onReviewsFromUrl={handleReviewsFromUrl}
            onDeleteUrlReview={handleDeleteUrlReview}
            onDeleteInputReview={handleDeleteInputReview}
            onClearUrlReviews={handleClearUrlReviews}
            onClearInputReviews={handleClearInputReviews}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === 'history' && (
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-10">
            <ReviewHistoryTab
              history={extractionHistory}
              selectedExtractionId={selectedExtraction?.extractionId}
              onSelectExtraction={handleSelectHistoricalExtraction}
              onDeleteExtraction={handleDeleteHistoricalExtraction}
              onClearAllHistory={handleClearAllHistoricalExtractions}
              onNavigateToExtractor={() => setActiveTab('live')}
            />
            {currentUser && <VaultFlowWorkspace currentUser={currentUser} />}
          </div>
        )}

        {activeTab === 'batch' && (
          <BatchAnalysisTab
            dataset={inputReviewsDataset}
            onAddReviews={handleAddReviews}
            onSetReviews={handleSetReviews}
            onClearReviews={handleClearReviews}
            onDeleteReview={handleDeleteReview}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}

        {(activeTab === 'temporal' || activeTab === 'overview') && (
          <TemporalDashboardTab
            dataset={combinedDataset}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}

        {(activeTab === 'spatial' || activeTab === 'spatial-url' || activeTab === 'spatial-input') && (
          <SpatialVisualizerTab
            urlDataset={urlReviewsDataset}
            inputDataset={inputReviewsDataset}
            initialSource={
              activeTab === 'spatial-input'
                ? 'input'
                : activeTab === 'spatial-url'
                ? 'url'
                : 'stacked'
            }
            productMetadata={productMetadata}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}
      </main>

      {/* Clean Unboxed Footer */}
      <footer className="mt-auto border-t border-slate-800/80 bg-slate-950 py-6 text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-300">Sentix NLP Studio</span>
            <span aria-hidden="true">·</span>
            <span>Real-Time Sentiment Analysis & Customer Intelligence</span>
          </div>

          <div className="flex items-center gap-4 text-slate-400">
            <button
              onClick={() => setIsChatModalOpen(true)}
              className="hover:text-slate-200 transition-colors"
            >
              Gemini AI
            </button>
            <span aria-hidden="true">·</span>
            <span>DistilBERT 6-Layer & TF-IDF Logistic Regression</span>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        currentUser={currentUser}
        onUserChanged={(user) => setCurrentUser(user)}
      />

      <GeminiChatModal
        isOpen={isChatModalOpen}
        onClose={() => setIsChatModalOpen(false)}
      />
    </div>
  );
}
