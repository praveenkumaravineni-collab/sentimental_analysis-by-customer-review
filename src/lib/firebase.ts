import { initializeApp } from 'firebase/app';
import {
  ConfirmationResult,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  RecaptchaVerifier,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut as fbSignOut,
  User,
} from 'firebase/auth';
import { ReviewRecord } from '../types/nlp.ts';

// Your web app's Firebase configuration
export const firebaseConfig = {
  apiKey: "AIzaSyCxbkxnstziZeY_g13vzgCGHD82D_z5n1A",
  authDomain: "sentix-analysis.firebaseapp.com",
  projectId: "sentix-analysis",
  storageBucket: "sentix-analysis.firebasestorage.app",
  messagingSenderId: "970395193448",
  appId: "1:970395193448:web:3d64553758408dd9db6bdd"
};

// Initialize Firebase SDK
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Firestore is disabled per user requirements ("Use Firebase Authentication only", "Do NOT use Firestore or Storage yet")
export const db = null as any;

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
  console.warn('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Boot test connection
export async function testConnection(): Promise<boolean> {
  return true;
}

// Authenticated user session storage key
const AUTH_USER_STORAGE_KEY = 'sentix_auth_user';

export interface AppUser {
  uid: string;
  displayName: string;
  email: string;
  phoneNumber?: string;
  isGuest: boolean;
  provider: 'google' | 'email' | 'phone' | 'guest';
  emailVerified?: boolean;
  authenticatedAt?: string;
}

export function getStoredAuthUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(AUTH_USER_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return null;
}

export function setStoredAuthUser(user: AppUser | null): void {
  try {
    if (user) {
      localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(AUTH_USER_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

// User profile saving is disabled per requirements ("Do NOT save user profile data", "Authenticate users only")
export async function saveUserProfileToFirestore(_user: AppUser): Promise<void> {
  return;
}

// Guest session helper
const GUEST_STORAGE_KEY = 'sentix_guest_user';

export function getLocalGuestUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return null;
}

export function createGuestUser(): AppUser {
  const guestId = `guest_${Math.random().toString(36).substring(2, 10)}`;
  const guest: AppUser = {
    uid: guestId,
    displayName: 'Guest Reviewer',
    email: 'guest@sentix.studio',
    isGuest: true,
    provider: 'guest',
    authenticatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(guest));
    setStoredAuthUser(guest);
  } catch {
    // ignore
  }
  return guest;
}

export function clearGuestUser(): void {
  try {
    localStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// Firebase Phone Authentication Helper
let globalRecaptchaVerifier: RecaptchaVerifier | null = null;

export function setupRecaptchaVerifier(containerId = 'recaptcha-container'): RecaptchaVerifier {
  if (globalRecaptchaVerifier) {
    try {
      globalRecaptchaVerifier.clear();
    } catch {
      // ignore
    }
    globalRecaptchaVerifier = null;
  }

  globalRecaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
    size: 'invisible',
    callback: () => {
      console.log('[Phone Auth] reCAPTCHA resolved successfully');
    },
    'expired-callback': () => {
      console.warn('[Phone Auth] reCAPTCHA expired');
    },
  });

  return globalRecaptchaVerifier;
}

export async function sendFirebasePhoneOtp(
  phoneNumber: string,
  verifier: RecaptchaVerifier
): Promise<ConfirmationResult> {
  return await signInWithPhoneNumber(auth, phoneNumber, verifier);
}

// Auth helpers
export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  clearGuestUser();
  const credential = await signInWithPopup(auth, provider);
  return credential.user;
}

export async function signInWithEmail(email: string, pass: string): Promise<User> {
  clearGuestUser();
  const credential = await signInWithEmailAndPassword(auth, email, pass);
  return credential.user;
}

export async function registerWithEmail(email: string, pass: string): Promise<User> {
  clearGuestUser();
  const credential = await createUserWithEmailAndPassword(auth, email, pass);
  return credential.user;
}

export async function logOut(): Promise<void> {
  clearGuestUser();
  setStoredAuthUser(null);
  await fbSignOut(auth);
}

// Local storage keys for separate caching
const LOCAL_INPUT_REVIEWS_KEY = 'sentix_saved_input_reviews';
const LOCAL_URL_REVIEWS_KEY = 'sentix_saved_url_reviews';

// Firestore Reviews Data Access
const INPUT_REVIEWS_COLLECTION = 'reviews';
const URL_REVIEWS_COLLECTION = 'url_reviews';

// ==========================================
// 1. INPUT REVIEWS (Manual & Batch Input)
// ==========================================
export async function fetchRemoteInputReviews(): Promise<ReviewRecord[]> {
  try {
    const cached = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    if (cached) return JSON.parse(cached);
  } catch {
    // ignore
  }
  return [];
}

// Backward compatibility alias
export const fetchRemoteReviews = fetchRemoteInputReviews;

export async function persistInputReviewToFirestore(review: ReviewRecord): Promise<void> {
  try {
    const raw = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    const existing: ReviewRecord[] = raw ? JSON.parse(raw) : [];
    const updated = [review, ...existing.filter((r) => r.id !== review.id)].slice(0, 200);
    localStorage.setItem(LOCAL_INPUT_REVIEWS_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
}

// Backward compatibility alias
export const persistReviewToFirestore = persistInputReviewToFirestore;

export async function deleteRemoteInputReview(reviewId: string): Promise<void> {
  try {
    const raw = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    if (raw) {
      const existing: ReviewRecord[] = JSON.parse(raw);
      localStorage.setItem(
        LOCAL_INPUT_REVIEWS_KEY,
        JSON.stringify(existing.filter((r) => r.id !== reviewId))
      );
    }
  } catch {
    // ignore
  }
}

export const deleteRemoteReview = deleteRemoteInputReview;

export async function clearAllRemoteInputReviews(): Promise<number> {
  try {
    const raw = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    const count = raw ? JSON.parse(raw).length : 0;
    localStorage.removeItem(LOCAL_INPUT_REVIEWS_KEY);
    return count;
  } catch {
    localStorage.removeItem(LOCAL_INPUT_REVIEWS_KEY);
    return 0;
  }
}

export const clearAllRemoteReviews = clearAllRemoteInputReviews;

// ==========================================
// 2. URL REVIEWS (Live Studio Product URL)
// ==========================================
export async function fetchRemoteUrlReviews(): Promise<ReviewRecord[]> {
  try {
    const cached = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    if (cached) return JSON.parse(cached);
  } catch {
    // ignore
  }
  return [];
}

export async function persistUrlReviewToFirestore(review: ReviewRecord): Promise<void> {
  try {
    const raw = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    const existing: ReviewRecord[] = raw ? JSON.parse(raw) : [];
    const updated = [review, ...existing.filter((r) => r.id !== review.id)].slice(0, 300);
    localStorage.setItem(LOCAL_URL_REVIEWS_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
}

export async function persistBulkUrlReviewsToFirestore(reviews: ReviewRecord[]): Promise<number> {
  let savedCount = 0;
  for (const r of reviews) {
    try {
      await persistUrlReviewToFirestore(r);
      savedCount++;
    } catch {
      // Continue next
    }
  }
  return savedCount;
}

export async function deleteRemoteUrlReview(reviewId: string): Promise<void> {
  try {
    const raw = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    if (raw) {
      const existing: ReviewRecord[] = JSON.parse(raw);
      localStorage.setItem(
        LOCAL_URL_REVIEWS_KEY,
        JSON.stringify(existing.filter((r) => r.id !== reviewId))
      );
    }
  } catch {
    // ignore
  }
}

export async function clearAllRemoteUrlReviews(): Promise<number> {
  try {
    const raw = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    const count = raw ? JSON.parse(raw).length : 0;
    localStorage.removeItem(LOCAL_URL_REVIEWS_KEY);
    return count;
  } catch {
    localStorage.removeItem(LOCAL_URL_REVIEWS_KEY);
    return 0;
  }
}

// Auth State observer with session persistence
export function subscribeToAuth(callback: (user: AppUser | null) => void): () => void {
  return onAuthStateChanged(auth, (firebaseUser) => {
    if (firebaseUser) {
      const isGoogle = firebaseUser.providerData.some((p) => p.providerId === 'google.com');
      // If user registered or signed in with email/password and email is not verified, block dashboard access
      if (!isGoogle && !firebaseUser.emailVerified && firebaseUser.email && !firebaseUser.phoneNumber) {
        setStoredAuthUser(null);
        callback(null);
        return;
      }

      const appUser: AppUser = {
        uid: firebaseUser.uid,
        displayName:
          firebaseUser.displayName ||
          (firebaseUser.email
            ? firebaseUser.email.split('@')[0]
            : firebaseUser.phoneNumber
            ? `User (${firebaseUser.phoneNumber.slice(-4)})`
            : 'Verified User'),
        email:
          firebaseUser.email ||
          (firebaseUser.phoneNumber ? `${firebaseUser.uid}@phone.sentix` : 'user@sentix.studio'),
        phoneNumber: firebaseUser.phoneNumber || undefined,
        isGuest: false,
        provider: firebaseUser.phoneNumber
          ? 'phone'
          : isGoogle
          ? 'google'
          : 'email',
        emailVerified: isGoogle || !!firebaseUser.emailVerified,
        authenticatedAt: new Date().toISOString(),
      };
      setStoredAuthUser(appUser);
      callback(appUser);
    } else {
      // Check stored verified session
      const stored = getStoredAuthUser();
      if (stored && stored.provider === 'email' && !stored.emailVerified) {
        setStoredAuthUser(null);
        callback(null);
      } else {
        callback(stored);
      }
    }
  });
}
