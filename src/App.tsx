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
import { SpatialVisualizerTab } from './components/SpatialVisualizerTab.tsx';
import { TemporalDashboardTab } from './components/TemporalDashboardTab.tsx';
import {
  AppUser,
  clearAllRemoteInputReviews,
  clearAllRemoteReviews,
  clearAllRemoteUrlReviews,
  deleteRemoteInputReview,
  deleteRemoteReview,
  deleteRemoteUrlReview,
  fetchRemoteInputReviews,
  fetchRemoteReviews,
  fetchRemoteUrlReviews,
  logOut,
  subscribeToAuth,
  testConnection,
} from './lib/firebase.ts';
import { ReviewRecord } from './types/nlp.ts';

export default function App() {
  const [activeTab, setActiveTab] = useState<string>('live');
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);

  // Stored reviews strictly empty until user inputs URL or review data
  // Separate datasets for Real Product URL and Manual/Batch Input
  const [urlReviewsDataset, setUrlReviewsDataset] = useState<ReviewRecord[]>([]);
  const [inputReviewsDataset, setInputReviewsDataset] = useState<ReviewRecord[]>([]);
  const [productMetadata, setProductMetadata] = useState<{ url: string; domain: string; title?: string } | null>(null);

  // Combined dataset for temporal dashboard and overview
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
    // 1. Subscribe to Firebase Auth and Guest session
    const unsubscribe = subscribeToAuth((user) => {
      setCurrentUser(user);
    });

    // 2. Validate connection to Firestore
    testConnection();

    // 3. Load persistent remote Input reviews from Firestore (if any exist)
    fetchRemoteInputReviews().then((remoteInputList) => {
      if (remoteInputList && remoteInputList.length > 0) {
        setInputReviewsDataset((prev) => {
          const existingIds = new Set(prev.map((r) => r.id));
          const uniqueNew = remoteInputList.filter((r) => !existingIds.has(r.id));
          return [...uniqueNew, ...prev];
        });
      }
    });

    // 4. Load persistent remote URL reviews from Firestore (if any exist)
    fetchRemoteUrlReviews().then((remoteUrlList) => {
      if (remoteUrlList && remoteUrlList.length > 0) {
        setUrlReviewsDataset((prev) => {
          const existingIds = new Set(prev.map((r) => r.id));
          const uniqueNew = remoteUrlList.filter((r) => !existingIds.has(r.id));
          return [...uniqueNew, ...prev];
        });
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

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
    // Merge or replace URL reviews with newly extracted real reviews
    setUrlReviewsDataset((prev) => {
      const existingIds = new Set(newReviews.map((r) => r.id));
      const older = prev.filter((r) => !existingIds.has(r.id));
      return [...newReviews, ...older];
    });
  };

  const handleUrlReviewsSaved = (savedList: ReviewRecord[]) => {
    setUrlReviewsDataset((prev) => {
      const existingIds = new Set(prev.map((r) => r.id));
      const uniqueNew = savedList.filter((r) => !existingIds.has(r.id));
      return [...uniqueNew, ...prev];
    });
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
