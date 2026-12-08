# Retail Offers

[![Validate](https://github.com/Particular-Audience/retail-mcp-find-and-beat/actions/workflows/ci.yml/badge.svg)](https://github.com/Particular-Audience/retail-mcp-find-and-beat/actions/workflows/ci.yml)

A standalone, open-source shopping app for **a retailer's own catalogue**: find a relevant product, get its offer price, and request an available offer code.

Particular Audience Adaptive Transformer Search (ATS) finds products. PA's existing `/price-beat` endpoint returns the offer price under the retailer's pricing and promotion rules. **One offer-price endpoint supports three use cases: get offer price, Price Beat and supplier-funded offers.** Search, offer execution, activity and potential savings appear in one UI.

## One endpoint, three use cases

| Framing | Commercial use case | Same integration |
| --- | --- | --- |
| **Get offer price** | Retrieve the retailer's current authorised offer, including an unchanged price when no reduction is available. | Call `/price-beat` and display the returned offer price. |
| **Price Beat** | Apply the retailer's configured competitive-pricing policy. | Call `/price-beat`; comparison information is shown when returned. |
| **Supplier-funded offer** | Retrieve an offer supported by configured supplier funding or co-funding. | Call `/price-beat`; funding and pricing decisions remain in the retailer's PA configuration. |

These framings can overlap: a supplier can fund a price-beating offer. **Get offer price** is the default shopper action. The endpoint path and `PA_PRICE_BEAT_*` setting names do not restrict the commercial use case.

The starter displays the returned price and can request a coupon. It does not yet surface supplier/campaign provenance or funding settlement, so individual offers use neutral labels. See [offer pricing and product positioning](docs/offer-pricing.md) for the shared contract and presentation rules.

## Who it is for and what you get

Retailer engineers and integration partners can use this as a reference implementation. It includes a browser interface, a Node.js server and a persistent SQLite claim ledger. It runs as a separate web app; embedding it in an existing storefront requires integration work.

The app calls PA REST APIs through a fixed workflow. Despite the repository's Retail MCP name, this release has **no MCP server, LLM or generated-code executor**. The commerce layer can be adapted into agent tools later.

| Mode | Data and behaviour | What you need |
| --- | --- | --- |
| **Demo** — default | Fictional catalogue, simulated prices and non-redeemable `DEMO-` codes; no PA API calls. | Git and Node.js 24. No credentials or paid services. |
| **Live** | One retailer's catalogue and offer-pricing service through `/price-beat`; real codes only when explicitly enabled. | Email [hello@particularaudience.com](mailto:hello@particularaudience.com) to get set up with ATS and Price Beat for your chosen offer use case. |

This GitHub repository contains the source code. Run it locally or deploy a server to use the app; it is not a hosted shopping site.

## Run the demo

Install Git and **[Node.js 24](https://nodejs.org/en/download)**, which includes npm. Then run:

```bash
git clone https://github.com/Particular-Audience/retail-mcp-find-and-beat.git
cd retail-mcp-find-and-beat
node --version
npm start
```

`node --version` should show `v24.x.x`. If you already use `nvm`, run `nvm install` and `nvm use` inside the repository to select the version in `.nvmrc`. There are zero runtime npm dependencies, so `npm install` is not required.

Open **http://localhost:3000**. Keep the terminal running; press **Ctrl+C** to stop. A fresh checkout starts in demo mode without a `.env` file. The startup message that `.env` was not found is expected in that case.

### Check that it works

With the default GBP settings and a fresh browser session:

| Action | Expected result |
| --- | --- |
| Select **Headphones**. | The sample headphones and earbuds appear. |
| On **Studio wireless headphones**, select **Get offer price**. | The £179 product has a £149 offer and a £30 potential saving. |
| Select **Try a demo offer code**. | A `DEMO-` code appears, clearly labelled as non-redeemable. |
| Open **Activity**. | Search, offer-request and code activity appear, with £30 potential savings on the issued offer. |
| Refresh, search again, and request the same product's code in the same browser session and UTC day. | The existing code is returned; its saving is counted once. |
| Search **Coffee** and check **Precision coffee grinder**. | The £149 offer price is displayed unchanged, with no saving or code-claim action. |

For automated checks, run:

```bash
npm test
npm run check
```

Tests use fixtures and local HTTP requests. They do not call a live PA tenant or issue real coupons. See the [testing guide](docs/testing.md) for browser checks and live retailer acceptance criteria.

For development, `npm run dev` restarts the server when source files change. Refresh the browser to see UI edits, and restart the process after changing `.env`.

## Connect one retailer

**First, email [hello@particularaudience.com](mailto:hello@particularaudience.com) to get your retailer set up with ATS and Price Beat.** Access to both services is required before using live mode. You can run the demo immediately without contacting PA.

Tell PA whether you want general offer pricing, competitive Price Beat, supplier-funded offers, or a combination. All use the same offer endpoint; the retailer's deployment configuration determines the commercial rules.

During onboarding, obtain the following setup details from PA:

- **Service access:** ATS, core API and Price Beat origins; the exact token endpoint and credentials, or a suitable static token; any separate Price Beat authentication.
- **Retailer identity:** website ID, client shortcode, permitted product hostnames and currency.
- **Coupon contract:** the verified endpoint path, discount amount units, customer/product/order restrictions and redemption limits before enabling issuance.

Copy `.env.example` to `.env` in the repository directory (`cp .env.example .env` in a Unix shell). Replace the placeholder values, set `APP_MODE=live`, and leave `PA_ENABLE_COUPON_ISSUANCE=false` for initial search and quote tests. Secrets remain on the server.

**Before the first live start, choose the database configuration.** If the coupon contract is known, set its path and units now, even with issuance disabled. If they are unknown, use a dedicated quote-only test database. Changing these settings later changes the database's integration fingerprint and requires a separate test database or a controlled migration that preserves claims. The [integration guide](docs/integration.md) explains both routes.

Run `npm start`, search a known retailer product, and compare the displayed price and offer with the retailer's expected values. Enable real coupon issuance only after the contract is verified, then test the code through the retailer's checkout. Cart application and purchase reporting need additional retailer integration.

## Scope and validation

| Included | Boundary |
| --- | --- |
| ATS search adapter | One retailer per deployment; preserves returned relevance order; stock remains unknown. |
| Shared offer-price adapter through `/price-beat` | Supports offer pricing, Price Beat and supplier-funded offers. Competitor comparison is optional; supplier/campaign attribution is not surfaced by this starter. |
| Optional coupon issuance | Rechecks the offer and records the claim before calling upstream. Uncertain outcomes require reconciliation, with no automatic retry. |
| Coupon copy and retailer handoff | Does not add to cart, apply a coupon, charge a customer or confirm purchase. |
| Session activity and potential savings | Measures this session's activity, not realised savings, conversion or revenue. |
| Durable SQLite claim ledger | One server instance with persistent local storage. |

**This is a reference app with tested adapters.** Automated results are available in [GitHub Actions](https://github.com/Particular-Audience/retail-mcp-find-and-beat/actions). A live retailer integration, coupon redemption and browser visual behaviour have not yet been validated for this release. Tenant-specific API assumptions are recorded in the integration guide.

## Where to change it

| Change | Start here |
| --- | --- |
| Retailer configuration and limits | [.env.example](.env.example), [integration guide](docs/integration.md) |
| Page content, styling and browser interactions | [public/index.html](public/index.html), [public/styles.css](public/styles.css), [public/app.js](public/app.js) |
| Offer use cases and product language | [Offer pricing](docs/offer-pricing.md) |
| ATS and offer-price mappings | [src/pa-provider.mjs](src/pa-provider.mjs) |
| Search, quote and claim workflow | [src/commerce.mjs](src/commerce.mjs) |
| System design and browser API | [Architecture](docs/architecture.md), [UI contract](docs/ui-contract.md) |

Read [contributing](CONTRIBUTING.md) and [security](SECURITY.md) before making changes.

## Docker alternative

If you have Docker, clone the repository and run these commands from its directory. A host Node.js installation is not needed for this route:

```bash
docker build -t retail-mcp-find-and-beat .
docker run --rm -p 127.0.0.1:3000:3000 \
  --mount type=volume,source=find-and-beat-demo,target=/app/data \
  retail-mcp-find-and-beat
```

Open **http://localhost:3000**. The named volume preserves demo data between runs. Use a separate persistent volume for each retailer and environment. Static-only hosting cannot run the Node server. See the integration guide for live deployment, HTTPS and persistent storage.

## If setup fails

| Symptom | Check |
| --- | --- |
| `node` is missing, or SQLite / startup options are unsupported | Install and select Node.js 24; check `node --version` in the same terminal. |
| Port 3000 is already in use | Stop the existing process, or set `PORT=3001` and `APP_ORIGIN=http://localhost:3001` in `.env`. |
| `HOST_REJECTED` | Open the exact configured `APP_ORIGIN`; `localhost` and `127.0.0.1` are different hostnames. |
| Live setup fails or expected products are missing | Replace all placeholder endpoints and IDs; verify credentials and exact product hostnames. |
| Database belongs to a different retailer or integration mode | Follow the integration guide's database transition instructions; preserve previous claims. |

More live-service and claim diagnostics: [integration troubleshooting](docs/integration.md#troubleshooting).

## License

[MIT](LICENSE). This license covers the app's source code and included illustrations. PA API access, retailer catalogue data and offers remain subject to their respective service terms.
