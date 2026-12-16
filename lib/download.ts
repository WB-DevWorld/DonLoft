import { zipSync, strToU8 } from 'fflate'
import { Item, latest } from './types'
import { descendants, ancestry } from './model'
import { pathSegment, exportLimit } from './export'
import { downloadVersion, getBlob, saveAs } from './blobs'
export async function download(items: Item[], chosen: Item[]) {
  if (chosen.length === 1 && !chosen[0].folder)
    return downloadVersion(latest(chosen[0])!, pathSegment(chosen[0].name))
  const archive = await folderArchive(items, chosen)
  saveAs(archive, (chosen.length === 1 ? pathSegment(chosen[0].name) : 'DonLoft') + '.zip')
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
  if (set.reduce((n, f) => n + (latest(f)?.size || 0), 0) > exportLimit)
    throw Error('Select fewer files. ZIP downloads are limited to 200 MB.')
  const zip: Record<string, Uint8Array> = Object.create(null)
  const paths = new Set<string>()
  if (set.length > 60000) throw Error('Select fewer files for this ZIP.')
  const renames: { original: string; path: string }[] = []
  for (const x of set) {
    const names = ancestry(set, x.id).map((entry) => entry.name)
    const mapped = names.map(pathSegment).join('/')
    if (strToU8(mapped).length > 210)
      throw Error(
        'This folder path is too long. Use Export workspace in Storage for short paths and a manifest.',
      )
    const p = mapped + (x.folder ? '/' : '')
    const path = mapped.toLowerCase()
    if (paths.has(path))
      throw Error('Matching archive paths. Rename one item or use Export workspace in Storage.')
    paths.add(path)
    if (names.join('/') !== mapped) renames.push({ original: names.join('/'), path: mapped })
    if (x.folder) zip[p] = new Uint8Array()
    else {
      const version = latest(x)
      if (!version) throw Error('File version unavailable.')
      const blob = await getBlob(version.src)
      if (blob.size !== version.size) throw Error('Stored version size has changed.')
      zip[p] = new Uint8Array(await blob.arrayBuffer())
    }
  }
  if (renames.length) {
    let key = 'DonLoft-filenames.json'
    while (paths.has(key.toLowerCase())) key = '_' + key
    zip[key] = strToU8(JSON.stringify(renames, null, 2))
  }
  return new Blob([new Uint8Array(zipSync(zip, { level: 0 }))], { type: 'application/zip' })
}
