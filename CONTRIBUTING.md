# Contributing

Use Node.js 24. There are no runtime npm dependencies to install.

```bash
npm test
npm run check
npm start
```

Keep changes focused and describe the user-visible behaviour, the reason for the change, and how it was verified. Include a browser check for UI changes. Add tests when changing price arithmetic, API contracts, authorisation, session boundaries or effectful claim handling.

## Integration rules

- Keep secrets in environment configuration; never commit `.env`, tokens, retailer exports or live customer/coupon data.
- Use injected fetch fixtures and the demo provider for automated tests. Do not issue real coupons as part of CI.
- Preserve documented PA schemas and cite the primary documentation when changing mappings. Make tenant-specific assumptions explicit.
- Preserve ATS ordering unless a product change explicitly requires otherwise. Do not invent availability, competitor coverage or verified lowest-price claims.
- Keep coupon issuance, coupon application and confirmed purchase as separate states. An ambiguous upstream result must not trigger an automatic retry.
- Keep amounts in integer minor units inside the application. Verify any upstream unit conversion.
- Make API errors safe for shoppers; do not expose raw upstream URLs, request bodies, credentials or coupon data in logs.

See [architecture](docs/architecture.md) and [integration](docs/integration.md) before changing the claim workflow. Contributions are provided under the repository's [MIT license](LICENSE). Report security issues privately as described in [SECURITY.md](SECURITY.md).
