# MyReminder Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Strict Owner Isolation**: Every user profile (`/users/{userId}`) and every subcollection document (`settings`, `categories`, `reminders`, `payment_history`, `notification_logs`, `devices`, `push_subscriptions`) can only be read or written by the verified owner (`request.auth.uid == userId && request.auth.token.email_verified == true`), and every subcollection document must declare `ownerId == request.auth.uid`.
2. **Master Gate Integrity**: Creating any subcollection document under `/users/{userId}/...` requires the parent `/users/{userId}` document to exist.
3. **Immutable Ownership & Timestamps**: `ownerId` (or `uid`) and `createdAt` can never be mutated after creation. Every create requires `createdAt == request.time && updatedAt == request.time`; every update requires `updatedAt == request.time`.
4. **No Shadow Fields**: Every create enforces `hasAll(...) && hasOnly(...)`, and every update splits into explicit named actions using `incoming().diff(existing()).affectedKeys().hasOnly(...)`.
5. **Terminal State Protection**: Cancelled reminders (`existing().status == 'cancelled'`) cannot be updated further. Delivered notification logs (`existing().status == 'sent'`) only permit updating `read` and `snoozedUntil`.
6. **Path & Size Hardening**: Every single-document operation validates document IDs via `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and enforces strict `.size()` bounds on every string field to prevent denial-of-wallet payloads.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

1. **Cross-User Read (`PII Blanket Attack`)**: User B tries to `get` `/users/userA`.
2. **Cross-User List (`Query Scraping`)**: User B tries to `list` `/users/userA/reminders`.
3. **Identity Spoofing on Create**: User A tries to create `/users/userA/reminders/rem1` with `ownerId: "userB"`.
4. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create a reminder.
5. **Shadow Field Injection on Create**: User A creates a reminder with an extra field `isAdmin: true`.
6. **Shadow Field Injection on Update**: User A updates a reminder with an extra ghost field `isVerified: true`.
7. **Immutable Field Tampering**: User A updates a reminder attempting to modify `createdAt` or `ownerId`.
8. **Client-Forged Timestamp**: User A creates a reminder with a backdated client timestamp instead of `request.time`.
9. **Terminal State Violation**: User A tries to update a reminder whose `existing().status == 'cancelled'`.
10. **Value Poisoning**: User A updates a reminder's `amount` to `-500` or `title` to a 5,000-character string.
11. **Path ID Poisoning**: User A attempts to create a reminder with document ID containing invalid characters or length > 128 (`"bad/id$123..."`).
12. **Orphaned Subcollection Write**: User A attempts to create `/users/userA/reminders/rem1` when `/users/userA` does not exist.
13. **Google Calendar Sync Metadata Shadow Field Injection**: User A updates `/users/userA/reminders/rem1` with `googleEventId` + `googleSyncStatus` + an unauthorized field like `amount: 0` or `accessToken: "..."` in the same update (must be denied by the dedicated sync metadata action rule).
14. **Invalid Google Event ID Format / Size Poisoning**: User A writes `googleEventId` containing uppercase letters, spaces, special characters, or > 1024 chars (must fail `^[a-v0-9]{5,1024}$` validation).
15. **Cross-User Calendar Sync Metadata Write**: User B attempts to update `googleSyncStatus` or `googleEventId` on `/users/userA/reminders/rem1`.
16. **Unbounded List Query**: Authenticated user attempts to `list` a subcollection without `limit(<= 500)`.
17. **Unsafe Attachment MIME Type**: Authenticated user attempts to store `attachmentDataUrl` starting with `data:text/html;base64,...` or `data:image/svg+xml;base64,...` (must match explicit PDF/PNG/JPEG/WebP/plain-text allow-list).
18. **Invalid Calendar Date or Version Rollback**: Authenticated user writes `dueDate: "2026-99-99"` or decrements `version` below `existing().version`.
19. **Invalid Category Color**: Authenticated user creates a category with non-hex `color` string.

## 3. OAuth Access Token Handling Invariant

- Google OAuth access tokens (`https://www.googleapis.com/auth/calendar.events`) are kept strictly in browser memory with expiry tracking (5-minute safety margin) and cleared immediately on sign-out. They are never written to Firestore, `localStorage`, `sessionStorage`, IndexedDB, console logs, or JSON backups.
