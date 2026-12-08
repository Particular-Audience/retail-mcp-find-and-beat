# One offer-price endpoint, three use cases

## Product contract

**Get offer price** is the umbrella capability. PA's existing `/price-beat` endpoint supports ordinary offer retrieval, competitive Price Beat and supplier-funded offers according to the retailer's configuration. The endpoint name is not a restriction to competitor-led discounting.

| Framing | What the retailer enables | Appropriate presentation |
| --- | --- | --- |
| Get offer price | Return the current authorised price under pricing and promotion rules. | “Get offer price” / “Your offer price”. An unchanged price is still a useful result. |
| Price Beat | Apply a configured competitive-pricing policy. | Describe the bounded policy when supported by the retailer's configuration and evidence. A discount alone does not prove a competitor was beaten. |
| Supplier-funded offer | Use approved supplier funding or co-funding to support an offer. | Describe the capability in product materials. Label a particular offer as funded only when authoritative metadata or a verified deployment mapping establishes that fact. |

These are compatible commercial framings, not three mutually exclusive API modes. Competitive pricing describes how a price is determined; supplier funding describes who contributes to it. A supplier-funded offer can also beat a competitor.

## Shared execution contract

The browser calls `POST /api/offers` with its server-issued product ID. The server calls:

```http
GET /price-beat?retailer=CLIENT_SHORTCODE&url=PRODUCT_URL
```

The adapter currently normalises these response fields:

| PA response | App field | Meaning |
| --- | --- | --- |
| `price` | `priceMinor` | Retailer feed price used for consistency checks against ATS. |
| `discountedPrice` | `discountedPriceMinor`, then `offerPriceMinor` | Returned offer price, regardless of the upstream commercial use case. |
| `bestPrice` | `monitoredPriceMinor` | Optional reported competitor comparison; missing/null remains unknown. |

No `useCase`, funding-source selector or extra endpoint is sent by this starter. The retailer's upstream configuration determines the offer. Existing environment-variable names, repository URL, package name and database paths remain stable.

The app can claim a positive discount without competitor data. An unchanged positive price is displayed without a saving or coupon action. Zero-priced offers are not supported by the current claim workflow. All existing eligibility, consistency, amount-limit, expiry, recheck and duplicate-claim controls still apply.

The shared endpoint retrieves the offer price. Coupon issuance is a separate existing call, followed by retailer checkout. “One endpoint” does not mean the entire shopping and redemption journey uses one request.

## Presentation and reporting

The default UI uses **Get offer price** and **Your offer price**. Optional comparison details do not imply that competition caused the offer. Supplier-funded pricing must not be inferred from the size of a discount, an absent comparison, or a product brand.

This version does not map supplier identity, funding contributions, campaign IDs, funding budgets or settlement state. That is a boundary of the starter adapter and reporting, not a statement that PA's upstream platform lacks those capabilities. Extend the adapter using the deployment's verified contract before displaying offer-specific funding labels or reporting supplier spend.

The Activity panel combines execution with session reporting: offer requests, issued codes and potential savings. Funding attribution, supplier billing and confirmed purchase reporting require their corresponding verified integrations.

## Onboarding and evidence

Email [hello@particularaudience.com](mailto:hello@particularaudience.com) to set up ATS and Price Beat. Specify the desired offer use cases, including supplier funding where relevant, and obtain the retailer's endpoint configuration and contract.

Primary references:

- [Price Beat API contract](https://docs.particularaudience.com/Price%20Beat/API/price-beat) documents the existing transport and price fields; its examples focus on competitive pricing.
- [Price & Promo](https://particularaudience.com/price-and-promo) distinguishes pricing, promotion and funding objectives.
- [Trade Media](https://particularaudience.com/trade-media) describes supplier-funded and co-funded offers.
- [List price and offer price](https://particularaudience.com/insights/list-price-and-offer-price) connects offer decisions and supplier funding.

Use the [integration guide](integration.md) for configuration and the [testing guide](testing.md) for acceptance. Fixture tests establish that the starter carries and claims these price outcomes; retailer tests must establish the upstream pricing policy, funding provenance and redemption behaviour.
