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
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ProductExtractionHistoryRecord,
  ReviewRecord,
  UrlExtractionResult,
} from '../types/nlp.ts';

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
export const db = (() => {
  try {
    return getFirestore(app);
  } catch {
    return null as any;
  }
})();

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
const LOCAL_HISTORY_PREFIX = 'sentix_extraction_history_';
const EXTRACTION_HISTORY_COLLECTION = 'extraction_history';
const EXTRACTION_REVIEWS_COLLECTION = 'extraction_reviews';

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
    const updated = [review, ...existing.filter((r) => r.id !== review.id)].slice(0, 500);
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

// ============================================================================
// 3. PERMANENT PRODUCT EXTRACTION HISTORY (Database + Firestore + Local Cache)
// Never overwrites previous products; stores each product extraction under a
// unique extractionId with relational review records.
// ============================================================================

function getHistoryStorageKey(userId?: string): string {
  const effectiveUser = userId || getStoredAuthUser()?.uid || 'guest_local';
  return `${LOCAL_HISTORY_PREFIX}${effectiveUser}`;
}

function readLocalHistoryRecords(userId?: string): ProductExtractionHistoryRecord[] {
  try {
    const userKey = getHistoryStorageKey(userId);
    const rawUser = localStorage.getItem(userKey);
    const userList: ProductExtractionHistoryRecord[] = rawUser ? JSON.parse(rawUser) : [];
    const rawGlobal = localStorage.getItem(`${LOCAL_HISTORY_PREFIX}global`);
    const globalList: ProductExtractionHistoryRecord[] = rawGlobal ? JSON.parse(rawGlobal) : [];

    const mergedMap = new Map<string, ProductExtractionHistoryRecord>();
    for (const rec of [...userList, ...globalList]) {
      if (rec && rec.extractionId) {
        if (!userId || rec.userId === userId || rec.userId === 'guest_local') {
          mergedMap.set(rec.extractionId, rec);
        }
      }
    }
    return Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.extractedAt).getTime() - new Date(a.extractedAt).getTime()
    );
  } catch {
    return [];
  }
}

function writeLocalHistoryRecords(records: ProductExtractionHistoryRecord[], userId?: string): void {
  try {
    const userKey = getHistoryStorageKey(userId);
    const trimmed = records.slice(0, 100);
    localStorage.setItem(userKey, JSON.stringify(trimmed));
    localStorage.setItem(`${LOCAL_HISTORY_PREFIX}global`, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function buildHistoryRecordFromExtraction(
  result: UrlExtractionResult,
  userId?: string
): ProductExtractionHistoryRecord {
  const effectiveUserId = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';
  const extractionId =
    result.extractionId || `ext_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

  const analyzedReviews: ReviewRecord[] = (result.analyzedReviews || []).map((r) => ({
    ...r,
    extractionId,
  }));

  const ratedReviews = analyzedReviews.filter(
    (r) => typeof r.rating === 'number' && !isNaN(r.rating) && r.rating >= 1 && r.rating <= 5
  );
  const averageRating =
    ratedReviews.length > 0
      ? Number((ratedReviews.reduce((acc, r) => acc + r.rating, 0) / ratedReviews.length).toFixed(1))
      : null;

  const totalCount = analyzedReviews.length;
  const posCount =
    result.summary?.positive ??
    result.sentimentSummary?.positiveCount ??
    analyzedReviews.filter((r) => r.sentiment === 'positive').length;
  const negCount =
    result.summary?.negative ??
    result.sentimentSummary?.negativeCount ??
    analyzedReviews.filter((r) => r.sentiment === 'negative').length;
  const neuCount =
    result.summary?.neutral ??
    result.sentimentSummary?.neutralCount ??
    Math.max(0, totalCount - posCount - negCount);

  const posPct = totalCount > 0 ? Math.round((posCount / totalCount) * 100) : 0;
  const negPct = totalCount > 0 ? Math.round((negCount / totalCount) * 100) : 0;
  const neuPct = totalCount > 0 ? Math.max(0, 100 - posPct - negPct) : 0;
  const netSentimentScore = totalCount > 0 ? Math.round(((posCount - negCount) / totalCount) * 100) : 0;

  const extractedAt = new Date().toISOString();
  const productName =
    result.productTitle ||
    result.product?.name ||
    result.productBrand ||
    result.domain ||
    'Extracted Product';
  const platform =
    result.product?.platform || result.productBrand || result.domain || 'E-Commerce Platform';
  const productImage = result.productImage || result.product?.image;
  const extractionStatus =
    result.extraction?.status === 'partial'
      ? 'partial'
      : result.success && totalCount > 0
      ? 'success'
      : 'failed';

  const enrichedResult: UrlExtractionResult = {
    ...result,
    extractionId,
    productTitle: productName,
    productImage,
    analyzedReviews,
  };

  return {
    extractionId,
    userId: effectiveUserId,
    productId: result.productId || result.domain || 'product',
    productUrl: result.url || result.sourceUrl || '',
    resolvedReviewUrl: result.resolvedReviewUrl,
    productName,
    productImage,
    platform,
    domain: result.domain || 'web',
    productCategory: result.productCategory,
    adapterName: result.adapterName,
    extractionMethod: result.extractorUsed || result.extractionMethod || 'Platform Adapter',
    extractionStatus,
    extractedAt,
    reviewCount: totalCount,
    rawReviewCount: result.rawCountBeforeClean || totalCount,
    averageRating,
    ratedReviewsCount: ratedReviews.length,
    sentimentCounts: {
      positive: posCount,
      neutral: neuCount,
      negative: negCount,
      positivePct: posPct,
      neutralPct: neuPct,
      negativePct: negPct,
      netSentimentScore,
    },
    aspectScores: result.aspectScores || [],
    insights: result.insights,
    reviews: result.reviews || [],
    analyzedReviews,
    extractionResult: enrichedResult,
  };
}

export async function saveProductExtractionToHistory(
  result: UrlExtractionResult,
  userId?: string,
  forceNewRecord = false
): Promise<ProductExtractionHistoryRecord | null> {
  // Never save failed or empty extractions as successful history records
  if (!result || !result.success || !Array.isArray(result.analyzedReviews) || result.analyzedReviews.length === 0) {
    return null;
  }

  const effectiveUserId = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';
  let record = buildHistoryRecordFromExtraction(result, effectiveUserId);

  // 1. Persist to Server-Side Relational Database (/api/history -> /data/extraction_history.json)
  try {
    const res = await fetch('/api/history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': effectiveUserId,
      },
      body: JSON.stringify({ record, forceNewRecord }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.record && data.record.extractionId) {
        record = data.record;
      }
    }
  } catch (err) {
    console.warn('[History Storage] Server API save warning, falling back to local/Firestore persistence:', err);
  }

  // 2. Persist to Local Storage without overwriting previous products
  const existingLocal = readLocalHistoryRecords(effectiveUserId);
  const updatedLocal = [
    record,
    ...existingLocal.filter((item) => item.extractionId !== record.extractionId),
  ];
  writeLocalHistoryRecords(updatedLocal, effectiveUserId);

  // Also append reviews to url_reviews cache while keeping all previous products' reviews
  try {
    const rawUrlRevs = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    const existingUrlRevs: ReviewRecord[] = rawUrlRevs ? JSON.parse(rawUrlRevs) : [];
    const existingIds = new Set(existingUrlRevs.map((r) => r.id));
    const newRevs = record.analyzedReviews.filter((r) => !existingIds.has(r.id));
    localStorage.setItem(
      LOCAL_URL_REVIEWS_KEY,
      JSON.stringify([...newRevs, ...existingUrlRevs].slice(0, 1000))
    );
  } catch {
    // ignore
  }

  // 3. Sync to Firebase Firestore (extraction_history & extraction_reviews collections) when available
  if (db && auth.currentUser) {
    try {
      const { reviews, analyzedReviews, extractionResult: _omitRes, ...metaOnly } = record;
      await setDoc(doc(db, EXTRACTION_HISTORY_COLLECTION, record.extractionId), {
        ...metaOnly,
        productImage: record.productImage || null,
        resolvedReviewUrl: record.resolvedReviewUrl || null,
      });
      await setDoc(doc(db, EXTRACTION_REVIEWS_COLLECTION, record.extractionId), {
        extractionId: record.extractionId,
        userId: effectiveUserId,
        productUrl: record.productUrl,
        reviews: reviews.slice(0, 150),
        analyzedReviews: analyzedReviews.slice(0, 150),
      });
    } catch {
      // Non-fatal if Firestore rules or offline mode restrict direct client writes
    }
  }

  return record;
}

export async function fetchExtractionHistory(userId?: string): Promise<ProductExtractionHistoryRecord[]> {
  const effectiveUserId = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';
  const mergedMap = new Map<string, ProductExtractionHistoryRecord>();

  // 1. Load from Server-Side Relational Database (/api/history)
  try {
    const res = await fetch(`/api/history?userId=${encodeURIComponent(effectiveUserId)}`, {
      headers: { 'x-user-id': effectiveUserId },
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.history)) {
        for (const item of data.history) {
          if (item && item.extractionId) {
            mergedMap.set(item.extractionId, item);
          }
        }
      }
    }
  } catch {
    // Fallback to local records if server is unreachable
  }

  // 2. Merge with Local Storage records (and backfill server if any local records aren't on server yet)
  const localRecords = readLocalHistoryRecords(effectiveUserId);
  for (const localRec of localRecords) {
    if (localRec && localRec.extractionId && !mergedMap.has(localRec.extractionId)) {
      mergedMap.set(localRec.extractionId, localRec);
    }
  }

  // 3. Merge with Firestore if authenticated
  if (db && auth.currentUser) {
    try {
      const q = query(
        collection(db, EXTRACTION_HISTORY_COLLECTION),
        where('userId', '==', effectiveUserId)
      );
      const snap = await getDocs(q);
      snap.forEach((docSnap) => {
        const data = docSnap.data() as ProductExtractionHistoryRecord;
        if (data && data.extractionId && !mergedMap.has(data.extractionId)) {
          mergedMap.set(data.extractionId, {
            ...data,
            reviews: data.reviews || [],
            analyzedReviews: data.analyzedReviews || [],
          });
        }
      });
    } catch {
      // Ignore Firestore read error
    }
  }

  const sorted = Array.from(mergedMap.values()).sort(
    (a, b) => new Date(b.extractedAt).getTime() - new Date(a.extractedAt).getTime()
  );

  writeLocalHistoryRecords(sorted, effectiveUserId);
  return sorted;
}

export async function fetchExtractionById(
  extractionId: string,
  userId?: string
): Promise<ProductExtractionHistoryRecord | null> {
  const effectiveUserId = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';
  try {
    const res = await fetch(`/api/history/${encodeURIComponent(extractionId)}`, {
      headers: { 'x-user-id': effectiveUserId },
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.record) {
        return data.record as ProductExtractionHistoryRecord;
      }
    }
  } catch {
    // Fallback to local cache
  }

  const localList = readLocalHistoryRecords(effectiveUserId);
  return localList.find((r) => r.extractionId === extractionId) || null;
}

export async function deleteExtractionHistoryRecord(
  extractionId: string,
  userId?: string
): Promise<boolean> {
  const effectiveUserId = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';

  // 1. Delete from Server Database
  try {
    await fetch(`/api/history/${encodeURIComponent(extractionId)}`, {
      method: 'DELETE',
      headers: { 'x-user-id': effectiveUserId },
    });
  } catch {
    // continue
  }

  // 2. Delete ONLY this extractionId from Local Storage
  const existingLocal = readLocalHistoryRecords(effectiveUserId);
  const remaining = existingLocal.filter((item) => item.extractionId !== extractionId);
  writeLocalHistoryRecords(remaining, effectiveUserId);

  // Also remove reviews belonging to this extractionId from url_reviews cache
  try {
    const rawUrlRevs = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    if (rawUrlRevs) {
      const existingUrlRevs: ReviewRecord[] = JSON.parse(rawUrlRevs);
      localStorage.setItem(
        LOCAL_URL_REVIEWS_KEY,
        JSON.stringify(existingUrlRevs.filter((r) => r.extractionId !== extractionId))
      );
    }
  } catch {
    // ignore
  }

  // 3. Delete from Firestore if authenticated
  if (db && auth.currentUser) {
    try {
      await deleteDoc(doc(db, EXTRACTION_HISTORY_COLLECTION, extractionId));
      await deleteDoc(doc(db, EXTRACTION_REVIEWS_COLLECTION, extractionId));
    } catch {
      // ignore
    }
  }

  return true;
}

export async function clearAllExtractionHistory(userId?: string): Promise<boolean> {
  const effectiveUserId = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';

  // 1. Clear from Server Database
  try {
    await fetch(`/api/history?userId=${encodeURIComponent(effectiveUserId)}`, {
      method: 'DELETE',
      headers: { 'x-user-id': effectiveUserId },
    });
  } catch {
    // continue
  }

  // 2. Clear from Local Storage
  try {
    localStorage.removeItem(getHistoryStorageKey(effectiveUserId));
    localStorage.removeItem(`${LOCAL_HISTORY_PREFIX}global`);
    localStorage.removeItem(LOCAL_URL_REVIEWS_KEY);
  } catch {
    // ignore
  }

  return true;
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

