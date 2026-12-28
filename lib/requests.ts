import { type Item, type Model, type Space, type Version, bytes, uid } from './types'
import { clean, unique, upload } from './model'
import { saveBlob, removeBlob } from './blobs'

/** Name endings, the largest file, and how many at once. */
export type Takes = { types: string[]; bytes: number; files: number }
export type FileRequest = {
  id: string
  token?: string
  space: Space
  title: string
  folderId: string
  expires: number
  received: number
  /** Connected mode: email the owner when files arrive. */
  notify?: boolean
  takenDown?: import('./api').Blocked
  /** Connected mode, for its sender: what the server accepts. */
  takes?: Takes
}
export const requestLimit = 25 * 1024 ** 2
export const acceptFiles = '.jpg,.jpeg,.png,.webp,.mp4,.mp3,.txt,.pdf'
const allowed: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  txt: 'text/plain',
  pdf: 'application/pdf',
}
export type RequestCommit = (
  items: Item[],
  requests: FileRequest[],
  message: string,
  space: Space,
) => boolean

export function createRequest(
  items: Item[],
  requests: FileRequest[],
  space: Space,
  title: string,
  days: number,
  now = Date.now(),
  notify = false,
) {
  const name = clean(title)
  if (name.length > 80 || ![1, 7, 30].includes(days))
    throw Error('Enter a title of up to 80 characters and select an expiry.')
  const folder: Item = {
    id: uid(),
    name: unique(items, space, null, name),
    parent: null,
    folder: true,
    space,
    date: now,
    versions: [],
  }
  const request: FileRequest = {
    id: uid(),
    token: uid(),
    space,
    title: name,
    folderId: folder.id,
    expires: now + days * 86400000,
    received: 0,
    ...(notify ? { notify } : {}),
  }
  return { items: [...items, folder], requests: [request, ...requests] }
}

function destination(items: Item[], r: FileRequest) {
  return items.some(
    (x) => x.id === r.folderId && x.space === r.space && x.folder && !x.trash && !x.from,
  )
}

export function reconcileRequests(items: Item[], requests: FileRequest[]) {
  return requests.map((r) => (r.token && !destination(items, r) ? { ...r, token: undefined } : r))
}
export function closeRequest(requests: FileRequest[], space: Space, id: string) {
  return requests.map((r) => (r.id === id && r.space === space ? { ...r, token: undefined } : r))
}
export function activeRequest(model: Model, token: string, now = Date.now()) {
  if (!token) return
  return model.requests?.find(
    (r) => r.token === token && r.expires > now && destination(model.items, r),
  )
}

/** Check chosen files against what the server takes, so nobody waits for a refusal. */
function validateSending(files: File[], takes: Takes) {
  if (!files.length || files.length > takes.files)
    throw Error('Send up to ' + takes.files + ' files at a time.')
  for (const f of files) {
    const name = clean(f.name)
    if (!f.size) throw Error(name + ' is empty. Choose another file.')
    if (f.size > takes.bytes)
      throw Error(name + ' is too large. Each file can be up to ' + bytes(takes.bytes) + '.')
    const ext = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : ''
    if (['doc', 'xls', 'ppt'].includes(ext))
      throw Error('Save ' + name + ' as .' + ext + 'x or PDF and send that.')
    if (!takes.types.includes(ext))
      throw Error(
        name +
          ' cannot be sent here. This request takes photos, video, audio, documents and ZIP files.',
      )
  }
}
export function validateSubmission(files: File[], takes?: Takes) {
  if (takes) return validateSending(files, takes)
  if (!files.length || files.length > 10) throw Error('Choose between 1 and 10 files.')
  if (files.reduce((sum, f) => sum + f.size, 0) > requestLimit)
    throw Error('Choose up to 25 MB in total.')
  for (const f of files) {
    if (!f.size) throw Error('Remove any empty files and try again.')
    const name = clean(f.name)
    const ext = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : ''
    if (!Object.hasOwn(allowed, ext) || (f.type && allowed[ext] !== f.type.split(';')[0]))
      throw Error('Choose JPG, PNG, WebP, MP4, MP3, PDF or plain text files.')
  }
}

// The owner commits the exact catalogue revision supplied here, or declines the
// write. Never retry against a freshly selected folder after an async gap.
export async function receiveFiles(
  model: Model,
  token: string,
  files: File[],
  save: RequestCommit,
  signal?: AbortSignal,
) {
  const r = activeRequest(model, token)
  if (!r) throw Error('This file request is closed.')
  validateSubmission(files)
  let items = model.items
  const jobs = files.map((file) => {
    const version: Version = {
      id: uid(),
      src: uid(),
      mime: allowed[file.name.trim().split('.').at(-1)!.toLowerCase()],
      date: Date.now(),
      size: file.size,
      by: 'File request',
    }
    items = upload(items, version, file.name, r.space, r.folderId).items
    return { file, version }
  })
  const staged: string[] = []
  try {
    for (const { file, version } of jobs) {
      signal?.throwIfAborted()
      await saveBlob(version.src, file)
      staged.push(version.src)
    }
    signal?.throwIfAborted()
    if (!activeRequest(model, token)) throw Error('This file request is closed.')
    const requests = (model.requests || []).map((req) =>
      req.id === r.id && req.space === r.space
        ? { ...req, received: req.received + files.length }
        : req,
    )
    if (
      !save(
        items,
        requests,
        'Received ' +
          files.length +
          (files.length === 1 ? ' file' : ' files') +
          ' via file request',
        r.space,
      )
    ) {
      throw Error('The request changed or storage is unavailable. Reload before trying again.')
    }
  } catch (error) {
    await Promise.allSettled(staged.map((key) => removeBlob(key)))
    throw error
  }
}
