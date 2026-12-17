# Security Specification (`security_spec.md`)

## 1. Data Invariants

1. **Workspace Ownership & Isolation:** A document at `/workspaces/{userId}` can ONLY be read, created, updated, or deleted by the authenticated user whose `request.auth.uid == userId` and `ownerId == request.auth.uid`. Collection listing (`list`) is strictly denied.
2. **Verified Email for All Writes:** Every `create`, `update`, and `delete` operation on both `/workspaces/{userId}` and `/shares/{shareId}` requires `request.auth.token.email_verified == true`.
3. **Share Link Read-Only Access & Owner-Scoped Listing:** A document at `/shares/{shareId}` may be fetched via single-document `get` by anyone holding the valid `shareId` (no PII is stored in `SharedBook`). Listing `/shares` is restricted strictly to the verified allowed owner querying only their own documents (`existing().ownerId == request.auth.uid`), preventing unauthorized enumeration or scraping. Only the verified `ownerId` can create, update, or delete a share.
4. **Immutable Ownership & Timestamps:** `ownerId` and `createdAt` can NEVER be modified after creation. `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on create and update.
5. **Strict Keys, Types, Sizes & IDs:** All document IDs (`userId`, `revisionId`, `shareId`) must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` chars (with `shareId >= 12` chars on create). Every string field has an explicit `.size()` bound, `colorScheme` is restricted to `['light', 'dark']`, and shadow/extra fields are rejected via `keys().hasAll(...) && keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.
6. **Immutable Workspace Revisions & Master Gate:** Documents at `/workspaces/{userId}/revisions/{revisionId}` are strictly append-only (`update` is always denied), require an existing parent `/workspaces/{userId}` owned by `request.auth.uid`, enforce `resource.data.ownerId == request.auth.uid` on `list`, and validate all fields via `isValidWorkspaceRevision(incoming())`.

## 2. The "Dirty Dozen" Adversarial Payloads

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
