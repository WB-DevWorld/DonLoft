'use client'
// Which storage keeps which files, for operators (docs/ops/storage.md). New files follow the rules
// at once. Files already stored follow only after an operator has seen how much would move.
import { useCallback, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import type { OperatorUsage, PlanList, StorageRule, StorageRules as Rules } from '../lib/api'
import { inGB, parseGB } from '../lib/operator'
import type { RemoteSession } from '../lib/remote'
import { OLD_COPY_DAYS } from '../lib/oldCopies'
import { catchesAll, newRule, ruleWords, storeLabel, swap } from '../lib/storageRules'
import { bytes } from '../lib/types'
import { ownerOf } from './Operator'
import { useServer, Waiting } from './useServer'
import { Modal } from './Visual'
import './storage-rules.css'

type Api = RemoteSession['api']
type Loaded = { storage: Rules; usage: OperatorUsage; plans: PlanList }
const amount = (n: { files: number; bytes: number }) =>
  n.files.toLocaleString() + (n.files === 1 ? ' file, ' : ' files, ') + bytes(n.bytes)

export default function StorageRules({
  api,
  notify,
}: {
  api: Api
  notify: (message: string) => void
}) {
  const read = useCallback(async () => {
    const [storage, usage, plans] = await Promise.all([
      api.storageRules(),
      api.allUsage(),
      api.plans(),
    ])
    return { storage, usage, plans }
  }, [api])
  const { data, error, reload } = useServer<Loaded>(read)
  const [editing, edit] = useState<StorageRule>()
  const [busy, setBusy] = useState(false)
  if (!data) return <Waiting {...{ error, reload }} />
  const { storage, usage, plans } = data
  const { rules, stores, toDo } = storage
  const label = (id: string) => storeLabel(stores, id)
  const names = {
    workspace: (id: string) => {
      const w = usage.workspaces.find((x) => x.scopeId === id)
      return w ? ownerOf(w) + '’s workspace' : 'a workspace not listed here'
    },
    plan: (id: string) => plans.items.find((p) => p.id === id)?.name ?? 'removed',
  }
  async function run(work: () => Promise<unknown>, message: string) {
    setBusy(true)
    try {
      await work()
      notify(message)
      return true
    } catch (e) {
      notify((e as Error).message)
      return false
    } finally {
      await reload()
      setBusy(false)
    }
  }
  const save = (next: StorageRule[], message: string) =>
    run(() => api.saveStorageRules(storage.revision, next), message)
  const main = stores.find((s) => s.main)!
  const waiting = toDo.move.files + toDo.copy.files + toDo.previews.files
  if (stores.length < 2 && !rules.length)
    return (
      <section className="op-card">
        <h2>One storage is set up</h2>
        <p>
          Every file goes to {label(main.id)}. With a second one, you can choose here which files go
          where, keep second copies, and move files between them. Storage is added in the server’s
          settings; the guide is docs/ops/storage.md.
        </p>
      </section>
    )
  const shadowed = rules.findIndex((r) => r.what === 'files' && catchesAll(r))
  return (
    <>
      <section className="op-card">
        <div className="op-heading">
          <h2>Rules</h2>
          <button className="btn" onClick={() => edit(newRule(stores[1]?.id ?? main.id))}>
            <Plus /> Add rule
          </button>
        </div>
        <p>
          The first rule that fits a file decides where it is kept. New files follow the rules at
          once. People never see where their files are kept, and links do not change when files
          move.
        </p>
        {error && <p role="alert">{error}</p>}
        <ol className="op-rules">
          {rules.map((r, i) => (
            <li key={r.id}>
              <div>
                <strong>{r.name}</strong>
                <span>
                  {ruleWords(r, names)}: kept on {label(r.storage)}
                  {r.secondCopy && ', with a second copy on ' + label(r.secondCopy)}.
                </span>
                {shadowed >= 0 && i > shadowed && r.what === 'files' && (
                  <span className="op-problem">
                    Never used, because “{rules[shadowed].name}” above fits every file.
                  </span>
                )}
              </div>
              <div className="op-rule-actions">
                <button
                  className="icon"
                  aria-label={'Move ' + r.name + ' up'}
                  disabled={busy || i === 0}
                  onClick={() => save(swap(rules, i, i - 1), 'Order changed')}
                >
                  <ArrowUp aria-hidden="true" />
                </button>
                <button
                  className="icon"
                  aria-label={'Move ' + r.name + ' down'}
                  disabled={busy || i === rules.length - 1}
                  onClick={() => save(swap(rules, i, i + 1), 'Order changed')}
                >
                  <ArrowDown aria-hidden="true" />
                </button>
                <button className="textbtn" aria-label={'Change ' + r.name} onClick={() => edit(r)}>
                  Change
                </button>
              </div>
            </li>
          ))}
        </ol>
        <p className="op-note">
          {rules.length ? 'Everything else' : 'Every file'} is kept on {label(main.id)}, the main
          storage, without a second copy.
        </p>
      </section>
      <section className="op-card">
        <div className="op-heading">
          <h2>Files already stored</h2>
          <button className="btn" disabled={busy} onClick={reload}>
            Check again
          </button>
        </div>
        {waiting ? (
          <>
            <p>
              {storage.moving
                ? 'Files are being moved to follow the rules. Still to do:'
                : 'These do not follow the rules yet. Nothing moves until you start it.'}
            </p>
            <dl className="op-list">
              {toDo.move.files > 0 && (
                <div>
                  <dt>To move</dt>
                  <dd>{amount(toDo.move)}</dd>
                </div>
              )}
              {toDo.copy.files > 0 && (
                <div>
                  <dt>Second copies to make</dt>
                  <dd>{amount(toDo.copy)}</dd>
                </div>
              )}
              {toDo.previews.files > 0 && (
                <div>
                  <dt>Photo previews to move</dt>
                  <dd>{amount(toDo.previews)}</dd>
                </div>
              )}
            </dl>
          </>
        ) : (
          <p>Every file is where the rules want it.</p>
        )}
        <p>
          Each copy is read back and checked before DonLoft uses it. The old copy stays for{' '}
          {OLD_COPY_DAYS} days, so that an older backup can still find it. Both storages charge for
          it until then, and providers may charge for the download.
        </p>
        <button
          className={storage.moving ? 'btn' : 'btn primary'}
          disabled={busy}
          onClick={() =>
            run(
              () => api.moveStorage(storage.revision, !storage.moving),
              storage.moving ? 'Moving stopped' : 'Moving started',
            )
          }
        >
          {storage.moving ? 'Stop moving files' : 'Start moving files'}
        </button>
        <p className="op-note">
          {storage.moving
            ? 'It also keeps files in line later, for example when one goes to Trash. Changing a rule stops it.'
            : 'Second copies are made only while this is on, for new files too.'}
        </p>
        {storage.problems.length > 0 && (
          <>
            <h3>Could not be moved or copied</h3>
            <ul>
              {storage.problems.map((p) => (
                <li key={p.reason}>
                  {p.count.toLocaleString()} {p.count === 1 ? 'file' : 'files'}: {p.reason}
                </li>
              ))}
            </ul>
            <p className="op-note">
              They stay where they are and are tried again, later each time.
            </p>
          </>
        )}
        {(storage.secondCopies.files > 0 || storage.leftBehind.files > 0) && (
          <dl className="op-list">
            <div>
              <dt>Second copies</dt>
              <dd>{amount(storage.secondCopies)}</dd>
            </div>
            <div>
              <dt>Old copies, removed after {OLD_COPY_DAYS} days</dt>
              <dd>{amount(storage.leftBehind)}</dd>
            </div>
          </dl>
        )}
      </section>
      {editing && (
        <RuleEditor
          rule={editing}
          known={rules.some((r) => r.id === editing.id)}
          {...{ stores, plans, usage, label }}
          moving={storage.moving}
          close={() => edit(undefined)}
          remove={async () => {
            if (
              await save(
                rules.filter((r) => r.id !== editing.id),
                'Rule removed',
              )
            )
              edit(undefined)
          }}
          save={async (r) => {
            const next = rules.some((x) => x.id === r.id)
              ? rules.map((x) => (x.id === r.id ? r : x))
              : [...rules, r]
            if (await save(next, 'Rule saved')) edit(undefined)
          }}
          busy={busy}
        />
      )}
    </>
  )
}

function RuleEditor({
  rule,
  known,
  stores,
  plans,
  usage,
  label,
  moving,
  close,
  save,
  remove,
  busy,
}: {
  rule: StorageRule
  known: boolean
  stores: Rules['stores']
  plans: PlanList
  usage: OperatorUsage
  label: (id: string) => string
  moving: boolean
  close: () => void
  save: (r: StorageRule) => Promise<void>
  remove: () => Promise<void>
  busy: boolean
}) {
  const [r, set] = useState(rule)
  const [size, setSize] = useState(rule.minBytes ? inGB(rule.minBytes) : '')
  const [days, setDays] = useState(rule.minAgeDays ? String(rule.minAgeDays) : '')
  const [error, fail] = useState('')
  const change = (part: Partial<StorageRule>) => set({ ...r, ...part })
  const files = r.what === 'files'
  const who = r.workspaceId
    ? 'w:' + r.workspaceId
    : r.planId
      ? 'p:' + r.planId
      : (r.workspaceKind ?? '')
  function choose(value: string) {
    const [kind, id] = value.split(/:(.*)/)
    change({
      workspaceId: kind === 'w' ? id : null,
      planId: kind === 'p' ? id : null,
      workspaceKind: id || !value ? null : (value as StorageRule['workspaceKind']),
    })
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const minBytes = size.trim() ? parseGB(size) : null
    const minAgeDays = days.trim() ? Number(days) : null
    if (files && minBytes !== null && !minBytes) return fail('Give the size in GB, such as 0.5.')
    if (
      files &&
      minAgeDays !== null &&
      !(Number.isInteger(minAgeDays) && minAgeDays > 0 && minAgeDays <= 36500)
    )
      return fail('Give the days as a whole number, such as 90.')
    if (files && r.secondCopy === r.storage)
      return fail('Choose another storage for the second copy.')
    fail('')
    void save({
      ...r,
      name: r.name.trim(),
      ...(files
        ? { minBytes: minBytes ?? null, minAgeDays }
        : {
            secondCopy: null,
            media: null,
            minBytes: null,
            state: null,
            publicOnly: false,
            minAgeDays: null,
          }),
    })
  }
  return (
    <Modal title={known ? 'Change rule' : 'Add rule'} close={close}>
      <form className="op-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            autoFocus
            maxLength={80}
            placeholder="Such as Old versions"
            value={r.name}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <label>
          Keep them on
          <select value={r.storage} onChange={(e) => change({ storage: e.target.value })}>
            {!stores.some((s) => s.id === r.storage) && (
              <option value={r.storage}>{label(r.storage)}</option>
            )}
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s.id)}
                {s.main ? ' (main)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          What
          <select
            value={files ? (r.media ?? 'files') : 'previews'}
            onChange={(e) => {
              const v = e.target.value
              change({
                what: v === 'previews' ? 'previews' : 'files',
                media: v === 'files' || v === 'previews' ? null : (v as StorageRule['media']),
              })
            }}
          >
            <option value="files">All kinds of files</option>
            <option value="image">Photos</option>
            <option value="video">Videos</option>
            <option value="audio">Audio</option>
            <option value="other">Documents and everything else</option>
            <option value="previews">Photo previews made by DonLoft</option>
          </select>
        </label>
        <label>
          Whose
          <select value={who} onChange={(e) => choose(e.target.value)}>
            <option value="">Every workspace</option>
            <option value="personal">Personal workspaces</option>
            <option value="organization">Team workspaces</option>
            <option value="application">App workspaces</option>
            {plans.items.length > 0 && (
              <optgroup label="On a plan">
                {plans.items.map((p) => (
                  <option key={p.id} value={'p:' + p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="One workspace">
              {r.workspaceId && !usage.workspaces.some((w) => w.scopeId === r.workspaceId) && (
                <option value={'w:' + r.workspaceId}>A workspace not listed here</option>
              )}
              {usage.workspaces.map((w) => (
                <option key={w.scopeId} value={'w:' + w.scopeId}>
                  {ownerOf(w)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {files && (
          <>
            <label>
              Second copy
              <select
                value={r.secondCopy ?? ''}
                onChange={(e) => change({ secondCopy: e.target.value || null })}
              >
                <option value="">None</option>
                {r.secondCopy && !stores.some((s) => s.id === r.secondCopy) && (
                  <option value={r.secondCopy}>{label(r.secondCopy)}</option>
                )}
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {label(s.id)}
                  </option>
                ))}
              </select>
              <small>DonLoft reads it when the first storage does not answer.</small>
            </label>
            <details
              className="op-more"
              open={!!(rule.state || rule.publicOnly || rule.minBytes || rule.minAgeDays)}
            >
              <summary>Only some of them</summary>
              <div className="op-form">
                <label>
                  Which versions
                  <select
                    value={r.state ?? ''}
                    onChange={(e) =>
                      change({ state: (e.target.value || null) as StorageRule['state'] })
                    }
                  >
                    <option value="">Any</option>
                    <option value="current">Current versions</option>
                    <option value="old">Earlier versions</option>
                    <option value="trash">Files in Trash</option>
                  </select>
                </label>
                <div className="op-pair op-even">
                  <label>
                    At least this big (GB)
                    <input
                      inputMode="decimal"
                      value={size}
                      onChange={(e) => setSize(e.target.value)}
                    />
                  </label>
                  <label>
                    At least this old (days)
                    <input
                      inputMode="numeric"
                      value={days}
                      onChange={(e) => setDays(e.target.value)}
                    />
                  </label>
                </div>
                <label className="op-check">
                  <input
                    type="checkbox"
                    checked={r.publicOnly}
                    onChange={(e) => change({ publicOnly: e.target.checked })}
                  />
                  Only files on a public page or in a published collection
                </label>
                <small>
                  A new file is current, not public and not old. Rules about the rest take effect by
                  moving files.
                </small>
              </div>
            </details>
          </>
        )}
        {moving && (
          <p>Saving stops moving files, so you can first see what the changed rules would move.</p>
        )}
        {error && (
          <p role="alert" className="op-problem">
            {error}
          </p>
        )}
        <footer>
          {known && (
            <button type="button" className="btn danger" disabled={busy} onClick={remove}>
              Remove rule
            </button>
          )}
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            Save rule
          </button>
        </footer>
      </form>
    </Modal>
  )
}
