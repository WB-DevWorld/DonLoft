import { Item, Model, Space, Version, uid, latest } from './types'
import sizes from './sizes.json'
export const capacity = 1024 ** 3
export const colors = ['#418bff', '#f5a635', '#8973ee', '#23b59e', '#ed7287']
let teamName = 'CETECH'
/** Connected mode: call the team workspace by its organization's name. */
export const nameTeam = (name: string) => {
  teamName = name
}
export const label = (s: Space) => (s === 'personal' ? 'Personal' : teamName)
/** Who a file belongs to. A team owns its files, whoever added them. */
export const ownerOf = (x: Item) =>
  (x.from || label(x.space)) +
  (x.addedBy ? ' · added by ' + x.addedBy : '') +
  (x.keeper ? ' · looked after by ' + x.keeper : '')
export const key = 'donloft.review.v33'
export const types = ['Images', 'Documents', 'Video', 'Audio', 'Other']
// Browsers may attach transport parameters such as charset to the same media type.
export function mediaType(value = '') {
  return value.split(';', 1)[0].trim().toLowerCase()
}
export function category(x: Item) {
  const mime = mediaType(latest(x)?.mime)
  if (x.folder) return 'Folders'
  if (mime.startsWith('image/')) return 'Images'
  if (mime.startsWith('video/')) return 'Video'
  if (mime.startsWith('audio/')) return 'Audio'
  if (
    mime.startsWith('text/') ||
    /pdf|spreadsheet|document|office|presentation|word|excel/.test(mime)
  )
    return 'Documents'
  return 'Other'
}
/** Kinds that the server draws a picture of: the first page, or one frame. */
export const hasPicture = (mime: string) =>
  /^video\/|^application\/(pdf|rtf|msword|vnd\.(ms-(excel|powerpoint)$|openxmlformats-officedocument\.|oasis\.opendocument\.))/.test(
    mediaType(mime),
  )
// The browser's immutable blob key identifies retained content. A restore reuses
// that key. Another logical file (including a copy) has its own allowance.
export function retainedBytes(item: Item) {
  if (item.from !== undefined) return 0
  const retained = new Set<string>()
  let size = 0
  for (const version of item.versions) {
    if (retained.has(version.src)) continue
    retained.add(version.src)
    size += version.size
  }
  return size
}
export const occupied = (items: Item[]) => items.reduce((sum, item) => sum + retainedBytes(item), 0)
export function seed(): Model {
  const now = Date.now()
  let n = 0
  const items: Item[] = []
  const v = (file: keyof typeof sizes, days: number): Version => ({
    id: uid(),
    src: '/media/' + file,
    date: now - 86400000 * days,
    by: 'You',
    mime: (
      {
        jpg: 'image/jpeg',
        mp4: 'video/mp4',
        pdf: 'application/pdf',
        mp3: 'audio/mpeg',
        csv: 'text/csv',
        txt: 'text/plain',
      } as Record<string, string>
    )[file.split('.')[1]],
    size: sizes[file],
  })
  const add = (name: string, file?: keyof typeof sizes, props: Partial<Item> = {}) => {
    const d = ++n / 9 + Math.floor(n / 6)
    const x: Item = {
      id: uid(),
      space: 'personal',
      parent: null,
      name,
      date: now - 86400000 * d,
      versions: file ? [v(file, d)] : [],
      ...props,
    }
    items.push(x)
    return x
  }
  const folders = ['Projects', 'Travel', 'Brand assets', 'Documents'].map(
    (name, i) => add(name, undefined, { folder: true, color: colors[i] }).id,
  )
  const coast = add('Coastline.jpg', 'coast.jpg', { star: true, tags: ['travel', 'ocean'] })
  const forma = add('Brand Guidelines.pdf', 'forma.pdf', {
    grants: [{ email: 'ama@example.com', role: 'Viewer' }],
  })
  forma.versions.unshift(v('brief.pdf', 8))
  const campaign = add('Coastal campaign.pdf', 'campaign3.pdf', {
    tags: ['campaign', 'coast', 'lookbook'],
  })
  campaign.versions.unshift(v('campaign1.pdf', 10), v('campaign2.pdf', 4))
  add('Highlands.mp4', 'journey.mp4', { tags: ['travel'] })
  add('Studio Arch.jpg', 'studio.jpg', { publicId: uid() })
  items.at(-1)!.publishedVersion = latest(items.at(-1)!)!.id
  items.at(-1)!.publishedName = items.at(-1)!.name
  add('Product shoot.jpg', 'baobab.jpg', { star: true })
  add('Drift.mp3', 'drift.mp3', { offline: true })
  add('Campaign budget.csv', 'budget.csv').versions.unshift(v('budget1.csv', 5))
  add('Ama portrait.jpg', 'ama.jpg')
  add('Location notes.txt', 'notes.txt', { offline: true }).versions.unshift(
    v('notes1.txt', 9),
    v('notes2.txt', 5),
  )
  add('Creative brief.pdf', 'brief.pdf')
  add('Morning light.jpg', 'hills.jpg')
  add('Profile.jpg', 'emmanuel.jpg')
  const samples: (keyof typeof sizes)[][] = [
    ['brief.pdf', 'budget.csv', 'notes.txt'],
    ['hills.jpg', 'coast.jpg', 'journey.mp4'],
    ['forma.pdf', 'baobab.jpg', 'studio.jpg', 'ama.jpg'],
    ['budget.csv', 'notes.txt'],
  ]
  samples.forEach((files, i) =>
    files.forEach((f) => add(f[0].toUpperCase() + f.slice(1), f, { parent: folders[i] })),
  )
  add('Campaign outline.pdf', 'brief.pdf', { from: 'Ama Mensah' })
  add('Location scouting.jpg', 'hills.jpg', { from: 'Kojo Asare' })
  add('Earlier draft.txt', 'notes.txt', { trash: now - 86400000 })
  const ff = add('Product library', undefined, { space: 'cetech', folder: true, color: colors[0] })
  add('Collection.jpg', 'baobab.jpg', { space: 'cetech', parent: ff.id })
  add('Budget.csv', 'budget.csv', { space: 'cetech' }).versions.unshift(v('budget1.csv', 7))
  add('Campaign.pdf', 'brief.pdf', { space: 'cetech' })
  return {
    items,
    events: [
      { message: 'Starred Coastline.jpg', date: coast.date, space: 'personal', fileId: coast.id },
      {
        message: 'Added a version of Brand Guidelines.pdf',
        date: forma.date,
        space: 'personal',
        fileId: forma.id,
      },
      { message: 'Created Product library', date: ff.date, space: 'cetech', fileId: ff.id },
    ],
  }
}
export function clean(name: string) {
  name = name.trim().normalize('NFC')
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    /[/\\\u0000-\u001f]/.test(name) ||
    name.length > 255
  )
    throw Error('Choose a name of 1–255 characters without slashes or control characters.')
  return name
}
export function unique(
  items: Item[],
  space: Space,
  parent: string | null,
  name: string,
  ignore?: string,
) {
  const exists = (s: string) =>
    items.some(
      (x) =>
        x.space === space &&
        !x.trash &&
        !x.from &&
        x.parent === parent &&
        x.id !== ignore &&
        x.name.toLowerCase() === s.toLowerCase(),
    )
  let out = clean(name),
    i = 1
  const p = out.lastIndexOf('.'),
    ext = p > 0 ? out.slice(p) : '',
    base = p > 0 ? out.slice(0, p) : out
  while (exists(out)) out = base.slice(0, Math.max(1, 245 - ext.length)) + ' (' + i++ + ')' + ext
  return clean(out)
}
export function descendants(items: Item[], ids: string[]) {
  const set = new Set(ids)
  for (let n = -1; n !== set.size;) {
    n = set.size
    for (const x of items) if (x.parent && set.has(x.parent)) set.add(x.id)
  }
  return items.filter((x) => set.has(x.id))
}
export function ancestry(items: Item[], id: string | null) {
  const path: Item[] = []
  while (id) {
    const x: Item | undefined = items.find((x) => x.id === id)
    if (!x || path.includes(x)) break
    path.unshift(x)
    id = x.parent
  }
  return path
}
export function upload(
  items: Item[],
  version: Version,
  path: string,
  space: Space,
  parent: string | null,
  replaceId?: string,
) {
  const list = items.filter((x) => x.space === space)
  const out = items.slice()
  const original =
    replaceId && list.find((i) => i.id === replaceId && !i.folder && !i.trash && !i.from)
  const retained = original && original.versions.find((v) => v.src === version.src)
  if (retained && retained.size !== version.size) throw Error('Stored version size has changed.')
  if (!retained && occupied(list) + version.size > capacity)
    throw Error('Workspace full. Empty Trash or upload a smaller file.')
  if (replaceId) {
    const x = original
    if (!x) throw Error('Original file unavailable.')
    if (mediaType(latest(x)?.mime) !== mediaType(version.mime))
      throw Error('Choose a new version of the same file type.')
    out[out.indexOf(x)] = { ...x, versions: [...x.versions, version], date: version.date }
    return { items: out, name: x.name }
  }
  if (parent && !list.some((x) => x.id === parent && x.folder && !x.trash))
    throw Error('Destination unavailable.')
  const parts = path.split('/').map(clean),
    leaf = parts.pop()!
  for (const part of parts) {
    let folder = out.find(
      (x) =>
        x.space === space &&
        x.folder &&
        !x.trash &&
        x.parent === parent &&
        x.name.toLowerCase() === part.toLowerCase(),
    )
    if (!folder) {
      if (unique(out, space, parent, part) !== part)
        throw Error('A file already uses this folder name.')
      folder = {
        id: uid(),
        name: part,
        space,
        parent,
        date: version.date,
        folder: true,
        color: colors[0],
        versions: [],
      }
      out.push(folder)
    }
    parent = folder.id
  }
  const name = unique(out, space, parent, leaf)
  out.push({ id: uid(), name, space, parent, date: version.date, versions: [version] })
  return { items: out, name }
}
export function relocate(
  items: Item[],
  space: Space,
  ids: string[],
  dest: string | null,
  copy: boolean,
) {
  const list = items.filter((x) => x.space === space)
  const group = descendants(
    list.filter((x) => !x.trash),
    ids,
  )
  if (
    !group.length ||
    group.some((x) => x.trash || x.from) ||
    (dest &&
      (!list.some((x) => x.id === dest && x.folder && !x.trash) ||
        group.some((x) => x.id === dest)))
  )
    throw Error('Choose a folder outside this selection.')
  const roots = group.filter((x) => !group.some((y) => y.id === x.parent))
  const out = items.slice(),
    map = new Map(group.map((x) => [x.id, uid()]))
  if (copy && occupied(list) + group.reduce((sum, x) => sum + (latest(x)?.size || 0), 0) > capacity)
    throw Error('Not enough space for this copy.')
  for (const x of group) {
    const root = roots.includes(x)
    if (!root && !copy) continue
    const parent = root ? dest : map.get(x.parent!)!
    const name = unique(out, space, parent, x.name, copy ? undefined : x.id)
    if (copy) {
      const old = latest(x)
      out.push({
        id: map.get(x.id)!,
        name,
        space,
        parent,
        date: Date.now(),
        color: x.color,
        folder: x.folder,
        tags: x.tags,
        versions: old ? [{ ...old, id: uid(), date: Date.now(), by: 'You' }] : [],
      })
    } else out[out.indexOf(x)] = { ...x, parent, name, date: Date.now() }
  }
  return out
}
export function lifecycle(
  items: Item[],
  space: Space,
  ids: string[],
  action: 'trash' | 'restore' | 'purge',
) {
  const list = items.filter((x) => x.space === space)
  const group = descendants(
    list.filter((x) => Boolean(x.trash) === (action !== 'trash')),
    ids,
  )
  if (group.some((x) => x.from || Boolean(x.trash) !== (action !== 'trash')))
    throw Error('This selection is unavailable.')
  if (action === 'purge') return items.filter((x) => !group.includes(x))
  const out = items.map((x) =>
    action === 'trash' && x.trash && group.some((y) => y.id === x.parent)
      ? { ...x, parent: null }
      : x,
  )
  for (const x of group) {
    if (action === 'trash')
      out[out.indexOf(x)] = {
        ...x,
        trash: Date.now(),
        publicId: undefined,
        publishedVersion: undefined,
        publishedName: undefined,
        reviewName: undefined,
        reviewRoom: undefined,
        link: undefined,
        expires: undefined,
        grants: [],
        apps: [],
        appUses: undefined,
        reviewMode: undefined,
        reviewVersion: undefined,
        reviewPublication: undefined,
        offline: false,
      }
    else {
      const parent = list.some((p) => p.id === x.parent && (!p.trash || group.includes(p)))
        ? x.parent
        : null
      out[out.indexOf(x)] = {
        ...x,
        parent,
        name: unique(out, space, parent, x.name, x.id),
        trash: undefined,
      }
    }
  }
  return out
}
