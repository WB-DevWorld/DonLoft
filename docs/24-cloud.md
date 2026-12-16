# DonLoft v0.3.3 · Four cloud providers and their billing records

**16 December 2026 · Operator research · European origins serving Ghana and Nigeria**

A provider bill usually stops at an account, contract, service instance or bucket. DonLoft needs a second record of the workspace that retained the bytes and the app that generated each operation. Calculate pooled charges once, reconcile the result against the invoice and then allocate costs. If the product cannot identify the beneficiary, show the amount under **Unallocated** until an operator resolves it.

## Four ways to price the same workload

This controlled example uses 1,000 GiB of average storage, 5,000 GiB of public internet transfer from the listed region, one million write-class calls and ten million read-class calls over a full month. In the calculator, equivalent decimal inputs are 1,073.741824 GB stored and 5,368.70912 GB transferred. All applicable allowances are initially available. No caching, negotiated discounts, backups, processing, CDN fees, taxes or other workloads are included. Round money only after summing.

| Service | Storage | Internet | Operations | Total |
| --- | ---: | ---: | ---: | ---: |
| Oracle OCI Standard, Europe | $25.245 | $0 | $3.723 | **$28.97** |
| IONOS Cloud, euro contract | €7.00 | €88.56 | €0 | **€95.56** |
| Alibaba OSS Standard LRS, Frankfurt | $16.915 | $343.00 | $0 | **$359.92** |
| IBM Cloud Object Storage Standard, Germany | $25.30 | $450.00 | $9.40 | **$484.70** |

The euro subtotal translates to $108.94 at the editable planning assumption of $1.14 per euro. Keep native currency and the dated conversion alongside the USD estimate. The order could change with an exhausted free tier, negotiated rates, different failure protection or a different origin. These figures compare supplier charges. Gross profit still requires attributable revenue and other direct costs.

**A concrete allocation error.** Suppose two equally active workspaces each use half of that IONOS contract. Charging each an independent 2,048 GiB allowance would produce €27.12 of total outbound charges. The actual pooled traffic incurs €88.56. This error would inflate reported gross profit by €61.44. With an allocation proportional to measured outbound bytes, each workspace instead receives €44.28 in outbound cost. Keep the contract's first free tier separate from per-customer entitlements.

## Oracle Cloud Infrastructure

- The [published Standard comparison](https://www.oracle.com/europe/cloud/storage/archive-storage/faq/) and [global list](https://www.oracle.com/europe/a/ocom/docs/corporate/pricing/oracle-paas-and-iaas-global-price-list.pdf) identify Standard storage as B91628, API requests as B91627 and outbound from Europe, the UK and North America as B88327. The first 10 GiB of storage are free, followed by $0.0255/GiB-month. Combine chargeable reads and writes before applying the 50,000-call allowance. Price each subsequent 10,000 requests at $0.0034. Include copy, list, delete and metadata operations when mapping API calls.
- [Oracle's networking page](https://www.oracle.com/cloud/networking/) describes the first 10 TB of outbound transfer as a global monthly allowance. Apply $0.0085 per excess unit for this origin. Verify the billed bandwidth denominator and any plan-specific sharing before relying on a forecast close to that threshold. The 5,000 GiB example fits either interpretation of 10 TB.
- [Oracle's price API](https://docs.oracle.com/en-us/iaas/Content/Billing/Tasks/signingup_topic-Estimating_Costs.htm) supports filtering by product number and currency. The [USD storage response](https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?partNumber=B91628&currencyCode=USD) showed the zero and $0.0255 tiers. Validate the product number, metric, currency, plan and boundaries before accepting a future catalog refresh. A failed lookup should preserve the last reviewed price.
- [OCI Cost Reports](https://docs.oracle.com/en-us/iaas/Content/Billing/Concepts/costusagereportsoverview.htm) supply daily CSV files in Oracle and FOCUS formats. A resource-hour record can carry bucket metadata, charges and tags. Choose one representation per period to prevent duplicate imports. Preserve correction rows and the source reference they adjust. This is a useful first candidate for testing reconciliation with resource-level usage.

## IBM Cloud Object Storage

- Read **Region – eu-de**, Standard column, in the [IBM order table](https://orders.cloud.ibm.com/Store/orderService/objectStorage). The rates are $0.0253 per storage unit, $0.09 per outbound unit, $0.0052 per thousand Class A calls and $0.0042 per ten thousand Class B calls. The EU cross-region and AP cross-region rows cover other products. The [IBM service description, section 4.1](https://assets.applytosupply.digitalmarketplace.service.gov.uk/g-cloud-14/documents/92284/973419833884225-service-definition-document-2024-04-30-1544.pdf#page=2) defines binary GiB and rounds stored capacity up. Check the current transaction document for the actual account and volume terms.
- [IBM billing rules](https://cloud.ibm.com/docs/cloud-object-storage?topic=cloud-object-storage-billing) aggregate buckets by class within a service instance. Listing objects counts as Class A even when implemented through an HTTP GET. Object retrieval and metadata requests typically fall into Class B. Treat Aspera, backup and restoration as separate cost lines. The [One-Rate plan](https://cloud.ibm.com/docs/cloud-object-storage?topic=cloud-object-storage-onerate) needs its own capacity-linked thresholds and commercial quote.
- The [Usage Reports API and CSV export](https://cloud.ibm.com/docs/account?topic=account-viewingusage) support account or instance analysis, with tags in the instance CSV. Obtain only the necessary billing records. Reconcile the instance total first. Distribute capacity using byte-hours and public transfer using measured bytes per workspace. Where an instance spans multiple workspaces, an instance tag alone cannot establish the user who generated a download.

## Alibaba Cloud Object Storage Service

- Select Germany (Frankfurt) independently in the storage, internet traffic and API sections of the [OSS tariff](https://www.alibabacloud.com/en/product/oss/pricing?_p_lc=1). Standard LRS storage uses binary GiB at $0.017 per GiB-month beyond the first five. Internet egress is $0.070/GiB after 100 GiB. The listed request bands include 100 million writes and 500 million reads. Above those, the prices are $0.014 and $0.0014 per 10,000 respectively. Confirm entitlement and pooling against the actual account. The example adds no temporary trial credits.
- The [storage billing guide](https://www.alibabacloud.com/help/en/oss/storage-fees) explains the hourly calculation. Standard LRS has a different failure domain from zone-redundant storage. Obtain a separate ZRS estimate if required. Distinguish direct internet transfers, CDN backhaul, acceleration and cross-region replication. Include API calls generated by tools and background work.
- [Split Bill exports](https://www.alibabacloud.com/help/en/resource-management/tag/use-cases/view-and-export-the-split-bills-of-shared-services) expose OSS costs by bucket, billable item, cost center and tag. A useful reconciliation test is to sum that breakdown to the provider control total, preserving differences for investigation. Counting the split and the consolidated total as two expense sources doubles the charge.

## IONOS Cloud

- The [euro contract list](https://docs.ionos.com/support/general-information/price-list/ionos-cloud-eur-en) sets the storage charge at €0.007/GiB per 30 days with hourly granularity. Listed read, write, GET, PUT, COPY, POST, LIST and DELETE charges are zero. Public internet transfer uses a shared contract allowance of 2 TiB. Marginal prices are €0.030/GiB for the next 8 TiB, €0.025 for the next 40 TiB, €0.020 for the next 100 TiB and €0.015 thereafter.
- Check other public cloud workloads on the contract. Traffic from user-owned buckets and contract-owned buckets can have different eligibility for local or national exceptions. Ordinary internet delivery to Accra or Lagos is modeled as public outbound. The [US contracting entity's price list](https://docs.ionos.com/cloud/support/general-information/price-list/ionos-cloud-inc) has its own rates. Applying an FX conversion to the euro list does not reproduce a US contract.
- [Cost & Usage](https://docs.ionos.com/cloud/set-up-ionos-cloud/management/usage/cost-and-usage) displays list-price estimates, excludes discounts and VAT, and can lag consumption by a day. Reconcile with the [Billing API](https://docs.ionos.com/cloud/api-reference/observability/billing-api) for resource usage and invoices. Capture each period during the available history window.

## Release boundary

These are pricing sources and proposed account integration paths. No provider invoices, customer balances, credentials or private contractual discounts were used. Treat every example as an estimate. Before procurement, verify service eligibility for the actual legal entity, embedded storage rights, data location, availability, local payment and tax terms, recovery from an independent copy and measured transfer performance in both cities.
