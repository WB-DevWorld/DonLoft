'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  Check,
  Download,
  File,
  FileJson,
  Files,
  FileText,
  Film,
  HardDrive,
  History,
  Image as ImageIcon,
  Music2,
  Trash2,
  WalletCards,
} from 'lucide-react'
import { bytes, latest, type Item, type Space } from '../lib/types'
import { capacity as localCapacity, category, label, occupied } from '../lib/model'
import { connected, type RemoteSession } from '../lib/remote'
import { saveAs } from '../lib/blobs'
import { workspaceExport, exportLimit } from '../lib/export'
import type { UsageHistory } from '../lib/api'
import CleanUp from './CleanUp'
import MoveOut from './MoveOut'
import UsageMonths from './UsageMonths'
import './operator.css'
import { Modal, TypeIcon } from './Visual'
import './storage-plan.css'

export type Quota = {
  used: number
  limit: number
  maxUpload?: number
  plan?: string
  /** Days in Trash; null when nothing leaves it by itself. */
  trashDays?: number | null
}

type Props = {
  items: Item[]
  space: Space
  notify: (message: string) => void
  go: (destination: string) => void
  billing?: boolean
  onOpen?: (id: string) => void
  /** Connected mode: what the server counts for this workspace. */
  quota?: Quota
  /** Connected mode: the session, and how to read a file again whose earlier versions are gone. */
  cleanup?: { session: RemoteSession; changed: (fileId: string) => Promise<void> }
  /** Connected mode: usage by month, as the server measured it. */
  loadMonths?: () => Promise<UsageHistory>
  /** Connected mode: everything to export, read from the server when the export opens. */
  loadExport?: () => Promise<Item[]>
  /** Why this person can't export the workspace, if they can't. */
  exportBy?: string
  /** Connected mode: the open session, for copying the workspace to the owner's own storage. */
  session?: RemoteSession | null
  changed?: () => void
}

const categories = [
  ['Images', ImageIcon, '#3572ea'],
  ['Documents', FileText, '#039678'],
  ['Video', Film, '#8660db'],
  ['Audio', Music2, '#d94677'],
  ['Other', File, '#768196'],
] as const

const count = (n: number, noun: string) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's')

function ExportDialog({
  items,
  space,
  notify,
  loadExport,
  close,
}: Pick<Props, 'items' | 'space' | 'notify' | 'loadExport'> & { close: () => void }) {
  // Freeze the set while the dialog is open, so each ZIP part uses the same paths.
  const [snapshot, freeze] = useState(loadExport ? undefined : items)
  const [unread, setUnread] = useState(false)
  const [load] = useState(() => loadExport)
  useEffect(() => {
    let open = true
    load?.().then(
      (all) => open && freeze(all),
      () => open && setUnread(true),
    )
    return () => {
      open = false
    }
  }, [load])
  const [includeTrash, include] = useState(false)
  const [includePolicy, setPolicy] = useState(false)
  const [busy, setBusy] = useState(0)
  const [status, report] = useState('')
  const [error, fail] = useState('')
  const [requested, mark] = useState<number[]>([])
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const result = useMemo(() => {
    if (!snapshot) return {}
    try {
      const source = connected ? 'DonLoft' : undefined
      return { plan: workspaceExport(snapshot, space, includeTrash, includePolicy, source) }
    } catch (e) {
      return { message: e instanceof Error ? e.message : 'Could not read the local catalogue.' }
    }
  }, [snapshot, space, includeTrash, includePolicy])
  const plan = result.plan
  const entries = plan?.catalogue.entries || []
  const files = entries.filter((e) => e.kind === 'file')
  const versions = files.reduce((n, x) => n + x.versions.length, 0)
  const base =
    'DonLoft-' +
    label(space) +
    '-' +
    plan?.catalogue.createdAt.slice(0, 10) +
    (includeTrash ? '-with-trash' : '') +
    (includePolicy ? '-private-policy' : '')
  const hasTrash = snapshot?.some((x) => x.trash)

  function dismiss() {
    abort.current?.abort()
    close()
  }
  async function download(part: number) {
    if (!plan || busy) return
    const controller = new AbortController()
    abort.current = controller
    setBusy(part)
    fail('')
    report('Preparing files…')
    try {
      const data = await plan.archive(part, {
        signal: controller.signal,
        progress: (n, total) => report('Preparing ' + n + ' of ' + count(total, 'version') + '…'),
      })
      if (controller.signal.aborted) return
      const suffix = plan.parts.length > 1 ? '-part-' + part + '-of-' + plan.parts.length : ''
      saveAs(data, base + suffix + '.zip')
      mark((prev) => [...prev, part])
      if (plan.parts.length === 1) {
        notify('ZIP download requested. Check your downloads.')
        close()
      } else report('Download requested for part ' + part + '.')
    } catch (e) {
      if (!controller.signal.aborted) {
        report('')
        fail(
          (e instanceof Error ? e.message : 'Export could not finish.') +
            ' This part was not downloaded. Check your files and try again.',
        )
      }
    } finally {
      if (!controller.signal.aborted) setBusy(0)
      abort.current = null
    }
  }
  function catalogue() {
    if (!plan) return
    try {
      saveAs(
        new Blob([JSON.stringify(plan.catalogue, null, 2)], { type: 'application/json' }),
        base + '-catalogue.json',
      )
      report('Catalogue download requested. This JSON contains metadata only.')
      fail('')
    } catch {
      fail('Could not download the catalogue. Check browser downloads and try again.')
    }
  }
  return (
    <Modal title="Export workspace" close={dismiss}>
      <div className="dl-export">
        <h3>{label(space)}</h3>
        <p>
          Keep a copy of your folders, files and earlier versions. Each ZIP includes a manifest with
          names, tags and checksums. Repeated versions are written separately and may increase the
          ZIP size.
        </p>
        <div className="dl-export-summary" role={plan ? undefined : 'status'}>
          <Archive size={22} />
          <div>
            <strong>
              {plan || !load
                ? count(files.length, 'file') + ' · ' + count(versions, 'version')
                : unread || result.message
                  ? 'Your files could not be listed'
                  : 'Listing your files and their versions…'}
            </strong>
            <small>
              {count(entries.length - files.length, 'folder')} ·{' '}
              {bytes(plan?.parts.reduce((n, p) => n + p.bytes, 0) ?? 0)} of content
            </small>
          </div>
        </div>
        {hasTrash && (
          <label className="dl-export-trash">
            <input
              type="checkbox"
              disabled={!!busy}
              checked={includeTrash}
              onChange={(e) => {
                include(e.target.checked)
                report('')
                fail('')
                mark([])
              }}
            />
            Include items in Trash
          </label>
        )}
        <label className="dl-export-trash">
          <input
            type="checkbox"
            checked={includePolicy}
            disabled={!!busy}
            aria-describedby="dl-policy-details"
            onChange={(e) => {
              setPolicy(e.target.checked)
              report('')
              fail('')
              mark([])
            }}
          />
          Include access details for migration
        </label>
        <p id="dl-policy-details" className={includePolicy ? 'dl-policy-enabled' : undefined}>
          {includePolicy ? (
            <>
              <strong>Keep these downloads private.</strong> The ZIP and catalogue include recipient
              emails, roles, app uses and publication settings for{' '}
              {count(entries.filter((e) => e.policy).length, 'item')}. Verify permissions before
              recreating access elsewhere. Collections, app records and link tokens stay out.
            </>
          ) : (
            'Files shared with you and access details stay out. Anyone with the ZIP can read its files.'
          )}
        </p>
        {plan && !entries.length && (
          <p className="hint">There’s nothing to export with this selection.</p>
        )}
        {plan && entries.length > 0 && (
          <>
            {plan.leftOut > 0 && (
              <p>
                {plan.leftOut === 1
                  ? '1 version is left out because it is'
                  : plan.leftOut + ' versions are left out because they are'}{' '}
                being checked for viruses or blocked. The list inside the download names each one.
              </p>
            )}
            {plan.parts.length > 1 && (
              <p>
                Download all {plan.parts.length} parts for a complete copy. Each holds up to{' '}
                {bytes(exportLimit)} of file data
                {plan.parts.some((p) => p.bytes > exportLimit)
                  ? '; a larger file has a part to itself.'
                  : '.'}
              </p>
            )}
            {plan.parts.map((p, i) => (
              <button
                key={i}
                className={'btn ' + (requested.includes(i + 1) ? '' : 'primary')}
                disabled={!!busy}
                onClick={() => download(i + 1)}
              >
                {requested.includes(i + 1) ? <Check /> : <Download />}
                {busy === i + 1
                  ? 'Preparing ZIP…'
                  : plan.parts.length === 1
                    ? 'Download ZIP'
                    : 'ZIP part ' + (i + 1) + ' · ' + bytes(p.bytes)}
              </button>
            ))}
            <button className="btn" disabled={!!busy} onClick={catalogue}>
              <FileJson />
              Catalogue only (.json)
            </button>
          </>
        )}
        {status && <p role="status">{status}</p>}
        {(error || result.message || unread) && (
          <p role="alert" className="red">
            {error ||
              result.message ||
              'Could not read your files from DonLoft. Check your connection, close this and try again.'}
          </p>
        )}
        {busy > 0 && (
          <button className="textbtn" onClick={dismiss}>
            Cancel export
          </button>
        )}
      </div>
    </Modal>
  )
}

export default function StoragePlan(props: Props) {
  // A workspace switch closes an in-progress local export and clears filters.
  return <WorkspaceStorage key={props.space} {...props} />
}

function WorkspaceStorage({
  items,
  space,
  go,
  notify,
  onOpen,
  billing,
  quota,
  cleanup,
  loadMonths,
  loadExport,
  exportBy,
  session,
  changed,
}: Props) {
  const capacity = quota?.limit ?? localCapacity
  const [filter, pick] = useState('All files')
  const [expanded, expand] = useState(false)
  const [show, exporting] = useState(false)
  const owned = items.filter((x) => x.space === space && x.from === undefined)
  const used = quota?.used ?? occupied(owned)
  const trash = occupied(owned.filter((x) => x.trash))
  const files = owned.filter((x) => !x.folder && !x.trash)
  const current = files.reduce((n, x) => n + (latest(x)?.size ?? 0), 0)
  const previous = Math.max(0, used - current - trash)
  const groups = categories
    .map(([name, Icon, color]) => {
      const matches = files.filter((x) => category(x) === name)
      return { name, Icon, color, total: occupied(matches), length: matches.length }
    })
    .filter((g) => g.length > 0)
  const largest = files
    .filter((x) => filter === 'All files' || category(x) === filter)
    .map((x) => ({ x, total: occupied([x]) }))
    .sort((a, b) => b.total - a.total)
  const size = (n: number) => Math.min(100, (100 * n) / capacity) + '%'
  function choose(name: string) {
    pick(name)
    expand(false)
  }
  return (
    <div className="dl-storage">
      <section className="dl-storage-summary" aria-label="Workspace usage">
        <div className="dl-storage-top">
          <div>
            <span className="dl-storage-context">
              <HardDrive size={17} />
              {label(space)} workspace
            </span>
            <h2>
              <strong>{bytes(used)}</strong> of {bytes(capacity)} used
            </h2>
          </div>
          <div className="dl-storage-actions">
            <button className="btn" onClick={() => go(billing ? 'storage' : 'billing')}>
              {billing ? <HardDrive /> : <WalletCards />}
              {billing ? 'View storage' : 'Plan & billing'}
            </button>
            {exportBy ? (
              <small>{exportBy}</small>
            ) : (
              <button className="btn primary" onClick={() => exporting(true)}>
                <Download />
                Export workspace
              </button>
            )}
          </div>
        </div>
        <div
          className="dl-storage-meter"
          role="meter"
          aria-label="Workspace storage used"
          aria-valuemin={0}
          aria-valuenow={used}
          aria-valuemax={capacity}
          aria-valuetext={bytes(used) + ' of ' + bytes(capacity)}
        >
          <span style={{ width: size(used), minWidth: used ? '2px' : 0 }} />
        </div>
        <div className="dl-storage-stats">
          <span>
            <Files />
            Current files <b>{bytes(current)}</b>
          </span>
          <span>
            <History />
            Earlier versions <b>{bytes(previous)}</b>
          </span>
          <button onClick={() => go('trash')}>
            <Trash2 />
            Trash <b>{bytes(trash)}</b>
          </button>
        </div>
        {used >= capacity * 0.9 && (
          <p className="dl-storage-full">
            <b>{used >= capacity ? 'This workspace is full.' : 'This workspace is almost full.'}</b>{' '}
            {used >= capacity
              ? 'New uploads are refused. '
              : 'Uploads that do not fit are refused. '}
            To make room, {trash > 0 ? 'empty Trash or ' : ''}move files you no longer need to Trash
            and delete them there forever
            {connected && previous > 0 && ', or delete earlier versions below'}.
          </p>
        )}
      </section>
      {!billing && session && !exportBy && (
        <MoveOut
          key={session.scope}
          session={session}
          notify={notify}
          changed={changed}
          folders={owned.filter((x) => x.folder && !x.trash && !x.parent)}
        />
      )}
      {billing ? (
        <section className="dl-billing">
          <h2>{connected ? (quota?.plan ?? 'Free during early access') : 'Free preview'}</h2>
          <p>
            {connected
              ? 'Your files are stored on DonLoft’s servers. DonLoft takes no payments, so there’s nothing to pay and no automatic charge. Paid plans will be announced before they start.'
              : 'This workspace uses your browser’s storage. There’s no payment method, renewal or automatic charge.'}
          </p>
          <dl>
            <div>
              <dt>Amount due</dt>
              <dd>USD $0.00</dd>
            </div>
            <div>
              <dt>Workspace limit</dt>
              <dd>{bytes(capacity)}</dd>
            </div>
            <div>
              <dt>Maximum upload</dt>
              <dd>{bytes(quota?.maxUpload ?? exportLimit)} per file</dd>
            </div>
            <div>
              <dt>Invoices</dt>
              <dd>None</dd>
            </div>
          </dl>
          {loadMonths && <UsageMonths load={loadMonths} />}
          <h3>How space is counted</h3>
          <p>
            Restoring an earlier version adds a history entry without using more space. A new upload
            or an independent copy uses storage. Sharing, publishing and app access do not duplicate
            your file. Items in Trash count until permanently removed.
          </p>
          <h3>Keeping your files</h3>
          <p>
            {connected
              ? space === 'cetech'
                ? 'Files belong to ' +
                  label(space) +
                  ' and stay with it when a member leaves. Its managers can export a copy at any time.'
                : 'Your files stay in your account on any device you sign in to. Export a copy at any time.'
              : 'Available device space can be lower than the workspace limit. Export a copy before clearing site data, changing browsers or moving to another device.'}
          </p>
        </section>
      ) : (
        <>
          <div className="dl-storage-columns">
            <section aria-label="Filter by file type">
              <h2>Usage by type</h2>
              <div className="dl-storage-breakdown" aria-hidden="true">
                {groups.map((g) => (
                  <span
                    key={g.name}
                    style={{
                      background: g.color,
                      width: (g.total / (used - trash || 1)) * 100 + '%',
                    }}
                  />
                ))}
              </div>
              <button
                className="dl-storage-type"
                aria-pressed={filter === 'All files'}
                onClick={() => choose('All files')}
              >
                <Files size={18} />
                All files <span>{bytes(used - trash)}</span>
              </button>
              {groups.map(({ name, Icon, color, total }) => (
                <button
                  key={name}
                  className="dl-storage-type"
                  aria-pressed={filter === name}
                  onClick={() => choose(name)}
                >
                  <Icon size={18} color={color} />
                  {name}
                  <span>{bytes(total)}</span>
                </button>
              ))}
              <p>
                Each stored version counts once per file. Restoring it takes no extra space. Copies
                use their own allowance. Trash counts separately. Incoming shares are free.
              </p>
            </section>
            <section aria-label="Largest files">
              <div className="dl-storage-list-heading">
                <h2>{filter === 'All files' ? 'Largest files' : filter + ' by size'}</h2>
                <small>{count(largest.length, 'file')}</small>
              </div>
              {largest.slice(0, expanded ? undefined : 5).map(({ x, total }) => {
                const parent = owned.find((y) => y.id === x.parent)
                return (
                  <button
                    className="dl-storage-file"
                    key={x.id}
                    onClick={() =>
                      onOpen ? onOpen(x.id) : go(parent ? 'private/' + parent.id : 'private')
                    }
                  >
                    <span className="dl-storage-icon">
                      <TypeIcon x={x} />
                    </span>
                    <span className="dl-storage-filename">
                      {x.name}
                      <small>
                        {parent?.name || 'Private'} · {count(x.versions.length, 'version')}
                      </small>
                    </span>
                    <span className="dl-storage-bytes">{bytes(total)}</span>
                  </button>
                )
              })}
              {largest.length > 5 && (
                <button
                  className="textbtn"
                  aria-expanded={expanded}
                  onClick={() => expand(!expanded)}
                >
                  {expanded ? 'Show fewer files' : 'Show all ' + count(largest.length, 'file')}
                </button>
              )}
              {!largest.length && (
                <div className="dl-storage-empty">
                  <p>No files in this view.</p>
                  <button
                    className="textbtn"
                    onClick={() => (filter === 'All files' ? go('private') : choose('All files'))}
                  >
                    {filter === 'All files' ? 'Open Private' : 'Show all files'}
                  </button>
                </div>
              )}
            </section>
          </div>
          {cleanup && (
            <CleanUp
              key={cleanup.session.scope}
              {...cleanup}
              trash={{
                // What someone put in Trash: the contents of a trashed folder go with it.
                items: owned.filter((x) => x.trash).length,
                bytes: trash,
              }}
              notify={notify}
              go={go}
            />
          )}
          {!connected && (
            <p className="dl-storage-local">
              Files stay in this browser. Your device may have less space than the preview allows.
            </p>
          )}
        </>
      )}
      {show && (
        <ExportDialog
          items={owned}
          loadExport={loadExport}
          space={space}
          notify={notify}
          close={() => exporting(false)}
        />
      )}
    </div>
  )
}
