import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Loader2,
  LogIn,
  Mail,
  RefreshCw,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  UserPlus,
} from 'lucide-react';
import React, { useRef, useState } from 'react';
import {
  AppUser,
  auth,
  setStoredAuthUser,
  signInWithGoogle,
} from '../lib/firebase.ts';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  User,
} from 'firebase/auth';

interface LoginPageProps {
  onLoginSuccess: (user: AppUser) => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess, theme = 'dark', onToggleTheme }) => {
  // Mode: Sign In vs Sign Up
  const [isSignUp, setIsSignUp] = useState<boolean>(false);

  // Form inputs
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);

  // Status & Feedback
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [verifiedSuccess, setVerifiedSuccess] = useState<boolean>(false);

  // Email Verification Screen State (Firebase Auth only)
  const [showVerificationScreen, setShowVerificationScreen] = useState<boolean>(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string>('');
  const [resendLoading, setResendLoading] = useState<boolean>(false);
  const [resendFeedback, setResendFeedback] = useState<string | null>(null);
  const pendingUserRef = useRef<User | null>(null);

  // Google Authentication state
  const [googleLoading, setGoogleLoading] = useState<boolean>(false);

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setGoogleLoading(true);

    try {
      const fbUser = await signInWithGoogle();

      const appUser: AppUser = {
        uid: fbUser.uid,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'Google User',
        email: fbUser.email || '',
        phoneNumber: fbUser.phoneNumber || undefined,
        isGuest: false,
        provider: 'google',
        emailVerified: true,
        authenticatedAt: new Date().toISOString(),
      };

      setStoredAuthUser(appUser);
      setVerifiedSuccess(true);
      setSuccessMessage(`Signed in as ${appUser.displayName}! Redirecting to dashboard...`);
      onLoginSuccess(appUser);
    } catch (err: any) {
      console.warn('[Firebase Auth] Google Sign-In notice:', err?.code || err?.message);
      if (err?.code === 'auth/popup-closed-by-user') {
        setErrorMessage('Google sign-in popup was closed before completing. Please try again.');
      } else if (err?.code === 'auth/cancelled-popup-request') {
        // Ignored or dismissed
      } else if (err?.code === 'auth/popup-blocked') {
        setErrorMessage('Popup blocked by browser. Please allow popups for this site and try again.');
      } else if (err?.code === 'auth/unauthorized-domain') {
        setErrorMessage(
          `Domain not authorized in Firebase Console: Add "${window.location.hostname}" under Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else if (err?.code === 'auth/operation-not-allowed') {
        setErrorMessage(
          'Google Sign-In is not enabled yet. Enable Google under Firebase Console → Authentication → Sign-in method.'
        );
      } else if (err?.code === 'auth/account-exists-with-different-credential') {
        setErrorMessage('An account already exists with the same email using a different sign-in method.');
      } else {
        setErrorMessage(err?.message || 'Google sign-in failed. Please try again.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  // Forgot password state
  const [forgotPasswordLoading, setForgotPasswordLoading] = useState<boolean>(false);

  const handleForgotPassword = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMessage('Please enter your email above to reset your password');
      return;
    }
    setForgotPasswordLoading(true);
    setErrorMessage(null);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setSuccessMessage(`Password reset link sent to ${cleanEmail}. Please check your inbox.`);
    } catch (err: any) {
      console.warn('[Firebase Auth] Password reset notice:', err?.code);
      setErrorMessage('Unable to send password reset email. Please verify your email address.');
    } finally {
      setForgotPasswordLoading(false);
    }
  };

  // Resend verification email helper
  const handleResendEmail = async () => {
    if (!unverifiedEmail) return;
    setResendLoading(true);
    setResendFeedback(null);
    try {
      if (pendingUserRef.current) {
        await sendEmailVerification(pendingUserRef.current);
        setResendFeedback(`A fresh verification email has been sent to ${unverifiedEmail}.`);
      } else {
        setResendFeedback(`Please click Login and enter your password to resend a verification email.`);
      }
    } catch (err: any) {
      console.warn('[Firebase Auth] Resend verification email:', err?.code || err?.message);
      if (err?.code === 'auth/too-many-requests') {
        setResendFeedback('Too many requests. Please wait a minute before requesting another verification email.');
      } else {
        setResendFeedback('Verification email request queued. Please check your inbox and spam folder.');
      }
    } finally {
      setResendLoading(false);
    }
  };

  // Submit Handler: Sign In or Sign Up using Firebase Authentication only
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMessage(isSignUp ? 'Please enter a valid email address' : 'Email or password is incorrect');
      return;
    }

    if (!password) {
      setErrorMessage(isSignUp ? 'Please enter a password' : 'Email or password is incorrect');
      return;
    }

    setLoading(true);

    if (isSignUp) {
      // -------------------------------------------------------------
      // SIGN UP FLOW:
      // - Register with Firebase Auth (createUserWithEmailAndPassword)
      // - Do NOT sign them in automatically
      // - Send a verification email via sendEmailVerification
      // - Show verification screen with:
      //   “We have sent you a verification email to [user email]. Please verify it and log in.”
      // -------------------------------------------------------------
      try {
        if (password.length < 6) {
          setErrorMessage('Password should be at least 6 characters');
          setLoading(false);
          return;
        }

        const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        const fbUser = credential.user;
        pendingUserRef.current = fbUser;

        // 1. Send verification email via Firebase Authentication
        try {
          await sendEmailVerification(fbUser);
        } catch (verErr) {
          console.warn('[Firebase Auth] sendEmailVerification notice:', verErr);
        }

        // 2. Do NOT sign them in automatically — sign out immediately
        await fbSignOut(auth);
        setStoredAuthUser(null);

        // 3. Show the verification screen with the user's email and Login button
        setUnverifiedEmail(fbUser.email || cleanEmail);
        setShowVerificationScreen(true);
        setPassword('');
      } catch (err: any) {
        console.warn('[Firebase Auth] Sign up notice:', err?.code || err?.message);
        const code = String(err?.code || '');
        const msg = String(err?.message || '');
        if (code === 'auth/email-already-in-use' || msg.includes('EMAIL_EXISTS')) {
          setErrorMessage('User already exists. Please sign in');
        } else if (code === 'auth/weak-password' || msg.includes('WEAK_PASSWORD')) {
          setErrorMessage('Password should be at least 6 characters');
        } else if (code === 'auth/invalid-email' || msg.includes('INVALID_EMAIL')) {
          setErrorMessage('Please enter a valid email address');
        } else if (code === 'auth/operation-not-allowed') {
          setErrorMessage('Email/Password sign-in is not enabled in your Firebase Console.');
        } else {
          setErrorMessage('Unable to create account. Please verify your email and password.');
        }
      } finally {
        setLoading(false);
      }
    } else {
      // -------------------------------------------------------------
      // SIGN IN FLOW:
      // - Authenticate with Firebase Auth (signInWithEmailAndPassword)
      // - If email is NOT verified, block access and show the same verification screen
      // - If verified, redirect immediately to the dashboard
      // -------------------------------------------------------------
      try {
        const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const fbUser = credential.user;

        try {
          await fbUser.reload();
        } catch {
          // ignore reload notice and check current emailVerified status
        }

        if (!fbUser.emailVerified) {
          pendingUserRef.current = fbUser;

          try {
            await sendEmailVerification(fbUser);
          } catch (verErr) {
            console.warn('[Firebase Auth] sendEmailVerification on unverified login notice:', verErr);
          }

          await fbSignOut(auth);
          setStoredAuthUser(null);

          setUnverifiedEmail(fbUser.email || cleanEmail);
          setShowVerificationScreen(true);
          setPassword('');
          return;
        }

        const appUser: AppUser = {
          uid: fbUser.uid,
          displayName: fbUser.displayName || cleanEmail.split('@')[0] || 'User',
          email: fbUser.email || cleanEmail,
          isGuest: false,
          provider: 'email',
          emailVerified: true,
          authenticatedAt: new Date().toISOString(),
        };

        setStoredAuthUser(appUser);
        setVerifiedSuccess(true);
        setSuccessMessage('Sign in successful! Redirecting to dashboard...');
        onLoginSuccess(appUser);
      } catch (err: any) {
        console.warn('[Firebase Auth] Sign in notice:', err?.code || err?.message);
        setErrorMessage('Email or password is incorrect');
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center p-4 sm:p-6 lg:p-8 overflow-hidden bg-[#070b14] text-slate-100 font-sans selection:bg-indigo-500/30 selection:text-indigo-300">
      {/* Background Ambience: Deep Navy with Violet & Electric-Blue Gradients */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-40 h-[600px] w-[600px] rounded-full bg-gradient-to-br from-violet-600/20 to-indigo-600/10 blur-[130px]" />
        <div className="absolute top-1/2 -right-40 h-[650px] w-[650px] rounded-full bg-gradient-to-bl from-blue-600/20 via-cyan-500/10 to-transparent blur-[140px]" />
        <div className="absolute -bottom-40 left-1/3 h-[500px] w-[500px] rounded-full bg-gradient-to-t from-indigo-700/15 via-purple-600/10 to-transparent blur-[120px]" />
        <div className="absolute inset-0 bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:24px_24px] opacity-30" />
      </div>

      {/* Top right theme toggle */}
      {onToggleTheme && (
        <div className="absolute top-4 right-4 z-30">
          <button
            onClick={onToggleTheme}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer backdrop-blur-md ${
              theme === 'light'
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-900 hover:bg-amber-500/20 shadow-sm'
                : 'border-slate-700/80 bg-slate-900/90 text-slate-200 hover:bg-slate-800 hover:text-white'
            }`}
            title={theme === 'dark' ? 'Switch to High-Contrast Light Mode' : 'Switch to Dark Mode'}
            aria-label={theme === 'dark' ? 'Switch to High-Contrast Light Mode' : 'Switch to Dark Mode'}
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400" />
                <span>Light Mode</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-indigo-600" />
                <span className="font-bold text-slate-900">Dark Mode</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Main Glassmorphism Card (Preserving Existing UI Design) */}
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-800/90 bg-slate-900/80 p-6 sm:p-8 shadow-[0_0_60px_rgba(79,70,229,0.18)] backdrop-blur-2xl transition-all">
        {/* Brand Logo & Wordmark */}
        <div className="text-center space-y-2 mb-6">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/20 via-violet-500/15 to-emerald-500/20 border border-indigo-500/40 text-emerald-400 shadow-[0_0_20px_rgba(99,102,241,0.25)]">
            <Sparkles className="h-6 w-6 text-emerald-400 animate-pulse" />
          </div>
          <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-indigo-400">
            SENTIX NLP STUDIO
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-slate-100">
            Welcome to Sentix NLP Studio
          </h1>
          <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
            "Sign in securely to analyze customer reviews and discover AI-powered sentiment insights."
          </p>
        </div>

        {/* Continue with Google Sign-In Option */}
        {!showVerificationScreen && !verifiedSuccess && (
          <div className="mb-5 space-y-4">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={googleLoading || loading}
              className="w-full flex items-center justify-center gap-3 rounded-xl border border-slate-700/80 bg-slate-800/80 hover:bg-slate-750 hover:border-slate-600 py-2.5 px-4 text-xs font-semibold text-slate-100 shadow-md transition-all hover:scale-[1.005] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {googleLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
              ) : (
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
              )}
              <span>{googleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
            </button>

            {/* Divider */}
            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-800" />
              </div>
              <div className="relative bg-slate-900/90 px-3 text-[11px] font-medium text-slate-500 uppercase tracking-wider">
                or continue with email
              </div>
            </div>
          </div>
        )}

        {/* Method Tabs: Sign In vs Sign Up (Visible when not showing verification screen) */}
        {!showVerificationScreen && (
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950/70 p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setIsSignUp(false);
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition-all cursor-pointer ${
                !isSignUp
                  ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Sign In</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIsSignUp(true);
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition-all cursor-pointer ${
                isSignUp
                  ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Sign Up</span>
            </button>
          </div>
        )}

        {/* Error Notification */}
        {errorMessage && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-300 flex items-start gap-2.5 animate-in fade-in duration-200">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold leading-relaxed">{errorMessage}</div>
              {!isSignUp && errorMessage === 'Email or password is incorrect' && (
                <div className="text-[11px] text-rose-200/80">
                  Don't have an account yet?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setIsSignUp(true);
                      setErrorMessage(null);
                    }}
                    className="text-white underline underline-offset-2 hover:text-indigo-200 font-semibold cursor-pointer"
                  >
                    Switch to Sign Up
                  </button>
                </div>
              )}
              {isSignUp && errorMessage === 'User already exists. Please sign in' && (
                <div className="text-[11px] text-rose-200/80">
                  Already registered?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setIsSignUp(false);
                      setErrorMessage(null);
                    }}
                    className="text-white underline underline-offset-2 hover:text-indigo-200 font-semibold cursor-pointer"
                  >
                    Switch to Sign In
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Success Notification */}
        {successMessage && !verifiedSuccess && !showVerificationScreen && (
          <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300 flex items-center gap-2 animate-in fade-in duration-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Verification Screen (Required by email verification workflow) */}
        {showVerificationScreen && (
          <div className="space-y-5 animate-in fade-in duration-200">
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-5 text-center space-y-3">
              <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                <Mail className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-slate-100">
                Verify Your Email
              </h2>
              {/* Exact required message: “We have sent you a verification email to [user email]. Please verify it and log in.” */}
              <p className="text-xs sm:text-sm text-indigo-200 leading-relaxed">
                We have sent you a verification email to{' '}
                <span className="font-semibold text-white underline underline-offset-2">
                  {unverifiedEmail}
                </span>
                . Please verify it and log in.
              </p>
            </div>

            {resendFeedback && (
              <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs text-slate-300 text-center animate-in fade-in duration-150">
                {resendFeedback}
              </div>
            )}

            {/* Login button (Required on verification screen) */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowVerificationScreen(false);
                  setIsSignUp(false);
                  setErrorMessage(null);
                  setSuccessMessage(null);
                  setResendFeedback(null);
                }}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-600 hover:from-indigo-400 hover:to-indigo-500 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/20 transition-all cursor-pointer"
              >
                <LogIn className="h-4 w-4" />
                <span>Login</span>
              </button>

              <button
                type="button"
                onClick={handleResendEmail}
                disabled={resendLoading}
                className="w-full flex items-center justify-center gap-1.5 py-2 text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${resendLoading ? 'animate-spin' : ''}`} />
                <span>{resendLoading ? 'Sending email...' : 'Resend verification email'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Verified Success Confirmation State */}
        {verifiedSuccess && (
          <div className="mb-6 rounded-xl border border-emerald-500/50 bg-emerald-500/15 p-5 text-center text-emerald-300 space-y-2 animate-in zoom-in-95 duration-200">
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
              <ShieldCheck className="h-7 w-7" />
            </div>
            <div className="text-sm font-bold text-emerald-200">
              {isSignUp ? 'Account Created' : 'Authentication Confirmed'}
            </div>
            <p className="text-xs text-emerald-400/80">Launching your Sentix NLP workspace...</p>
          </div>
        )}

        {/* Email & Password Authentication Form */}
        {!verifiedSuccess && !showVerificationScreen && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Email Address Field */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-200">
                Email Address
              </label>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                  <Mail className="h-4 w-4" />
                </div>
                <input
                  type="email"
                  required
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loading}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/80 pl-9 pr-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
                />
              </div>
            </div>

            {/* Password Field */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-200">
                  Password
                </label>
                {isSignUp ? (
                  <span className="text-[11px] text-slate-500">
                    Min. 6 characters
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={forgotPasswordLoading}
                    className="text-[11px] text-indigo-400 hover:text-indigo-300 transition-colors cursor-pointer"
                  >
                    {forgotPasswordLoading ? 'Sending link...' : 'Forgot password?'}
                  </button>
                )}
              </div>
              <div className="relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-500">
                  <Lock className="h-4 w-4" />
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  placeholder={isSignUp ? 'Create a secure password' : 'Enter your password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loading}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/80 pl-9 pr-10 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  tabIndex={-1}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Submit Action Button */}
            <button
              type="submit"
              disabled={loading || !email.trim() || !password}
              className="w-full mt-2 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-600 hover:from-indigo-400 hover:to-indigo-500 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{isSignUp ? 'Creating Account...' : 'Signing In...'}</span>
                </>
              ) : (
                <>
                  <span>{isSignUp ? 'Create Account' : 'Sign In'}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>

            {/* Toggle Mode Switcher */}
            <div className="pt-2 text-center text-xs text-slate-400">
              {isSignUp ? (
                <span>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setIsSignUp(false);
                      setErrorMessage(null);
                    }}
                    className="text-indigo-400 hover:text-indigo-300 font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Sign in
                  </button>
                </span>
              ) : (
                <span>
                  Don't have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setIsSignUp(true);
                      setErrorMessage(null);
                    }}
                    className="text-indigo-400 hover:text-indigo-300 font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Sign up
                  </button>
                </span>
              )}
            </div>
          </form>
        )}

        {/* Security & Verification Footer */}
        <div className="mt-6 border-t border-slate-800/80 pt-4 text-center">
          <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>256-Bit Encrypted · Firebase Authentication</span>
          </div>
        </div>
      </div>
    </div>
  );
};
