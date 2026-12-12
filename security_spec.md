# Shri Prem Mandir — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Booking Integrity**: Every Pooja booking must enter in `status: "pending"` with server timestamp `createdAt == request.time`, bounded devotee string lengths, and non-negative numeric `amount`. Devotee contact PII (`mobile`, `email`) may only be read by an authenticated verified owner (`userId == request.auth.uid`) or a verified temple administrator.
2. **Donation Gateway Safety**: Donations created from the client must never self-mark `paymentStatus: "verified"`. Client creation is restricted to `"gateway_unconfigured"` or `"pending_verification"`. Only a verified administrator may update payment status after reconciliation.
3. **Public Catalog vs. Moderated Media**: `deities`, `festivals`, `aarti`, and `website_settings/main` are publicly readable temple catalog records editable solely by verified administrators. `gallery` and `videos` enforce query-level moderation: public `get` and `list` queries are permitted only when `resource.data.status == "approved"`; pending/rejected uploads are visible exclusively to verified administrators.
4. **Visitor Counter Anti-Tampering**: `visitors/summary` allows non-admin updates solely to increment `uniqueVisitors` by `+1` atomically alongside a `visitor_sessions/{sessionId}` creation (`getAfter`), while `baseCount` remains immutable to non-admins.
5. **Email Spoofing & RBAC Guard**: Admin privileges require `request.auth != null && request.auth.token.email_verified == true` and either the bootstrapped temple admin email (`mail2monesh@gmail.com`) or an existing document in `/admins/{request.auth.uid}`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Ghost Field Shadow Write on Booking**: `{ ..., isAdminApproved: true }` -> Rejected by `keys().hasOnly(...)`.
2. **Pre-Confirmed Booking Bypass**: `{ ..., status: "confirmed" }` on create -> Rejected by `status == "pending"`.
3. **Self-Verified Fake Donation**: `{ ..., paymentStatus: "verified", amount: 5100 }` on create -> Rejected by `paymentStatus in ["gateway_unconfigured", "pending_verification"]`.
4. **Negative Donation Amount**: `{ ..., amount: -500 }` -> Rejected by `amount >= 1`.
5. **Email Spoofing Attack**: Auth token with `email: "mail2monesh@gmail.com"` and `email_verified: false` -> Rejected by `request.auth.token.email_verified == true`.
6. **Public PII Scrape on Bookings**: Unauthenticated or non-owner `list` on `/bookings` -> Rejected (`PERMISSION_DENIED`).
7. **Unapproved Media Leak**: Public `list` on `/gallery` without `where('status', '==', 'approved')` -> Rejected by `resource.data.status == 'approved' || isAdmin()`.
8. **Path ID Poisoning**: Creating `/bookings/../../etc/passwd` or 200-char ID -> Rejected by `isValidId()`.
9. **Visitor Counter Inflation**: Updating `visitors/summary` with `uniqueVisitors: existing + 500` or changing `baseCount: 999999` -> Rejected by `+1` delta check and `baseCount` immutability.
10. **Client Timestamp Forgery**: Creating booking with backdated `createdAt` -> Rejected by `createdAt == request.time`.
11. **Non-Admin Deity Tampering**: Signed-in non-admin trying to update `/deities/hanuman-ji` imageUrl -> Rejected by `isAdmin()`.
12. **Self-Promotion in Admins Collection**: Signed-in non-admin creating `/admins/{theirUid}` -> Rejected by `isAdmin()`.
