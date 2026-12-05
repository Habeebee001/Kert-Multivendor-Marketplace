# Kert Multivendor Marketplace

Kert is planned as a US and UK clothing marketplace for ready-made items and custom services. See [requirements and development plan](docs/requirements-and-development-plan.md).

## Current state

- The root storefront is a **prototype**, with illustrative listings and client-side filters. The account page connects to the API when both are served by the local Node service; marketplace listings remain sample data.
- `server/` and `db/` provide an **early backend foundation**, not a production-ready marketplace: accounts, password-based login, database-backed sessions, roles, seller applications, staff review, stores, audit events, a basic catalog API and an initial custom-quote API. An initial account and seller application interface is included, as well as a basic staff review screen. A preview workspace supports catalog management, quotes and simulated test orders; the storefront still uses illustrative data. Email verification and password recovery require an email provider to be configured. Payments and real checkout are not implemented.
- The existing Vercel production deployment remains the static prototype. The repository now includes a serverless API entry point for a future **protected preview**; it is disabled by default and always disabled for production. Public build output contains only explicitly allowlisted frontend files.

## Local setup

Requires Node.js 22+ and PostgreSQL. Create a dedicated local database, copy `.env.example` to `.env`, and set `DATABASE_URL` and the exact `APP_ORIGIN` (no trailing slash). Never commit `.env` or credentials.

```sh
npm ci
# Node reads .env via --env-file; do not use production credentials.
node --env-file=.env server/migrate.js
node --env-file=.env server/index.js
# Visit http://localhost:3001/ and use the account link.
# In another terminal, run the automated tests:
npm test
```

The Node service serves the explicitly allowlisted storefront and account files alongside the API on port 3001 by default. Do not serve the repository root with a generic static server: it could expose local configuration or backend files. The existing Vercel production site has no active API. The prepared serverless entry is disabled by default and cannot accept production traffic; the catalog and quote APIs also have no user interface yet. `GET /api/health` is a process health check, not a database readiness check. All API responses are non-cacheable. A browser frontend must use credentials and the configured exact origin. Requests that modify authenticated state require the `X-CSRF-Token` returned at login/registration or `GET /api/auth/csrf` after a reload; requesting a new token invalidates the previous token for that session, including other tabs using that same session.

## Foundation API

- `POST /api/auth/register`: `{email, password, displayName}`; creates a buyer (client-supplied roles are ignored). Passwords must be at least 12 characters and at most 128 UTF-8 bytes. Email addresses are normalized to lowercase.
- `POST /api/auth/login`: `{email, password}`; returns user and CSRF token, sets an HTTP-only, SameSite Strict session cookie.
- `GET /api/auth/me`, `GET /api/auth/csrf`, `POST /api/auth/logout`, and `POST /api/auth/logout-all` to revoke all of the signed-in account’s sessions (requires CSRF).
- `POST /api/seller-applications`: `{storeName, market: "US" | "UK", description}`; `GET /api/seller-applications/me` retrieves the caller's application. One application per account is currently supported; reapplication is not yet implemented.
- `GET /api/admin/seller-applications`; `POST /api/admin/seller-applications/:id/decision` with `{decision: "approved" | "rejected", reason}`. Administrators and superadmins can review. Approval atomically creates a store, grants seller role and records an audit event. Rejected decisions are also audited.

## Catalog API (early foundation)

All authenticated write routes require a session and `X-CSRF-Token`. Only approved sellers with a store can manage their own listings. A listing starts as a draft; publishing is currently seller-controlled and does **not** implement administrator listing moderation.

- `POST /api/seller/listings` creates a draft. Common fields: `kind` (`product` or `service`), `title`, `description`, and `category`. Products require `variants`, each with `name`, `size`, `color`, integer `priceMinor`, and integer `stock`. Services require `packages`, each with `name`, `description`, integer `priceMinor`, integer `deliveryDays`, and integer `revisions`. At least one variant or package is required.
- `GET /api/seller/listings` lists up to 100 own listings; `POST /api/seller/listings/:id/publish` publishes an owned draft.
- `GET /api/listings?market=US` or `?market=UK` returns published listings in that market. Optional `kind=product|service`, `limit` (1–100) and `offset` (0–10000) filter and paginate. `GET /api/listings/:id?market=US|UK` returns a published listing and its variants or packages only within the selected market.

Prices are integer minor units: USD cents for US stores and GBP pence for UK stores. This initial pricing convention is a development assumption, not currency conversion or payment support. Market is inherited from the approved seller's store; market-scoped browsing does not verify buyer location or enforce domestic checkout, which has not been implemented. Sellers can edit listing details, manage variant or package terms, and unpublish their own listings. Test orders reserve test inventory; listing moderation, photos, shipping and real transactional purchasing remain future work.

## Custom-service quote API (early foundation)

- `POST /api/quote-requests` accepts `{listingId, market, requirements}` for a published service in the chosen market. A seller cannot request a quote on their own listing. `GET /api/quote-requests/mine` lists the caller's requests and quote terms.
- `GET /api/seller/quote-requests` lists requests for the authenticated seller's stores. `POST /api/seller/quote-requests/:id/quote` offers `{scope, priceMinor, deliveryDays, revisions, expiresAt}`; expiry is an ISO 8601 UTC timestamp within the next 90 days. Currency is set from the store market. Only one quote per request is currently allowed.
- `POST /api/quotes/:id/respond` accepts `{decision: "accepted" | "declined"}` from the requesting buyer. Responses are atomic; expired offers cannot be accepted or declined. Accepted quote terms are retained but **do not create an order or take payment**.

Requests are visible only to the buyer and the relevant seller through these endpoints. Do not include real measurements or other sensitive personal data in this prototype: encryption, retention, attachments, moderation access and privacy controls need further work. The selected market is client-supplied and is not proof of buyer location; cross-border eligibility still needs verification before any transactions. Expired offers remain stored as offered with a past expiry; replacement, withdrawal, cancellation and expiry cleanup are not implemented. The preview workspace supports the basic quote flow; notification delivery is not implemented.

Roles are checked against the database for every request, not trusted from the client. At this stage each user has one role; a seller retains the ability to use buyer functionality when that is built. No public route grants staff access. A one-time operator CLI can bootstrap a superadmin in the branch preview only, as described below. Production staff provisioning requires a separately reviewed operational process and is not implemented.

## Production readiness — important

Do **not** deploy this API for real users yet. Email delivery configuration and verification enforcement, MFA, additional abuse controls (the database-backed IP rate limit is shared across replicas but is not comprehensive), account lockout/abuse response, session management, durable migrations, application re-submission, administrative permissions and audit coverage, security review, backups, monitoring, privacy/legal processes integration tests against PostgreSQL, and browser-level tests for the account UI remain to be completed. Tests include an in-memory test double and an embedded PGlite (PostgreSQL WASM) SQL/API suite. PGlite does not validate networked PostgreSQL, node-postgres transport, deployment infrastructure or concurrent database locking. An optional networked PostgreSQL suite is available as described below. Configure TLS, a trusted reverse proxy, origin, database security and a dedicated backend host before an eventual launch. The static preview should not be mistaken for a live purchasing platform.

## Database integration tests

`npm test` runs the unit tests and an isolated, in-memory PGlite PostgreSQL-engine suite, including seller approval, rejection, audit, transaction rollback, catalog permissions and market-scoped browsing. The networked PostgreSQL suite is skipped unless `TEST_DATABASE_URL` is set. To run it, use a **dedicated disposable test database**, never production:

```sh
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/kert_test npm test
```

The test creates and drops a uniquely named schema and requires permission to do so. It checks concurrent decisions using separate PostgreSQL connections. It has not been run in this environment without a PostgreSQL server.

## Vercel preview preparation

The repository includes a Vercel catch-all function (`api/[...path].js`) and a static build that copies only public files to `public-build`. The API is intended only for a protected development preview, not production. Production API access is intentionally disabled.

A Neon integration has been connected to the Kert Vercel project. The branch preview is configured with `APP_ORIGIN` (the exact branch-preview HTTPS origin) and `ENABLE_PREVIEW_API=true`; Neon provides `DATABASE_URL`. Its build applies the idempotent SQL migrations in the dedicated `kert_preview_4df54135` schema, within a transaction. The serverless API uses that same schema. The preview schema isolates application tables, but it is not a separate database, security boundary, or backup; verify Neon preview/production branches and credentials before using real data. Build migration applies only for this exact branch and preview environment. Do not use real personal information in this preview.

Vercel preview hostnames can vary: requests from a different origin than `APP_ORIGIN` are rejected. Choose a stable protected branch-preview URL and configure the exact origin; revisit this design before wider use. Authentication requests use a database-backed per-IP limit shared across instances. Expired hashed-IP counters are removed opportunistically in bounded batches; a scheduled cleanup and stronger layered abuse controls are still needed. The API is not production-ready without email verification enforcement, configured email delivery, MFA, a security review and the remaining work above.

## Media storage recommendation

Use PostgreSQL for transactional marketplace data and metadata, not image bytes. For media, start with an object storage service such as Cloudflare R2 behind its CDN (Amazon S3 plus CloudFront is a strong alternative). Keep public listing images separate from private attachments; serve private files using short-lived authorized URLs. Use direct, narrowly scoped uploads, enforce size/type limits and malware scanning, strip sensitive metadata, generate optimized responsive variants, and use caching/versioned object keys. Limit who can upload and read, and configure backups, retention, deletion and monitoring. Capacity and performance depend on actual traffic, file sizes, caching, region and provider quotas; compare storage, request, CDN/egress and image-processing costs before committing. No storage provider has been provisioned or integrated yet.

## Stakeholders and backend workflow

See [backend roles and workflows](docs/backend-workflows.md) for the four stakeholder journeys, current permissions and remaining work. `POST /api/superadmin/administrators/:id/role` requires a superadmin session, CSRF token and `{role: "administrator" | "buyer", reason}`. It changes only existing buyer/administrator accounts, revokes the target's sessions and records an audit event. There is no production superadmin bootstrap or user-directory endpoint yet; preview bootstrap is operator-only.

Authentication login and registration share a fixed-window limit of 20 requests per 15 minutes per normalized client IP. The database stores hashed keys, uses atomic updates and denies authentication if the limiter database fails. This is not a substitute for account-level abuse detection or MFA; shared IPs may be rate-limited together.

## Preview-only superadmin bootstrap

For a protected **development preview with test accounts only**, an authorized database operator may promote an existing buyer after independently confirming the account ID and ownership. Email ownership is not yet verified by the app, and staff MFA is not implemented; do not use real personal data or use this process for production. Obtain the user UUID through an authorized database query against `kert_preview_4df54135.users`, and connect only to the intended preview database. Never share database credentials in chat or place them in shell history.

With `DATABASE_URL` already securely supplied in the environment, run `CONFIRM_PREVIEW_SUPERADMIN=I_UNDERSTAND_PREVIEW_ONLY node scripts/provision-preview-superadmin.js <user-uuid>`. The command is explicitly scoped to the fixed preview schema, promotes only a buyer, refuses when any superadmin exists, revokes the target's sessions and records a system audit event in one transaction. Bootstrap attempts serialize via a table lock. This is not an account recovery mechanism; a lost superadmin requires a separately reviewed database-operator procedure. Schema isolation is not a security boundary; anyone with sufficient database privileges could bypass these checks.

## Marketplace workspace preview

`/marketplace.html` connects to the preview API for market-scoped listing discovery, listing details, seller draft creation and publishing, and buyer/seller custom quote workflows. Accounts are managed separately at `/account.html`. A seller can create and edit variants and packages, and unpublish or republish listings. The workspace supports simulated test orders, but deletion, uploads, payment, checkout and real orders are not implemented. The home page remains an illustrative showcase rather than a live catalog. The workspace will show an unavailable message in production because the API is deliberately disabled there. Use test data only; opening a workspace rotates the session CSRF token, which can invalidate another tab's token.

## Email verification and password recovery (preview)

The account page supports requesting an email verification link and a password reset link. For Brevo, set `MAIL_PROVIDER=brevo`, `BREVO_API_KEY` and `BREVO_FROM_EMAIL` (a Brevo-verified sender email). For Resend, use `MAIL_PROVIDER=resend` (the default), `RESEND_API_KEY` and `MAIL_FROM`. Either provider also requires a unique, securely stored `AUTH_LIMIT_SECRET` of at least 32 bytes. Brevo transactional sending must be activated by Brevo; sender verification and account/domain authentication are provider requirements, and configuration alone does not establish deliverability. No provider or sender has been configured by this repository. Without both variables, requesting a link returns an explicit service-unavailable message. The adapter uses the configured `APP_ORIGIN`, not the request host. Use a stable preview origin, disable email-provider link tracking, and avoid real personal data in this shared preview database.

Links carry a random token in the URL fragment; the account page removes it from the address bar before processing and requires an explicit confirmation. Only hashes are stored. Verification tokens expire after 24 hours, reset tokens after 30 minutes; successful use invalidates outstanding links for the same purpose. A reset atomically changes the password and revokes all account sessions. Login session creation checks the password hash under a row lock to prevent a stale login from surviving a concurrent reset. Expired token cleanup is opportunistic, not scheduled. Reset requests have the same response for existing and missing accounts, but timing and broader abuse protections have not been independently assessed. Delivery errors are logged generically and not disclosed to the requester, so a generic response does not prove delivery.

Verification enforcement is **not enabled** in the current preview. After sender configuration and end-to-end testing, setting `REQUIRE_VERIFIED_EMAIL=true` allows unverified users to sign in, request verification or reset their password, but blocks marketplace and staff endpoints until the email is verified. The service fails closed if email configuration or the rate-limit secret is missing; this does not prove the provider actually delivers email. Staff MFA, provider setup and delivery monitoring, account-level throttling, secure production provisioning, real PostgreSQL concurrency tests, and a security review remain necessary before launch.

### Catalog management and search

Sellers can load their own listing with `GET /api/seller/listings/:id`, update its title, description and category with `POST /api/seller/listings/:id/update`, and return a published listing to draft with `POST /api/seller/listings/:id/unpublish`. Owners can add or update variants or packages using `POST /api/seller/listings/:id/options` or `POST /api/seller/listings/:id/options/:optionId`; limits are 50 variants or 10 packages per listing. All writes require CSRF and seller authorization. Unpublishing hides the listing and prevents new quote requests, but existing quote requests and offers remain available. Test orders store item and price snapshots and reserve stock. Editing a product variant requires the `expectedRevision` returned by the seller listing endpoint; stale edits return 409 and must be reloaded. Stock means currently available units, excluding pending test reservations. Reservation expiration, real inventory accounting and seller moderation are required before commerce.

Published catalog browsing supports `q` (up to 100 characters), a case-insensitive literal substring across title, description, category and store name. It is scoped to the selected market and type before pagination. This basic search is not indexed full-text search and will need scaling and relevance work for a large catalog. The homepage is still an illustrative showcase.

## Simulated test orders (not commerce)

The preview workspace supports creating one-line **test orders** from published product variants or accepted custom quotes, and viewing them as a buyer or seller. These records never initiate payment, create shipping labels, collect addresses, instruct fulfillment or pay sellers. They are explicitly disabled in the production serverless API and in the local server when `NODE_ENV=production`. Only use fictitious test data.

A country declaration (`US` or `UK`) must match the seller's market for products and quotes. It is self-reported, not location verification or a delivery address; this does **not** enforce domestic-only commerce. Applying the rule to digital custom services is a provisional test assumption, not a final policy. Product quantities are 1–100; stock is decremented transactionally and restored once if the buyer cancels or the seller declines. Listing, variant and price terms are snapshotted. Each accepted quote can create only one test order, even if later cancelled; accepting a quote alone does not create one.

`POST /api/test-orders` accepts `{kind:"product",listingId,variantId,quantity,country,requestKey}` or `{kind:"quote",quoteId,country,requestKey}`. A caller-generated UUID request key provides per-buyer replay protection: an identical retry returns the existing order; changing details under the same key is rejected. Buyer and seller lists are `GET /api/test-orders/mine` and `GET /api/seller/test-orders`; transitions are `POST /api/test-orders/:id/cancel` and `POST /api/seller/test-orders/:id/decline`. Writes require authentication and CSRF.

These reservations do not expire automatically and can persist until cancelled or declined. Version checks prevent stale seller edits from silently overwriting intervening test reservations or releases, but sellers can deliberately set available stock and this is not a full reservation ledger. Real checkout requires validated delivery addresses and domestic eligibility, shipping/tax calculations, cancellation/refunds, immutable financial records, payment-provider webhooks and idempotency, seller payouts, dispute handling, stock reservation expiry, access controls, review, monitoring and real PostgreSQL concurrency tests. Test-order data and database tables must not be treated as a financial system or automatically migrated into one.

### Verification and recovery abuse controls

Email verification and password-reset link requests use the shared IP authentication limiter and a second fixed-window, per-normalized-address limit of three emails per 15 minutes for each purpose, shared across instances. Address keys are HMAC-SHA-256 using `AUTH_LIMIT_SECRET`; no plain email is stored in the limiter. The same generic response is returned after throttling, including for nonexistent accounts. Multiple legitimate requests can use different still-valid links until one succeeds. The shared counter fails closed on database errors, and an attacker can exhaust another address's limit; stronger anti-abuse controls, delivery observability and independent security review are still needed. Provider sending latency can still reveal account existence; generic responses alone do not prevent timing enumeration. The secret must remain stable across replicas and deployments, be rotated deliberately, and never be committed.
