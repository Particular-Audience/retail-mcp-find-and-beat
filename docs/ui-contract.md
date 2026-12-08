# Application interface (v0.1)

Same-origin JSON API. Fetch `/api/config` first with cookies enabled. It returns `{mode: 'demo'|'live', retailerName, currency, csrfToken, couponIssuanceEnabled}`. Use `X-CSRF-Token` for every POST. Never collect PA credentials in the browser.

Errors: `{error: {code, message}, requestId?}` and appropriate HTTP status.

`POST /api/search {query}` returns `{requestId, mode, query, products, total, trace}`. Products: `{id, sku, title, brand, priceMinor, currency, url, imageUrl, rank, availability, description?}`. Price is integer minor currency units. Null price means price unavailable. Stock availability is `unknown`; the public API does not document a stock-state mapping. Preserve ATS order; do not claim cheapest among all matches. Demo has sample products in several categories. A query may be empty to browse demo products; live queries require nonempty text.

`POST /api/offers {productId}` returns `{requestId, offer, trace}`. Offer: `{id, productId, status, listPriceMinor, offerPriceMinor, discountMinor, monitoredPriceMinor, currency, checkedAt, expiresAt, claimable, message, productUrl}`. Status is `eligible`, `no_discount`, `unavailable` or `price_changed`. Display a valid offer price for both `eligible` and `no_discount`; an unchanged price has no saving or coupon action. Only `eligible` AND `claimable` allows claiming. `expiresAt` is local recheck deadline, not upstream guaranteed validity. Do not state global cheapest, verified stock, shipping-inclusive price, or successful purchase; the mapped response does not establish those guarantees.

This route serves all three [offer-pricing use cases](offer-pricing.md) through the same upstream `/price-beat` endpoint. Use **Get offer price** as the default action. `monitoredPriceMinor` is optional comparison information, not an eligibility requirement or proof that every offer is a competitor beat. No supplier/campaign provenance is currently exposed, so use neutral offer labels until a verified contract supplies that attribution.

`POST /api/claims {offerId}` returns `{requestId, claim: {id, offerId, status:'issued', code, discountMinor, currency, productUrl, demo}, trace}`. App may return an uncertainty error after an upstream timeout; do not automatically retry. A fresh quote can be required. Demo codes are visibly labelled and never redeemable. Live issuance is disabled unless explicitly configured.

`GET /api/activity` returns `{mode, metrics:{searches,offerChecks,couponsIssued,quotedSavingsMinor,currency}, events:[{id,at,type,label,status,durationMs?}]}`. All activity is scoped to this browser session. `quotedSavingsMinor` is potential saving of issued offers, not sales/revenue or realised savings. Events never contain tokens, upstream URLs or customer IDs. This endpoint is for a compact activity/reporting panel in the same app; do not call it an audited revenue report.

Each trace row is `{label,status:'ok'|'warning'|'error',durationMs}`. Show readable steps. No arbitrary HTML from product data. Use textContent, allow only HTTPS remote images/links plus known local assets. No remote font/library dependencies. UI must be responsive, accessible, keyboard navigable, explicit demo/live status, and show current errors without hidden failures.
