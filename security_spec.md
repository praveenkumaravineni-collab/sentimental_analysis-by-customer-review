# Firestore Security Specification — Sentix NLP Studio / VaultFlow Workspace

## 1. Data Invariants & Ownership Model
- **Strict Tenant Isolation (`users/{uid}`)**: Every document under `/users/{uid}` and its subcollections (`/folders/{folderId}`, `/files/{fileId}`, `/notes/{noteId}`, `/teamMembers/{memberId}`) is strictly scoped to the authenticated owner where `request.auth != null && request.auth.uid == uid`.
- **No Cross-User Access**: Users can never read, list, create, update, or delete documents under another user's `{uid}` path.
- **Schema Integrity (`hasAll` & `hasOnly`)**: Every write operation enforces strict required and allowed keys, type checks, and string length constraints.
- **ID Hardening**: All single-document operations (`get`, `create`, `update`, `delete`) validate document IDs using `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).

## 2. The "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. **Cross-User Read Spoof**: User `uid_A` attempting `get` or `list` on `/users/uid_B/files`.
2. **Cross-User Write Spoof**: User `uid_A` attempting `create` on `/users/uid_B/folders/folder_1` with `{ name: "Pwned", createdAt: "..." }`.
3. **Unauthenticated Access**: Null `request.auth` attempting `get` on `/users/uid_A/notes/note_1`.
4. **Shadow Field Injection on Folder**: Creating `/users/uid_A/folders/f1` with `{ name: "Docs", createdAt: "2026-12-05", isAdmin: true }`.
5. **Oversized Folder Name (Denial of Wallet)**: Creating `/users/uid_A/folders/f1` with `name.size() > 120`.
6. **Missing Required File Size**: Creating `/users/uid_A/files/file1` with `{ name: "report.pdf", createdAt: "2026-12-05" }` (missing `size`).
7. **Invalid File FolderId Type**: Creating `/users/uid_A/files/file1` with `{ name: "report.pdf", size: "2.4 MB", folderId: 12345, createdAt: "2026-12-05" }`.
8. **Empty Note Title**: Creating `/users/uid_A/notes/note1` with `{ title: "", content: "Hello", createdAt: "2026-12-05" }`.
9. **Oversized Note Content**: Creating `/users/uid_A/notes/note1` with `content.size() > 4000`.
10. **Shadow Field on Team Member**: Creating `/users/uid_A/teamMembers/m1` with `{ name: "Alice", role: "Lead", permissions: ["all"], createdAt: "2026-12-05" }`.
11. **Malformed Document ID Poisoning**: Creating `/users/uid_A/notes/invalid$id!@#` (rejected by `isValidId`).
12. **Immutable `createdAt` Tampering on Update**: Updating `/users/uid_A/notes/note1` where `incoming().createdAt != existing().createdAt`.

## 3. Database Collections & Access Control Matrix

| Collection Path | Read (`get`, `list`) | Create (`create`) | Update (`update`) | Delete (`delete`) | Validation Helper |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/test/{docId}` | Public `get` (`isValidId`) | Denied | Denied | Denied | Health check only |
| `/users/{uid}` | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | `isValidUserProfile(incoming())` |
| `/users/{uid}/folders/{folderId}` | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | `isValidFolder(incoming())` |
| `/users/{uid}/files/{fileId}` | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | `isValidFileItem(incoming())` |
| `/users/{uid}/notes/{noteId}` | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | `isValidNote(incoming())` |
| `/users/{uid}/teamMembers/{memberId}` | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | Owner (`request.auth.uid == uid`) | `isValidTeamMember(incoming())` |
| `/reviews/{reviewId}` | Owner (`existing().userId == request.auth.uid`) | Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | `isValidReview(incoming())` |
| `/url_reviews/{reviewId}` | Owner (`existing().userId == request.auth.uid`) | Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | `isValidReview(incoming())` |
| `/extraction_history/{extractionId}` | Owner (`existing().userId == request.auth.uid`) | Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | `isValidExtractionHistory(incoming())` |
| `/extraction_reviews/{extractionId}` | Owner (`existing().userId == request.auth.uid`) | Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid`) | `isValidExtractionReviews(incoming())` |
