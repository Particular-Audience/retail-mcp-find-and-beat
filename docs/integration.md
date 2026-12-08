# Retailer integration and deployment

Public contracts reviewed **8 December 2026**. The live provider is implemented and tested against fixtures. No retailer tenant credentials were supplied and no live coupon was issued during development.

## 1. Configure a tenant

**Start by emailing [hello@particularaudience.com](mailto:hello@particularaudience.com) to get your retailer set up with ATS and Price Beat.** Live mode requires access to both services and retailer-specific configuration. The local demo works without PA service access.

Specify whether you need general offer prices, competitive Price Beat, supplier-funded offers, or a combination. All three use the existing `/price-beat` endpoint with the retailer's configured pricing, promotion and funding rules. See [offer pricing](offer-pricing.md) for the product framing and current reporting boundary.

Copy `.env.example` to `.env`, set `APP_MODE=live`, and fill the values supplied for the retailer deployment. Run from the repository directory with Node.js 24. `npm start` loads `.env` when it exists; process environment values can also be supplied by the hosting platform.

During onboarding, obtain the service origins, credentials, website ID, client shortcode, permitted product hostnames and currency from PA. The reserved example domains in `.env.example` are placeholders, not working service endpoints. Coupon path, amount units and redemption restrictions must be confirmed separately before issuing real codes.

**Choose the database configuration before the first live start:**

- **Coupon contract already confirmed:** set `PA_COUPON_PATH` and `PA_COUPON_DISCOUNT_UNIT` now, while leaving `PA_ENABLE_COUPON_ISSUANCE=false`. Later enabling issuance alone does not change the database fingerprint.
- **Coupon contract still unknown:** use a dedicated `DB_PATH=data/retailer-quote-test.sqlite` for quote-only testing. Once the contract is confirmed, configure the path and units and use a separate `DB_PATH=data/retailer-claim-test.sqlite` for the coupon pilot. Preserve the previous database. Once real claims exist, any scope change needs a controlled migration that preserves issued and unresolved claims; deleting a live ledger is not a retry mechanism.

| Variable | Meaning / default |
| --- | --- |
| `APP_MODE` | `demo` by default; `live` selects real adapters. |
| `HOST`, `PORT` | Bind address and port; `127.0.0.1`, `3000`. Use `0.0.0.0` inside a container. |
| `APP_ORIGIN` | Exact public origin; defaults to `http://localhost:PORT`. Deployed origins must use HTTPS. |
| `RETAILER_NAME` | Display name; defaults to The Good Store in demo or Your retailer in live. |
| `RETAILER_CURRENCY` | Three-letter currency, default `GBP`; adapter supports currencies with 0, 2 or 3 minor digits. |
| `DB_PATH` | Persistent SQLite file; defaults to `data/find-and-beat-demo.sqlite` or `data/find-and-beat-live.sqlite`. |
| `PA_SEARCH_BASE_URL` | Required live HTTPS origin; adapter calls `/v1.4/search`. |
| `PA_API_BASE_URL` | Required live HTTPS origin; adapter calls `/3.0/config`. |
| `PA_PRICE_BEAT_BASE_URL` | Required live HTTPS origin; adapter calls `/price-beat` and the configured coupon path. |
| `PA_WEBSITE_ID` | Required website ID; do not assume this equals the OAuth client ID. |
| `PA_CLIENT_SHORTCODE` | Required retailer shortcode. |
| `RETAILER_PRODUCT_HOSTS` | Required comma-separated exact permitted product hostnames; no wildcard, scheme, path or port. |
| `PA_AUTH_TOKEN_URL` | Exact full HTTPS token endpoint, including the deployment's actual path. Required without a static token. |
| `PA_CLIENT_ID`, `PA_CLIENT_SECRET` | OAuth client credentials, required without a static token. |
| `PA_ACCESS_TOKEN` | Optional static bearer alternative; takes precedence over OAuth and is not refreshed. |
| `PA_PRICE_BEAT_BEARER_TOKEN` | Optional separate Price Beat bearer; ATS credentials are never forwarded to Price Beat. |
| `PA_PERSONALISATION_ENABLED` | `false`; `true` requests a PA customer identity before searches. |
| `PA_ENABLE_COUPON_ISSUANCE` | `false` in live; demo always permits fictional codes. |
| `PA_COUPON_CONTRACT_VERIFIED` | Must be `true` to enable live issuing after retailer verification. |
| `PA_COUPON_PATH` | Default `/b2b/coupon`; confirm the tenant's actual path. |
| `PA_COUPON_DISCOUNT_UNIT` | `major` or `minor`; required for live issuance. |
| `MAX_DISCOUNT_MINOR` | Maximum claim discount, default `5000` minor units. |
| `MAX_COUPONS_PER_DAY` | Global per-database cap per UTC calendar day, default `50`, including pending/unknown attempts. |
| `MAX_SEARCH_RESULTS` | Results requested and displayed, default `12`, maximum `30`. |
| `UPSTREAM_TIMEOUT_MS` | Per-upstream-call deadline, default `8000`, range `100–30000`. |
| `OFFER_RECHECK_SECONDS` | Local quote recheck window, default `120`, range `10–600`. |

API origins must be HTTPS origins without credentials, query strings or paths. Product links must be HTTPS and match the exact configured host list. Images are limited to HTTPS or included local assets. PA secrets are never accepted from the browser.

## 2. Understand the public contracts

### ATS discovery

The adapter sends a bearer-authenticated `POST /v1.4/search` with `website_id`, `client`, `q`, `start: 0`, `size` and `scope: {}`. It includes a server-established `customer_id` when personalisation is enabled. The documented `payload.result` array is canonical; a `payload.results` fallback accommodates the differing public MCP implementation. Products are displayed in the returned order. Missing prices remain unknown; the undocumented numeric availability field is not interpreted as stock confirmation.

Source: [Search Query](https://docs.particularaudience.com/Search/search_query). Comparison: [public ATS MCP source](https://github.com/Particular-Audience/adaptive-transformer-search-mcp/blob/main/mcp_search_server.py).

### Authentication and identity

OAuth uses `client_credentials` with form-encoded credentials at the configured full token URL. Tokens are cached server-side with a refresh buffer and a maximum 24-hour cache lifetime. Concurrent authentication requests share one in-flight operation.

PA's Config API creates customer/session IDs. The app preserves its server-established customer ID when renewing the PA session. A browser cannot supply a PA customer ID. The anonymous app cookie has a 24-hour inactivity lifetime; PA identity session expiry is capped at 30 minutes locally.

Sources: [Authentication](https://docs.particularaudience.com/authentication), [Config API](https://docs.particularaudience.com/config).

### Offer prices through `/price-beat`

`GET /price-beat?retailer=SHORTCODE&url=PRODUCT_URL` returns the documented fields `price`, `bestPrice`, and `discountedPrice`. The adapter assumes these amounts use **currency major units**, converting them to integer minor units; verify this against the retailer's deployment. The public response has no currency, competitor identities, price-observation timestamp, shipping cost, stock evidence or guaranteed expiry.

Treat `discountedPrice` as the returned offer price for all three use cases. Competitor comparison through `bestPrice` is optional in the starter: missing/null comparison data does not prevent a valid offer or claim. The app also displays an unchanged offer price without creating a discount or coupon action. It does not infer that every discount beats a competitor or is funded by a supplier.

The current adapter maps price amounts, not supplier/campaign provenance or funding settlement. Where funding-specific labels and reporting are required, agree the authoritative fields or deployment mapping with PA and extend the adapter. The absence of these fields in the starter is not a limit on the upstream service's supported use cases.

The app's `checkedAt` means when it requested the response. Its `expiresAt` is a local recheck deadline, not an upstream price guarantee. A difference between ATS's current price and Price Beat's feed price blocks claiming. This comparison does not itself verify the live product-page price.

Source: [Price Beat endpoint](https://docs.particularaudience.com/Price%20Beat/API/price-beat).

### Coupon issuance

Public documentation labels the endpoint `/coupon` but shows `/b2b/coupon?d=DISCOUNT&client=SHORTCODE&c=CUSTOMER_ID` in its example. The configured path is used exactly. A successful response is `{type:1,code:0,payload:"COUPON_CODE"}`. The app treats the upstream GET as an effectful operation and exposes it as a guarded local POST.

`d` denotes a discount amount, but public documentation does not formally define its units. In `major` mode, 1234 GBP minor units become `d=12.34`; in `minor` mode they become `d=1234`. The request has no SKU/cart argument. Customer binding, product restrictions, quota, expiry, stock and redemption validation must be confirmed for the tenant. An app-held product quote does not create those restrictions in the upstream coupon.

Source: [Coupon endpoint](https://docs.particularaudience.com/Price%20Beat/API/coupon).

The retailer's native coupon/cart mechanism applies the code. Depending on the platform, coupons can be product-level or order-level. This app copies the code and opens the approved product link; it does not apply it or verify a purchase. After a confirmed purchase, the retailer integration must handle any required coupon-used marking and purchase reporting. The starter never marks an issued-but-unredeemed coupon used.

Sources: [Coupon application](https://docs.particularaudience.com/Price%20Beat/coupon-application), [Coupon generation](https://docs.particularaudience.com/Price%20Beat/coupon-generation), [Purchase event and coupon-used marking](https://docs.particularaudience.com/events/event-purchases).

### Optional competitor comparison

The comparison value is the retailer's reported monitored price, not an independent scan of the entire market. PA's feed documentation states that missing competitor data can result in price affirmation. The app consequently does not treat affirmation as proof of market-wide cheapest pricing. Product eligibility and pricing limits are configured in PA; the app adds a maximum claim amount and a global daily cap.

Source: [Price Beat product feed](https://docs.particularaudience.com/Price%20Beat/product-feed).

## 3. Enable claims only after a tenant test

First run with `PA_ENABLE_COUPON_ISSUANCE=false`. Check real catalogue mapping, currency, current-price agreement and retailer handoff. Confirm coupon path/units, shopper eligibility, product or order restrictions, and redemption limits with the retailer, then set:

```dotenv
PA_ENABLE_COUPON_ISSUANCE=true
PA_COUPON_CONTRACT_VERIFIED=true
PA_COUPON_DISCOUNT_UNIT=major
```

Use `minor` instead if that is the verified contract. Choose a conservative `MAX_DISCOUNT_MINOR` and `MAX_COUPONS_PER_DAY` for the pilot. Verify the resulting code through the retailer's actual checkout before inviting shoppers.

If coupon path or units changed since the first live start, use the database transition described in section 1 before restarting. Changing only the issuance and contract-verification flags does not require a new database. Restart the process after editing `.env`.

Resetting an anonymous cookie creates a new shopper identity. The supplied rate limits and claim ledger are **not customer authentication or comprehensive abuse prevention**. Production issuance needs retailer-side account/eligibility enforcement, redemption restrictions and suitable edge controls.

## 4. Deploy one instance with persistent storage

The SQLite ledger uses WAL mode, full synchronous writes, and a transaction to reserve each claim before its upstream call. Mount persistent local disk. Keep the database and associated WAL files together; use SQLite-compatible backups. Do not deploy on an ephemeral filesystem or share the ledger across multiple simultaneously running app instances.

Each database binds to a fingerprint of its mode, currency and retailer integration settings, including product hosts, coupon path and units. Mismatches fail startup. Demo/live defaults use separate files. Set verified units before creating a live ledger where possible. For development, use a fresh test database after a scope change. A production scope migration must preserve unresolved and previously issued claims; deleting the ledger is not a safe retry mechanism.

Claims deduplicate by PA anonymous customer ID, SKU and UTC day. Pending or uncertain claims for that customer/SKU block subsequent claims across days. A process restart marks previously pending claims uncertain. There is no automatic upstream reconciliation or operator claim-management UI; reconcile an uncertain outcome with the retailer before any controlled ledger correction.

Sessions, products, offers and activity expire after 24 hours; the claim ledger is retained. Set and implement an appropriate retention/deletion process before production. Database files contain customer identifiers and coupon codes; restrict filesystem access and protect backups. App file permissions are not encryption.

### HTTPS reverse proxy

Set `APP_ORIGIN=https://offers.your-retailer.example` to the exact user-visible origin, run the app on a private interface/port, and terminate HTTPS at your proxy. **Preserve the public `Host` header**: the app validates it exactly against `APP_ORIGIN`. The app does not trust forwarded-host headers. Secure session cookies are selected from the configured HTTPS origin.

For a container deployment:

```bash
docker build -t retail-mcp-find-and-beat .
docker run --rm -p 127.0.0.1:3000:3000 \
  --env-file .env \
  -e HOST=0.0.0.0 \
  -e APP_ORIGIN=https://offers.your-retailer.example \
  --mount type=volume,source=find-and-beat-retailer-live,target=/app/data \
  retail-mcp-find-and-beat
```

Leave `DB_PATH` blank to use `/app/data/find-and-beat-live.sqlite` when `APP_MODE=live`. If setting an absolute path, ensure it is inside the writable mounted volume. The container runs as the non-root `node` user. Keep `.env` outside the image.

`GET /healthz` returns process status and mode. Send the configured public Host header when probing a private backend. This endpoint does not test PA connectivity. In-memory IP limiting sees the direct peer; behind a proxy, apply appropriate edge rate limits and account for shared proxy traffic.

## Validation boundary

`npm test` covers adapter contracts, money conversion, claim state transitions and local HTTP controls using simulated services. `npm run check` parses source, test and browser JavaScript. Neither command confirms tenant credentials, competitor data quality, coupon redemption or a real checkout. Those checks belong in the retailer pilot. Browser visual validation was not run in the generation environment because a browser binary was unavailable.

Use the [testing guide](testing.md) for demo expectations, browser checks, known-product quote tests and live coupon acceptance.

## Troubleshooting

| Symptom | Next step |
| --- | --- |
| Startup rejects live configuration | Check required IDs, credentials and exact HTTPS service origins. Origins have no paths; the token URL includes its actual path. Replace all placeholder values. |
| Fewer products appear than expected | Verify exact product hostnames and duplicate SKUs; these can reduce displayed results. Missing or malformed required product fields cause a service-response error. |
| `HOST_REJECTED` | Use the exact `APP_ORIGIN`. Behind a proxy, preserve its public `Host` header. `localhost` and `127.0.0.1` are distinct. |
| Database belongs to a different retailer or integration mode | Integration settings differ from the stored fingerprint. Use the test-database transition or a controlled production migration described above; preserve previous claims. |
| Offer expired or changed | Request a new price check. A refreshed quote may have different terms. |
| `CLAIM_UNCERTAIN`, or a request outcome needs checking | Reconcile with the retailer. Do not reset the database or keep requesting codes; a code may already exist upstream. |
| PA service request fails | Verify tenant access, endpoint configuration and service status. Shopper responses deliberately omit raw upstream errors and credentials. |

For local development, `npm run dev` watches source changes. Refresh the browser after UI edits; restart the server after environment changes. Keep real credentials and customer/coupon data out of commits and issue reports.
