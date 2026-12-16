# DonLoft v0.3.3 · Storage tariff checks

**16 December 2026 · Operator reference · 20 providers and 21 plans**

Cloudflare R2 Standard and Infrequent Access share one supplier. Each has its own acquisition, retrieval, retention and request costs. The same provider can serve different file classes, and a provider connection can span many workspaces. Compute one bill for each actual billing scope before dividing costs among beneficiaries.

## Reproducing the launch example

Select DonLoft launch with the starting price book and all unused account allowances. The workload stores 603 decimal GB, including revisions, previews and unfinished uploads. It serves 231 GB privately and 99 GB publicly at 90% public byte hits. Add 85.5 GB of processing reads. This yields 326.4 GB of origin traffic, plus 100,000 write-class and 800,000 read-class requests measured at the origin. The example assumes a 30-day period, 720 hours where applicable, €1 = $1.14, no partner waivers, no storage removals, and an existing R2 PAYG account.

**These are estimates for individual supplier plans.** Costs exclude taxes, finance fees, backup infrastructure, support, retrieval outside the supplied usage, negotiated rates and independent CDN charges. The bunny.net example explicitly prices viewer delivery using its Africa CDN. Providers differ in resilience, service level, available transfer routes, commercial eligibility and included services. A lower amount on this workload alone cannot establish a safe migration decision.

| Provider and tariff | Launch USD | Main billing assumption |
| --- | ---: | --- |
| [Backblaze B2](https://www.backblaze.com/cloud-storage/pricing) | $4.12 | First 10 GB unused and 3× average capacity available for outbound |
| [IONOS](https://docs.ionos.com/support/general-information/price-list/ionos-cloud-eur-en) | $4.48 | Euro contract, binary units and unused 2 TiB public allowance |
| [IDrive e2](https://www.idrive.com/s3-storage-e2/pricing) | $6.00 | Full monthly minimum and 3× transfer limit before overage |
| [Storj Standard](https://storj.dev/dcs/pricing/simplified) | $6.51 | Standard global tier, 603 GB stored and 327 GB metered outbound |
| [Hetzner](https://www.hetzner.com/storage/object-storage/) | $7.40 | One account and full month with the €6.49 base cap |
| [Wasabi PAYG](https://wasabi.com/pricing/faq) | $7.99 | Active storage minimum and effective fair-use eligibility |
| [OVHcloud Standard Multi Zone](https://www.ovhcloud.com/fr/public-cloud/prices/) | $8.84 | Paris GiB-hours and included delivery |
| [Cloudflare R2 Standard](https://developers.cloudflare.com/r2/pricing/) | $8.90 | December 2026 schedule, unused storage and request allowances |
| [Akamai Object Storage](https://www.akamai.com/cloud/pricing/object-storage) | $11.23 | One full subscription and no excess transfer |
| [DigitalOcean Spaces](https://docs.digitalocean.com/products/spaces/details/pricing/) | $11.23 | Same capacity bundle as Akamai, independent delivery assumption |
| [Tigris Standard](https://www.tigrisdata.com/pricing/) | $11.93 | Average daily peak GiB, chargeable operation classes after allowances |
| [Scaleway Standard Multi-AZ](https://www.scaleway.com/en/pricing/storage/) | $13.75 | Hourly storage and available 75 GB allowance |
| [Oracle OCI Standard](https://www.oracle.com/europe/cloud/storage/archive-storage/faq/) | $14.35 | Unused shared outbound and 50,000 pooled requests |
| [Vultr Standard](https://docs.vultr.com/support/platform/billing/how-is-object-storage-billed) | $18.00 | Full subscription covers the supplied capacity and transfer |
| [Cloudflare R2 Infrequent Access](https://developers.cloudflare.com/r2/pricing/) | $19.20 | Retrieval, whole-million request blocks and no free allowance |
| [Alibaba OSS Standard LRS](https://www.alibabacloud.com/en/product/oss/pricing?_p_lc=1) | $23.74 | Frankfurt with available storage, request and delivery allowances |
| [bunny.net HDD](https://bunny.net/pricing/storage/) and [Africa CDN](https://bunny.net/pricing/cdn/) | $25.83 | One EU region and 330 GB of viewer delivery |
| [Azure Hot LRS](https://azure.microsoft.com/en-us/pricing/details/storage/blobs/) | $31.59 | West Europe, single data center and unused bandwidth allowance |
| [Amazon S3 Standard](https://aws.amazon.com/s3/pricing/) | $32.10 | Ireland, binary capacity and unused bandwidth allowance |
| [IBM Cloud Object Storage Standard](https://orders.cloud.ibm.com/Store/orderService/objectStorage) | $42.43 | Frankfurt regional, whole-GiB capacity and separate operation classes |
| [Google Cloud Storage Standard](https://cloud.google.com/storage/pricing) | $48.53 | Provisional Belgian capacity rate, direct transfer to Ghana or Nigeria |

For R2, 593 billable GB × $0.015 equals $8.895. The dashboard displays **$8.90** and the quote CSV retains four decimal places. Use full precision for totals. Rounding early or using binary floating point fixed-string conversion for the display can yield the earlier report's $8.89.

## Allocation and update checks

- **Pooled requests.** The Oracle meter combines read and write calls before deducting the 50,000-call allowance. Allocate the paid portion proportionally. For distinct request classes, price each independently, then allocate each class using that class's actual activity. Keep B2 Class D events separate from ordinary reads.
- **Bundles and floors.** Akamai, Vultr and DigitalOcean retain their purchased capacity and bandwidth bundles when optional free allowances are disabled. Storj applies one $5 minimum to the combined monthly account charges. The calculator records any minimum adjustment under storage. Enter billable volumes after per-object minima, including Storj's 50 kB minimum. The Storj tier rounds storage and outbound independently once each.
- **Viewer versus origin.** A public delivery path can have a high cache-hit ratio while still serving many paid viewer bytes. The [bunny.net policy](https://bunny.net/acceptable-use/) separates management traffic from public distribution. The default estimate uses $0.06 per viewer GB for the Middle East and Africa. A positive public CDN input replaces the public portion and leaves private viewer delivery on the plan. Processing and management API egress remain separate. The estimate assumes one active-account $1 minimum before independent delivery costs. Confirm bundling, eligible delivery routes and the geography of actual viewers.
- **Meter units.** Storage and outbound inputs use decimal GB. Convert to GiB where required by dividing by 1.073741824. For Oracle, confirm the 10 TiB assumption against the actual billed denominator. For IBM, confirm whole-GiB capacity rounding against the account contract. For Vultr and bunny.net the calculator assumes decimal GB. Reconcile the plan against sampled billed quantities before adopting a cost basis.
- **Who can change prices.** Use a source URL, check date and reason for each local review. Verify units, region and tariff scope before applying proposals. A supported public lookup can update selected fields only. Review other rates manually. Keep a quote CSV with the original quantities and native prices. A public price check never proves an account's negotiated rates or charging rights.

## Test record

The targeted pricing run passed 39 tests across `tests/costs.test.ts` and `tests/tariffs.test.ts`. Coverage includes all twelve supplied launch estimates, one calculation path per added provider, class-level cost attribution, transfer tiers, monetary floors, isolated catalog revisions and rollback inputs. TypeScript checking passed for these modules. This validates model arithmetic against the stated assumptions. No provider invoice or paid transfer was involved.
