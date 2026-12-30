# Security Specification — ПрайсРадар

## 1. Data Invariants
- A `UserProfile` document at `/users/{userId}` can only be read, created, or updated by the verified authenticated user whose `request.auth.uid == userId`. Its `uid` and `createdAt` fields are immutable.
- A `TrackedProduct` at `/users/{userId}/tracked/{productId}` belongs strictly to `userId`. Only that verified owner can read, list, create, update, or delete it. `ownerId`, `id`, and `createdAt` are immutable. URLs must start with `https://`.
- An `AlertRule` at `/users/{userId}/alerts/{alertId}` belongs strictly to `userId` and must reference an existing parent `TrackedProduct` at `/users/{userId}/tracked/{productId}` on creation. `ownerId`, `id`, `productId`, and `createdAt` are immutable.
- All timestamps (`createdAt`, `updatedAt`) must equal `request.time`.

## 2. The "Dirty Dozen" Attack Payloads
1. Cross-user profile read (`GET /users/victimUid` as `attackerUid`) -> `PERMISSION_DENIED`.
2. Unverified email write (`CREATE /users/u1` with `email_verified: false`) -> `PERMISSION_DENIED`.
3. Identity spoof on tracked product (`CREATE /users/u1/tracked/p1` with `ownerId: "victim"`) -> `PERMISSION_DENIED`.
4. Shadow field injection (`CREATE /users/u1` with extra key `isAdmin: true`) -> `PERMISSION_DENIED`.
5. Client-forged timestamp (`CREATE /users/u1/tracked/p1` with `createdAt: "2020-01-01"`) -> `PERMISSION_DENIED`.
6. Oversized ID poisoning (`CREATE /users/u1/tracked/<200-char id>`) -> `PERMISSION_DENIED`.
7. Malicious URL scheme (`CREATE /users/u1/tracked/p1` with `url: "javascript:alert(1)"`) -> `PERMISSION_DENIED`.
8. Invalid marketplace enum (`UPDATE /users/u1/tracked/p1` with `marketplace: "ebay"`) -> `PERMISSION_DENIED`.
9. Value poisoning on price (`UPDATE /users/u1/tracked/p1` with `currentPrice: -500`) -> `PERMISSION_DENIED`.
10. Orphaned alert creation (`CREATE /users/u1/alerts/a1` referencing nonexistent `productId`) -> `PERMISSION_DENIED`.
11. Mutating immutable owner (`UPDATE /users/u1/tracked/p1` changing `ownerId`) -> `PERMISSION_DENIED`.
12. Unscoped cross-user list (`LIST /users/victimUid/tracked` as `attackerUid`) -> `PERMISSION_DENIED`.
