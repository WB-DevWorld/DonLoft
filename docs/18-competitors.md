# DonLoft v0.3.2 · Review and storage cost decisions

**16 December 2026 · Product decision memo**

Keep feedback attached to the exact revision a reviewer inspected. Apply the same principle to cost estimates by preserving the rate schedule and workload behind each total. That gives a Matlao editor a defensible publication decision and a DonLoft operator a reproducible estimate.

The linked first-party pages were checked on 16 December 2026. The decisions and examples below are proposals for DonLoft. This research involved no paid account tests, access to competitors’ private supplier agreements or live provider connections.

## How reviewers know what needs changing

| Documented behavior | Recommended DonLoft behavior |
| --- | --- |
| [Frame.io comparison](https://help.frame.io/en/articles/9952618-comparison-viewer) lets a reviewer select either asset header to direct feedback. Controls can link the views. | Show the target revision in the composer. Swapping panes or switching to a stacked phone layout must preserve that target. Keep the action target for Share or Publish explicit. |
| [Box annotations](https://support.box.com/hc/en-us/articles/360048016153-Annotating-Documents) support region comments, navigation to the marked area and version numbers on older feedback. | A mark and its accessible text thread should select each other. Save page and coordinates relative to the rendered page or image. Recalculate the display after zoom, pan or resize. Provide a keyboard path to comment without drawing. |
| [Dropbox Replay](https://help.dropbox.com/view-edit/dropbox-replay-feedback) supports drawings, page or time anchors, replies, resolved comments and filtering by version. | Default to the selected revision. Make older unresolved work discoverable. Let an owner reopen a thread. Add media time ranges only when the player can seek accurately to the referenced revision. |
| [Google Drive](https://support.google.com/drive/answer/2409045?hl=en) may discard an unpinned older binary revision after 30 days or 100 newer versions. | Explain retention before deleting reviewed content. If the revision expires, remove its preview and follow the workspace’s comment retention policy. Never relocate a mark to newer bytes. |

**Release check.** Mark page 2 of Coastal campaign v2. Swap the panes, zoom and reopen the file. The marker still belongs to v2, page 2. Restoring v2 as v4 creates a separate review history even if the bytes match. Publishing v3 must reveal no private notes, markers, counts or author names. A resolved thread records progress. Publication still requires its own decision.

## Customer price and operator cost answer different questions

These public USD displays are benchmarks for packaging. Regional checkout, tax, promotions, currency and renewal conditions can change the amount payable in Ghana or Nigeria. No row establishes a supplier rate or a competitor’s margin.

| Public plan | Price and allowance shown | Decision for DonLoft |
| --- | --- | --- |
| [Dropbox Plus](https://www.dropbox.com/individual/) | $9.99/month displayed for one person with 2 TB. Check the selected billing cycle at checkout. | Show the amount due today alongside the monthly equivalent. |
| [Microsoft 365 Personal](https://www.microsoft.com/en-us/microsoft-365/onedrive/onedrive-plans-and-pricing) | $99.99/year regular US price, 1 TB with productivity apps. | Separate introductory discounts from renewal. |
| [Google Workspace Business Standard](https://workspace.google.com/pricing/) | $14/user/month regular annual commitment, 2 TB per user pooled across the organization. | Explain pooled entitlement and actual usage separately. |
| [Box Business Starter](https://www.box.com/pricing) | $5/user/month on annual billing, minimum three users, 100 GB plan storage. | Show the $15 monthly equivalent minimum for a three-seat purchase. |

[Dropbox team reports](https://help.dropbox.com/account-access/admin-console-reports) expose folder usage through CSV. [SharePoint](https://learn.microsoft.com/en-us/sharepoint/manage-site-collection-storage-limits) supports pooled capacity, individual site limits and warnings. Give workspace administrators understandable quota, scope and freshness information. Reserve provider terms and price editing for DonLoft operators. A sample role switch is only a demonstration. Production permissions must be checked by the service on every read, edit and export.

## What the operator should be able to explain

1. **Which bytes and requests cost money?** [S3 Storage Lens](https://docs.aws.amazon.com/AmazonS3/latest/userguide/storage_lens_understanding_metrics_export_schema.html) distinguishes current versions, old versions and unfinished multipart uploads. In DonLoft, also count retained previews, copies and processing outputs once. Compare private review, frequent revision and public delivery at equal capacity. Price origin traffic separately from viewer delivery.
2. **Which price applies?** [Google Cloud Billing](https://docs.cloud.google.com/billing/docs/reports?hl=en) compares list and negotiated prices by SKU. [FOCUS](https://focus.finops.org/docs/specification/v1-4/features/cost-comparison/) distinguishes list, contracted, billed and effective cost. Label each estimate’s basis. Compare actual invoices separately and explain any missing costs before evaluating margin.
3. **What changed?** [AWS](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/notifications-price-list-api.html) publishes price file change notifications. [Azure retail prices](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices) include region, meter, unit, tier and effective date. [Google’s preview Pricing API](https://docs.cloud.google.com/billing/docs/how-to/get-pricing-information-api) distinguishes public and account-specific access. Start with sourced manual updates. Future server imports should create reviewable drafts, retain the last verified rates on failure and flag stale or incomplete rows.
4. **What will a change cost us?** Show old and proposed totals against the same workload. Record source, date checked, effective window, currency, account eligibility, editor and reason. Require independent approval before live activation. Restore by creating a new revision. [AWS Pricing Calculator](https://docs.aws.amazon.com/pricing-calculator/latest/userguide/export-estimate.html) exports the parameters behind an estimate. Include the rate revision with DonLoft exports.
5. **Is this a forecast, a limit or a bill?** [Backblaze B2](https://www.backblaze.com/docs/en/cloud-storage-create-and-manage-caps-and-alerts) offers daily caps and alerts. [Cloudflare threshold billing](https://developers.cloudflare.com/billing/threshold-billing/) can trigger a mid-cycle charge. [AWS cost anomaly analysis](https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html) breaks spend changes down by service, account, region and usage type. Give each a distinct label. A calculator budget warning should never interrupt file access.

## A price update worth testing

[Cloudflare R2 Standard](https://developers.cloudflare.com/r2/pricing/) illustrates why reading the first price table can misprice a workload. Its announced $0.0185/GB-month applies to new or restarted pay-as-you-go subscriptions from 1 January 2027. Earlier subscriptions keep $0.015 until the change on 15 March 2027. Contract pricing continues to renewal.

For **10,000 billable GB-month** after allowances over a full month, the storage line moves from **$150 to $185**, a $35 increase. This isolates the rate change. Operations, delivery services and tax are outside this example. A January comparison must distinguish new and existing accounts. For a billing period crossing the March transition, verify proration with the provider before treating the total as exact. An archived December estimate must remain $150.

**Decision for the [Matlao pilot](13-matlao-pilot.md).** Reprice eligible public posters and images under both schedules. Record real cache misses, failed requests, time to first image in Accra and Lagos, and withdrawal delay. Keep private originals outside the delivery experiment. A cheaper estimate alone cannot establish safe placement.
