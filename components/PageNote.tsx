// The line under a page's title that says who can open what is on it. Moved out of the main page
// (App.tsx) unchanged.
import { Info } from 'lucide-react'
import type { Space } from '../lib/types'
import { label } from '../lib/model'
import { trashNote } from '../lib/cleanup'

export function PageNote(p: {
  page: string
  connected: boolean
  space: Space
  inFolder: boolean
  /** The department the open folder is in. */
  department?: string
  /** Whether this person sees departments here. */
  departments: boolean
  /** Whether this browser can open DonLoft without a connection. */
  offlineReady: boolean
  /** Days the server keeps items in Trash; null when it never empties it. */
  trashDays?: number | null
}) {
  const { page, connected, space, offlineReady } = p
  const shared = page === 'Shared',
    trash = page === 'Trash'
  return (
    <>
      {p.department && (
        <div className="banner">
          <Info />
          Only the members of {p.department} and the workspace’s managers can open these files.
        </div>
      )}
      {!p.inFolder && page === 'Private' && connected && space === 'cetech' && (
        <div className="banner">
          <Info />
          Everyone in the {label(space)} workspace can open these files
          {p.departments && ', except those in a department'}. Your own files are in Personal.
        </div>
      )}
      {['Shared', 'Public', 'Trash', 'Offline'].includes(page) && (
        <div className="banner">
          <Info />
          {shared
            ? connected
              ? space === 'cetech'
                ? 'Files this team shared outside its workspace. Files shared with you are in Personal.'
                : 'Files people shared with you, and files you shared. Remove access from Manage access in a file’s menu.'
              : 'Sharing is simulated in this browser. No invitations are sent.'
            : trash
              ? connected
                ? trashNote(p.trashDays === undefined ? 30 : p.trashDays, space === 'cetech')
                : 'Restore items without old permissions, or delete them permanently.'
              : page === 'Public'
                ? connected
                  ? 'Anyone with the address can open a published version. Withdraw it at any time.'
                  : 'Published versions are local previews. No file is public on the internet.'
                : connected
                  ? space === 'cetech'
                    ? 'Team files are not kept on this device. You can keep files from Personal offline.'
                    : 'Your own files, kept on this device to open without a connection. Files others share with you cannot be kept. Signing out removes them.'
                  : 'Offline files are stored in this browser. ' +
                    (offlineReady
                      ? 'They are ready to open without a connection.'
                      : 'This device is still getting ready to open them offline.')}
        </div>
      )}
    </>
  )
}
