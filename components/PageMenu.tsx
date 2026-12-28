// The menus of the workspace: add, upload, switch workspace, account, sort order, and what can be
// done with one file. Moved out of the main page (App.tsx) unchanged.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  PanelRight,
  Columns2,
  WalletCards,
  Building2,
  Check,
  CheckSquare,
  CircleHelp,
  CloudCheck,
  CloudUpload,
  Copy,
  Download,
  Ellipsis,
  FilePlus2,
  Flag,
  FolderInput,
  FolderPlus,
  FolderUp,
  Globe2,
  Hand,
  History,
  Info,
  LayoutGrid,
  LogOut,
  PenLine,
  RotateCcw,
  Send,
  Settings,
  Star,
  Trash2,
  Upload,
  X,
  UserRound,
  UsersRound,
  ShieldAlert,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import type { Item, Space } from '../lib/types'
import { label } from '../lib/model'
import { sorts } from '../lib/useFilters'
import { Popup } from './Popup'
import type { Action } from './Actions'
import { canCompare } from '../lib/compare'

export type MenuState = { kind: string; rect: DOMRect; opener: HTMLButtonElement; id?: string }

export function PageMenu(p: {
  menu: MenuState
  close: () => void
  space: Space
  switchTo: (v: Space) => void
  connected: boolean
  who: string
  busy: boolean
  /** The open folder, if any. */
  folderName?: string
  /** Whether this person's team has a workspace here. */
  teamOpen: boolean
  sort: { by: string; asc: boolean; set: (by: string) => void; setAsc: (asc: boolean) => void }
  /** The file or folder this menu is about, and what its rows do. */
  file?: Item
  home: boolean
  publicView: boolean
  mayManage: boolean
  mayEdit: boolean
  isSelected: boolean
  /** Whether anyone else can open the file. */
  shared: boolean
  select: () => void
  restore: () => void
  download: () => void
  star: () => void
  offline: () => void
  inspect: () => void
  /** Tell DonLoft about a file someone shared with this person. */
  report: () => void
  /** Open the file with its versions, or with two of them side by side. */
  view: (what: 'versions' | 'compare') => void
  ask: (a: Action, ids: string[]) => void
  picker: (kind: 'folder' | 'files') => void
  notify: (message: string) => void
  go: (dest: string) => void
  show: (modal: string) => void
  showTransfers: () => void
  /** Shared with me: give up my access, or add a new version. */
  leave: () => void
  update: () => void
  /** Ask for more than I have. */
  more: () => void
}) {
  const { menu, space, connected, who, busy, home, publicView, mayManage, file: cur } = p
  /** A department's own folder is for managers only. */
  const ownChange = !cur?.department || mayManage
  const menuBtn = (icon: ReactNode, txt: string, fn: () => void, red = false) => (
    <button
      key={txt}
      className={'menu-row' + (red ? ' red' : '')}
      onClick={() => {
        p.close()
        fn()
      }}
    >
      {icon}
      {txt}
    </button>
  )
  // My own file: what people do most, and the rest behind More.
  const own = !!cur && !cur.trash && !cur.from && !publicView
  const [all, showAll] = useState(false)
  const rest = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (all) rest.current?.querySelector('button')?.focus()
  }, [all])
  const select =
    cur && menuBtn(<CheckSquare />, p.isSelected ? 'Deselect' : 'Select', () => p.select())
  const star =
    cur && menuBtn(<Star />, cur.star ? 'Remove from Starred' : 'Add to Starred', () => p.star())
  const offline =
    cur &&
    !cur.folder &&
    !(connected && space === 'cetech') &&
    ((cur.from === undefined && !cur.sensitive) || cur.offline) &&
    menuBtn(
      <CloudCheck />,
      cur.offline ? 'Remove from Offline' : 'Make available offline',
      p.offline,
    )
  const menuWidth = 248
  const menuPos = {
    left: Math.max(
      8,
      Math.min(
        window.innerWidth - menuWidth - 10,
        menu.kind === 'space' ? menu.rect.left : menu.rect.right - menuWidth,
      ),
    ),
    // Popup moves itself up when it would run off the screen.
    top: menu.rect.bottom + 7,
  }
  return (
    <Popup style={menuPos} close={p.close}>
      {menu.kind === 'add' && (
        <>
          <small>
            {label(space)} · {p.folderName || 'Private'}
          </small>
          {menuBtn(<FolderPlus />, 'New folder', () => p.ask('new', []))}
          {menuBtn(<FilePlus2 />, 'Upload files', () => p.picker('files'))}
          {menuBtn(<FolderUp />, 'Upload folder', () => p.picker('folder'))}
          {menuBtn(<CloudUpload />, 'Transfers', () => p.showTransfers())}
        </>
      )}
      {menu.kind === 'upload' && (
        <>
          {menuBtn(<FilePlus2 />, 'Upload files', () => p.picker('files'))}
          {menuBtn(<FolderUp />, 'Upload folder', () => p.picker('folder'))}
          {menuBtn(<CloudUpload />, 'Transfers', () => p.showTransfers())}
          <hr />
          {!connected && <small>Local preview · 200 MB per file</small>}
        </>
      )}
      {menu.kind === 'space' && (
        <>
          <small>Switch workspace</small>
          {(connected && !p.teamOpen
            ? ['personal' as const]
            : ['personal' as const, 'cetech' as const]
          ).map((s) =>
            menuBtn(
              s === space ? <Check /> : s === 'personal' ? <UserRound /> : <Building2 />,
              label(s),
              () => p.switchTo(s),
            ),
          )}
          {connected && (
            <>
              <hr />
              {menuBtn(
                <UsersRound />,
                p.teamOpen ? 'Team members' : 'Use DonLoft with a team',
                () => p.go('team'),
              )}
            </>
          )}
        </>
      )}
      {menu.kind === 'account' && (
        <>
          <div className="profile">
            {connected ? (
              <span className="avatar initials" aria-hidden="true">
                {(who || '?').slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <img className="avatar" src="/media/emmanuel.jpg" alt="" />
            )}
            <div>
              <b>{connected ? who : 'Emmanuel'}</b>
              <small>
                {label(space)} · {connected ? 'AccessLobby account' : 'Local preview'}
              </small>
            </div>
          </div>
          <hr />
          {menuBtn(<WalletCards />, 'Plan & billing', () => p.go('billing'))}
          {menuBtn(<Globe2 />, 'DonLoft website', () =>
            busy ? p.notify('Finish or cancel active transfers first.') : p.go('welcome'),
          )}
          {menuBtn(<Settings />, 'Settings', () => p.show('settings'))}
          {menuBtn(<CloudUpload />, 'Transfers', () => p.showTransfers())}
          {menuBtn(<CircleHelp />, 'Help', () => p.show('help'))}
          {menuBtn(<LogOut />, 'Sign out', () => p.show('exit'))}
        </>
      )}
      {menu.kind === 'sort' && (
        <>
          <small>Sort by</small>
          {sorts.map((s) =>
            menuBtn(s === p.sort.by ? <Check /> : <span />, s, () => {
              p.sort.set(s)
              p.sort.setAsc(s === 'Name' || s === 'Type')
            }),
          )}
          <hr />
          {menuBtn(
            p.sort.asc ? <ArrowDown /> : <ArrowUp />,
            p.sort.asc ? 'Sort descending' : 'Sort ascending',
            () => p.sort.setAsc(!p.sort.asc),
          )}
        </>
      )}
      {cur && (
        <>
          <small className="menu-name">{cur.name}</small>
          {!home && !own && select}
          {cur.trash ? (
            <>
              {menuBtn(<RotateCcw />, 'Restore', () => p.restore())}
              {mayManage &&
                menuBtn(<Trash2 />, 'Delete forever', () => p.ask('purge', [cur.id]), true)}
            </>
          ) : (
            <>
              {!own &&
                publicView &&
                !cur.from &&
                menuBtn(<Globe2 />, 'Manage publication', () => p.ask('publish', [cur.id]))}
              {own && connected && menuBtn(<Send />, 'Send', () => p.ask('send', [cur.id]))}
              {!(cur.share && (cur.folder || cur.share.role === 'viewer')) &&
                menuBtn(<Download />, 'Download', () => p.download())}
              {!cur.folder &&
                cur.share?.role === 'editor' &&
                menuBtn(<Upload />, 'Upload a new version', () => p.update())}
              {!own && star}
              {!own && offline}
              {cur.share &&
                cur.share.role !== 'editor' &&
                menuBtn(<Hand />, 'Ask for more access', () => p.more())}
              {connected &&
                cur.share &&
                !cur.folder &&
                menuBtn(<Flag />, 'Report to DonLoft', () => p.report())}
              {cur.share && menuBtn(<X />, 'Remove from my list', () => p.leave())}
              {own && (
                <>
                  {(!cur.folder || connected) &&
                    menuBtn(<UsersRound />, connected || p.shared ? 'Manage access' : 'Share', () =>
                      p.ask('share', [cur.id]),
                    )}
                  {ownChange && menuBtn(<PenLine />, 'Rename', () => p.ask('rename', [cur.id]))}
                  {ownChange &&
                    !cur.department &&
                    menuBtn(<FolderInput />, 'Move', () => p.ask('move', [cur.id]))}
                  {ownChange &&
                    menuBtn(<Trash2 />, 'Move to Trash', () => p.ask('trash', [cur.id]), true)}
                  <hr />
                  {!all && (
                    <button
                      className="menu-row"
                      aria-expanded={false}
                      onClick={() => showAll(true)}
                    >
                      <Ellipsis />
                      More
                    </button>
                  )}
                </>
              )}
              {own && all && (
                <div ref={rest} role="group" aria-label="More actions">
                  {!home && select}
                  {!cur.folder && menuBtn(<PanelRight />, 'Inspect file', () => p.inspect())}
                  {star}
                  {offline}
                  {!cur.folder && (
                    <>
                      {!cur.sensitive &&
                        (!connected || cur.publicId) &&
                        menuBtn(<Globe2 />, cur.publicId ? 'Manage publication' : 'Publish', () =>
                          p.ask('publish', [cur.id]),
                        )}
                      {menuBtn(<LayoutGrid />, connected ? 'Give to an app' : 'Use in app', () =>
                        p.ask('peer', [cur.id]),
                      )}
                      {menuBtn(<History />, 'Versions', () => p.view('versions'))}
                      {canCompare(cur) &&
                        menuBtn(<Columns2 />, 'Compare versions', () => p.view('compare'))}
                    </>
                  )}
                  {connected &&
                    p.mayEdit &&
                    menuBtn(
                      <ShieldAlert />,
                      cur.sensitive ? 'Sensitive document' : 'Mark as sensitive',
                      () => p.ask('sensitive', [cur.id]),
                    )}
                  {connected &&
                    space === 'cetech' &&
                    mayManage &&
                    cur.folder &&
                    !cur.parent &&
                    menuBtn(
                      <Building2 />,
                      cur.department ? 'Who can open it' : 'Make a department',
                      () => p.ask('department', [cur.id]),
                    )}
                  {menuBtn(<Copy />, 'Copy', () => p.ask('copy', [cur.id]))}
                  {menuBtn(<Info />, 'Details & tags', () => p.ask('details', [cur.id]))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </Popup>
  )
}
