import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('Firestore Security Rules Specification & Static Verification', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesContent = fs.readFileSync(rulesPath, 'utf-8');

  it('enforces default deny across all unmatched paths', () => {
    assert.match(rulesContent, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  });

  it('validates document IDs with isValidId helper', () => {
    assert.match(rulesContent, /function isValidId\(id\)/);
    assert.match(rulesContent, /id\.size\(\) <= 128/);
  });

  it('enforces strict schema validation with hasAll and hasOnly on all writable collections including users/{uid} subcollections', () => {
    assert.match(rulesContent, /function isValidUserProfile\(data\)/);
    assert.match(rulesContent, /function isValidFolder\(data\)/);
    assert.match(rulesContent, /function isValidFileItem\(data\)/);
    assert.match(rulesContent, /function isValidNote\(data\)/);
    assert.match(rulesContent, /function isValidTeamMember\(data\)/);
    assert.match(rulesContent, /function isValidReview\(data\)/);
    assert.match(rulesContent, /function isValidExtractionHistory\(data\)/);
    assert.match(rulesContent, /function isValidExtractionReviews\(data\)/);
    assert.match(rulesContent, /data\.keys\(\)\.hasAll/);
    assert.match(rulesContent, /data\.keys\(\)\.hasOnly/);
  });

  it('enforces owner-based access control (request.auth.uid == uid) across users/{uid} and all workspace subcollections', () => {
    assert.match(rulesContent, /function isOwner\(uid\)\s*\{\s*return isSignedIn\(\) && request\.auth\.uid == uid;\s*\}/);
    assert.match(rulesContent, /match \/users\/\{uid\}/);
    assert.match(rulesContent, /match \/folders\/\{folderId\}/);
    assert.match(rulesContent, /match \/files\/\{fileId\}/);
    assert.match(rulesContent, /match \/notes\/\{noteId\}/);
    assert.match(rulesContent, /match \/teamMembers\/\{memberId\}/);
    assert.match(rulesContent, /incoming\(\)\.userId == request\.auth\.uid/);
    assert.match(rulesContent, /existing\(\)\.userId == request\.auth\.uid/);
  });
});
