# DonLoft v0.3.2 · Review and storage costs

**16 December 2026 · Product and operations decision**

## What I would ship first

**Keep B2 EU Central as the first private-file candidate. Qualify OVHcloud Paris 3-AZ alongside it.** For Matlao, run a separate trial using approved public thumbnails and posters on Paris and R2. DonLoft should be able to place originals, working versions and delivery copies independently. The economic decision changes with the access pattern, commercial agreement and required failure protection.

Keep the administrator's procurement catalog separate from customer plans. A new vendor price should trigger a cost review. It should never change a paid subscription, move a file, alter its public URL or make a private item public.

### When the choice changes

In the launch example, every 30 days the service retains 500 GB of originals, 60 GB of versions and trash, 40 GB of previews and 3 GB of unfinished uploads. It delivers 231 GB privately and 99 GB publicly. A 90% public cache hit rate by bytes leaves 9.9 GB of misses. Add 85.5 GB for processing and copies. **326.4 GB reach the origin.** No transfer waivers are assumed, and the model uses 100,000 origin writes and 800,000 reads.

| Example in the calculator | Stored GB | Origin outbound GB | B2 EU | Paris 3-AZ | R2 Standard |
| --- | ---: | ---: | ---: | ---: | ---: |
| DonLoft launch | 603 | 326.4 | $4.12 | $8.84 | $8.89 |
| Matlao public photos | 200 | 1,480 | $10.12 | $2.93 | $10.23 |
| CETECH catalogue | 2,000 | 3,000 | $13.83 | $29.31 | $34.17 |
| Private files | 10,000 | 3,000 | $69.43 | $146.54 | $158.85 |
| 100 TB restore month | 100,000 | 100,000 | $694.93 | $1,396.05 | $1,499.85 |

These are **illustrative provider subtotals**, in USD before tax, using 720 hours, €1 = $1.14 as an editable assumption, existing R2 PAYG and unused free allowances. No deployment, traffic sample or invoice established these workloads. The restore month includes active storage. The regional appendix separately uses a 730-hour example. The earlier 2 December model bundled delivery, backup and operating costs. Its $79.48 B2 launch total has a wider scope than the $4.12 here. Enter those services explicitly before budgeting.

- **B2.** At [published PAYG rates](https://www.backblaze.com/cloud-storage/pricing), (603 − 10) × $0.00695 = $4.12135 for 30 days. The first 1,809 GB of nonpartner delivery fit the 3× allowance. Ordinary operations in classes A, B and C are free. For Class D, deduct up to 2,500 free events separately each day, then enter the remaining events in millions at $0.40 per million.
- **Paris.** The [Standard Multi Zone list](https://www.ovhcloud.com/fr/public-cloud/prices/) gives 603 ÷ 1.073741824 × 720 × €0.00001917 × 1.14 ≈ $8.84. The first volume band includes outbound traffic and standard requests.
- **Break-even.** Hold storage, other charges and FX fixed. B2's $0.01 excess rate closes that difference around **2,281 GB of nonpartner origin outbound per 30 days**. The calculator recomputes the threshold. This is neither total views nor a migration instruction. At flat launch volume B2's advantage over Paris is only about $170 over 36 periods. A setup charge or extra branded delivery service can consume it.
- **Matlao sensitivity.** 18,000 GB delivered at 92% public byte hits leaves 1,440 GB of misses. Another 40 GB of processing makes 1,480 GB. B2 would cost about $1.32 if a confirmed partner waived every public miss. Without that waiver, it costs $10.12. Above roughly 96% cache hits, B2 catches Paris under these assumptions. A cold cache or invalidation storm matters more than the price of a stored thumbnail.
- **R2 sensitivity.** At 200 GB, 1.6 million writes and 18 million reads, current storage is $2.85 and operations are $7.38. Moving to the announced 2027 PAYG schedule brings the subtotal to $10.90 after rounding. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) rounds each operation class up in million-unit blocks. The Standard monthly allowance is 10 GB, one million writes and ten million reads. Infrequent Access has no free tier, a 30-day floor and a $0.01/GB retrieval fee. Frequent comparison of asset versions can make that class a poor choice.

### Conditions before a provider decision

Review [Backblaze's acceptable use terms](https://www.backblaze.com/company/policy/acceptable-use-policy) and [branded endpoints](https://www.backblaze.com/docs/cloud-storage-present-a-branded-s3-endpoint) with the supplier. Ask for written confirmation covering the exact embedded service, tenancy, branding, endpoints, request classes, export and partner pathways. Confirm equivalent permissions for every candidate. Public list prices establish neither permission to resell nor a negotiated rate. Keep storage keys, bucket names, provider hosts and credentials internal.

Benchmark each path in Accra and Lagos with the same objects and network conditions. Compare median and p95 first image, interrupted mobile upload recovery, cache misses by bytes and requests, private range reads, retries, revocation time, restore integrity and the billed amount. A suggested pilot uses a mobile and a fixed network in each city with at least 100 comparable samples per route, split into warm and cold runs. Record the sample counts. Block expansion on any unauthorized disclosure, resurrected grant or byte mismatch. Investigate unexplained usage-to-invoice variance above 5%. Compare like-for-like failure domains and retain an independently tested recovery copy. Procurement, paid pilots, live traffic and customer pricing changes remain separate decisions.

## Trying the review workflow

1. Open **Private → Coastal campaign.pdf → Compare versions** in the Personal demo. Choose **Use v2** and **Annotate**. Select Pin or Area on the visible PDF page or a supported image. Use the arrow keys and Enter to place a pin or both corners. Enter a comment and post.
2. Go back and target v3. Its comments stay separate. A restore creates another version with its own discussion. Replies, resolution and reopening change the review record without editing file bytes.
3. For a reviewer, enable **Allow comments and annotations** while making a fixed review link. Open it on the same origin in the same browser profile. A reviewer sees only that link's discussion. Owner comments default to **Only me**. Shared replies inherit their thread's audience.
4. Replace, revoke or expire the link. The previous discussion remains available to the owner while the version exists. A replacement receives a fresh discussion. Public pages and ordinary view links receive no private notes. Permanent removal of the file removes local review threads. Standard workspace exports exclude review threads and operator data in this preview.

Comments are keyed by workspace, file and immutable version. Visual anchors also record the page and fractional coordinates relative to the image or rendered PDF page. Other formats accept version-level notes. An animated image has a spatial anchor only. Frame and time-range review require a later media implementation. Names such as Owner and Reviewer denote local roles. No cross-device synchronization or remote identities are present.

## Trying the operator workflow

Open **Operations → Storage costs**. Operator mode can run scenarios, inspect sources, save estimates and export CSV. Administrator mode can also fetch, import, edit and reverse changes. Exit tools to leave the role. This is a local role demonstration. It provides no authentication boundary. Do not enter credentials, private contracts or production data.

1. Pick a workload and change the stored volumes, private traffic, cache misses and origin requests. Select a price bar for the cost breakdown. Estimate separate workloads for each possible placement. If they share an account, apply allowances, tiers and minimums once to the aggregate before allocating costs. Adding two stand-alone estimates can double-count credits or fixed charges.
2. Enter CDN delivery per public GB and fixed operating costs for items such as processing, support and independent copies. Add the bytes read to create those copies. Cache hits affect bytes. Origin request counts are separate inputs because a request hit rate may differ materially. Include applicable object-size minima before entering capacity. Most inputs assume steady-state usage.
3. **Forecast & exit** shows 12 and 36 periods of 30 days, one setup charge and configurable growth at each 12-period boundary. Volume, requests, events and deletion volume grow together. Hit rates, average age, overhead and FX stay fixed. Each period uses its start date for the R2 schedule. Obtain provider-specific proration for a period crossing the transition. This is a forecast of the entered costs, with no prediction of other future prices.
4. The extra source cost for a full export adds one nonpartner read of originals, versions, trash and previews plus the entered read operations. Unfinished uploads are omitted. It uses the remaining allowances of that same billing month. At 100 Mbps of sustained throughput, 600 GB takes about 13.3 hours. Budget destination writes, temporary dual storage, verification, relay, metadata recovery and labor separately. A $0 source increment can still involve significant work.
5. **Save** preserves the workload and current rates in this browser. **History** compares a saved estimate to today's local list and exports the original CSV. Changing tabs or clearing browser storage can lose unsaved inputs. Keep a separate copy for decisions.
6. **Price list** shows 12 plans from 11 providers. Review the source, region, date, unit, allowances and tier boundaries. Administrators can check AWS live, import a checked AWS or Azure proposal or manually edit the supported meters. Only first-tier capacity and representative reads and writes are fetched. Other values require independent review. The public source links and the lookup request require internet access. The rest of the calculator works locally.
7. Record a reason and check date, inspect the proposed impact and click **Apply locally**. Reverse a change through History. Local revisions apply immediately to this workspace's new estimates. The date selector models the published R2 transition. It does not reconstruct a historical vendor catalog. A price verification date is distinct from a vendor's effective date. New tier boundaries, plans and policy changes need an updated model.

### What should connect after approval

AccessLobby should establish the acting identity and context. DonLoft should authorize each request, keep private notes independent of link scopes, check expiry and ownership again on writes, and verify the page against the immutable content. Meter asset reads, generated previews and exports without collecting comment text in pricing logs. Preserve opaque file and version IDs across provider changes.

The operator service should maintain an immutable tariff history with source snapshot, region, meter, currency, effective interval and approver. Use [AWS change notifications](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/notifications-price-list-api.html) and public APIs to stage proposals. Require a second approver before activation. Compare metered cost with the invoice and keep customer plan changes independent. This follows the [AWS calculator](https://docs.aws.amazon.com/pricing-calculator/latest/userguide/what-is-pricing-calculator.html) practice of exposing calculations and retaining scenarios. A supplier notification alone should never reroute production.

## Verification and limits

125 automated checks passed, including tests for thread scopes, old links, restores, permissions, rollover dates, billing units, decimal rounding, policy exceptions, exports and API parsing. TypeScript and the production build passed. The offline asset check verified 102 entries. The dependency audit reported no known vulnerabilities at the time of checking.

Browser checks covered a private area on v2, zoom, reply, resolve, isolation on v3, an opt-in reviewer pin on page two, reopening the owner view, mobile page navigation, the operator role gate, saved costs, an AWS public proposal, a temporary manual price change and its reversal. Reopening the original $4.12 estimate after the forecast update preserved that value and the 36-period estimate showed $148.37. Phone checks used 390 px and 320 px browser frames. These checks do not establish physical-device support, assistive-technology coverage, cross-device collaboration or cloud billing accuracy. The connected NestJS and PostgreSQL work remains pending owner review.
