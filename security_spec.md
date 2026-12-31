# Security Specification (`security_spec.md`)

## 1. Data Invariants

1. **Workspace Ownership & Isolation:** A document at `/workspaces/{userId}` can ONLY be read, created, updated, or deleted by the authenticated user whose `request.auth.uid == userId` and `ownerId == request.auth.uid`. Collection listing (`list`) is strictly denied.
2. **Verified Email for All Writes:** Every `create`, `update`, and `delete` operation on `/workspaces/{userId}`, its subcollections (`books`, `sections`, `revisions`), and `/shares/{shareId}` requires `request.auth.token.email_verified == true`.
3. **Share Link Read-Only Access & Owner-Scoped Listing:** A document at `/shares/{shareId}` may be fetched via single-document `get` by anyone holding the valid `shareId` (no PII is stored in `SharedBook`). Listing `/shares` is restricted strictly to the verified allowed owner querying only their own documents (`existing().ownerId == request.auth.uid`), preventing unauthorized enumeration or scraping. Only the verified `ownerId` can create, update, or delete a share.
4. **Immutable Ownership & Timestamps:** `ownerId` and `createdAt` can NEVER be modified after creation. `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update.
5. **Strict Keys, Types, Sizes & IDs:** All document IDs (`userId`, `bookId`, `sectionId`, `revisionId`, `shareId`) must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` chars (with `shareId >= 12` chars and `sectionId in ['storage', 'trash', 'classes']`). Every string field has an explicit `.size()` bound, `bookIds` is bounded to `<= 500` valid string IDs, `colorScheme` is restricted to `['light', 'dark']`, and shadow/extra fields are rejected via `keys().hasAll(...) && keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.
6. **Master Gate on Split Subcollections (`books`, `sections`, `revisions`):** Documents at `/workspaces/{userId}/books/{bookId}`, `/workspaces/{userId}/sections/{sectionId}`, and `/workspaces/{userId}/revisions/{revisionId}` require an existing parent `/workspaces/{userId}` owned by `request.auth.uid` on single-document operations (`get`, `create`, `update`, `delete`), enforce `resource.data.ownerId == request.auth.uid` on `list`, and validate all incoming writes via `isValidWorkspaceBook`, `isValidWorkspaceSection`, or `isValidWorkspaceRevision`. Revisions are strictly immutable (`allow update: if false;`).
7. **Index Traffic Daily Aggregates (`/indexTraffic/{dayId}`):** Contains zero PII—only `day` (`YYYY-MM-DD` matching `dayId`), `views`, `uniques`, `createdAt`, and `updatedAt`. Reads (`get`, `list`) and deletes are restricted strictly to the verified allowed owner (`isAllowedOwner()`). Public visitors may ONLY create a missing day bucket with `views == 1` and `uniques in [0, 1]` (with `createdAt == request.time && updatedAt == request.time`), or increment an existing day bucket by exactly `views == existing().views + 1` and `uniques in [existing().uniques, existing().uniques + 1]` (with `uniques <= views`, immutable `day`/`createdAt`, `updatedAt == request.time`, and strict `affectedKeys().hasOnly(['views', 'uniques', 'updatedAt'])`).

## 2. The "Dirty Dozen+" Adversarial Payloads

1. **Cross-User Workspace Read (`GET /workspaces/victimUid` as `attackerUid`)** — Must return `PERMISSION_DENIED`.
2. **Workspace Collection Scraping (`LIST /workspaces` as any user)** — Must return `PERMISSION_DENIED`.
3. **Unauthorized Share Collection Scraping (`LIST /shares` as non-owner, unverified user, or without `ownerId == request.auth.uid` filter)** — Must return `PERMISSION_DENIED`.
4. **Unverified Email Write (`CREATE /workspaces/userA` with `email_verified: false`)** — Must return `PERMISSION_DENIED`.
5. **Identity Spoofing on Workspace Create (`CREATE /workspaces/userA` with `ownerId: "victimUid"`)** — Must return `PERMISSION_DENIED`.
6. **Shadow Field Injection on Create (`CREATE /workspaces/userA` with extra key `isAdmin: true`)** — Must return `PERMISSION_DENIED`.
7. **Shadow Field Injection on Update (`UPDATE /workspaces/userA` adding `role: "admin"`)** — Must return `PERMISSION_DENIED`.
8. **Immutable Field Tampering (`UPDATE /shares/share1234567890` changing `ownerId` or `createdAt`)** — Must return `PERMISSION_DENIED`.
9. **Client-Forged Timestamp (`CREATE /shares/share1234567890` with `createdAt` != `request.time`)** — Must return `PERMISSION_DENIED`.
10. **Cross-User Share Overwrite/Delete (`UPDATE` or `DELETE /shares/share1234567890` by `attackerUid`)** — Must return `PERMISSION_DENIED`.
11. **Value Poisoning (`UPDATE /workspaces/userA` with `colorScheme: "sepia"` or `booksHtml` exceeding `500000` bytes)** — Must return `PERMISSION_DENIED`.
12. **ID Poisoning (`CREATE /shares/bad$id..with..chars` or oversized ID > 128 chars)** — Must return `PERMISSION_DENIED`.
13. **Revision Mutation (`UPDATE /workspaces/userA/revisions/rev_1`)** — Must return `PERMISSION_DENIED` (revisions are immutable).
14. **Orphaned / Cross-User Revision Create or List (`CREATE` / `LIST /workspaces/victimUid/revisions` as `attackerUid` or without parent workspace)** — Must return `PERMISSION_DENIED`.
15. **Invalid Section ID (`CREATE /workspaces/userA/sections/arbitrary`)** — Must return `PERMISSION_DENIED` (`sectionId` must be `storage`, `trash`, or `classes`).
16. **Orphaned / Oversized Split Book Write (`CREATE /workspaces/userA/books/b1` without parent workspace or with `html` > 400000 bytes or shadow key)** — Must return `PERMISSION_DENIED`.
17. **Unauthorized Traffic Read/List (`GET` or `LIST /indexTraffic` as unauthenticated or non-owner user)** — Must return `PERMISSION_DENIED`.
18. **Traffic Counter Inflation / Decrement (`UPDATE /indexTraffic/2026-12-30` setting `views` to `+100` or `0`, or `uniques > views`)** — Must return `PERMISSION_DENIED`.
19. **Traffic ID Poisoning / Shadow Field (`CREATE /indexTraffic/not-a-date` or extra field `ip: "1.2.3.4"`)** — Must return `PERMISSION_DENIED`.
20. **Unauthorized Traffic Delete (`DELETE /indexTraffic/2026-12-30` as non-owner)** — Must return `PERMISSION_DENIED`.
