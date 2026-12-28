// What a list page says when it has nothing to show: what belongs here and the next step.
import type { ReactNode } from 'react'
import { connected } from '../lib/remote'
import {
  Clock3,
  CloudCheck,
  FolderOpen,
  Globe2,
  SearchX,
  Star,
  Trash2,
  Upload,
  UsersRound,
} from 'lucide-react'
import type { Page } from '../lib/types'

type Words = { icon: ReactNode; title: string; text: string }

/** Words for a page of files that is empty. `tab` is the open tab on Shared. */
export function emptyWords(
  page: Page,
  tab = 'All',
  inFolder = false,
  team = false,
  department = '',
): Words {
  switch (page) {
    case 'Shared':
      return {
        icon: <UsersRound />,
        ...(tab === 'With me'
          ? {
              title: 'Nothing shared with you yet',
              text: 'When someone gives you access to a file, it appears here.',
            }
          : tab === 'By me'
            ? {
                title: 'You haven’t shared anything yet',
                text: `Open a file’s menu in Private and choose ${connected ? 'Send' : 'Share'}.`,
              }
            : tab === 'With apps'
              ? {
                  title: 'No app is using your files',
                  text: `Open a file’s menu in Private and choose ${connected ? 'Give to an app' : 'Use in app'}.`,
                }
              : {
                  title: 'Nothing shared yet',
                  text: team
                    ? 'A file appears here once someone outside the workspace opens your invitation, or while it has a link.'
                    : connected
                      ? 'Files people share with you appear here. A file you send appears while its link works, or once someone opens your invitation.'
                      : 'Files you share, and files people share with you, appear here.',
                }),
      }
    case 'Public':
      return {
        icon: <Globe2 />,
        title: 'Nothing is public',
        text: connected
          ? 'To publish one version of a file, open its menu in Private, choose Send and then Publish.'
          : 'To publish one version of a file, open its menu in Private and choose Publish.',
      }
    case 'Recent':
      return {
        icon: <Clock3 />,
        title: 'No recent files',
        text: 'Files you add or change appear here, newest first.',
      }
    case 'Starred':
      return {
        icon: <Star />,
        title: 'No starred files',
        text: 'Open the menu of a file or folder and choose Add to Starred to find it here.',
      }
    case 'Offline':
      return {
        icon: <CloudCheck />,
        title: 'No files kept offline',
        text: team
          ? 'Files you keep offline are in your Personal workspace.'
          : 'Open the menu of one of your own files and choose Make available offline before you lose connection.',
      }
    case 'Trash':
      return {
        icon: <Trash2 />,
        title: 'Trash is empty',
        text: 'Files and folders you delete wait here, so you can restore them.',
      }
    default:
      return {
        icon: <FolderOpen />,
        title: inFolder ? 'This folder is empty' : 'Private is empty',
        text: department
          ? 'Only the members of ' + department + ' and the managers can open what is added here.'
          : team
            ? 'Files added here belong to the team, and everyone in the workspace can open them.'
            : 'Upload files from this device. Only you can see them until you share them.',
      }
  }
}

export function EmptyPage(p: {
  page: Page
  tab: string
  searching: boolean
  inFolder: boolean
  /** A team's workspace, not the person's own. */
  team: boolean
  /** The department the open folder is in. */
  department?: string
  /** The page takes uploads. */
  manage: boolean
  clear: () => void
  upload: () => void
  openPrivate: () => void
}) {
  const words = p.searching
    ? {
        icon: <SearchX />,
        title: 'No matching files',
        text: 'Try another name or tag, or clear your filters.',
      }
    : emptyWords(p.page, p.tab, p.inFolder, p.team, p.department)
  return (
    <div className="empty">
      <div>{words.icon}</div>
      <h2>{words.title}</h2>
      <p>{words.text}</p>
      {p.searching ? (
        <button className="btn" onClick={p.clear}>
          Clear search
        </button>
      ) : p.manage ? (
        <button className="btn primary" onClick={p.upload}>
          <Upload />
          Upload files
        </button>
      ) : (
        (p.page !== 'Private' || p.inFolder) && (
          <button className="btn" onClick={p.openPrivate}>
            Go to Private
          </button>
        )
      )}
    </div>
  )
}
