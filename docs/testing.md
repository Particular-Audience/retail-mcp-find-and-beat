# Testing Retail Offers

Use this guide to distinguish a working demo, a passing automated suite, and a verified retailer integration. Each establishes something different.

## 1. Demo acceptance

Follow the [README quick start](../README.md#run-the-demo). Use the default GBP settings and a fresh browser session.

1. Confirm the page identifies demo mode and says the products, offers and codes are simulated.
2. Search **Headphones**. On **Studio wireless headphones**, select **Get offer price**. Expect a £179 list price, £149 offer and £30 potential saving. Comparison information should be optional details, not the explanation for every offer.
3. Select **Try a demo offer code**. Expect a `DEMO-` code labelled as non-redeemable. Copy it and check that the copied text matches.
4. Open **Activity**. Expect search, offer-request and code activity, one issued code and £30 potential savings. The app must not describe these as a purchase or realised savings.
5. Refresh, search again and request a code for the same product, in the same browser session and UTC day. Expect the original code and one counted saving, even though search and offer-request counts can increase.
6. Search **Coffee** and check **Precision coffee grinder**. Its £149 offer price should still be displayed, with no additional saving or code-claim action.
7. Search for an unrelated term such as `spaceship`. Expect an empty-results state, not invented products or a server error.

A private browser window can provide a fresh demo session. Resetting cookies creates a new anonymous shopper; this is not production abuse prevention. Never reset a live claim ledger to retry an uncertain coupon request.

## 2. Browser acceptance

These are manual checks, separate from the Node test suite:

- Complete search, price check, code request and Activity navigation using the keyboard. Check visible focus and readable status messages.
- Repeat on a narrow mobile viewport. Check product cards, offer details and the Activity dialog for clipped content.
- Exercise loading, empty and error states. A known failed operation should leave a usable path forward; an uncertain coupon outcome must tell the shopper to contact the retailer rather than retry automatically.
- Verify clipboard success feedback and the fallback when clipboard access is unavailable.
- Confirm demo codes do not imply a real checkout or redeemable discount. Live handoff should open the expected retailer product page.

Record the browser/version and any failed step. Redact credentials, customer identifiers and live coupon codes from screenshots or issue reports.

## 3. Automated checks

From the repository directory:

```bash
npm test
npm run check
```

The test suite covers simulated PA contracts, money conversion, session boundaries, concurrent and repeated claims, uncertain-outcome recovery and local HTTP controls. Offer-framing fixtures exercise the same live adapter and claim workflow with a competitor comparison, without a comparison, and with an unchanged price. These verify transport and claim behaviour, not PA's upstream supplier-funding calculations. The syntax check covers source, test and browser JavaScript. GitHub Actions runs these checks on Node.js 24 and 26.

Passing these checks does not verify live credentials, competitor-price freshness, browser layout, coupon redemption or a real checkout. No live coupons are issued by the suite.

## 4. Live quote acceptance

Use the [integration guide](integration.md) to configure an authorised retailer test deployment. Keep `PA_ENABLE_COUPON_ISSUANCE=false`. Confirm the database scope before the first start; use a dedicated quote-test database if coupon path or units remain unknown.

| Case | Evidence to record |
| --- | --- |
| Known product search | Expected SKU and product URL appear; price and currency agree with the retailer's reference values. |
| Eligible offer | Offer amount agrees with the retailer's configured offer-price response through `/price-beat`. Record the source values and test time. |
| Offer without competitor comparison | An eligible offer is displayed and can be claimed when issuance is enabled; missing comparison data is not a blocker. |
| Supplier-funded deployment | Returned price agrees with the upstream funding rules. Verify any offer-specific funding attribution separately; this starter does not display or settle it. |
| No lower offer | The returned current price is displayed, with no saving or code-claim action. |
| ATS / Price Beat price disagreement, using controlled staging data | The app blocks claiming rather than silently choosing a price. |
| Retailer handoff | Correct product page opens; the app does not imply that it has applied a coupon. |

The response-fetch timestamp is not a competitor-price observation timestamp. This test does not establish that a product is the cheapest across the market.

## 5. Live coupon acceptance

Use a retailer-authorised test environment and verified coupon contract. If the coupon path or units changed after quote testing, follow the integration guide's database transition instructions before enabling issuance.

Check that:

- The offer is rechecked before a code is requested, and a changed offer blocks that request.
- The discount amount uses the tenant's confirmed units and stays within the configured claim limits.
- The retailer enforces the intended customer, product/order, expiry and redemption restrictions.
- The retailer's actual checkout accepts the code and applies the expected discount. Verify shipping, tax and final totals there.
- Repeating a completed request returns the existing code. An uncertain outcome is reconciled with the retailer before any controlled correction; it is not automatically retried.

Purchase confirmation, revenue attribution and any required coupon-used marking still require the retailer's checkout integration. Issuing a code is not evidence of a completed purchase.
