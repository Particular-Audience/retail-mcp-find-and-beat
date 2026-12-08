# Architecture

## Scope

Retail Offers is a single-retailer reference application with a fixed, reviewed commerce workflow. The browser talks only to the app's same-origin JSON API. The server controls credentials, product identity, offer-price consistency and coupon issuance. Demo and live providers implement the same four-method interface.

The provider's `getOffer` method uses PA's existing `/price-beat` endpoint for general offer pricing, competitive Price Beat and supplier-funded offers. Competitor comparison is optional. Pricing and funding decisions remain upstream; this starter does not yet surface supplier or campaign attribution. See [offer pricing](offer-pricing.md).

There is no LLM, generated-code sandbox, MCP transport or checkout implementation in this version. Future agent tools can call the commerce service through a separately authenticated adapter; do not expose browser CSRF credentials as agent authentication or let an agent select upstream URLs.

## Main components

| Component | Responsibility |
| --- | --- |
| `public/` | Accessible search/product UI, offer actions, coupon handoff and session activity. Product text is inserted as text, not executable HTML. |
| `src/server.mjs` | Same-origin HTTP routes, opaque session cookie, CSRF, rate/concurrency limits, static assets and response headers. |
| `src/commerce.mjs` | Searches, binds products to sessions, checks price consistency, revalidates before claims and handles uncertain outcomes. |
| `src/pa-provider.mjs` | PA authentication, identities, ATS search, shared offer-price retrieval through `/price-beat`, and coupon adapters. |
| `src/demo-provider.mjs` | Fictional catalogue and non-redeemable codes; no upstream connections. |
| `src/store.mjs` | Built-in SQLite storage, tenant/mode binding, durable claim reservations and session activity. |
| `src/config.mjs` | Explicit demo/live mode and validated server configuration. |

## Claim lifecycle

```mermaid
stateDiagram-v2
  [*] --> Offered: Price check
  Offered --> Recheck: Shopper requests code
  Recheck --> Stopped: Expired or changed price
  Recheck --> Pending: Durable claim reservation
  Pending --> Issued: Valid coupon response
  Pending --> Unknown: Failure or interrupted process
  Issued --> Handoff: Shopper copies code
  Unknown --> Review: Retailer reconciliation required
```

A reservation is created before the coupon call. Existing issued claims return their original code and discount. An uncertain claim is not retried automatically. Unresolved customer/SKU claims block a new attempt even after the UTC day changes. The provider's upstream GET is therefore handled as an effectful operation throughout the application.

Handoff is a UI step; the app does not create an order or record a purchase. The starter has no retailer order callback. Its activity panel reports searches, successful offer checks, issued codes and potential savings from those codes. It does not establish realised savings or conversion.

## Data and trust boundaries

1. The browser sends a query, a server-created product ID, or a server-created offer ID. It cannot choose customer identity, discount amount or upstream endpoint.
2. Product/offer records belong to the current opaque session. Returned product URLs must match the configured retailer hostname allowlist.
3. The server compares ATS and Price Beat prices and rechecks the offer just before issuance. A local recheck deadline does not promise upstream validity.
4. PA credentials remain server-side. OAuth access is cached; Price Beat receives only its separately configured optional credential.
5. Upstream responses are bounded, time-limited and schema-checked. Redirects are rejected and raw transport errors are not reflected to shoppers.
6. Monetary values in the application are integer minor units. Upstream quote conversion assumes major units; coupon amount units are independently configured.

The claim ledger prevents duplicate app attempts within its scope. It cannot enforce coupon restrictions that the upstream or retailer checkout does not implement. Anonymous cookies are not proof of customer identity.

## Persistence and operating model

Use one Node process and one SQLite database per retailer/environment on persistent local disk. The database fingerprint rejects reuse with a different tenant, currency, mode or scoped integration configuration. SQLite WAL and full synchronous writes support claim reservations; they are not a distributed transaction with the coupon service.

If the process dies after the retailer issues a coupon but before the result is stored, the recorded outcome becomes unknown. This is intentional: the app cannot infer whether the retailer acted. Operators must reconcile the outcome with the retailer before correcting that record.

Sessions and related search/offer/activity data expire after 24 hours. Claim records remain for reconciliation and deduplication. The app does not implement automated claim deletion, multi-instance coordination, authenticated retailer accounts, fraud scoring or an administrative reporting console.

## Extension points

- Add a retailer-native cart/coupon adapter only when its response can confirm the resulting cart state.
- Add authenticated purchase callbacks before reporting redeemed savings or conversion.
- Add an MCP or other agent adapter around the reviewed workflow after establishing caller identity and retailer permissions.
- Evaluate an LLM or code-generating orchestrator against this deterministic baseline on actual shopper tasks before adding inference cost and execution complexity.

See [integration](integration.md) for verified public contracts and remaining tenant-specific questions. Research date: 8 December 2026.
