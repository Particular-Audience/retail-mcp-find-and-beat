# Security

## Reporting a vulnerability

Use the repository's **Security → Report a vulnerability** option when private vulnerability reporting is enabled. Otherwise contact the repository owner through an existing verified private channel. Do not put credentials, customer information, coupon codes or an exploitable production configuration in a public issue. No response-time commitment is established for this reference project.

Include the affected revision, reproduction steps using synthetic data, impact and any suggested mitigation. Do not test against a retailer's production systems without its authorisation.

## Scope and included controls

The app validates Host/origin, uses HttpOnly SameSite session cookies and CSRF tokens, keeps credentials server-side, checks retailer product hosts, bounds upstream responses and disables redirects. It reserves claims durably and treats an unconfirmed coupon response as uncertain. Browser strings are rendered as text under a restrictive Content Security Policy.

These controls do not make the starter a complete production commerce security system. Anonymous cookie reset can create a new customer identity; per-IP/session limits and a daily global cap do not replace retailer authentication, eligibility enforcement or anti-abuse controls. The public upstream coupon request contains no SKU/cart identifier, so the app cannot guarantee product-specific redemption restrictions.

## Operating requirements

- Use HTTPS and preserve the configured public Host header at the proxy. Never expose PA secrets in browser configuration.
- Use one app instance with a persistent, private SQLite directory. Protect its backups: the ledger includes customer IDs and coupon codes, and is not encrypted by this app.
- Preserve unresolved claim records across restarts and configuration changes. Reconcile uncertain issuance with the retailer; do not delete records to obtain another code.
- Enable live issuance only after verifying its tenant contract, amount units, redemption restrictions and limits. Start with small caps and monitor upstream behaviour.
- Keep the Node runtime/container base current and assess changes before deployment. CI validates code behaviour, not the security of a retailer's complete stack.
- Establish retention, deletion and access controls for the ledger and operational backups before admitting live shoppers.

The demo contains fictional data and cannot redeem its codes. Automated tests do not call production services. See [integration](docs/integration.md) for deployment details and contract limitations.
