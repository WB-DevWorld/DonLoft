import { Zip, ZipPassThrough, strToU8 } from 'fflate'
import { getBlob } from './blobs'
import { clean, mediaType } from './model'
import type { Item, Space } from './types'
import samples from './sizes.json'
import { appUses, isPeer, purposes } from './usage'
import { linkItem } from './access'
import { sha256Stream } from './sha256'

export const exportLimit = 200 * 1024 ** 2
type Part = { bytes: number; versions: number }
type Task = { src: string; path: string; size: number; part: number; sha256?: string }
type Options = { signal?: AbortSignal; progress?: (done: number, total: number) => void }

// Windows and macOS can alias different source names. Keep exact names in the
// catalogue, and assign unique, short, safe names to the unpacked files.
export function pathSegment(name: string) {
  const base = clean(name)
    .replace(/[:*?"<>|\u007f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/[. ]+$/, '')
  const reserved =
    /^(?:(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(?:\.|$)|(?:__proto__|constructor|prototype)$)/i
  const safe = reserved.test(base) ? '_' + base : base || '_'
  const extension = safe.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? ''
  return strToU8(safe).length > 150
    ? Array.from(safe).slice(0, 32).join('') + '_' + extension
    : safe
}

// Strictly project known policy fields. Tokens, raw grant records, blob keys,
// publication addresses and app credentials are never portable authorities.
function policy(item: Item, now: number) {
  if (item.trash) return undefined
  const grants = item.grants?.map(({ email, role }) => ({ email, role })) ?? []
  const links = item.link ? linkItem([item], item.link, true, now) : undefined
  const release = item.publicId ? linkItem([item], item.publicId, false, now) : undefined
  const uses = appUses(item, now).map(({ app, target, versionId, expires, status, live }) => ({
    app: live || isPeer(app) ? app : 'Unmapped application',
    purpose: live ? 'Download' : isPeer(app) ? purposes[app] : undefined,
    target:
      /[:/?#=&]/.test(target) ||
      target.includes(item.link || '\u0000') ||
      target.includes(item.publicId || '\u0000')
        ? 'Redacted'
        : target,
    versionId,
    status,
    expiresAt: iso(expires),
  }))
  if (!grants.length && !item.link && !item.publicId && !uses.length) return undefined
  return {
    grants,
    appUses: uses,
    review: item.link
      ? {
          mode: item.reviewMode ?? 'latest',
          expiresAt: iso(item.expires),
          currentVersionId: links?.versions[0]?.id,
          status: links ? 'Active' : (item.expires ?? 0) <= now ? 'Expired' : 'Unavailable',
        }
      : undefined,
    publication: item.publicId
      ? {
          currentVersionId: release?.versions[0]?.id,
          status: release ? 'Active' : 'Unavailable',
        }
      : undefined,
  }
}
function iso(t?: number) {
  return t && Number.isFinite(new Date(t).getTime()) ? new Date(t).toISOString() : undefined
}

export function workspaceExport(
  items: Item[],
  space: Space,
  includeTrash = false,
  includePolicy = false,
  source = 'DonLoft local preview',
) {
  const now = Date.now()
  const owned = items.filter(
    (x) => x.space === space && x.from === undefined && (includeTrash || !x.trash),
  )
  const index = new Map(owned.map((x) => [x.id, x]))
  if (index.size !== owned.length)
    throw Error('Duplicate file identifiers. Reload this workspace and try again.')
  const allocated = new Map<string, string>()
  const used = new Set<string>()
  function archivePath(item: Item) {
    const chain: Item[] = []
    const seen = new Set<string>()
    let current: Item | undefined = item
    while (current && !allocated.has(current.id)) {
      if (seen.has(current.id))
        throw Error('A folder has a circular path. Check the workspace before exporting.')
      seen.add(current.id)
      chain.push(current)
      if (!current.parent) break
      const parent: Item | undefined = index.get(current.parent)
      if (!parent?.folder)
        throw Error('A parent folder is missing from this workspace. Reload and try again.')
      current = parent
    }
    for (const node of chain.reverse()) {
      const parent = node.parent && index.get(node.parent)
      let directory =
        parent && !!parent.trash === !!node.trash
          ? allocated.get(parent.id)!
          : node.trash
            ? 'Trash'
            : 'Files'
      const leaf = pathSegment(node.name)
      if (strToU8(directory + '/' + leaf).length > 210)
        directory = 'Long paths/' + (allocated.size + 1)
      let path = directory + '/' + leaf
      let n = 1
      while (used.has(path.toLowerCase())) path = directory + '/' + ++n + '-' + leaf
      used.add(path.toLowerCase())
      allocated.set(node.id, path)
    }
    return allocated.get(item.id)!
  }

  const parts: Part[] = [{ bytes: 0, versions: 0 }]
  const tasks: Task[] = []
  let leftOut = 0
  const entries = owned.map((x) => {
    if (x.folder ? x.versions.length > 0 : x.versions.length === 0)
      throw Error('A file record is incomplete. Reload the workspace and try again.')
    const path = archivePath(x)
    return {
      id: x.id,
      parentId: x.parent,
      name: x.name,
      kind: x.folder ? 'folder' : 'file',
      path,
      modifiedAt: new Date(x.date).toISOString(),
      trashedAt: x.trash ? new Date(x.trash).toISOString() : undefined,
      tags: x.tags?.filter((t) => typeof t === 'string'),
      starred: !!x.star,
      color: x.color,
      policy: includePolicy ? policy(x, now) : undefined,
      versions: x.versions.map((v, i) => {
        // The server does not hand these out, so the list says so instead of the file being missing.
        if (v.held) {
          leftOut++
          return {
            id: v.id,
            revision: i + 1,
            current: i === x.versions.length - 1,
            modifiedAt: new Date(v.date).toISOString(),
            mime: mediaType(v.mime),
            bytes: v.size,
            about: v.about,
            leftOut: v.held,
          }
        }
        // A larger version fits in a part of its own when the server has its checksum: it is then
        // copied through in pieces, never held in memory whole.
        if (!Number.isSafeInteger(v.size) || v.size < 0 || (v.size > exportLimit && !v.sha256))
          throw Error('A version exceeds the 200 MB preview limit or has an invalid size.')
        if (
          v.src.startsWith('/') &&
          !(v.src.startsWith('/media/') && Object.hasOwn(samples, v.src.slice(7)))
        )
          throw Error('An unknown sample file cannot be exported.')
        if (parts.at(-1)!.versions && parts.at(-1)!.bytes + v.size > exportLimit)
          parts.push({ bytes: 0, versions: 0 })
        const part = parts.length
        parts[part - 1].bytes += v.size
        parts[part - 1].versions++
        const current = i === x.versions.length - 1
        const versionPath = current ? path : 'Versions/v' + (i + 1) + '/' + path
        tasks.push({ src: v.src, size: v.size, path: versionPath, part, sha256: v.sha256 })
        return {
          id: v.id,
          revision: i + 1,
          current,
          modifiedAt: new Date(v.date).toISOString(),
          mime: mediaType(v.mime),
          bytes: v.size,
          about: v.about,
          path: versionPath,
          part,
        }
      }),
    }
  })
  if (entries.length + tasks.length > 60000)
    throw Error('Too many files for this browser export. Download smaller folders instead.')
  const catalogue = {
    format: 'donloft-archive-v1',
    source,
    workspace: space,
    includeTrash,
    createdAt: new Date(now).toISOString(),
    policyReport: includePolicy
      ? {
          mode: 'Reference only. Verify each person and recreate approved access at the destination.',
          omissions: [
            'Files owned by others and their access policies',
            'Invite and link tokens, publication addresses and login credentials',
            'Private notes, owner identity verification and access history',
            'Collection membership, records held by other apps and URL-like destination labels',
            'Destination compatibility and automatic access transfer',
          ],
        }
      : undefined,
    partCount: parts.length,
    entries,
  }
  // Snapshot all paths together, but read contents only after a ZIP is requested.
  // For large workspaces each part is an independent ZIP with a full catalogue
  // and digests covering only the bytes included in that particular download.
  async function archive(part = 1, { signal, progress }: Options = {}) {
    if (!Number.isInteger(part) || part < 1 || part > parts.length || !entries.length)
      throw Error('No files or folders selected for export.')
    const checksums: Record<string, string> = Object.create(null)
    const output: Blob[] = []
    let waiting: Uint8Array<ArrayBuffer>[] = []
    let held = 0
    const flush = () => {
      if (held) output.push(new Blob(waiting))
      waiting = []
      held = 0
    }
    const zip = new Zip((error, data) => {
      if (error) throw error
      waiting.push(data as Uint8Array<ArrayBuffer>)
      held += data.length
      if (held > 8 * 1024 ** 2) flush()
    })
    function add(path: string, data: Uint8Array) {
      const file = new ZipPassThrough(path)
      zip.add(file)
      file.push(data, true)
    }
    let done = 0
    try {
      signal?.throwIfAborted()
      progress?.(done, parts[part - 1].versions)
      for (const entry of entries)
        if (entry.kind === 'folder') add(entry.path + '/', new Uint8Array())
      for (const task of tasks) {
        if (task.part !== part) continue
        signal?.throwIfAborted()
        const blob = await getBlob(task.src).catch(() => {
          throw Error(
            // The browser keeps the file on disk while it is packed, or in memory in a private window.
            task.size > exportLimit
              ? 'The large file at “' +
                  task.path +
                  '” could not be read. Check your connection and free disk space, and use a normal window, not a private one.'
              : 'A saved version is missing or unreadable at “' + task.path + '”.',
          )
        })
        if (blob.size !== task.size)
          throw Error('The saved version at “' + task.path + '” has an unexpected size.')
        if (task.size > exportLimit) {
          const file = new ZipPassThrough(task.path)
          zip.add(file)
          const hash = sha256Stream()
          const reader = blob.stream().getReader()
          for (;;) {
            const { done, value } = await reader.read()
            signal?.throwIfAborted()
            if (done) break
            hash.update(value)
            file.push(value)
          }
          file.push(new Uint8Array(), true)
          if (hash.hex() !== task.sha256)
            throw Error('The saved version at “' + task.path + '” arrived damaged.')
          checksums[task.path] = task.sha256
        } else {
          const data = await blob.arrayBuffer()
          const digest = await crypto.subtle.digest('SHA-256', data)
          signal?.throwIfAborted()
          const sum = Array.from(new Uint8Array(digest), (n) =>
            n.toString(16).padStart(2, '0'),
          ).join('')
          if (task.sha256 && sum !== task.sha256)
            throw Error('The saved version at “' + task.path + '” arrived damaged.')
          checksums[task.path] = sum
          add(task.path, new Uint8Array(data))
        }
        progress?.(++done, parts[part - 1].versions)
      }
      signal?.throwIfAborted()
      add(
        'manifest.json',
        strToU8(JSON.stringify({ ...catalogue, part, sha256: checksums }, null, 2)),
      )
      zip.end()
      flush()
      return new Blob(output, { type: 'application/zip' })
    } catch (error) {
      zip.terminate()
      throw error
    }
  }
  return { catalogue, parts, leftOut, archive }
}
