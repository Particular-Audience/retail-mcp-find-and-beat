# Find & Beat

An open-source reference app for **retailer-owned discovery and approved offers**, powered by Particular Audience Adaptive Transformer Search (ATS) and Price Beat.

Find relevant products, check an eligible offer, request an available coupon, and continue with the retailer. Search, offer execution and session activity are visible in one UI.

## Run it

Use **Node.js 24**. No package installation, API credentials or model endpoint is needed for the demo.

```bash
nvm install 24
nvm use 24
npm start
```

Open **http://localhost:3000**. Try **Headphones**, choose **Check my eligible price**, then **Try a demo offer code**. The sample catalogue, prices and `DEMO-` codes are fictional; the codes cannot be redeemed.

```bash
npm test
npm run check
```

Tests use fixtures and local HTTP requests. They do not call a live PA tenant or issue real coupons.

## Connect a retailer

```bash
cp .env.example .env
```

Set `APP_MODE=live` and supply the retailer's PA endpoint URLs, website ID, shortcode, credentials, product hostnames and currency. Secrets stay on the server. Live coupon issuance is **disabled by default**; its endpoint, amount units and redemption restrictions must be verified before enabling it. Full configuration and deployment instructions: [integration guide](docs/integration.md).

| Included | Boundary |
| --- | --- |
| ATS search adapter | Preserves returned relevance order; stock remains unknown. |
| Price Beat quote adapter | Compares the retailer's reported prices; no whole-market price guarantee. |
| Optional coupon issuance | Rechecks the offer and records the claim before calling upstream. |
| Coupon copy and retailer handoff | Does not add to cart, apply a coupon, charge a customer or confirm purchase. |
| Session activity and potential savings | Not realised savings, conversion reporting or revenue attribution. |
| Durable SQLite claim ledger | Intended for one server instance with persistent local storage. |

**This release is a working reference app, not a verified production integration.** The live adapters have contract tests; a retailer end-to-end test has not been performed. Public Price Beat documentation leaves several tenant-specific details unresolved, recorded in the integration guide.

## Architecture

Vanilla browser UI, a Node HTTP server, built-in SQLite, and interchangeable demo/live providers. There are **zero runtime npm dependencies**. This version uses a reviewed workflow; it has no LLM, generated-code executor or MCP server runtime. Its server-side commerce layer and [same-origin JSON API](docs/ui-contract.md) provide a starting point for future agent tools.

See [architecture](docs/architecture.md), [security](SECURITY.md) and [contributing](CONTRIBUTING.md).

## Docker

```bash
docker build -t retail-mcp-find-and-beat .
docker run --rm -p 3000:3000 \
  --mount type=volume,source=find-and-beat-demo,target=/app/data \
  retail-mcp-find-and-beat
```

Use a separate persistent volume for each retailer and environment. Production deployment requires HTTPS and retailer-level abuse controls; see the integration guide.

## License

[MIT](LICENSE). This license covers the app's source code and included illustrations. PA API access, retailer catalogue data and offers remain subject to their respective service terms.
