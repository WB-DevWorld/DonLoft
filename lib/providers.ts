import type { Plan } from './prices'

// Documentation links only. Keep account endpoints, identifiers and secrets out of the UI.
export type Profile = {
  vendor: string
  protocol: string
  setup: string
  usage: string
  check: string
  fit: string
}

export const profiles: Record<Plan, Profile> = {
  b2: {
    vendor: 'Backblaze',
    protocol: 'S3 compatible',
    setup: 'https://www.backblaze.com/docs/cloud-storage-call-the-s3-compatible-api',
    usage: 'https://www.backblaze.com/docs/usage-reports-for-organizations',
    check: 'Confirm branded use and partner transfer rules before counting any waived traffic.',
    fit: 'Private masters and retained revisions',
  },
  ovh: {
    vendor: 'OVHcloud',
    protocol: 'S3 compatible',
    setup: 'https://docs.ovhcloud.com/en/guides/storage-and-backup/object-storage/s3-location',
    usage: 'https://docs.ovhcloud.com/en/guides/public-cloud/cross-functional/analyze-billing',
    check:
      'Select Paris eu-west-par and verify 3-AZ Standard. A project forecast can differ from the final bill.',
    fit: 'Multi-zone originals and high outbound traffic',
  },
  r2: {
    vendor: 'Cloudflare',
    protocol: 'S3 compatible',
    setup: 'https://developers.cloudflare.com/r2/get-started/s3/',
    usage: 'https://developers.cloudflare.com/r2/platform/metrics-analytics/',
    check:
      'Apply the shared Standard allowance once. Verify the PAYG start date for the 2027 price change.',
    fit: 'Matlao public previews and posters',
  },
  ia: {
    vendor: 'Cloudflare',
    protocol: 'S3 compatible',
    setup: 'https://developers.cloudflare.com/r2/get-started/s3/',
    usage: 'https://developers.cloudflare.com/r2/platform/metrics-analytics/',
    check:
      'Keep Standard and IA meters separate. Include retrieval and early-deletion costs before choosing IA.',
    fit: 'Seldom-read immutable exports',
  },
  e2: {
    vendor: 'IDrive',
    protocol: 'S3 compatible',
    setup: 'https://developers.idrive.com/s3-storage-e2/e2-endpoint-urls',
    usage: 'https://www.idrive.com/s3-storage-e2/faq',
    check:
      'Confirm third-party distribution rights and reconcile the account minimum once across buckets.',
    fit: 'Private copies with predictable capacity',
  },
  hetzner: {
    vendor: 'Hetzner',
    protocol: 'S3 compatible',
    setup: 'https://docs.hetzner.com/storage/object-storage/getting-started/creating-a-bucket/',
    usage: 'https://docs.hetzner.com/storage/object-storage/overview/',
    check:
      'Pool hourly allowances across buckets. Check small-object minimums before using raw file sizes.',
    fit: 'EU backup or regenerable previews',
  },
  wasabi: {
    vendor: 'Wasabi',
    protocol: 'S3 compatible',
    setup: 'https://docs.wasabi.com/docs/service-url-endpoints',
    usage: 'https://docs.wasabi.com/docs/generating-a-bucket-utilization-report',
    check:
      'Include timed deletion and check transfer policy. Frequent revision churn can change the result.',
    fit: 'Long-lived backup copies',
  },
  spaces: {
    vendor: 'DigitalOcean',
    protocol: 'S3 compatible',
    setup: 'https://docs.digitalocean.com/products/spaces/how-to/manage-access/',
    usage: 'https://docs.digitalocean.com/products/spaces/details/pricing/',
    check:
      'Pool the subscription across buckets and account for CDN origin transfers as well as viewer delivery.',
    fit: 'Small app teams with bundled storage',
  },
  scaleway: {
    vendor: 'Scaleway',
    protocol: 'S3 compatible',
    setup: 'https://www.scaleway.com/en/docs/object-storage/concepts/',
    usage: 'https://www.scaleway.com/en/docs/billing/api-cli/retrieve-monthly-consumption/',
    check:
      'Check the Paris region and shared outbound allowance. Confirm the exchange rate for euro usage.',
    fit: 'EU regional projects and previews',
  },
  aws: {
    vendor: 'Amazon Web Services',
    protocol: 'Amazon S3',
    setup: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/configure-inventory.html',
    usage: 'https://docs.aws.amazon.com/cur/latest/userguide/cur-create.html',
    check:
      'Include resource IDs where available. Account for data transfer and encryption outside the S3 storage line.',
    fit: 'Integration baseline and customer exports',
  },
  azure: {
    vendor: 'Microsoft',
    protocol: 'Azure Blob',
    setup: 'https://learn.microsoft.com/en-us/azure/storage/blobs/blob-inventory',
    usage: 'https://learn.microsoft.com/en-gb/azure/storage/common/storage-plan-manage-costs',
    check:
      'Match access tier and redundancy. Check snapshot charges and verify high-volume bandwidth breaks.',
    fit: 'Customers using Azure workspaces',
  },
  gcs: {
    vendor: 'Google Cloud',
    protocol: 'Cloud Storage',
    setup: 'https://docs.cloud.google.com/storage/docs/insights/inventory-reports',
    usage: 'https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-setup?hl=en',
    check:
      'Confirm the Belgium capacity SKU and billing export scope. Add any BigQuery costs separately.',
    fit: 'Media processing close to existing Google services',
  },
  oci: {
    vendor: 'Oracle',
    protocol: 'OCI Object Storage / S3',
    setup:
      'https://docs.oracle.com/en-us/iaas/Content/Object/Tasks/s3compatibleapi_topic-Amazon_S3_Compatibility_API_Support.htm',
    usage:
      'https://docs.oracle.com/en-us/iaas/Content/Billing/Concepts/costusagereportsoverview.htm',
    check:
      'Select the correct namespace and region. Verify tenancy-wide allowances before estimating outbound costs.',
    fit: 'Bulk exports and recovery tests',
  },
  ibm: {
    vendor: 'IBM',
    protocol: 'S3 compatible',
    setup: 'https://cloud.ibm.com/docs/cloud-object-storage?topic=cloud-object-storage-endpoints',
    usage: 'https://cloud.ibm.com/docs/account?topic=account-viewingusage',
    check:
      'Confirm the service instance, storage class and regional endpoint before allocating charges.',
    fit: 'Regional enterprise storage pilot',
  },
  alibaba: {
    vendor: 'Alibaba Cloud',
    protocol: 'OSS',
    setup: 'https://www.alibabacloud.com/help/en/oss/user-guide/bucket-inventory',
    usage:
      'https://www.alibabacloud.com/help/en/oss/user-guide/view-the-resource-usage-of-a-bucket',
    check:
      'Confirm the Frankfurt redundancy class and separate OSS bandwidth from Cloud Data Transfer charges.',
    fit: 'Regional storage and partner transfer tests',
  },
  akamai: {
    vendor: 'Akamai',
    protocol: 'S3 compatible',
    setup: 'https://techdocs.akamai.com/cloud-computing/docs/access-buckets-and-files-through-urls',
    usage: 'https://techdocs.akamai.com/cloud-computing/docs/monitor-object-storage',
    check:
      'Verify the endpoint generation. Native monitoring currently covers E2 and E3 endpoints.',
    fit: 'Public media delivery beside Linode workloads',
  },
  vultr: {
    vendor: 'Vultr',
    protocol: 'S3 compatible',
    setup: 'https://docs.vultr.com/products/storage/object-storage/management/manage-credentials',
    usage:
      'https://docs.vultr.com/products/storage/object-storage/management/monitor-object-storage',
    check:
      'Match the subscription hostname and tier. Confirm capacity and bandwidth limits before allocating overages.',
    fit: 'Regional app hosting with fixed bundles',
  },
  ionos: {
    vendor: 'IONOS',
    protocol: 'S3 compatible',
    setup: 'https://docs.ionos.com/cloud/backup-and-storage/ionos-object-storage/endpoints',
    usage: 'https://docs.ionos.com/cloud/set-up-ionos-cloud/management/usage/cost-and-usage',
    check:
      'Match Frankfurt or Berlin to the bucket. Allow for usage-report lag when closing a month.',
    fit: 'EU storage with shared transfer allowances',
  },
  storj: {
    vendor: 'Storj',
    protocol: 'Hosted S3 gateway',
    setup: 'https://storj.dev/dcs/api/s3/s3-compatible-gateway',
    usage: 'https://storj.dev/support/dashboard',
    check:
      'Confirm the project, placement requirements and account minimum before considering a backup route.',
    fit: 'Independent recovery-copy trial',
  },
  tigris: {
    vendor: 'Tigris',
    protocol: 'S3 compatible',
    setup: 'https://www.tigrisdata.com/docs/sdks/s3/aws-cli/',
    usage: 'https://www.tigrisdata.com/docs/cli/usage/',
    check:
      'Compare actual and billed quantities. A minimum charge can create a gap between the two.',
    fit: 'Geographically distributed public assets',
  },
  bunny: {
    vendor: 'bunny.net',
    protocol: 'S3 preview / HTTP',
    setup: 'https://bunny.net/docs/storage/s3',
    usage: 'https://bunny.net/docs/api-reference/core/storage-zone/get-storage-zone',
    check:
      'S3 is in preview for zones enabled at creation. Verify version handling and include CDN delivery fees.',
    fit: 'Matlao thumbnails delivered to West Africa',
  },
}
