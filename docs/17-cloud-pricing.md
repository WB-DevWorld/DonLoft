# DonLoft v0.3.2 · How to price three European storage regions

**Reviewed 16 December 2026 · USD · Operator reference**

Use these estimates to decide which storage and delivery paths to test. Keep public price lists, negotiated prices and actual invoices separate. The figures below assume direct Internet downloads to Ghana or Nigeria, one month, standard access tiers and no CDN, discounts, taxes or support. They do not establish local payment eligibility, latency or data residency compliance. Recheck those before procurement.

## What the rates imply

For private review in Accra or Lagos, **measure the bytes returned by both preview panes**. If both versions are fetched in full, each reviewer may download two files. A marker saved in PostgreSQL adds no object-store request on its own. A generated preview, an extra range read, a new version or an export can each add requests and bytes. Keep version IDs and review permissions in DonLoft. Meter each physical transfer once, including transfers to external processing workers.

For example, opening two 100 MiB originals 1,000 times with no caching transfers 195.3125 GiB. Serving two 2 MiB previews instead transfers 3.90625 GiB. At the first paid Google rate, delivery falls from **$23.44 to $0.47** before preview generation, storage and requests. This example assumes identical read counts. Measure billed bytes, retries, page fetches and origin misses separately. Protect private previews with the same version permissions as the source.

## Monthly planning rates

On 16 December 2026 the integration check retrieved regional capacity, write and read prices directly from the AWS and Azure APIs. The public endpoints below can change. The check date and each vendor's effective dates are distinct. Secondary estimates are identified separately. Never interpret an empty price field as free.

| Service and region | Storage per GiB-month | Write / read per 1,000 | Evidence and confidence |
| --- | --- | --- | --- |
| Amazon S3 Standard · Ireland · `eu-west-1` | $0.023 first 51,200 GiB, $0.022 next 460,800, $0.021 above | $0.005 / $0.0004 | High. [AWS regional catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-west-1/index.json), snapshot dated 14 Dec 2026. See [AWS Standard tiers](https://aws.amazon.com/blogs/awsforsap/uncover-new-possibilities-from-your-sap-and-enterprise-data-with-amazon-bedrock-knowledge-bases/) and [S3 pricing](https://aws.amazon.com/s3/pricing/). |
| Google Cloud Storage Standard · Belgium · `europe-west1` · flat namespace | $0.020 | $0.005 / $0.0004 | High for [Class A and B rates](https://cloud.google.com/storage/pricing), medium for regional capacity. [Google SKU A703-5CB6-E0BF](https://cloud.google.com/skus/sku-groups/standard-storage-regional) and [Belgium snapshot, 9 Nov 2026](https://costfluent.com/tools/storage/gcp/europe-west1). |
| Azure Blob Storage · GPv2 block blobs · Hot LRS · West Europe · `westeurope` | $0.0196 first 51,200 GiB, $0.018816 next 460,800, $0.018032 above | $0.0054 / $0.00043 | High. The [Azure West Europe retail API](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Storage%27%20and%20armRegionName%20eq%20%27westeurope%27%20and%20skuName%20eq%20%27Hot%20LRS%27) confirmed primary Hot LRS meters. [Microsoft’s price selector](https://azure.microsoft.com/en-us/pricing/details/storage/blobs/) needs a region and redundancy setting. |

Storage uses binary units. For decimal TB entered in an operator form, multiply by 1,000,000,000,000 and divide by 1,073,741,824 to obtain GiB. Thus 1 TB is about 931.323 GiB and 1 TiB is 1,024 GiB. Use time-weighted retained bytes, including prior revisions, trash, derivatives and incomplete uploads where billed. Reconcile with each vendor's metering period. [Azure storage units](https://learn.microsoft.com/en-us/azure/storage/common/storage-plan-manage-costs) differ from the published bandwidth tier convention.

Normalize operations only after mapping them. S3 LIST is in the write-priced group. Google lists are usually Class A, downloads Class B. Azure has separate meters for lists and other transactions. A multipart upload can include many writes and a final commit. A published price per 10,000 operations divided by ten is the display price per 1,000. Keep the original denominator for calculations. See [Microsoft's worked transaction examples](https://learn.microsoft.com/en-us/azure/storage/blobs/blob-storage-estimate-costs).

**Protection differs.** [S3 Standard](https://aws.amazon.com/s3/storage-classes/) uses at least three availability zones and [Google regional buckets](https://docs.cloud.google.com/storage/docs/availability-durability) at least two. [Azure LRS](https://learn.microsoft.com/en-us/azure/storage/common/storage-redundancy) replicates within one datacenter. If zone failure tolerance is required for DonLoft originals, price Azure Hot ZRS separately. Its [West Europe API rates](https://prices.azure.com/api/retail/prices?%24filter=serviceName%20eq%20%27Storage%27%20and%20armRegionName%20eq%20%27westeurope%27%20and%20skuName%20eq%20%27Hot%20ZRS%27) are $0.024, $0.02304 and $0.02208 per GiB-month at the same storage breaks, with $0.00675 writes and $0.00043 reads per 1,000. A recoverable copy under separate administrative control is an additional cost across all three options.

## Direct Internet delivery

Apply each price only to the part falling within that band. Use the origin and route shown. Sending bytes from Europe to Ghana or Nigeria does not make Africa the origin. Traffic to another cloud, CDN, accelerator or inter-region replica needs a separate route check.

| Origin | Marginal rates per billing unit | Scope and confidence |
| --- | --- | --- |
| S3 Ireland | First 100 GB free if unused. Next 10,240 GB at $0.09, next 40,960 at $0.085, next 102,400 at $0.07, remainder at $0.05. Use binary GB for planning. | High. The [Ireland transfer catalog](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/eu-west-1/index.json) confirms all bands and the [shared allowance](https://aws.amazon.com/s3/pricing/). Check [pooled services](https://aws.amazon.com/ec2/pricing/on-demand/) and existing monthly usage. |
| Google Belgium | First 10,240 GiB at $0.12, next 143,360 at $0.11, then $0.08. | High. [General network usage](https://cloud.google.com/storage/pricing) to worldwide destinations outside Asia and Australia. The US Always Free allowance does not apply to Belgium. |
| Azure West Europe, Microsoft premium global network | First 100 GB free if unused. Next 10,000 GB at $0.087, next 40,000 at $0.083, next 100,000 at $0.07, next 350,000 at $0.05. | High for rates, medium for volume breaks. The [Microsoft bandwidth table](https://azure.microsoft.com/en-us/pricing/details/bandwidth/) uses 1,000 GB per TB. Use the bandwidth meter's GB. Request a quote above 500 TB. The alternate ISP route has its own table. |

**Azure band mismatch.** The table above follows Microsoft's published web bands. The [primary retail API meter](https://prices.azure.com/api/retail/prices?%24filter=meterId%20eq%20%279995d93a-7d35-4d3f-9c69-7a7fea447ef4%27) for the Microsoft network in West Europe showed the same marginal rates starting at 0, 100, 10,335, 51,295 and 153,695 GB, plus another $0.05 row at 512,095 GB. Both the West Europe entry and its global primary entry had these thresholds on 16 December. For estimates over 10,100 GB, record which source you used and confirm the actual bands against an invoice before approval. Keep this discrepancy separate from storage rates.

When other apps share the account, compute **incremental cost** as the bill for existing plus new usage minus the bill for existing usage. Reuse this method for graduated capacity prices. Never award each app the full monthly free allowance.

### Worked check

Assume 1,000 GiB-month stored, 100,000 billable writes and 1 million billable reads. Download 1,000 GiB on AWS and Google, or 1,000 bandwidth GB on Azure, with all free allowances available. These examples test the meters individually. Use identical raw byte counts for a procurement comparison.

| Example | Storage | Writes | Reads | Internet | Monthly total |
| --- | ---: | ---: | ---: | ---: | ---: |
| S3 Standard | $23.00 | $0.50 | $0.40 | 900 × $0.09 | **$104.90** |
| Google Standard | $20.00 | $0.50 | $0.40 | 1,000 × $0.12 | **$140.90** |
| Azure Hot LRS | $19.60 | $0.54 | $0.43 | 900 × $0.087 | **$98.87** |

Boundary check for Google at 10,241 GiB of direct delivery gives 10,240 × $0.12 + 1 × $0.11 = $1,228.91. Retain exact rates through aggregation and round the final currency display.

## Meter IDs for reproducing this check

- **AWS.** The Ireland AmazonS3 offer version `20261214230727` lists `4AJHPB29ZPVFADXP` for capacity and `578M9UJHH6X5PZVC` / `ZCQD4CM637S7D8U5` for request tiers 1 and 2. The AWSDataTransfer offer version `20261210232859` lists `FSEU4E6BRE95JTX8` for outbound Ireland traffic and `PB257JUQ8U6E6UPM` for the global allowance. The terms were effective 1 December 2026.
- **Azure.** Primary Blob Storage Hot LRS SKU `DZH318Z0BNZJ/008R` and General Block Blob v2 Hot LRS SKU `DZH318Z0BPH7/00BJ` showed matching rates. The LRS capacity rows began 3 February 2017 and the read/write rows began 9 May 2016. The General Block Blob v2 Hot ZRS SKU `DZH318Z0BPH7/00BP` showed rates effective 1 June 2018. All these storage and request rows listed an end time of **31 January 2027 at 23:59 UTC**. Refresh before then. This date alone does not establish a price change.
- **Google.** The region's Standard Storage SKU is confirmed, but a current authenticated price export for that SKU was unavailable. Keep the $0.020 assumption provisional. The operation and outbound rates come from Google's public pricing tables.

## How to verify and update a rate

Use the following checks when reviewing an import or building a scheduled server-side refresh. Retrieving public rates does not change an approved price.

1. **AWS.** Call [ListPriceLists](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_pricing_ListPriceLists.html) for `AmazonS3`, `eu-west-1`, USD and the target effective date. Follow pagination. Pass the selected ARN to [GetPriceListFileUrl](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_pricing_GetPriceListFileUrl.html). Match Standard storage and request groups to on-demand SKUs. Check Internet transfer against the outbound transfer catalog for the source region. Save each price dimension, interval, unit, effective date and offer version. Exclude acceleration and cross-region products.
2. **Google.** Locate Cloud Storage with the [Cloud Billing Catalog API](https://docs.cloud.google.com/billing/v1/how-tos/catalog-api). Page through [services.skus.list](https://docs.cloud.google.com/billing/docs/reference/rest/v1/services.skus/list) in USD. Match the [Belgium capacity SKU](https://cloud.google.com/skus?currency=USD&filter=A703-5CB6-E0BF), namespace, operation classes and worldwide destination group separately. Save `effectiveTime`, `aggregationInfo`, usage units and the ordered `tieredRates`. Convert `units + nanos / 1,000,000,000` exactly. Use `displayQuantity` only for presentation.
3. **Azure.** Query the public [Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices) at [prices.azure.com](https://prices.azure.com/api/retail/prices) with the filter `serviceName eq 'Storage' and armRegionName eq 'westeurope' and priceType eq 'Consumption'`. Follow every `NextPageLink`. Confirm GPv2 block blob product, tier, redundancy and primary billing meters for data stored, writes, reads, lists and other operations. Preserve `meterId`, `skuId`, `unitOfMeasure`, `tierMinimumUnits`, `retailPrice`, currency and `effectiveStartDate`. Verify the bandwidth service and routing choice separately.
4. **Before activation.** Save the source URL or vendor export, fetch time, vendor effective date, region, class, route, unit, currency and terms. Treat missing, duplicated or incompatible rows as unresolved. Keep the last approved record visible with its age. Show the old and proposed prices and their impact on a saved workload. Have a second authorized operator verify tier boundaries and a recent invoice. Approve a dated revision, preserve existing estimates against their original rate IDs, and support reverting by adding another revision.

For the first pilot, record origin requests, bytes served, cache hits, restore traffic and p50/p95 timing on mobile and fixed connections in Accra and Lagos. Reconcile those counts with the provider invoice before setting plan prices. A procurement choice depends on those results and required failure protection.
