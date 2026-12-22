// Runs deploy/storage-edge/worker.mjs on a local port, as Cloudflare would, for tests.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'
import worker from '../../deploy/storage-edge/worker.mjs'

export async function startStorageEdge(env, port = 0) {
  const seen = []
  const server = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const c of req) chunks.push(c)
      seen.push(`${req.method} ${req.url}`)
      const answer = await worker.fetch(
        new Request(`http://${req.headers.host}${req.url}`, {
          method: req.method,
          headers: req.headers,
          body: req.method === 'PUT' ? Buffer.concat(chunks) : undefined,
        }),
        env,
      )
      res.writeHead(answer.status, Object.fromEntries(answer.headers))
      res.end(Buffer.from(await answer.arrayBuffer()))
    } catch (e) {
      console.error('storage edge:', e)
      res.writeHead(502).end()
    }
  })
  await new Promise((done) => server.listen(port, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() }
}

/**
 * With E2E_S3_ENDPOINT set, a journey runs with files going straight to storage: a new bucket that
 * accepts the site's pages, behind the storage-edge worker. Without it, files stay on disk.
 */
export async function journeyStorage(site) {
  const endpoint = process.env.E2E_S3_ENDPOINT
  if (!endpoint) return { env: {}, url: '', check() {}, close() {} }
  const require = createRequire(new URL('../../api/package.json', import.meta.url))
  const { CreateBucketCommand, S3Client } = require('@aws-sdk/client-s3')
  const bucket = `e2e-${randomUUID().slice(0, 8)}`
  const credentials = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
  await new S3Client({
    region: 'us-east-1',
    endpoint,
    forcePathStyle: true,
    credentials,
  }).send(new CreateBucketCommand({ Bucket: bucket }))
  const edge = await startStorageEdge({ STORAGE_ENDPOINT: endpoint, BUCKET: bucket })
  const env = {
    DONLOFT_S3_BUCKET: bucket,
    DONLOFT_S3_ENDPOINT: endpoint,
    DONLOFT_S3_REGION: 'us-east-1',
    DONLOFT_S3_PATH_STYLE: '1',
    DONLOFT_S3_ACCESS_KEY_ID: credentials.accessKeyId,
    DONLOFT_S3_SECRET_ACCESS_KEY: credentials.secretAccessKey,
    DONLOFT_S3_PUBLIC_ENDPOINT: edge.url,
  }
  // The setup steps of docs/ops/storage.md, as an operator runs them. Not execFileSync: the
  // address under test is served by this process.
  for (const command of ['cors', 'check'])
    await promisify(execFile)(process.execPath, ['dist/storage-cli.js', command, site], {
      cwd: 'api',
      env: { ...process.env, ...env },
    })
  edge.seen.length = 0
  return {
    env,
    url: edge.url,
    /** The page itself must have used the storage address, not the fallback through the API. */
    check() {
      for (const method of ['PUT', 'GET'])
        assert.ok(
          edge.seen.some((x) => x.startsWith(method)),
          `the page sent no ${method} to storage`,
        )
    },
    close: edge.close,
  }
}
