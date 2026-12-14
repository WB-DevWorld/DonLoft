export type Space = 'personal' | 'cetech'
export type Version = { id: string; src: string; mime: string; size: number; date: number; by: string }
export type Grant = { email: string; role: 'Viewer' | 'Editor' }
export type Item = {
  id: string
  space: Space
  parent: string | null
  name: string
  folder?: boolean
  color?: string
  date: number
  versions: Version[]
  star?: boolean
  offline?: boolean
  trash?: number
  grants?: Grant[]
  link?: string
  expires?: number
  publicId?: string
  publishedVersion?: string
  from?: string
  tags?: string[]
  apps?: string[]
  note?: string
}
export type Activity = { space: Space; message: string; date: number; fileId?: string }
export type Model = { items: Item[]; events: Activity[] }
export type Page =
  | 'Home'
  | 'Billing'
  | 'Private'
  | 'Shared'
  | 'Public'
  | 'Starred'
  | 'Recent'
  | 'Offline'
  | 'Trash'
  | 'Storage'
  | 'Activity'
  | 'Apps'
export const latest = (x: Item) => x.versions.at(-1)
export const bytes = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? +(n / 1024).toFixed(1) + ' KB'
      : n < 1073741824
        ? +(n / 1048576).toFixed(1) + ' MB'
        : +(n / 1073741824).toFixed(2) + ' GB'
export const stamp = (t: number) =>
  new Date(t).toLocaleDateString('en-GB', { month: 'short', day: 'numeric', year: 'numeric' })
export const uid = () => crypto.randomUUID()
