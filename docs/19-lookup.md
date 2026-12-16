# Checking storage prices against public catalogs

An operator can fetch a proposed update for Amazon S3 Standard in Ireland or Azure Blob Storage Hot LRS in West Europe. The lookup reads public prices. It has no cloud credentials, sees no files or customer data and cannot change a provider account. Saving an approved revision affects the calculator in this browser.

## Public browser checks in v0.3.3

In administrator mode, Price list offers an AWS Ireland proposal for three meters and a separate [Akamai public catalog](https://api.linode.com/v4/object-storage/types) check for the Frankfurt monthly base fee. The latter returned $5 in the browser check on 16 December 2026. It does not update transfer or storage overages. Review all other fields from the provider sources. Azure uses the offline proposal import described below. The preview has no scheduled synchronization.

## Fetch and review

From the source package root, use Node.js 22 or later with internet access. These commands use Node's built-in APIs and need no package installation. Choose fresh output filenames so shell redirection will preserve older proposals.

```sh
node scripts/fetch-prices.mjs aws > aws-new.json
node scripts/fetch-prices.mjs azure > azure-new.json
```

The command prints a single JSON proposal after every check succeeds. A failure returns a nonzero exit code with a diagnostic on standard error. Discard any empty file created by the shell. The two saved examples [aws.json](lookup/aws.json) and [azure.json](lookup/azure.json) came from successful live runs on 16 December 2026.

Open Operations, choose Storage costs and enter as Administrator. Import one proposal into the price list. Confirm region, class, source, units and date. Review the other tiers, traffic costs, monthly allowances and negotiated terms separately. Inspect the change in estimated cost for at least one normal month and one peak month. Record a reason before saving a revision. Reject or discard a proposal if any meter is unclear.

If browser access to the Amazon catalog fails, use the command above. On 16 December 2026 the Amazon GET response permitted anonymous cross-origin access. The Microsoft response lacked a cross-origin permission header, so use the command for Azure. Hosting policies and network filters can also restrict browser lookups.

## What the proposal covers

The JSON format is `donloft.lookup.1`. The `checked` date is the UTC lookup date. The source points at a changing provider catalog. The proposal contains exactly three rates in USD, before tax and discounts.

| Catalog | First 51,200 GiB per GiB-month | Write-priced requests per million | Read-priced requests per million |
| --- | ---: | ---: | ---: |
| [Amazon S3 Ireland](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-1/index.json) | $0.023 | $5.00 | $0.40 |
| [Azure Blob West Europe](https://prices.azure.com/api/retail/prices?$filter=serviceName%20eq%20%27Storage%27%20and%20armRegionName%20eq%20%27westeurope%27%20and%20skuName%20eq%20%27Hot%20LRS%27) | $0.0196 | $5.40 | $0.43 |

- The [AWS regional price list](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-the-aws-price-list-bulk-api-fetching-price-list-files-manually.html) returned version `20261214230727` with effective dates of 1 December 2026. The lookup uses the Standard capacity SKU `4AJHPB29ZPVFADXP` and the On-Demand API groups for Tier 1 `578M9UJHH6X5PZVC` and Tier 2 `ZCQD4CM637S7D8U5`. Put, copy, post and list calls use Tier 1. Multiply per-request prices by one million.
- The [Microsoft Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices) returned primary consumption meters for SKU `DZH318Z0BNZJ/008R`. Multiply the published transaction rates per 10,000 by 100. The selected rows reported an effective end of **31 January 2027 at 23:59 UTC**. Recheck before then. This date alone does not establish a rate change. Files, Data Lake, other redundancy classes and hierarchical namespace offers are excluded.
- Larger storage tiers, bandwidth, replication, retrieval, ancillary operations and account-specific adjustments remain outside the proposed changes. Check [cloud pricing details](17-cloud-pricing.md) before carrying any of these forward. In particular, Microsoft’s published bandwidth table and API use different tier boundaries.

## Operational controls

Each AWS and Azure request has a fixed host and path, a 45-second timeout and a 4 MiB response limit. Redirects, cookies and referrers are disabled. Missing or ambiguous prices, unexpected meter identifiers, changed units or first-tier boundaries, inactive terms and paginated Microsoft results stop the lookup. Review the current provider documentation and update the decoder and tests together if the catalog changes. Never substitute a zero price for a missing meter.

Imported JSON is editable. A source URL and date cannot authenticate its contents. Verify any received proposal directly against the source. For a connected rollout, keep a server-side copy of each source snapshot with timestamp, digest and decoder version. Require independent approval for large changes, reconcile against an invoice and retain earlier schedules for reproducing older estimates.

Run the offline tests after installing the project dependencies.

```sh
node --import tsx --test tests/fetch-prices.test.ts
```
