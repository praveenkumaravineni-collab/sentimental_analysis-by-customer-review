# Firestore Security Specification — Sentix NLP Studio

## 1. Authentication & Identity Assumptions
- **Authentication Providers**: Google Sign-In (`google.com`), Email/Password, and Phone Auth via Firebase Authentication (`request.auth != null`).
- **Admin Bootstrap**: The project owner (`praveenkumaravineni@gmail.com`) and any UID present in `/admins/{uid}` have administrative privileges (`isAdmin()`).
- **Guest Mode**: Unauthenticated or guest sessions operate locally via `localStorage` and server-side `/api/history`, while authenticated Firebase users persist and sync their private data to Firestore (`request.auth.uid`).

## 2. Database Collections & Access Control Matrix

| Collection Path | Read (`get`, `list`) | Create (`create`) | Update (`update`) | Delete (`delete`) | Ownership & Validation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/test/{docId}` | Public `get` only (`allow get: if true;`) | Denied | Denied | Denied | Used exclusively for `testConnection()` health check. |
| `/users/{userId}` | Owner (`request.auth.uid == userId`) or Admin | Owner (`request.auth.uid == userId`) or Admin | Owner (`request.auth.uid == userId` & immutable `uid`) or Admin | Admin only | Enforces `isValidUserProfile(incoming())` with strict `hasAll` / `hasOnly` and string size bounds. |
| `/reviews/{reviewId}` | Owner (`resource.data.userId == request.auth.uid`) or Admin | Authenticated Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid` & immutable `userId`) or Admin | Owner (`existing().userId == request.auth.uid`) or Admin | Enforces `isValidReview(incoming())` with rating `[1..5]`, sentiment enum, and string length limits. |
| `/url_reviews/{reviewId}` | Owner (`resource.data.userId == request.auth.uid`) or Admin | Authenticated Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid` & immutable `userId`) or Admin | Owner (`existing().userId == request.auth.uid`) or Admin | Enforces `isValidReview(incoming())`. |
| `/extraction_history/{extractionId}` | Owner (`resource.data.userId == request.auth.uid`) or Admin | Authenticated Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid` & immutable `userId`) or Admin | Owner (`existing().userId == request.auth.uid`) or Admin | Enforces `isValidExtractionHistory(incoming())` with strict schema keys and bounds. |
| `/extraction_reviews/{extractionId}` | Owner (`resource.data.userId == request.auth.uid`) or Admin | Authenticated Owner (`incoming().userId == request.auth.uid`) | Owner (`existing().userId == request.auth.uid` & immutable `userId`) or Admin | Owner (`existing().userId == request.auth.uid`) or Admin | Enforces `isValidExtractionReviews(incoming())` with list size cap (`<= 200`). |
| `/admins/{adminId}` | Admin only | Admin only | Admin only | Admin only | Enforces `isValidAdmin(incoming())`. |
