import { AlertCircle, CheckCircle2, Lock, Mail, Phone, ShieldCheck, UserCheck, X } from 'lucide-react';
import React, { useState } from 'react';
import { sendEmailVerification } from 'firebase/auth';
import {
  AppUser,
  createGuestUser,
  logOut,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/firebase.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: AppUser | null;
  onUserChanged: (user: AppUser | null) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onUserChanged,
}) => {
  const [authMode, setAuthMode] = useState<'guest' | 'google' | 'email' | 'phone'>('guest');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [verificationEmailSentTo, setVerificationEmailSentTo] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState('+1 (555) 234-5678');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [receivedOtpHint, setReceivedOtpHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleGuestBypass = () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const guest = createGuestUser();
      onUserChanged(guest);
      setSuccessMsg('Guest mode active. Instant full access enabled.');
      setTimeout(() => {
        onClose();
        setSuccessMsg(null);
      }, 500);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to initialize guest session');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const user = await signInWithGoogle();
      const appUser: AppUser = {
        uid: user.uid,
        displayName: user.displayName || 'Google User',
        email: user.email || '',
        isGuest: false,
        provider: 'google',
      };
      onUserChanged(appUser);
      setSuccessMsg(`Welcome, ${appUser.displayName}`);
      setTimeout(() => {
        onClose();
        setSuccessMsg(null);
      }, 600);
    } catch (err: any) {
      console.warn('Google Auth notice:', err?.message || err);
      setErrorMsg(err.message || 'Google sign-in popup was closed or unavailable');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setErrorMsg(isRegistering ? 'Please enter both email and password' : 'Email or password is incorrect');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const cleanEmail = email.trim();
      if (isRegistering) {
        const user = await registerWithEmail(cleanEmail, password);
        try {
          await sendEmailVerification(user);
        } catch {
          // ignore
        }
        await logOut();
        setVerificationEmailSentTo(user.email || cleanEmail);
        setPassword('');
        return;
      } else {
        const user = await signInWithEmail(cleanEmail, password);
        try {
          await user.reload();
        } catch {
          // ignore
        }
        if (!user.emailVerified) {
          try {
            await sendEmailVerification(user);
          } catch {
            // ignore
          }
          await logOut();
          setVerificationEmailSentTo(user.email || cleanEmail);
          setPassword('');
          return;
        }
        const appUser: AppUser = {
          uid: user.uid,
          displayName: user.displayName || cleanEmail.split('@')[0],
          email: user.email || cleanEmail,
          isGuest: false,
          provider: 'email',
          emailVerified: true,
        };
        onUserChanged(appUser);
        setSuccessMsg(`Signed in as ${appUser.displayName}`);
        setTimeout(() => {
          onClose();
          setSuccessMsg(null);
        }, 400);
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg = String(err?.message || '');
      if (code === 'auth/email-already-in-use' || msg.includes('EMAIL_EXISTS')) {
        setErrorMsg('User already exists. Please sign in');
      } else if (!isRegistering) {
        setErrorMsg('Email or password is incorrect');
      } else if (code === 'auth/weak-password' || msg.includes('WEAK_PASSWORD')) {
        setErrorMsg('Password should be at least 6 characters');
      } else {
        setErrorMsg('Unable to create account. Please verify your email and password.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRequestPhoneOtp = async () => {
    if (!phoneNumber) {
      setErrorMsg('Please enter a valid phone number');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/phone-otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Authentication gateway is initializing. Please try again in a few moments.');
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to dispatch SMS');
      }
      setOtpSent(true);
      if (data.verificationCode) {
        setReceivedOtpHint(data.verificationCode);
        setOtpCode(data.verificationCode);
      }
      setSuccessMsg(`SMS dispatched to ${phoneNumber}`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to request OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyPhoneOtp = async () => {
    if (!otpCode) {
      setErrorMsg('Please enter the 6-digit OTP code');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/auth/phone-otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber, code: otpCode }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Authentication gateway is initializing. Please try again in a few moments.');
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Invalid OTP code');
      }
      onUserChanged(data.user);
      setSuccessMsg('Phone identity successfully verified!');
      setTimeout(() => {
        onClose();
        setSuccessMsg(null);
      }, 600);
    } catch (err: any) {
      setErrorMsg(err.message || 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    setLoading(true);
    try {
      await logOut();
      onUserChanged(null);
      setSuccessMsg('Signed out successfully');
      setTimeout(() => {
        onClose();
        setSuccessMsg(null);
      }, 400);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to sign out');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              {currentUser ? 'User Profile & Identity' : 'Authenticate with Sentix'}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Firebase Auth, Google OAuth, Phone OTP, or 1-Click Guest
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Current User Card */}
        {currentUser && (
          <div className="my-4 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                <UserCheck className="h-5 w-5" />
              </div>
              <div className="overflow-hidden">
                <div className="text-sm font-medium text-slate-200 truncate">
                  {currentUser.displayName}
                </div>
                <div className="text-xs text-slate-400 truncate">
                  {currentUser.email}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                  <span className="capitalize">Provider: {currentUser.provider}</span>
                  <span aria-hidden="true">·</span>
                  <span>{currentUser.isGuest ? 'Temporary Session' : 'Verified ID'}</span>
                </div>
              </div>
            </div>

            <button
              onClick={handleSignOut}
              disabled={loading}
              className="mt-4 w-full rounded-lg border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-medium text-rose-400 hover:bg-rose-500/20 transition-colors disabled:opacity-50"
            >
              Sign Out
            </button>
          </div>
        )}

        {!currentUser && (
          <>
            {/* Auth Mode Tabs */}
            <div className="mt-4 grid grid-cols-4 gap-1 rounded-lg bg-slate-950 p-1 border border-slate-800 text-xs">
              <button
                onClick={() => { setAuthMode('guest'); setErrorMsg(null); }}
                className={`rounded py-1.5 font-medium transition-colors ${
                  authMode === 'guest' ? 'bg-slate-800 text-emerald-400 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Guest
              </button>
              <button
                onClick={() => { setAuthMode('google'); setErrorMsg(null); }}
                className={`rounded py-1.5 font-medium transition-colors ${
                  authMode === 'google' ? 'bg-slate-800 text-indigo-400 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Google
              </button>
              <button
                onClick={() => { setAuthMode('email'); setErrorMsg(null); }}
                className={`rounded py-1.5 font-medium transition-colors ${
                  authMode === 'email' ? 'bg-slate-800 text-amber-400 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Email
              </button>
              <button
                onClick={() => { setAuthMode('phone'); setErrorMsg(null); }}
                className={`rounded py-1.5 font-medium transition-colors ${
                  authMode === 'phone' ? 'bg-slate-800 text-cyan-400 shadow-sm' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Phone OTP
              </button>
            </div>

            {/* Error & Success Messages */}
            {errorMsg && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                <span className="leading-tight">{errorMsg}</span>
              </div>
            )}
            {successMsg && (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Guest Bypass Mode */}
            {authMode === 'guest' && (
              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-xs text-slate-300 space-y-1.5">
                  <div className="flex items-center gap-2 font-medium text-emerald-400">
                    <ShieldCheck className="h-4 w-4" />
                    <span>Instant Guest Bypass</span>
                  </div>
                  <p className="text-slate-400">
                    Full access to dual-model NLP inference, review submissions, batch processing, 3D spatial visualizer, and Gemini chat without signing up.
                  </p>
                </div>
                <button
                  onClick={handleGuestBypass}
                  disabled={loading}
                  className="w-full rounded-lg bg-emerald-500 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition-colors shadow-sm disabled:opacity-50"
                >
                  {loading ? 'Initializing...' : 'Continue as Guest (Instant Bypass)'}
                </button>
              </div>
            )}

            {/* Google OAuth Mode */}
            {authMode === 'google' && (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-slate-400">
                  Authenticate with your Google account using Firebase Auth popup. Persistent reviews will be linked to your UID.
                </p>
                <button
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 py-2.5 text-xs font-medium text-slate-100 hover:bg-slate-750 hover:border-slate-600 transition-colors disabled:opacity-50"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24">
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
                  <span>{loading ? 'Opening Popup...' : 'Sign In with Google'}</span>
                </button>
              </div>
            )}

            {/* Email Mode */}
            {authMode === 'email' && (
              verificationEmailSentTo ? (
                <div className="mt-4 space-y-4">
                  <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-4 text-center space-y-2">
                    <p className="text-xs text-indigo-200 leading-relaxed">
                      We have sent you a verification email to{' '}
                      <span className="font-semibold text-white">{verificationEmailSentTo}</span>. Please verify it and log in.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setVerificationEmailSentTo(null);
                      setIsRegistering(false);
                      setErrorMsg(null);
                    }}
                    className="w-full rounded-lg bg-emerald-500 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
                  >
                    Login
                  </button>
                </div>
              ) : (
                <form onSubmit={handleEmailAuth} className="mt-4 space-y-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="analyst@sentix.studio"
                        required
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        required
                        minLength={6}
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <button
                      type="button"
                      onClick={() => setIsRegistering(!isRegistering)}
                      className="text-emerald-400 hover:underline"
                    >
                      {isRegistering ? 'Have an account? Sign in' : 'New user? Create account'}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-lg bg-emerald-500 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition-colors disabled:opacity-50"
                  >
                    {loading
                      ? 'Processing...'
                      : isRegistering
                      ? 'Create Account'
                      : 'Sign In with Email'}
                  </button>
                </form>
              )
            )}

            {/* Phone OTP Mode */}
            {authMode === 'phone' && (
              <div className="mt-4 space-y-3">
                {!otpSent ? (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Phone Number with Country Code
                      </label>
                      <div className="relative">
                        <Phone className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                        <input
                          type="text"
                          value={phoneNumber}
                          onChange={(e) => setPhoneNumber(e.target.value)}
                          placeholder="+1 (555) 000-0000"
                          className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-600 focus:border-cyan-500 focus:outline-none"
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Dispatches real SMS verification code via gateway.
                      </p>
                    </div>

                    <button
                      onClick={handleRequestPhoneOtp}
                      disabled={loading}
                      className="w-full rounded-lg bg-cyan-500 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition-colors disabled:opacity-50"
                    >
                      {loading ? 'Dispatching SMS...' : 'Send SMS Verification Code'}
                    </button>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Enter 6-Digit SMS Code
                      </label>
                      <input
                        type="text"
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="123456"
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2.5 px-3 text-center font-mono tracking-widest text-base text-cyan-400 focus:border-cyan-500 focus:outline-none"
                      />
                      {receivedOtpHint && (
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                          <span>SMS Gateway Code:</span>
                          <span className="font-mono text-cyan-400 bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                            {receivedOtpHint}
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={handleVerifyPhoneOtp}
                      disabled={loading}
                      className="w-full rounded-lg bg-cyan-500 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition-colors disabled:opacity-50"
                    >
                      {loading ? 'Verifying...' : 'Verify OTP & Log In'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setOtpSent(false)}
                      className="w-full text-center text-xs text-slate-500 hover:text-slate-300"
                    >
                      Change phone number
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
