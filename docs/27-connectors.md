# Measuring stored data with a local operator profile

**DonLoft v0.3.3 · 16 December 2026 · 20 providers, 21 plans**

The source kit includes a read-only inventory command. It asks an existing local [rclone](https://rclone.org/downloads/) profile for the visible object count and total bytes of one approved bucket, container or directory prefix. It emits one aggregate JSON record. The two Cloudflare R2 plans share the same provider. Use a separate, homogeneous prefix for each class.

## Run the measurement

Use Node.js 22 or later and a trusted rclone installation on an operator workstation. The command uses only built-in Node modules. Configure a named profile in the local rclone configuration file. Verify the account, region, service, storage class and endpoint against the selected plan. Use only the list and metadata permissions needed for the selected scope. Some services bill these requests. Confirm the scope before running a large scan.

1. Select one approved, non-overlapping scope. For example, a Matlao photo prefix should exclude the originals charged to a different workspace. A bucket-level scan and a contained prefix scan overlap. Do not add them together.
2. Replace the sample plan, profile and path below. Choose a fresh local output filename. A shell redirect can truncate an existing file even if the scan fails. The profile name and path may remain in shell history or appear in the local process list. Never include credentials or signed URLs.
3. Run one command for each distinct plan and scope. Check that it exits successfully, then import its aggregate JSON in DonLoft. A failed command writes a diagnostic to standard error. Discard any empty file created by redirection.
4. Compare the totals against the provider console for the same scope and time. Associate the measurement with the correct customer, workspace, peer application and accounting period. The operator supplies these mappings because the output deliberately omits remote identifiers.

```sh
node scripts/measure-storage.mjs --plan b2 --remote vault:approved-bucket/matlao/photos > mat-intake.json
```

For Windows PowerShell versions that redirect native output as UTF-16, save the JSON as UTF-8 before import. This synthetic example shows the five exported fields.

```json
{"schema":"donloft.inventory.1","plan":"b2","bytes":3000000,"objects":5,"measuredAt":"2026-12-16T17:09:15.000Z"}
```

Use a profile name of 2–63 ASCII characters beginning with a letter. The remaining characters can be letters, digits, underscores and hyphens. A bucket or container must begin with a letter or digit. Path components allow letters, digits, underscores, hyphens and dots up to 255 characters each. A full target can be up to 1,024 characters long. Omit trailing slashes. Avoid a prefix whose name also identifies a single object. Inline profiles, account roots, spaces, wildcards, drive letters, parent traversal and additional flags are rejected. Provider naming rules still apply.

## Provider setup map

The [rclone S3 catalog](https://rclone.org/s3/) documents the named S3 provider profiles in this table. Use a current version with the applicable preset. The **plan ID** is a DonLoft label supplied by the operator. The command checks the profile's broad backend type. For profiles sharing the S3 backend, this check alone cannot establish provider identity, service region, rate entitlement or class. Always compare those against the original account settings.

| Provider | Plan ID | Existing rclone profile and check |
| --- | --- | --- |
| Backblaze B2 | `b2` | Prefer the [B2 backend](https://rclone.org/b2/) or an approved S3-compatible profile. Check that hidden versions are accounted for separately. |
| OVHcloud | `ovh` | S3 with the OVHcloud preset. Select Paris 3-AZ for the matching Paris tariff. |
| Cloudflare R2 | `r2`, `ia` | S3 with the Cloudflare preset and correct account endpoint. Distinguish Standard and Infrequent Access with the storage class inventory. |
| IDrive e2 | `e2` | S3 with the IDrive preset. Verify the regional endpoint assigned to this bucket. |
| Hetzner | `hetzner` | S3 with the Hetzner preset. Use the bucket's data center. Measure object-size floors separately. |
| Wasabi | `wasabi` | S3 with the Wasabi preset. Check the regional endpoint and add early deletion charges separately. |
| DigitalOcean Spaces | `spaces` | S3 with the DigitalOcean preset. Use the Spaces origin endpoint. A delivery hostname cannot supply the inventory. |
| Scaleway | `scaleway` | S3 with the Scaleway preset. Verify project, location and storage class. |
| Amazon S3 | `aws` | S3 with the AWS preset. Verify role, account, bucket region and class. |
| Microsoft Azure Blob Storage | `azure` | [Azure Blob backend](https://rclone.org/azureblob/). The first path component is a container. Verify access tier and replication setting. |
| Google Cloud Storage | `gcs` | [Google Cloud Storage backend](https://rclone.org/googlecloudstorage/). Verify the billing project and regional class. Google Drive is a different service. |
| Oracle Cloud Infrastructure | `oci` | [Oracle Object Storage backend](https://rclone.org/oracleobjectstorage/) or its [S3 compatibility interface](https://docs.oracle.com/en-us/iaas/Content/Object/Tasks/s3compatibleapi.htm). Confirm namespace and region. |
| IBM Cloud Object Storage | `ibm` | S3 with the IBMCOS preset. Check regional endpoint and resilience class. |
| Alibaba Cloud OSS | `alibaba` | S3 with the Alibaba preset. Confirm the OSS endpoint and storage class. |
| Akamai Cloud Object Storage | `akamai` | S3 with the Linode preset and correct cluster endpoint. Akamai NetStorage uses a separate backend. |
| Vultr | `vultr` | [Vultr's rclone instructions](https://docs.vultr.com/how-to-set-up-automatic-backups-with-rclone-and-vultr-object-storage) specify S3 Other. Use the local profile for the relevant cluster. |
| IONOS | `ionos` | S3 with the IONOS preset. Check the actual bucket endpoint and contract region. |
| Storj | `storj` | [Storj native backend](https://rclone.org/storj/) or its S3 gateway. Choose one route to avoid counting the same objects twice. |
| Tigris | `tigris` | [Tigris documents rclone compatibility](https://www.tigrisdata.com/features/). Configure the S3 endpoint for the intended bucket. Confirm class and location policy separately. |
| bunny.net Storage | `bunny` | [Bunny S3](https://bunny.net/docs/storage/s3) documents S3 Other in public preview. The storage zone must already support S3. Existing HTTP-only zones require a different inventory path. No zone migration is performed. |

## What the measurement means

A snapshot counts current visible objects and logical bytes during one listing. A changing bucket can produce a different result between the start and finish of the listing. `measuredAt` records completion in UTC. A converted decimal GB is bytes divided by 1,000,000,000. A GiB is bytes divided by 1,073,741,824.

- For monthly planning, use provider-reported byte-hours or a representative time series with the tariff's aggregation rule. A single snapshot can be a useful estimate for stable data. A monthly invoice may include previous versions, trash, unfinished uploads, per-object minima, replication or retention obligations. Profile settings can also affect version visibility.
- Reconcile traffic, requests, retrieval, CDN, effective discounts and minimum commitments against separate usage and billing records. A count of visible files cannot establish those amounts. Record revenue from verified customer purchases or label it as a scenario. Scanning never creates revenue.
- For shared media, assign each physical storage charge once. Allocate separate serving and processing costs by the application responsible for actual usage. Reconcile aggregate cost to each provider bill before relying on a reported margin.

## Safety and verification

The utility inspects the configured backend through [listremotes](https://rclone.org/commands/rclone_listremotes/) and calls [size](https://rclone.org/commands/rclone_size/) recursively with JSON and [dry-run](https://rclone.org/flags/) enabled. Neither command requests copying, syncing, publishing, new buckets, permissions changes or deletion. Profile names, bucket names, endpoints, object paths, provider diagnostics and credentials are excluded from the JSON. Treat the totals themselves as commercially sensitive. Authentication tools may refresh their local credential caches.

Only `RCLONE_CONFIG` and `RCLONE_CONFIG_PASS` survive from the rclone-specific environment. Define the named remote in a trusted configuration file. The provider SDK may still use its own configured identity mechanism. The utility does not open a prompt. Each child command has a 15-minute limit. Timeouts, nonzero exits, ambiguous profiles, incomplete or unsafe numeric totals, and objects with unknown sizes stop the import. If a large listing times out, measure smaller disjoint prefixes or use the provider's inventory export.

Six offline tests exercise all plan mappings, path validation, secret omission, profile isolation, failure handling and exact output fields. A separate loopback test ran the command through the installed rclone binary against a synthetic S3 endpoint. It observed one metadata HEAD request and one list GET, returned 2 objects and 6 bytes, and exposed no profile or filenames in the record. Live tenancy, permissions, billing and performance have not been verified for any of the 20 providers.

```sh
node --import tsx --test tests/measure-storage.test.ts
```
