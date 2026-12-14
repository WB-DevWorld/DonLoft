import { zipSync } from 'fflate'
import { Item, latest } from './types'
import { descendants, ancestry, clean } from './model'
import { downloadVersion, getBlob, saveAs } from './blobs'
export async function download(items: Item[], chosen: Item[]) {
  if (chosen.length === 1 && !chosen[0].folder)
    return downloadVersion(latest(chosen[0])!, chosen[0].name)
  const archive = await folderArchive(items, chosen)
  saveAs(archive, (chosen.length === 1 ? chosen[0].name : 'DonLoft') + '.zip')
}

export async function folderArchive(items: Item[], chosen: Item[]) {
  if (
    !chosen.length ||
    chosen.some(
      (x) =>
        x.trash ||
        x.space !== chosen[0].space ||
        !items.some((y) => y.id === x.id && !y.trash && x.space === y.space),
    )
  )
    throw Error('Selection unavailable.')
  const set = descendants(
    items.filter((x) => !x.trash && x.space === chosen[0].space),
    chosen.map((i) => i.id),
  )
  if (set.reduce((n, f) => n + (latest(f)?.size || 0), 0) > 200 * 1024 * 1024)
    throw Error('Select fewer files. ZIP downloads are limited to 200 MB.')
  const zip: Record<string, Uint8Array> = Object.create(null)
  const paths = new Set<string>()
  for (const x of set) {
    const parts = ancestry(set, x.id).map((x) =>
      clean(x.name)
        .replace(/[:*?"<>|]/g, '_')
        .replace(/^(__proto__|constructor|prototype)$/, '_$1'),
    )
    const p = parts.join('/') + (x.folder ? '/' : '')
    const path = parts.join('/').toLowerCase()
    if (paths.has(path)) throw Error('Matching archive paths. Rename one item or download separately.')
    paths.add(path)
    zip[p] = x.folder
      ? new Uint8Array()
      : new Uint8Array(await (await getBlob(latest(x)!.src)).arrayBuffer())
  }
  return new Blob([new Uint8Array(zipSync(zip, { level: 0 }))], { type: 'application/zip' })
}
