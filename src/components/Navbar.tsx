import { Bot, LogOut, Moon, Sparkles, Sun, Trash2, User as UserIcon } from 'lucide-react';
import React from 'react';
import { AppUser } from '../lib/firebase.ts';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  currentUser: AppUser | null;
  onOpenAuth: () => void;
  onOpenChat: () => void;
  onLogout: () => void;
  onClearAllReviews?: () => void;
  totalReviewsCount?: number;
  historyCount?: number;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  currentUser,
  onOpenAuth,
  onOpenChat,
  onLogout,
  onClearAllReviews,
  totalReviewsCount = 0,
  historyCount = 0,
  theme = 'dark',
  onToggleTheme,
}) => {
  const navTabs = [
    { id: 'home', label: 'Home' },
    { id: 'live', label: 'Live Studio' },
    { id: 'history', label: 'Review History', badge: historyCount },
    { id: 'batch', label: 'Batch Analysis' },
    { id: 'temporal', label: 'Temporal Trends' },
    { id: 'spatial', label: '3D Visualizer' },
    { id: 'overview', label: 'Overview' },
  ];

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Brand Wordmark (Strict single text element) */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-2.5 text-left focus:outline-none"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="font-semibold tracking-tight text-slate-100 text-lg">
              Sentix NLP Studio
            </span>
          </button>
        </div>

        {/* Zone 2: Navigation Links */}
        <nav className="hidden md:flex items-center gap-1 rounded-lg bg-slate-900/60 p-1 border border-slate-800/60">
          {navTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap px-3.5 py-1.5 text-xs font-medium rounded-md transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                  isActive
                    ? 'bg-slate-800 text-emerald-400 shadow-sm border border-slate-700/60'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span className="rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 px-1.5 py-0.2 text-[10px] font-mono font-bold">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Primary Actions */}
        <div className="flex items-center gap-2.5">
          {/* Quick Clear Stored Reviews Action */}
          {totalReviewsCount > 0 && onClearAllReviews && (
            <button
              onClick={onClearAllReviews}
              className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 hover:border-rose-500/50 transition-colors whitespace-nowrap cursor-pointer"
              title="Delete all stored reviews from database and memory"
            >
              <Trash2 className="h-3 w-3 text-rose-400" />
              <span className="hidden sm:inline">Clear Stored Reviews ({totalReviewsCount})</span>
              <span className="sm:hidden">Clear ({totalReviewsCount})</span>
            </button>
          )}

          {/* High-Contrast Theme Toggle */}
          {onToggleTheme && (
            <button
              onClick={onToggleTheme}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                theme === 'light'
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 shadow-sm'
                  : 'border-slate-700/80 bg-slate-900/90 text-slate-200 hover:bg-slate-800 hover:text-white'
              }`}
              title={theme === 'dark' ? 'Switch to High-Contrast Light Mode' : 'Switch to Dark Mode'}
              aria-label={theme === 'dark' ? 'Switch to High-Contrast Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Light Mode</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-indigo-600" />
                  <span className="hidden sm:inline font-bold text-slate-800">Dark Mode</span>
                </>
              )}
            </button>
          )}

          {/* Gemini AI Assistant Button */}
          <button
            onClick={onOpenChat}
            className="flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/20 hover:border-indigo-500/50 transition-colors whitespace-nowrap"
            title="Open Gemini NLP Intelligence Assistant"
          >
            <Bot className="h-3.5 w-3.5 text-indigo-400" />
            <span className="hidden sm:inline">Sentix AI</span>
          </button>

          {/* User Account / Guest Button */}
          {currentUser ? (
            <div className="flex items-center gap-1.5 pl-1">
              <button
                onClick={onOpenAuth}
                className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                title={`Logged in as ${currentUser.displayName} (${currentUser.provider})`}
              >
                <div className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="max-w-[100px] truncate text-slate-300">
                  {currentUser.isGuest ? 'Guest User' : currentUser.displayName}
                </span>
              </button>
              <button
                onClick={onLogout}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg border border-slate-800 hover:border-rose-500/30 transition-colors cursor-pointer"
                title="Sign out and return to auth screen"
              >
                <LogOut className="h-3.5 w-3.5 text-rose-400" />
                <span>Logout</span>
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 px-3 py-1.5 text-xs font-medium text-slate-950 transition-colors whitespace-nowrap shadow-sm shadow-emerald-500/20"
            >
              <UserIcon className="h-3.5 w-3.5" />
              <span>Sign In / Guest</span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Secondary Navigation Row */}
      <div className="flex md:hidden overflow-x-auto border-t border-slate-800/60 px-4 py-2 gap-1 bg-slate-950/80">
        {navTabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`whitespace-nowrap px-3 py-1 text-xs font-medium rounded-md ${
              activeTab === tab.id
                ? 'bg-slate-800 text-emerald-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </header>
  );
};
