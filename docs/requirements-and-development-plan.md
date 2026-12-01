# Kert: Requirements and Development Plan

**Status:** Discovery draft · **Last updated:** 30 November 2026

## 1. Product vision

Kert is a global multivendor clothing marketplace where buyers can purchase ready-made clothing and commission custom clothing services from independent sellers. Fiverr is a reference for marketplace discovery, seller profiles, service packages, messaging and reviews. [Clever Multimarket](https://clever-multimarket.vercel.app/) is an additional UI/UX reference. Neither reference is a specification to copy branding, designs or proprietary content.

### Agreed product decisions

- The marketplace is intended for multiple countries, with the United States and United Kingdom as the initial launch markets. Initially, US sellers sell only within the US, and UK sellers only within the UK; cross-border sales are deferred.
- Kert will support both ready-made clothing and custom services such as tailoring and design.
- Custom services will support both fixed-price packages and seller-provided quotes.
- The four platform roles are superadmin, administrator, seller and buyer/user.
- This document is a plan, not a claim that features already exist.

### Recommended initial approach

Launch a focused, responsive web MVP for the United States and United Kingdom, while designing for additional countries. Plan for USD and GBP, but confirm supported checkout and settlement currencies with the selected provider. A global audience does not imply that payments, payouts, tax, shipping and legal compliance can be enabled everywhere on day one. Provider coverage, cross-border sales and operational readiness in both launch markets require validation.

## 2. Users and permissions

A person may be both a buyer and a seller using one account. Platform staff permissions must be explicitly assigned; the interface alone is not a security boundary.

| Capability | Buyer/user | Seller | Administrator | Superadmin |
|---|---|---|---|---|
| Browse public listings and stores | Yes; guests can browse | Yes | Yes | Yes |
| Manage own account, orders and conversations | Yes | Yes | Yes | Yes |
| Manage own store, listings, quotes and fulfillment | If approved as seller | Yes, own store only | No, except authorized moderation | No, except authorized oversight |
| Review and moderate sellers, listings and reports | No | No | Yes, as assigned | Yes |
| Handle disputes and support cases | Request support | Respond to cases | Yes, as assigned | Yes |
| Manage staff roles and sensitive platform settings | No | No | No by default | Yes |
| View operational records | Own data | Own store data | Only as needed for assigned duties | Broad access with audit logging |

**Permission requirements:** Enforce role- and ownership-based authorization on every relevant server request. Deny by default, separate customer and staff actions, record sensitive staff actions in an audit log, and require strong authentication for staff. The superadmin should not automatically have access to payment credentials or raw card data. Exact staff permission granularity and emergency access procedures remain to be agreed.

## 3. MVP functional requirements

### UI/UX reference direction

The accessible homepage content of Clever Multimarket features a prominent search, featured shop, curated discovery links, category browsing, trending listing cards and top-rated shops. Use these patterns as a starting point for Kert, adapted to clothing categories and custom tailoring/design services. Listing cards should identify the seller and display relevant pricing and available review information; store profiles should help buyers assess sellers. Avoid claiming that shops are reviewed or purchases verified until Kert actually implements those controls. This assessment is based on the page content, not a visual audit of its layout or interactive behavior; review those separately during design.

### 3.1 Accounts and identity

- Visitors can browse public content; registration is required for purchases, quote requests and messaging.
- Users can register, sign in, verify email, reset passwords and manage their profile. Use secure sessions, rate limits and account recovery controls.
- A buyer can apply to become a seller. Seller onboarding collects store details and the information required by the selected payment provider and operating jurisdictions.
- Administrators can review seller applications and suspend or reinstate accounts with a reason and audit record. Define an appeal process before launch.
- Protect staff accounts with multifactor authentication; offer it to sellers and buyers where feasible.

### 3.2 Seller stores and discovery

- A seller has a public store profile with name, description, location, policies, listings and review summary. Avoid implying that location guarantees international delivery.
- Buyers can search and browse product and service listings by category, keyword and relevant filters. Products should support size, color, price and shipping destination filters; services should support service type, starting price and seller location.
- Listing pages show seller identity, photos, description, price and relevant fulfillment details. Results must exclude suspended or unpublished listings.
- Provide pagination, clear empty states and basic mobile accessibility.

### 3.3 Ready-made products

- Sellers can create, edit, publish and unpublish listings with category, images, description, currency, price and variants such as size and color.
- Track stock at variant level; prevent purchase of unavailable quantities. Orders must retain a snapshot of the purchased variant, price and terms.
- Sellers specify shipping availability, estimated dispatch time and return policy. Buyers see applicable costs and terms before paying. At launch, enforce US-to-US and UK-to-UK orders; reject unsupported destinations at checkout.
- Buyers select variants and quantities, add eligible items to a cart, enter shipping details and pay through a hosted or tokenized payment flow.
- Sellers manage fulfillment and tracking where supported. Buyers see order status and delivery information.

### 3.4 Custom services and quotes

- Sellers can publish services with examples, description, requirements, base currency, estimated completion time, revision terms and delivery/shipping arrangements.
- Support fixed-price packages with a defined scope, price, delivery estimate and included revisions. Package tiers are optional; do not require exactly three.
- Buyers can request a quote with their requirements, relevant measurements, destination and optional attachments. The seller can respond with an itemized or clearly scoped price, currency, timing, revision terms and expiry. Recommended: apply the domestic-only launch rule to fixed-price and quote-based services, including digital delivery; confirm this interpretation and how buyer location is determined before implementation.
- A buyer explicitly accepts a quote before checkout. Accepted terms are snapshotted into an order; changes after acceptance require an explicit, recorded agreement.
- Custom orders support progress updates, completion or delivery evidence, and cancellation/dispute handling. Define whether physical shipment, digital delivery or both apply to each service.
- Measurements and attachments are private order data: only authorized participants and appropriately permitted staff can access them. Minimize collection and define retention rules.

### 3.5 Orders, payments and payouts

- A multi-seller cart must produce separate seller-specific order records, even if the buyer sees one checkout. Clearly show seller, item/service, fees, taxes if applicable, delivery costs and total before payment.
- Integrate a marketplace-capable payment provider selected for the launch markets. Use provider-hosted or tokenized payment collection; never store raw card details.
- Confirm payment through verified provider events, not a browser redirect alone. Use idempotent event processing and maintain an auditable transaction ledger.
- Maintain separate payment, order and payout states. Do not describe funds as held in escrow unless the chosen provider and applicable laws actually support that arrangement.
- Define seller commission, refunds, payout timing, currency conversion, chargeback responsibility and provider fees before integration. Record the terms and amounts applied to each order.
- Do not promise worldwide payments or automatic tax compliance. Validate seller and buyer country eligibility, supported currencies and payout availability with the provider.

### 3.6 Communication, reviews and support

- Buyers and sellers can message about listings, quote requests and orders. Restrict access to participants and authorized support staff; provide reporting and blocking controls.
- Send transactional notifications for important events such as quote responses, payment confirmation and order updates. Email is the recommended first channel, with user preferences and delivery-failure handling.
- Allow verified purchasers to review completed orders. Define review eligibility, moderation and seller responses; prohibit arbitrary staff edits without an audit trail.
- Buyers and sellers can open a support or dispute case linked to an order. Staff can record evidence, decisions and resolution; refunds follow provider capability and authorized policy.

### 3.7 Administration

- Provide staff dashboards for seller applications, listings, reports, orders and disputes, scoped to assigned permissions.
- Support approve/reject, suspend/reinstate and moderation actions with reasons, timestamps, actor identity and audit history.
- Superadmins can manage staff access and platform configuration. Sensitive changes require confirmation and audit logging.
- Show basic operational metrics such as approved sellers, published listings, orders and gross transaction value, with clear definitions and currency handling.

## 4. Core workflows and state models

These are proposed states; implementation should validate allowed transitions server-side and retain history. Payment, fulfillment and dispute states are independent where necessary.

1. **Seller onboarding:** account → application submitted → under review → approved or rejected; an approved seller may later be suspended. A rejected applicant may reapply according to policy.
2. **Product purchase:** browse → select in-stock variant → cart and delivery details → confirmed payment → seller processes → shipped or otherwise fulfilled → delivered/completed. Cancellation, refund and dispute paths remain available according to policy.
3. **Fixed-price service:** select package → submit requirements → confirm terms and pay → seller works → deliver → buyer accepts or requests a permitted revision → complete. Handle cancellation and disputes separately.
4. **Quote-based service:** submit request → seller sends quote → buyer accepts before expiry → pay → work and delivery → completion. Quotes may be declined, withdrawn or expire before acceptance.
5. **Payment:** pending → confirmed or failed; a confirmed payment may later be partially/fully refunded or disputed. Provider events may arrive more than once or out of order.
6. **Payout:** not eligible → eligible → processing → paid or failed, subject to provider and policy. Refunds and chargebacks can affect eligibility or balance.
7. **Support case:** open → under review → resolved or closed, with a documented decision and escalation route.

For product stock, use an atomic reservation or equivalent checkout strategy with expiry and release on failed/abandoned payment. Agree how out-of-stock conflicts and simultaneous purchases are handled before implementation.

## 5. Non-functional requirements

- **Security:** TLS, secure password hashing or trusted identity provider, secure session cookies, CSRF protection where applicable, input validation, rate limiting, least-privilege access, dependency updates and secret management. Verify upload type/size, scan where feasible, use private storage for sensitive files, and prevent unauthorized downloads.
- **Privacy:** Collect only necessary identity, address and measurement data; publish a privacy notice; define access, export, deletion and retention processes subject to legal and accounting obligations. Do not log sensitive content or credentials.
- **Reliability:** Backups and restore tests, monitoring and alerting, structured logs, graceful payment-provider failure handling, and a documented incident response process. Set availability and recovery targets before launch.
- **Accessibility:** Responsive mobile-first experience; aim for WCAG 2.2 AA, including keyboard operation, labels, focus states, contrast and useful error messages.
- **International readiness:** Store currency codes and integer minor units or exact decimal values, never floating-point money. Use timezone-aware timestamps, country-aware addresses, and localizable text. State which locales, currencies and destinations are actually supported.
- **Performance:** Define measurable budgets after selecting the stack; optimize images, paginate listings and monitor real-user performance.
- **Compliance:** Obtain jurisdiction-specific advice on consumer rights, returns, privacy, tax, seller verification and custom-goods rules. Provider onboarding does not replace Kert's own compliance assessment.

## 6. Proposed architecture

Technology choices are recommendations pending confirmation, not implemented decisions.

- **Responsive web app:** A modern React-based framework with server-rendered public discovery pages and protected buyer, seller and staff areas.
- **Backend:** A TypeScript API with server-side authorization and validation. Start as a modular monolith to simplify delivery; separate modules for identity, catalog, orders, payments, messaging and moderation.
- **Database:** PostgreSQL with migrations, transactional order/stock operations and indexed search; add dedicated search infrastructure only when justified.
- **Storage:** Object storage for listing images and private order attachments; authorize access and use short-lived signed links where appropriate.
- **Background work:** A queue or managed jobs for notifications, provider event processing and cleanup, with retries and idempotency.
- **Integrations:** Marketplace payment provider, transactional email and optionally a shipping/tracking provider, selected after launch-market validation.
- **Deployment:** Separate development, staging and production environments, automated checks and migrations, managed secrets, backups and observability.

### Initial domain model

Account, role/permission, seller application, store, category, product, product variant, inventory reservation, service, service package, quote request, quote, cart, checkout, seller order, order item, fulfillment, payment transaction, refund, payout, conversation, message, review, support case, notification and audit event. Store immutable snapshots of commercial terms on orders; do not rely on live listing values for historical records.

## 7. Development phases

Estimates depend on team size, integrations and policy decisions; no dates are committed yet. Each phase ends with a review and demonstrable acceptance criteria.

### Phase 0 — Discovery and validation

Confirm target launch markets, audience, policies, scope, revenue model, provider feasibility and success metrics. Produce user journeys, permission matrix, wireframes, technical architecture and prioritized backlog.

**Exit:** Stakeholders approve an MVP scope and resolve launch-blocking questions, including payment and fulfillment responsibilities.

### Phase 1 — Foundation and marketplace browsing

Set up the application, environments, database, authentication, role enforcement, store and catalog models, product/service listing creation, public discovery and responsive UI.

**Exit:** Users can register and browse; approved sellers can manage their own listings; unauthorized access is tested.

### Phase 2 — Products and checkout

Implement variants and stock, cart, seller-specific orders, shipping details, payment integration, fulfillment and transactional notifications.

**Exit:** A sandbox purchase across the supported checkout scenarios creates accurate seller orders, handles payment events safely, and supports fulfillment and failure recovery.

### Phase 3 — Custom services

Implement service packages, private requirements and attachments, quote requests, quote acceptance, service checkout, progress and delivery/revision flow.

**Exit:** A buyer can complete both a fixed-price service order and a quote-based order in a test environment with agreed terms preserved.

### Phase 4 — Trust and operations

Implement staff moderation, messaging, reviews, support/disputes, refunds and seller payout operations according to provider capabilities and approved policies.

**Exit:** Staff can safely moderate and resolve test cases; permissions and audit logs are verified; payment and payout edge cases are exercised.

### Phase 5 — Launch preparation and controlled rollout

Complete accessibility and security reviews, legal and policy review, provider verification, performance testing, backup restoration, monitoring, operational runbooks and seller onboarding. Launch to a limited audience and monitor outcomes before expanding.

**Exit:** Launch checklist is signed off, critical issues are resolved, support ownership is assigned, and recovery procedures have been tested.

## 8. Testing and acceptance

- Unit tests for pricing, permission rules, quote transitions and money calculations; integration tests for stock transactions, checkout and provider webhooks; end-to-end tests for the main buyer, seller and staff journeys.
- Test duplicate and out-of-order payment events, simultaneous purchase of the last item, expired quotes, partial refunds, payout failures and unauthorized access to another seller's data.
- Test responsive layouts, keyboard navigation, assistive-technology basics and supported browsers. Check uploads and private attachments for access-control failures.
- Use payment-provider sandbox accounts and non-sensitive sample data in staging. Review logs and audit events without exposing personal information.

## 9. Initial success measures

Track buyer and seller activation, published listings, search-to-listing and checkout conversion, completed orders, quote response and acceptance rates, dispute/refund rates, payout failures and support response time. Define baselines, targets and reporting periods before launch; separate currencies rather than combining monetary totals without an explicit conversion method.

## 10. Open decisions and risks

1. **Launch-market details:** The US and UK are confirmed, with domestic-only sales at launch. Decide supported payment methods, USD/GBP pricing and settlement, languages, and how buyer and seller market eligibility is verified, including for digital services.
2. **Business model:** Commission rates, listing or subscription fees, and who pays transaction and shipping fees.
3. **Provider and payout model:** Provider availability by country, onboarding/KYC requirements, payout timing, chargebacks and refund funding.
4. **Shipping and returns:** Seller-managed versus integrated shipping, tracking requirements, returns windows, cross-border duties and responsibility for damaged or custom goods.
5. **Custom-order policy:** Measurement responsibility, revisions, acceptance deadlines, delivery formats, cancellations and dispute evidence.
6. **Seller approval and moderation:** Verification standards, prohibited items, review appeals and administrator permission boundaries.
7. **MVP priorities:** Whether multi-seller checkout, messaging, reviews and disputes are all mandatory at first launch, or can be staged without compromising trust and legal obligations.
8. **Brand and experience:** Visual identity, accessibility expectations and which specific Fiverr-inspired interactions matter most.
9. **Legal and privacy:** Operating entity, applicable terms, privacy obligations, data retention and tax responsibilities.
10. **Team and constraints:** Budget, delivery deadline, preferred technology and who will operate support and moderation.

## 11. Recommended immediate next steps

1. Define the primary customer and seller segments in the US and UK and the checks needed to enforce domestic-only sales.
2. Agree the MVP must-haves and policies for product orders, custom orders, disputes and returns.
3. Validate marketplace payment and payout providers for those markets before committing to an architecture or launch date.
4. Turn the approved scope into prioritized user stories, wireframes and an implementation backlog; then start Phase 1.
