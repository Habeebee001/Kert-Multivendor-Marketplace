# Kert backend roles and workflows

This document describes the current preview implementation and gaps, not a production launch specification. Kert targets domestic US and UK transactions; checkout and buyer-location verification are not implemented.

## Architecture

The web client talks to a same-origin Express API hosted as a Vercel function in the protected preview. PostgreSQL stores accounts, sessions, applications, stores, listings, variants, packages, quote requests and audit records. Authorization and state transitions are enforced server-side; money is stored in minor units. The preview uses its own database schema, not a separate database. Production API access is intentionally disabled. Image storage, notifications, payments and checkout are not connected.

## Stakeholders and access

| Stakeholder | Entry and current capabilities | Important gaps |
|---|---|---|
| Buyer/user | Register as buyer; browse published market listings via API; request and respond to service quotes; apply to sell. | Verified email, password recovery, buyer market verification, checkout, orders, messaging and review screens. |
| Seller | An administrator approves a buyer application; approval creates a store and grants seller role. A seller can create product variants and service packages, publish listings and respond to own quote requests. | Seller dashboard and listing editing, moderation, order fulfillment, image uploads, payouts and robust seller verification. Sellers may also use buyer quote APIs. |
| Administrator | A superadmin grants access to an existing buyer account. Staff can review seller applications with an audit record. | Staff MFA, granular permissions, support/disputes and listing moderation. |
| Superadmin | A pre-provisioned superadmin can grant or revoke administrator access with a reason; changes are audited and target sessions revoked. | Secure initial provisioning and recovery, staff directory, MFA and full platform configuration. No public bootstrap route exists. |

Registration never grants staff or seller access from user-provided roles. Administrator assignment is limited to buyer/administrator transitions; it cannot change sellers or superadmins. A user's role is checked for every authenticated request. Do not use real customer data in this preview.

## Current workflows

1. Buyer registers → applies with store details and US/UK market → administrator reviews → approval atomically creates store and seller access, or rejection retains buyer access.
2. Seller creates product or service as a draft → publishes → buyers browse by selected market. Listing publication currently has no admin approval.
3. Buyer requests quote for a published service → seller offers terms → buyer accepts or declines before expiry. Acceptance does **not** create an order or payment. Market selection alone does not establish domestic eligibility.
4. Superadmin assigns or removes administrator status → server rechecks authorization transactionally → audit event recorded and target sessions revoked. Initial superadmin must be provisioned through a secure future operational process; it is not automatically created.

Next production gates include shared rate limits, email verification, reset and MFA, secure staff provisioning, networked database and browser testing, operational audit coverage, secure uploads, and a reviewed authorization and privacy model. See README for detailed scope and local setup.
