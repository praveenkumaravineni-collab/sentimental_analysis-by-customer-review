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
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import {
  ProductExtractionHistoryRecord,
  ReviewRecord,
  UrlExtractionResult,
} from '../types/nlp.ts';

// Your web app's Firebase configuration
export const firebaseConfig = {
  apiKey: 'AIzaSyCxbkxnstziZeY_g13vzgCGHD82D_z5n1A',
  authDomain: 'sentix-analysis.firebaseapp.com',
  projectId: 'sentix-analysis',
  storageBucket: 'sentix-analysis.firebasestorage.app',
  messagingSenderId: '970395193448',
  appId: '1:970395193448:web:3d64553758408dd9db6bdd',
};

// Initialize Firebase Authentication + Firestore
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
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

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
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
  plan?: string;
  createdAt?: string;
}

// ============================================================================
// VAULTFLOW / SENTIX WORKSPACE DATA STRUCTURES (users/{uid}/...)
// ============================================================================

export interface WorkspaceUserProfile {
  displayName: string;
  email: string;
  plan: string;
  createdAt: string;
}

export interface WorkspaceFolder {
  id: string;
  name: string;
  createdAt: string;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  folderId?: string;
  size: string;
  createdAt: string;
}

export interface WorkspaceNote {
  id: string;
  title: string;
  content?: string;
  createdAt: string;
}

export interface WorkspaceTeamMember {
  id: string;
  name: string;
  role?: string;
  createdAt: string;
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

// Per-user local fallback storage helpers (strictly isolated by uid)
function readUserScopedCache<T>(uid: string, section: string): T[] {
  try {
    const raw = localStorage.getItem(`vaultflow_${section}_${uid}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeUserScopedCache<T>(uid: string, section: string, items: T[]): void {
  try {
    localStorage.setItem(`vaultflow_${section}_${uid}`, JSON.stringify(items));
  } catch {
    // ignore
  }
}

/**
 * Ensures users/{uid} exists with:
 * - displayName
 * - email
 * - plan
 * - createdAt
 */
export async function ensureUserWorkspaceProfile(user: AppUser): Promise<WorkspaceUserProfile> {
  const uid = sanitizeDocId(user.uid);
  const path = `users/${uid}`;
  const defaultProfile: WorkspaceUserProfile = {
    displayName: (user.displayName || user.email?.split('@')[0] || 'User').slice(0, 128),
    email: (user.email || 'user@sentix.studio').slice(0, 256),
    plan: (user.plan || 'Pro Plan').slice(0, 64),
    createdAt: user.createdAt || new Date().toISOString(),
  };

  if (user.isGuest || !auth.currentUser || auth.currentUser.uid !== user.uid) {
    try {
      const cached = localStorage.getItem(`vaultflow_profile_${uid}`);
      if (cached) {
        return JSON.parse(cached) as WorkspaceUserProfile;
      }
      localStorage.setItem(`vaultflow_profile_${uid}`, JSON.stringify(defaultProfile));
    } catch {
      // ignore
    }
    return defaultProfile;
  }

  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      const existingProfile: WorkspaceUserProfile = {
        displayName: String(data.displayName || defaultProfile.displayName).slice(0, 128),
        email: String(data.email || defaultProfile.email).slice(0, 256),
        plan: String(data.plan || 'Pro Plan').slice(0, 64),
        createdAt: String(data.createdAt || defaultProfile.createdAt),
      };
      try {
        localStorage.setItem(`vaultflow_profile_${uid}`, JSON.stringify(existingProfile));
      } catch {
        // ignore
      }
      return existingProfile;
    }

    await setDoc(userRef, defaultProfile);
    try {
      localStorage.setItem(`vaultflow_profile_${uid}`, JSON.stringify(defaultProfile));
    } catch {
      // ignore
    }
    return defaultProfile;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      // Return local profile if rules on custom project restrict root user doc
      return defaultProfile;
    }
  }
}

// ============================================================================
// 1. MY FILES: users/{uid}/folders/{folderId} & users/{uid}/files/{fileId}
// ============================================================================

export function subscribeToUserFolders(
  uid: string,
  isGuest: boolean,
  onData: (folders: WorkspaceFolder[]) => void,
  onError?: (err: string) => void
): () => void {
  const cleanUid = sanitizeDocId(uid);
  if (isGuest || !auth.currentUser || auth.currentUser.uid !== uid) {
    onData(readUserScopedCache<WorkspaceFolder>(cleanUid, 'folders'));
    return () => {};
  }

  const colPath = `users/${cleanUid}/folders`;
  const q = query(collection(db, 'users', cleanUid, 'folders'), orderBy('createdAt', 'desc'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const folders: WorkspaceFolder[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name || 'Untitled Folder'),
          createdAt: String(data.createdAt || new Date().toISOString()),
        };
      });
      writeUserScopedCache(cleanUid, 'folders', folders);
      onData(folders);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (e: any) {
        if (onError) onError(e?.message || 'Failed to load folders');
        onData(readUserScopedCache<WorkspaceFolder>(cleanUid, 'folders'));
      }
    }
  );
}

export async function createUserFolder(
  uid: string,
  name: string,
  isGuest = false
): Promise<WorkspaceFolder> {
  const cleanUid = sanitizeDocId(uid);
  const trimmedName = name.trim().slice(0, 120);
  if (!trimmedName) {
    throw new Error('Folder name is required.');
  }

  const folderId = sanitizeDocId(`folder_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);
  const createdAt = new Date().toISOString();
  const payload = {
    name: trimmedName,
    createdAt,
  };
  const newFolder: WorkspaceFolder = { id: folderId, ...payload };

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/folders/${folderId}`;
    try {
      await setDoc(doc(db, 'users', cleanUid, 'folders', folderId), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceFolder>(cleanUid, 'folders');
  writeUserScopedCache(cleanUid, 'folders', [newFolder, ...current.filter((f) => f.id !== folderId)]);
  return newFolder;
}

export async function deleteUserFolder(
  uid: string,
  folderId: string,
  isGuest = false
): Promise<void> {
  const cleanUid = sanitizeDocId(uid);
  const cleanFolderId = sanitizeDocId(folderId);

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/folders/${cleanFolderId}`;
    try {
      await deleteDoc(doc(db, 'users', cleanUid, 'folders', cleanFolderId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceFolder>(cleanUid, 'folders');
  writeUserScopedCache(
    cleanUid,
    'folders',
    current.filter((f) => f.id !== cleanFolderId)
  );
}

export function subscribeToUserFiles(
  uid: string,
  isGuest: boolean,
  onData: (files: WorkspaceFile[]) => void,
  onError?: (err: string) => void
): () => void {
  const cleanUid = sanitizeDocId(uid);
  if (isGuest || !auth.currentUser || auth.currentUser.uid !== uid) {
    onData(readUserScopedCache<WorkspaceFile>(cleanUid, 'files'));
    return () => {};
  }

  const colPath = `users/${cleanUid}/files`;
  const q = query(collection(db, 'users', cleanUid, 'files'), orderBy('createdAt', 'desc'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const files: WorkspaceFile[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name || 'Untitled File'),
          folderId: data.folderId ? String(data.folderId) : undefined,
          size: String(data.size || '0 KB'),
          createdAt: String(data.createdAt || new Date().toISOString()),
        };
      });
      writeUserScopedCache(cleanUid, 'files', files);
      onData(files);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (e: any) {
        if (onError) onError(e?.message || 'Failed to load files');
        onData(readUserScopedCache<WorkspaceFile>(cleanUid, 'files'));
      }
    }
  );
}

export async function createUserFile(
  uid: string,
  input: { name: string; folderId?: string; size: string },
  isGuest = false
): Promise<WorkspaceFile> {
  const cleanUid = sanitizeDocId(uid);
  const trimmedName = input.name.trim().slice(0, 180);
  const trimmedSize = input.size.trim().slice(0, 64);
  const trimmedFolderId = input.folderId?.trim() ? input.folderId.trim().slice(0, 128) : undefined;

  if (!trimmedName) {
    throw new Error('File name is required.');
  }
  if (!trimmedSize) {
    throw new Error('File size is required.');
  }

  const fileId = sanitizeDocId(`file_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);
  const createdAt = new Date().toISOString();

  const firestorePayload: Record<string, string> = {
    name: trimmedName,
    size: trimmedSize,
    createdAt,
  };
  if (trimmedFolderId) {
    firestorePayload.folderId = trimmedFolderId;
  }

  const newFile: WorkspaceFile = {
    id: fileId,
    name: trimmedName,
    folderId: trimmedFolderId,
    size: trimmedSize,
    createdAt,
  };

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/files/${fileId}`;
    try {
      await setDoc(doc(db, 'users', cleanUid, 'files', fileId), firestorePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceFile>(cleanUid, 'files');
  writeUserScopedCache(cleanUid, 'files', [newFile, ...current.filter((f) => f.id !== fileId)]);
  return newFile;
}

export async function deleteUserFile(
  uid: string,
  fileId: string,
  isGuest = false
): Promise<void> {
  const cleanUid = sanitizeDocId(uid);
  const cleanFileId = sanitizeDocId(fileId);

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/files/${cleanFileId}`;
    try {
      await deleteDoc(doc(db, 'users', cleanUid, 'files', cleanFileId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceFile>(cleanUid, 'files');
  writeUserScopedCache(
    cleanUid,
    'files',
    current.filter((f) => f.id !== cleanFileId)
  );
}

// ============================================================================
// 2. MY NOTES: users/{uid}/notes/{noteId}
// ============================================================================

export function subscribeToUserNotes(
  uid: string,
  isGuest: boolean,
  onData: (notes: WorkspaceNote[]) => void,
  onError?: (err: string) => void
): () => void {
  const cleanUid = sanitizeDocId(uid);
  if (isGuest || !auth.currentUser || auth.currentUser.uid !== uid) {
    onData(readUserScopedCache<WorkspaceNote>(cleanUid, 'notes'));
    return () => {};
  }

  const colPath = `users/${cleanUid}/notes`;
  const q = query(collection(db, 'users', cleanUid, 'notes'), orderBy('createdAt', 'desc'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const notes: WorkspaceNote[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title || 'Untitled Note'),
          content: data.content ? String(data.content) : '',
          createdAt: String(data.createdAt || new Date().toISOString()),
        };
      });
      writeUserScopedCache(cleanUid, 'notes', notes);
      onData(notes);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (e: any) {
        if (onError) onError(e?.message || 'Failed to load notes');
        onData(readUserScopedCache<WorkspaceNote>(cleanUid, 'notes'));
      }
    }
  );
}

export async function createUserNote(
  uid: string,
  input: { title: string; content?: string },
  isGuest = false
): Promise<WorkspaceNote> {
  const cleanUid = sanitizeDocId(uid);
  const trimmedTitle = input.title.trim().slice(0, 160);
  const trimmedContent = input.content?.trim() ? input.content.trim().slice(0, 4000) : '';

  if (!trimmedTitle) {
    throw new Error('Note title is required.');
  }

  const noteId = sanitizeDocId(`note_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);
  const createdAt = new Date().toISOString();

  const firestorePayload: Record<string, string> = {
    title: trimmedTitle,
    createdAt,
  };
  if (trimmedContent) {
    firestorePayload.content = trimmedContent;
  }

  const newNote: WorkspaceNote = {
    id: noteId,
    title: trimmedTitle,
    content: trimmedContent,
    createdAt,
  };

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/notes/${noteId}`;
    try {
      await setDoc(doc(db, 'users', cleanUid, 'notes', noteId), firestorePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceNote>(cleanUid, 'notes');
  writeUserScopedCache(cleanUid, 'notes', [newNote, ...current.filter((n) => n.id !== noteId)]);
  return newNote;
}

export async function deleteUserNote(
  uid: string,
  noteId: string,
  isGuest = false
): Promise<void> {
  const cleanUid = sanitizeDocId(uid);
  const cleanNoteId = sanitizeDocId(noteId);

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/notes/${cleanNoteId}`;
    try {
      await deleteDoc(doc(db, 'users', cleanUid, 'notes', cleanNoteId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceNote>(cleanUid, 'notes');
  writeUserScopedCache(
    cleanUid,
    'notes',
    current.filter((n) => n.id !== cleanNoteId)
  );
}

// ============================================================================
// 3. TEAM MEMBERS: users/{uid}/teamMembers/{memberId}
// ============================================================================

export function subscribeToUserTeamMembers(
  uid: string,
  isGuest: boolean,
  onData: (members: WorkspaceTeamMember[]) => void,
  onError?: (err: string) => void
): () => void {
  const cleanUid = sanitizeDocId(uid);
  if (isGuest || !auth.currentUser || auth.currentUser.uid !== uid) {
    onData(readUserScopedCache<WorkspaceTeamMember>(cleanUid, 'teamMembers'));
    return () => {};
  }

  const colPath = `users/${cleanUid}/teamMembers`;
  const q = query(collection(db, 'users', cleanUid, 'teamMembers'), orderBy('createdAt', 'desc'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const members: WorkspaceTeamMember[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name || 'Team Member'),
          role: data.role ? String(data.role) : '',
          createdAt: String(data.createdAt || new Date().toISOString()),
        };
      });
      writeUserScopedCache(cleanUid, 'teamMembers', members);
      onData(members);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (e: any) {
        if (onError) onError(e?.message || 'Failed to load team members');
        onData(readUserScopedCache<WorkspaceTeamMember>(cleanUid, 'teamMembers'));
      }
    }
  );
}

export async function createUserTeamMember(
  uid: string,
  input: { name: string; role?: string },
  isGuest = false
): Promise<WorkspaceTeamMember> {
  const cleanUid = sanitizeDocId(uid);
  const trimmedName = input.name.trim().slice(0, 120);
  const trimmedRole = input.role?.trim() ? input.role.trim().slice(0, 100) : '';

  if (!trimmedName) {
    throw new Error('Member name is required.');
  }

  const memberId = sanitizeDocId(`member_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);
  const createdAt = new Date().toISOString();

  const firestorePayload: Record<string, string> = {
    name: trimmedName,
    createdAt,
  };
  if (trimmedRole) {
    firestorePayload.role = trimmedRole;
  }

  const newMember: WorkspaceTeamMember = {
    id: memberId,
    name: trimmedName,
    role: trimmedRole,
    createdAt,
  };

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/teamMembers/${memberId}`;
    try {
      await setDoc(doc(db, 'users', cleanUid, 'teamMembers', memberId), firestorePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceTeamMember>(cleanUid, 'teamMembers');
  writeUserScopedCache(
    cleanUid,
    'teamMembers',
    [newMember, ...current.filter((m) => m.id !== memberId)]
  );
  return newMember;
}

export async function deleteUserTeamMember(
  uid: string,
  memberId: string,
  isGuest = false
): Promise<void> {
  const cleanUid = sanitizeDocId(uid);
  const cleanMemberId = sanitizeDocId(memberId);

  if (!isGuest && auth.currentUser && auth.currentUser.uid === uid) {
    const docPath = `users/${cleanUid}/teamMembers/${cleanMemberId}`;
    try {
      await deleteDoc(doc(db, 'users', cleanUid, 'teamMembers', cleanMemberId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }

  const current = readUserScopedCache<WorkspaceTeamMember>(cleanUid, 'teamMembers');
  writeUserScopedCache(
    cleanUid,
    'teamMembers',
    current.filter((m) => m.id !== cleanMemberId)
  );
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

// Local storage keys for review and history state
const LOCAL_INPUT_REVIEWS_KEY = 'sentix_saved_input_reviews';
const LOCAL_URL_REVIEWS_KEY = 'sentix_saved_url_reviews';
const LOCAL_HISTORY_PREFIX = 'sentix_extraction_history_';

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

  return Array.from(merged.values());
}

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
  let count = 0;
  try {
    const raw = localStorage.getItem(LOCAL_INPUT_REVIEWS_KEY);
    count = raw ? JSON.parse(raw).length : 0;
    localStorage.removeItem(LOCAL_INPUT_REVIEWS_KEY);
  } catch {
    localStorage.removeItem(LOCAL_INPUT_REVIEWS_KEY);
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
  return count;
}

// ============================================================================
// 3. PRODUCT EXTRACTION HISTORY (Backend REST API + Local Cache)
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
  if (!result || !result.success || !Array.isArray(result.analyzedReviews) || result.analyzedReviews.length === 0) {
    return null;
  }

  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';
  let record = buildHistoryRecordFromExtraction(result, effectiveUserId);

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
    console.warn('[History Storage] Server API save warning, falling back to local persistence:', err);
  }

  const existingLocal = readLocalHistoryRecords(effectiveUserId);
  const updatedLocal = [
    record,
    ...existingLocal.filter((item) => item.extractionId !== record.extractionId),
  ];
  writeLocalHistoryRecords(updatedLocal, effectiveUserId);

  try {
    localStorage.setItem(LOCAL_URL_REVIEWS_KEY, JSON.stringify(record.analyzedReviews.slice(0, 500)));
  } catch {
    // ignore
  }

  return record;
}

export async function fetchExtractionHistory(userId?: string): Promise<ProductExtractionHistoryRecord[]> {
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';
  const mergedMap = new Map<string, ProductExtractionHistoryRecord>();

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

  const localRecords = readLocalHistoryRecords(effectiveUserId);
  for (const localRec of localRecords) {
    if (localRec && localRec.extractionId && !mergedMap.has(localRec.extractionId)) {
      mergedMap.set(localRec.extractionId, localRec);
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

  try {
    await fetch(`/api/history/${encodeURIComponent(extractionId)}`, {
      method: 'DELETE',
      headers: { 'x-user-id': effectiveUserId },
    });
  } catch {
    // continue
  }

  const existingLocal = readLocalHistoryRecords(effectiveUserId);
  const remaining = existingLocal.filter((item) => item.extractionId !== extractionId);
  writeLocalHistoryRecords(remaining, effectiveUserId);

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

  return true;
}

export async function clearAllExtractionHistory(userId?: string): Promise<boolean> {
  const effectiveUserId = auth.currentUser?.uid || userId || getStoredAuthUser()?.uid || 'guest_local';

  try {
    await fetch(`/api/history?userId=${encodeURIComponent(effectiveUserId)}`, {
      method: 'DELETE',
      headers: { 'x-user-id': effectiveUserId },
    });
  } catch {
    // continue
  }

  try {
    localStorage.removeItem(getHistoryStorageKey(effectiveUserId));
    localStorage.removeItem(`${LOCAL_HISTORY_PREFIX}global`);
    localStorage.removeItem(LOCAL_URL_REVIEWS_KEY);
  } catch {
    // ignore
  }

  return true;
}

// Unused helper export kept for backwards compatibility
export { getDocs };

// Auth State observer
export function subscribeToAuth(callback: (user: AppUser | null) => void): () => void {
  return onAuthStateChanged(auth, (firebaseUser) => {
    if (firebaseUser) {
      const isGoogle = firebaseUser.providerData.some((p) => p.providerId === 'google.com');
      // For email/password users, do NOT sign them in automatically if their email is not verified
      if (!isGoogle && !firebaseUser.phoneNumber && !firebaseUser.emailVerified) {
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
        emailVerified: true,
        authenticatedAt: new Date().toISOString(),
        plan: 'Pro Plan',
      };
      setStoredAuthUser(appUser);
      ensureUserWorkspaceProfile(appUser).catch(() => {});
      callback(appUser);
    } else {
      const guest = getLocalGuestUser();
      if (guest) {
        callback(guest);
      } else {
        setStoredAuthUser(null);
        callback(null);
      }
    }
  });
}
