# DonLoft v0.3.3 · How to measure storage profitability

**Research checked 16 December 2026 · Operator and finance reference**

I would put **gross profit in USD alongside gross margin and the largest cost driver**. A small loss on a free account and an expensive delivery problem affecting thousands of paid accounts can both appear red. The dollar amount tells an operator where to investigate first. A drill-down should explain what changed and which team can address it.

This study combines customer-facing documentation, vendor descriptions of financial operations tools and audited company-level disclosures. Those sources establish different things. None reveals a competitor’s customer-level margins, internal reporting interface, supplier discounts or detailed allocation rules. The recommendations below specify how DonLoft should handle those decisions. Some require a future metering and accounting service.

## What file platforms let administrators see

| Evidence from the product | Decision for DonLoft |
| --- | --- |
| [Dropbox admin reports](https://help.dropbox.com/account-access/admin-console-reports) separate a team overview from member and folder exports. [Folder reporting](https://help.dropbox.com/storage-space/team-storage-report) distinguishes personal, shared and app content. | Start with customers, then reveal their workspaces and source apps. Keep a stable ID for each space. A file a person can access may belong to another payer. |
| [Google Workspace storage](https://knowledge.workspace.google.com/admin/storage/review-storage-use-across-your-organization) shows a pooled entitlement, high-usage people and shared drives. Changes may take 24 hours to appear. Storage administrators see usage summaries without file contents. | Display the measurement cutoff and show pending data. Rank high-cost workspaces without exposing filenames, comments or private media. A plan quota measures entitlement. Use measured quantities for cost. |
| [Microsoft OneDrive usage](https://learn.microsoft.com/en-us/microsoft-365/admin/activity-reports/onedrive-for-business-usage-ww?view=o365-worldwide) combines trends with per-account storage, file and activity measures. Reports hide identifiable details by default and allow CSV export. | Provide an export with the selected period, filters, currency and basis. Prefer pseudonymous IDs. Restrict account matching and export rights separately. |
| [Box organization usage](https://support.box.com/hc/en-us/articles/27086283451411-Viewing-Organization-Storage-and-Bandwidth-Usage) separates storage from upload and download activity. Its [user report](https://support.box.com/hc/en-us/articles/24828115644819-Bandwidth-Usage-by-User-Report) covers managed, external and anonymous users. Its [file report](https://support.box.com/hc/en-us/articles/24860766394771-Bandwidth-Usage-by-Files-and-Folders-Report) highlights the top 1,000 bandwidth consumers. | Distinguish the person viewing a file, the owning workspace and the app initiating delivery. Use a ranked list to diagnose spikes. Reconcile the entire ledger, including the long tail outside the displayed rows. |
| [pCloud](https://help.pcloud.com/article/shared-link-traffic) meters download and streaming traffic against a monthly allowance separate from retained capacity. [Dropbox](https://help.dropbox.com/share/banned-links) applies daily sharing limits. | Compare a monthly margin estimate with a shorter traffic alert. A viral public link can exhaust an allowance quickly even when the workspace stores only a few megabytes. A forecast warning alone should never interrupt access. |

## What media platforms meter

[Cloudinary’s usage guidance](https://cloudinary.com/documentation/developer_onboarding_faq_track_credits) separates retained assets, delivery bytes and transformation work. A previously generated derivative can be delivered repeatedly without incurring a new transformation each time. Backed-up revisions and stored derivatives may increase capacity charges. [Usage reports](https://cloudinary.com/documentation/programmable_media_asset_usage_data) allow comparisons across product environments, asset types and periods.

For **CETECH**, count retained product originals and generated sizes separately. A product shown on three storefronts can reuse one stored rendition. Attribute each delivery to its requesting channel and charge for each actual transformation. Monitor the number of new image sizes per active product. An unexpected increase can identify unnecessary variants.

For **Matlao**, compare origin bytes with public edge delivery and video play time. [Cloudflare Stream](https://developers.cloudflare.com/stream/pricing/) sells storage capacity in minutes and bills delivered minutes separately. It counts some buffered media and rounds web playback to segments. At the published $1 per 1,000 delivered minutes, 100,000 billable minutes add $100 before video storage. That example applies to Stream only. Its delivery unit cannot be inferred from the R2 object-storage price. Count an additional CDN or video charge only when the supplier bills it separately.

For **MindMesh**, identify who funds each generated output. Retain the file's storage, version, retrieval and delivery costs even when the customer supplies an AI key. Include model inference in a separate analysis when DonLoft funds it. Avoid counting all MindMesh credit sales as DonLoft revenue. Compare cost per retained output with cost per delivered GB. [CloudZero’s AI customer analysis](https://www.cloudzero.com/blog/ai-cost-per-customer/) explains why uneven consumption can make average customer cost misleading.

## What public financial disclosures establish

| Company and period | Disclosed results | Why the cost boundary matters |
| --- | --- | --- |
| [Dropbox, fiscal year ending 31 December 2025, Form 10-K, Item 7](https://www.sec.gov/Archives/edgar/data/1467623/000146762326000008/dbx-20251231.htm) | 80% company gross margin reported to the nearest whole percentage point. Cost of revenue was $500.8 million. | Includes infrastructure serving free and paid users, bandwidth, support, card processing and allocated overhead. Free accounts still consume real capacity. |
| [Box, fiscal year ending 31 January 2026, Form 10-K, Item 7](https://www.sec.gov/Archives/edgar/data/1372612/000119312526098466/box-20260131.htm) | 79.2% company gross margin and 7.1% operating margin. | Its cost base includes hosting, operations, support, equipment depreciation and technology amortization. Gross margin alone cannot establish operating profitability. |

These company-wide figures have different periods and business mixes. **Do not set a DonLoft target of 80% from this comparison.** First define the included costs. Name a calculation based only on storage and delivery an estimated storage margin. For a broader service margin, include the attributable costs of backup, processing, support and other service inputs under a documented policy. State exclusions. Keep general operating expenses and net profit separate.

## How financial operations tools assign costs

- [CloudZero](https://www.cloudzero.com/solutions/cost-per-customer/) describes combining usage telemetry with supplier charges to evaluate customer profitability. Its [unit economics documentation](https://docs.cloudzero.com/docs/unit-economics) supports multiple dimensions, and its [dashboard tutorial](https://docs.cloudzero.com/docs/tutorial-calculate-unit-cost-metrics) connects spend to a unit count. Use one underlying set of service records for customer, workspace and app totals. Compare a unit cost with its volume and period.
- [Finout](https://docs.finout.io/user-guide/inform/shared-cost-reallocation/how-to-use-shared-cost-reallocation) supports weighting shared charges by measured activity such as transmitted bytes. [FinOps Foundation allocation guidance](https://www.finops.org/framework/capabilities/allocation/) recommends a documented assignment policy. Allocate capacity by billable byte-hours, transfer by eligible bytes, request fees by operation class and processing by measured work. Choose a separate documented basis for fixed fees. Display the unmatched remainder if no driver exists.
- The [FOCUS cost comparison specification](https://focus.finops.org/docs/specification/v1-4/features/cost-comparison/) distinguishes list, contracted, billed and effective costs. Use list prices for what-if scenarios, invoices for settlement checks and effective period cost for margin when available. Never add billed and effective amounts for the same resource together. Keep a label for the selected basis and the date of the tariff or invoice.
- [FinOps unit economics guidance](https://www.finops.org/framework/capabilities/unit-economics/) describes moving from direct variable costs to governed broader cost measures. An operator should be able to see how much of a margin change came from prices, volume, resource mix or a revised allocation policy.

## An allocation test for DonLoft

A fictional customer pays $100 for a period. Its team uses two workspaces and three peer apps. Assume a documented split of that external revenue, $51 of direct cost and an $18 shared delivery fee. The delivery split follows measured ratios of 4 to 1 to 1. This is a worked test independent of the dashboard examples.

| Workspace | App | External revenue share | Direct cost | Shared delivery | Gross profit | Margin |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Media | Matlao | $40 | $38 | $12 | −$10 | −25.0% |
| Commerce | CETECH | $60 | $10 | $3 | $47 | 78.3% |
| Media | MindMesh | $0 | $3 | $3 | −$6 | Undefined |
| **Customer total** | **All apps** | **$100** | **$51** | **$18** | **$31** | **31.0%** |

**Media loses $16.** Commerce earns $47. The customer therefore contributes $31. Reopening the app view should still show $31 in total. Dividing the aggregate profit by aggregate revenue gives the correct 31%. Averaging the row percentages would misstate it. A zero-revenue service has a measurable dollar cost and an undefined percentage. A missing revenue record should be marked unknown until reconciled.

At unchanged volume, moving Matlao to a hypothetical 40% margin would require $50 ÷ (1 − 0.40) = $83.333… recurring revenue before rounding. A price rounded upward to cents would be $83.34 to meet the threshold. Alternatively, $40 revenue permits $24 of cost at that target. First inspect delivery eligibility and the cost split. A proposed target does not authorize repricing.

## Controls for a connected release

1. **Establish the payer.** Store the paying entity, workspace, source app, service period and a unique event or invoice-line ID. Include an explicit unattributed category. The same object can serve several applications. Charge for a physical copy once, record separately billed replicas and retain the use that generated each transfer.
2. **Count revenue once.** Use the service revenue earned in the period, net of applicable discounts and refund adjustments. [IFRS 15](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-15-revenue-from-contracts-with-customers/) describes identifying obligations and allocating the transaction price. [Stripe's subscription examples](https://docs.stripe.com/revenue-recognition/methodology/subscriptions-and-invoicing) illustrate deferral across periods, and its [refund examples](https://docs.stripe.com/revenue-recognition/methodology/refunds-and-disputes) show adjustments. Have finance approve the allocation of bundled services. Show internal app recoveries separately and eliminate them from consolidated external revenue.
3. **Reconcile the full pool first.** Price the relevant billing account and meter at the provider’s actual aggregation scope. Share eligible allowances, minimums and graduated tiers once. A filter should select already allocated rows. Repricing a single filtered workspace can grant a second free tier. Preserve raw units and rates, then reconcile displayed cents to the original total.
4. **Act on the evidence.** Investigate missing mappings and late invoices before opening a pricing decision. Test cache improvements, fewer transformations, retention changes and supplier alternatives on the same workload. Keep real routing, content deletion and customer prices behind separate review.
