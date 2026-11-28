import { initializeApp } from 'firebase/app';
import {
  ConfirmationResult,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  RecaptchaVerifier,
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
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';
import {
  ProductExtractionHistoryRecord,
  ReviewRecord,
  UrlExtractionResult,
} from '../types/nlp.ts';

// Provisioned Firebase configuration from firebase-applet-config.json
export const firebaseConfig = firebaseAppletConfig;

// Initialize Firebase SDK with provisioned database ID
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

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
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions');
}

// Validate connection to Firestore on boot
export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. The client is offline.');
    }
    return false;
  }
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

function sanitizeDocId(id: string): string {
  const cleaned = String(id || `doc_${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  return cleaned || `doc_${Date.now()}`;
}

export async function saveUserProfileToFirestore(user: AppUser): Promise<void> {
  if (!db || !auth.currentUser || auth.currentUser.uid !== user.uid) return;
  const docId = sanitizeDocId(user.uid);
  const path = `users/${docId}`;
  try {
    const payload: Record<string, unknown> = {
      uid: docId,
      email: String(user.email || '').slice(0, 256),
      displayName: String(user.displayName || 'Verified User').slice(0, 128),
      provider: user.provider,
      lastLoginAt: new Date().toISOString().slice(0, 64),
    };
    if (user.phoneNumber) {
      payload.phoneNumber = String(user.phoneNumber).slice(0, 64);
    }
    await setDoc(doc(db, 'users', docId), payload, { merge: true });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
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

// Helper to build a strict schema-compliant Firestore review document matching firestore.rules
function toFirestoreReviewDoc(
  review: ReviewRecord,
  uid: string,
  defaultSourceType: 'input' | 'url'
): { docId: string; data: Record<string, unknown> } {
  const docId = sanitizeDocId(review.id || `rev_${Date.now()}`);
  const ratingNum =
    typeof review.rating === 'number' && !isNaN(review.rating)
      ? Math.max(1, Math.min(5, Math.round(review.rating)))
      : 5;
  const confNum =
    typeof review.confidence === 'number' && !isNaN(review.confidence)
      ? Math.max(0, Math.min(1, Number(review.confidence)))
      : 0.85;
  const scoreVal = review.sentimentScore ?? review.sentiment_score;
  const sentimentScoreNum =
    typeof scoreVal === 'number' && !isNaN(scoreVal)
      ? Math.max(-1, Math.min(1, Number(scoreVal)))
      : 0;

  const data: Record<string, unknown> = {
    id: docId,
    userId: String(uid).slice(0, 128),
    authorName: String(review.authorName || 'Customer').slice(0, 128),
    text: String(review.text || review.review_text || 'Review').slice(0, 4000),
    rating: ratingNum,
    category: String(review.category || 'Electronics').slice(0, 128),
    sentiment:
      review.sentiment === 'positive' || review.sentiment === 'negative' || review.sentiment === 'neutral'
        ? review.sentiment
        : 'neutral',
    confidence: confNum,
    sentimentScore: sentimentScoreNum,
    model: String(review.model || 'DistilBERT Transformer').slice(0, 128),
    linguisticFlags: Array.isArray(review.linguisticFlags)
      ? review.linguisticFlags.slice(0, 20).map((f) => String(f))
      : [],
    createdAt: String(review.createdAt || review.date || new Date().toISOString()).slice(0, 64),
    sourceType: review.sourceType === 'url' || review.sourceType === 'input' ? review.sourceType : defaultSourceType,
  };

  if (review.sourceUrl) {
    data.sourceUrl = String(review.sourceUrl).slice(0, 2048);
  }
  if (review.productName) {
    data.productName = String(review.productName).slice(0, 512);
  }
  if (review.title) {
    data.title = String(review.title).slice(0, 512);
  }
  if (review.extractionId) {
    data.extractionId = String(review.extractionId).slice(0, 128);
  }

  return { docId, data };
}

// ==========================================
// 1. INPUT REVIEWS (Manual & Batch Input)
// ==========================================
export async function fetchRemoteInputReviews(): Promise<ReviewRecord[]> {
  const merged = new Map<string, ReviewRecord>();

  try {
    const cached = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    if (cached) {
      const parsed: ReviewRecord[] = JSON.parse(cached);
      for (const r of parsed) {
        if (r && r.id) merged.set(r.id, r);
      }
    }
  } catch {
    // ignore
  }

  if (db && auth.currentUser) {
    const path = 'reviews';
    try {
      const q = query(collection(db, path), where('userId', '==', auth.currentUser.uid));
      const snap = await getDocs(q);
      snap.forEach((docSnap) => {
        const d = docSnap.data() as ReviewRecord;
        const id = d.id || docSnap.id;
        if (!merged.has(id)) {
          merged.set(id, {
            ...d,
            id,
            linguisticFlags: Array.isArray(d.linguisticFlags) ? d.linguisticFlags : [],
          });
        }
      });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  }

  return Array.from(merged.values());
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

  if (db && auth.currentUser) {
    const { docId, data } = toFirestoreReviewDoc(review, auth.currentUser.uid, 'input');
    const path = `reviews/${docId}`;
    try {
      await setDoc(doc(db, 'reviews', docId), data);
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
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

  if (db && auth.currentUser) {
    const docId = sanitizeDocId(reviewId);
    const path = `reviews/${docId}`;
    try {
      await deleteDoc(doc(db, 'reviews', docId));
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }
}

export const deleteRemoteReview = deleteRemoteInputReview;

export async function clearAllRemoteInputReviews(): Promise<number> {
  let count = 0;
  try {
    const raw = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    count = raw ? JSON.parse(raw).length : 0;
    localStorage.removeItem(LOCAL_INPUT_REVIEWS_KEY);
  } catch {
    localStorage.removeItem(LOCAL_INPUT_REVIEWS_KEY);
  }

  if (db && auth.currentUser) {
    const path = 'reviews';
    try {
      const q = query(collection(db, path), where('userId', '==', auth.currentUser.uid));
      const snap = await getDocs(q);
      for (const docSnap of snap.docs) {
        await deleteDoc(doc(db, path, docSnap.id));
      }
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }

  return count;
}

export const clearAllRemoteReviews = clearAllRemoteInputReviews;

// ==========================================
// 2. URL REVIEWS (Live Studio Product URL)
// ==========================================
export async function fetchRemoteUrlReviews(): Promise<ReviewRecord[]> {
  const merged = new Map<string, ReviewRecord>();

  try {
    const cached = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    if (cached) {
      const parsed: ReviewRecord[] = JSON.parse(cached);
      for (const r of parsed) {
        if (r && r.id) merged.set(r.id, r);
      }
    }
  } catch {
    // ignore
  }

  if (db && auth.currentUser) {
    const path = 'url_reviews';
    try {
      const q = query(collection(db, path), where('userId', '==', auth.currentUser.uid));
      const snap = await getDocs(q);
      snap.forEach((docSnap) => {
        const d = docSnap.data() as ReviewRecord;
        const id = d.id || docSnap.id;
        if (!merged.has(id)) {
          merged.set(id, {
            ...d,
            id,
            linguisticFlags: Array.isArray(d.linguisticFlags) ? d.linguisticFlags : [],
          });
        }
      });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    }
  }

  return Array.from(merged.values());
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

  if (db && auth.currentUser) {
    const { docId, data } = toFirestoreReviewDoc(review, auth.currentUser.uid, 'url');
    const path = `url_reviews/${docId}`;
    try {
      await setDoc(doc(db, 'url_reviews', docId), data);
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
  }
}

export async function persistBulkUrlReviewsToFirestore(reviews: ReviewRecord[]): Promise<number> {
  let savedCount = 0;
  for (const r of reviews.slice(0, 100)) {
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

  if (db && auth.currentUser) {
    const docId = sanitizeDocId(reviewId);
    const path = `url_reviews/${docId}`;
    try {
      await deleteDoc(doc(db, 'url_reviews', docId));
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }
}

export async function clearAllRemoteUrlReviews(): Promise<number> {
  let count = 0;
  try {
    const raw = localStorage.getItem(LOCAL_URL_REVIEWS_KEY);
    count = raw ? JSON.parse(raw).length : 0;
    localStorage.removeItem(LOCAL_URL_REVIEWS_KEY);
  } catch {
    localStorage.removeItem(LOCAL_URL_REVIEWS_KEY);
  }

  if (db && auth.currentUser) {
    const path = 'url_reviews';
    try {
      const q = query(collection(db, path), where('userId', '==', auth.currentUser.uid));
      const snap = await getDocs(q);
      for (const docSnap of snap.docs) {
        await deleteDoc(doc(db, path, docSnap.id));
      }
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }

  return count;
}

// ============================================================================
// 3. PERMANENT PRODUCT EXTRACTION HISTORY (Database + Firestore + Local Cache)
// Never overwrites previous products; stores each product extraction under a
// unique extractionId with relational review records.
// ============================================================================

function getHistoryStorageKey(userId?: string): string {
  const effectiveUser = userId || auth.currentUser?.uid || getStoredAuthUser()?.uid || 'guest_local';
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
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';
  const extractionId = sanitizeDocId(
    result.extractionId || `ext_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
  );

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
    productId: result.productId || result.canonicalProductKey || result.domain || 'product',
    canonicalProductKey: result.canonicalProductKey,
    productUrl: result.url || result.sourceUrl || '',
    canonicalUrl: result.canonicalUrl || result.url || result.sourceUrl || '',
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

  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';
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

  // Keep active url_reviews cache scoped strictly to the currently extracted product (all historical products remain in LOCAL_HISTORY_PREFIX)
  try {
    localStorage.setItem(LOCAL_URL_REVIEWS_KEY, JSON.stringify(record.analyzedReviews.slice(0, 500)));
  } catch {
    // ignore
  }

  // 3. Sync to Firebase Firestore (extraction_history & extraction_reviews collections) when authenticated
  if (db && auth.currentUser) {
    const docId = sanitizeDocId(record.extractionId);
    const historyPath = `${EXTRACTION_HISTORY_COLLECTION}/${docId}`;
    const reviewsPath = `${EXTRACTION_REVIEWS_COLLECTION}/${docId}`;
    try {
      const historyPayload: Record<string, unknown> = {
        extractionId: docId,
        userId: auth.currentUser.uid,
        productId: String(record.productId || 'product').slice(0, 128),
        productUrl: String(record.productUrl || 'https://example.com').slice(0, 2048),
        resolvedReviewUrl: record.resolvedReviewUrl ? String(record.resolvedReviewUrl).slice(0, 2048) : null,
        productName: String(record.productName || 'Extracted Product').slice(0, 512),
        productImage: record.productImage ? String(record.productImage).slice(0, 2048) : null,
        platform: String(record.platform || 'E-Commerce').slice(0, 128),
        domain: String(record.domain || 'web').slice(0, 128),
        productCategory: String(record.productCategory || 'Electronics').slice(0, 128),
        adapterName: String(record.adapterName || 'PlatformAdapter').slice(0, 128),
        extractionMethod: String(record.extractionMethod || 'Platform Adapter').slice(0, 256),
        extractionStatus: record.extractionStatus,
        extractedAt: String(record.extractedAt || new Date().toISOString()).slice(0, 64),
        reviewCount: Number(record.reviewCount || 0),
        rawReviewCount: Number(record.rawReviewCount || record.reviewCount || 0),
        averageRating: record.averageRating !== undefined ? record.averageRating : null,
        ratedReviewsCount: Number(record.ratedReviewsCount || 0),
        sentimentCounts: record.sentimentCounts,
        aspectScores: Array.isArray(record.aspectScores) ? record.aspectScores.slice(0, 50) : [],
        insights: record.insights || null,
      };

      await setDoc(doc(db, EXTRACTION_HISTORY_COLLECTION, docId), historyPayload);
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.WRITE, historyPath);
      }
    }

    try {
      const reviewsPayload = {
        extractionId: docId,
        userId: auth.currentUser.uid,
        productUrl: String(record.productUrl || 'https://example.com').slice(0, 2048),
        reviews: (record.reviews || []).slice(0, 150),
        analyzedReviews: (record.analyzedReviews || []).slice(0, 150),
      };
      await setDoc(doc(db, EXTRACTION_REVIEWS_COLLECTION, docId), reviewsPayload);
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.WRITE, reviewsPath);
      }
    }
  }

  return record;
}

export async function fetchExtractionHistory(userId?: string): Promise<ProductExtractionHistoryRecord[]> {
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';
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
    // Fallback to local/Firestore records if server is unreachable
  }

  // 2. Merge with Local Storage records
  const localRecords = readLocalHistoryRecords(effectiveUserId);
  for (const localRec of localRecords) {
    if (localRec && localRec.extractionId && !mergedMap.has(localRec.extractionId)) {
      mergedMap.set(localRec.extractionId, localRec);
    }
  }

  // 3. Merge with Firestore if authenticated
  if (db && auth.currentUser) {
    const historyPath = EXTRACTION_HISTORY_COLLECTION;
    try {
      const q = query(
        collection(db, EXTRACTION_HISTORY_COLLECTION),
        where('userId', '==', auth.currentUser.uid)
      );
      const snap = await getDocs(q);

      const relReviewsMap = new Map<
        string,
        { reviews: any[]; analyzedReviews: ReviewRecord[] }
      >();
      try {
        const revQ = query(
          collection(db, EXTRACTION_REVIEWS_COLLECTION),
          where('userId', '==', auth.currentUser.uid)
        );
        const revSnap = await getDocs(revQ);
        revSnap.forEach((rDoc) => {
          const rData = rDoc.data();
          if (rData && rData.extractionId) {
            relReviewsMap.set(rData.extractionId, {
              reviews: Array.isArray(rData.reviews) ? rData.reviews : [],
              analyzedReviews: Array.isArray(rData.analyzedReviews) ? rData.analyzedReviews : [],
            });
          }
        });
      } catch (revErr) {
        if (isPermissionDeniedError(revErr)) {
          handleFirestoreError(revErr, OperationType.LIST, EXTRACTION_REVIEWS_COLLECTION);
        }
      }

      snap.forEach((docSnap) => {
        const data = docSnap.data() as ProductExtractionHistoryRecord;
        if (data && data.extractionId && !mergedMap.has(data.extractionId)) {
          const rel = relReviewsMap.get(data.extractionId);
          const reviews = rel?.reviews || data.reviews || [];
          const analyzedReviews = rel?.analyzedReviews || data.analyzedReviews || [];
          mergedMap.set(data.extractionId, {
            ...data,
            reviews,
            analyzedReviews,
            extractionResult: data.extractionResult || {
              success: true,
              extractionId: data.extractionId,
              url: data.productUrl,
              sourceUrl: data.productUrl,
              resolvedReviewUrl: data.resolvedReviewUrl,
              domain: data.domain,
              productBrand: data.platform,
              productTitle: data.productName,
              productImage: data.productImage,
              productId: data.productId,
              productCategory: data.productCategory,
              adapterName: data.adapterName,
              totalReviews: data.reviewCount,
              reviewsCount: data.reviewCount,
              rawCountBeforeClean: data.rawReviewCount || data.reviewCount,
              dedupedCount: data.reviewCount,
              reviews,
              analyzedReviews,
              aspectScores: data.aspectScores || [],
              insights: data.insights,
              extractionMethod: data.extractionMethod,
              extractorUsed: data.extractionMethod,
            },
          });
        }
      });
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.LIST, historyPath);
      }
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
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';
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
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';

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
    const docId = sanitizeDocId(extractionId);
    try {
      await deleteDoc(doc(db, EXTRACTION_HISTORY_COLLECTION, docId));
      await deleteDoc(doc(db, EXTRACTION_REVIEWS_COLLECTION, docId));
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.DELETE, `${EXTRACTION_HISTORY_COLLECTION}/${docId}`);
      }
    }
  }

  return true;
}

export async function clearAllExtractionHistory(userId?: string): Promise<boolean> {
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';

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

  // 3. Clear from Firestore if authenticated
  if (db && auth.currentUser) {
    try {
      const qHist = query(
        collection(db, EXTRACTION_HISTORY_COLLECTION),
        where('userId', '==', auth.currentUser.uid)
      );
      const snapHist = await getDocs(qHist);
      for (const docSnap of snapHist.docs) {
        await deleteDoc(doc(db, EXTRACTION_HISTORY_COLLECTION, docSnap.id));
      }

      const qRev = query(
        collection(db, EXTRACTION_REVIEWS_COLLECTION),
        where('userId', '==', auth.currentUser.uid)
      );
      const snapRev = await getDocs(qRev);
      for (const docSnap of snapRev.docs) {
        await deleteDoc(doc(db, EXTRACTION_REVIEWS_COLLECTION, docSnap.id));
      }
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        handleFirestoreError(error, OperationType.DELETE, EXTRACTION_HISTORY_COLLECTION);
      }
    }
  }

  return true;
}

// Auth State observer with session persistence and Firestore UserProfile sync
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
      saveUserProfileToFirestore(appUser).catch(() => {});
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
