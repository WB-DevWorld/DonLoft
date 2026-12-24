'use client'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useModalDialog } from '../lib/dialogFocus'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Link2,
  LockKeyhole,
  MapPin,
  MessageSquareText,
  Reply,
  RotateCcw,
  Send,
  X,
} from 'lucide-react'
import {
  isOpen,
  type Anchor,
  type AnnotationAccess,
  type AnnotationChange,
  type Thread,
  maxComment,
  visualType,
} from '../lib/annotations'
import { type Item, type Version } from '../lib/types'
import ReviewArt from './ReviewArt'

type Props = {
  access: AnnotationAccess
  item: Item
  version: Version
  close: () => void
  children: ReactNode
  backTo: string
}
const date = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})
const where = (a?: Anchor) =>
  a ? (a.width ? 'Area' : 'Pin') + ' · Page ' + a.page : 'Whole version'

export default function Annotations({ access, item, version, close, children, backTo }: Props) {
  const { reviewer } = access
  const versionId = version.id
  const number = item.versions.findIndex((v) => v.id === versionId) + 1
  const room = access.reviewVersion === versionId ? access.room : undefined
  const threads = access.threads.filter((t) => t.versionId === versionId)
  const [page, turn] = useState(1)
  const [filter, show] = useState('All')
  const [chosen, select] = useState('')
  const [replyId, reply] = useState('')
  const [draft, mark] = useState<Anchor>()
  const [text, write] = useState('')
  const [shareWith, share] = useState<string>()
  const [error, warn] = useState('')
  const [discard, ask] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const scrollAfter = useRef('')
  const selected = threads.find((t) => t.id === chosen)
  const replying = threads.find((t) => t.id === replyId)
  const visible = threads.filter((t) => filter === 'All' || (filter === 'Resolved') === t.resolved)
  const visual = visualType(version)
  useModalDialog(dialog)
  useLayoutEffect(() => {
    const key = scrollAfter.current
    if (!key || !list.current) return
    if (key === 'last') list.current.scrollTop = list.current.scrollHeight
    else document.getElementById('rv-thread-' + key)?.scrollIntoView({ block: 'nearest' })
    scrollAfter.current = ''
  })
  function leave() {
    if (discard) {
      ask(false)
      return
    }
    if (text.trim()) ask(true)
    else close()
  }
  function focusInput() {
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  }
  function pick(t: Thread) {
    select(t.id)
    if (t.anchor) turn(t.anchor.page)
    if (!visible.includes(t)) show('All')
    scrollAfter.current = t.id
    requestAnimationFrame(() => {
      document.getElementById('rv-thread-' + t.id)?.scrollIntoView({ block: 'nearest' })
    })
  }
  function newMark(a: Anchor) {
    if (replyId && text.trim()) {
      warn('Send or cancel your reply before placing a new mark.')
      return
    }
    reply('')
    select('')
    mark(a)
    warn('')
    focusInput()
  }
  function beginReply(t: Thread) {
    if (text.trim() && replyId !== t.id) {
      warn('Post or clear your draft before starting a reply.')
      return
    }
    pick(t)
    reply(t.id)
    mark(undefined)
    share(undefined)
    warn('')
    focusInput()
  }
  function commit(cmd: AnnotationChange) {
    try {
      access.commit(cmd)
      warn('')
      return true
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Unable to save your comment.')
      return false
    }
  }
  function send() {
    if (!text.trim()) return
    const cmd: AnnotationChange = replyId
      ? { kind: 'reply', versionId, threadId: replyId, text }
      : { kind: 'post', versionId, text, anchor: draft, room: reviewer ? room : shareWith }
    if (commit(cmd)) {
      if (!replyId) {
        show('All')
        select('')
      }
      scrollAfter.current = replyId || 'last'
      write('')
      reply('')
      mark(undefined)
      share(undefined)
      ask(false)
    }
  }
  function toggle(t: Thread) {
    if (commit({ kind: 'status', versionId, threadId: t.id, resolved: !t.resolved })) {
      if (replyId === t.id && !text.trim()) reply('')
      if (filter !== 'All') select('')
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="pv-root rv"
      aria-label="Version comments and annotations"
      onCancel={(e) => {
        e.preventDefault()
        leave()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          leave()
        }
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <header className="rv-head">
        <button className="pv-tool" aria-label={'Back to ' + backTo} onClick={leave}>
          <ArrowLeft />
          <span>Back to {backTo}</span>
        </button>
        <h2 title={item.name}>{item.name}</h2>
        <strong>{reviewer ? 'Fixed version' : 'Version ' + number}</strong>
        <button className="pv-tool" aria-label="Close annotations" onClick={leave}>
          <X />
        </button>
      </header>
      <div className="rv-layout">
        {visual ? (
          <ReviewArt
            {...{ version, threads, selected, draft, pick, page }}
            name={item.name}
            turn={(n) => {
              turn(n)
              select('')
            }}
            mark={newMark}
          />
        ) : (
          <div className="pv-stage">{children}</div>
        )}
        <section className="rv-panel" aria-label="Version discussion">
          <div className="rv-title">
            <h3>
              Comments <span>{threads.length}</span>
            </h3>
            <select
              aria-label="Filter threads"
              value={filter}
              onChange={(e) => {
                show(e.target.value)
                select('')
              }}
            >
              <option value="All">All threads</option>
              <option value="Open">Open ({threads.filter((t) => !t.resolved).length})</option>
              <option value="Resolved">
                Resolved ({threads.filter((t) => t.resolved).length})
              </option>
            </select>
          </div>
          <div className="rv-list" ref={list}>
            {!visible.length && (
              <div className="rv-empty">
                <MessageSquareText />
                <strong>
                  {threads.length
                    ? 'No ' + filter.toLowerCase() + ' threads'
                    : 'Start the discussion'}
                </strong>
                <p>
                  {threads.length
                    ? 'Choose All threads to see the full discussion.'
                    : visual
                      ? 'Place a pin, draw an area or comment on this version.'
                      : 'Comments stay with this version, even after a restore.'}
                </p>
              </div>
            )}
            {visible.map((t) => {
              const n = threads.indexOf(t) + 1
              const archived = !isOpen(access, t)
              return (
                <article
                  key={t.id}
                  id={'rv-thread-' + t.id}
                  className={'rv-thread' + (chosen === t.id ? ' active' : '')}
                >
                  <button
                    className="rv-locate"
                    aria-label={'Go to thread ' + n + ', ' + where(t.anchor)}
                    aria-pressed={chosen === t.id}
                    onClick={() => pick(t)}
                  >
                    <b>{n}</b>
                    {where(t.anchor)}
                    <span>
                      {t.resolved
                        ? 'Resolved'
                        : archived
                          ? 'Past review'
                          : t.room
                            ? 'Review link'
                            : 'Private'}
                    </span>
                  </button>
                  {t.messages.map((m, i) => (
                    <div key={m.id} className={'rv-message' + (i ? ' rv-answer' : '')}>
                      <div>
                        <strong>
                          {m.author === 'Owner' && item.space === 'cetech' ? 'Team' : m.author}
                        </strong>
                        <time dateTime={new Date(m.created).toISOString()}>
                          {date.format(m.created)}
                        </time>
                      </div>
                      <p>{m.text}</p>
                    </div>
                  ))}
                  <div className="rv-thread-actions">
                    {!t.resolved && !archived && (
                      <button onClick={() => beginReply(t)}>
                        <Reply />
                        Reply
                      </button>
                    )}
                    {!reviewer && (
                      <button
                        disabled={!t.resolved && replyId === t.id && !!text.trim()}
                        onClick={() => toggle(t)}
                      >
                        {t.resolved ? (
                          <>
                            <RotateCcw />
                            Reopen
                          </>
                        ) : (
                          <>
                            <CheckCircle2 />
                            Resolve
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
          <form
            className="rv-write"
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
          >
            {discard ? (
              <div className="rv-discard" role="alert">
                <strong>Discard your unsent comment?</strong>
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      ask(false)
                      focusInput()
                    }}
                  >
                    Keep writing
                  </button>
                  <button className="pv-primary" type="button" onClick={close}>
                    Discard
                  </button>
                </div>
              </div>
            ) : (
              <>
                {(replyId || draft) && (
                  <div className="rv-context">
                    {replyId ? <Reply /> : <MapPin />}
                    {replyId
                      ? 'Reply to thread ' + (replying ? threads.indexOf(replying) + 1 : '')
                      : where(draft)}
                    <button
                      type="button"
                      onClick={() => {
                        reply('')
                        mark(undefined)
                        warn('')
                        if (replyId) write('')
                      }}
                      aria-label={replyId ? 'Cancel reply' : 'Remove mark'}
                    >
                      <X />
                    </button>
                  </div>
                )}
                <textarea
                  ref={input}
                  aria-label={replyId ? 'Reply to thread' : 'Version comment'}
                  placeholder={
                    replyId
                      ? 'Write a reply…'
                      : draft
                        ? 'What should change here?'
                        : 'Comment on this version…'
                  }
                  rows={2}
                  maxLength={maxComment}
                  value={text}
                  onChange={(e) => write(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault()
                      send()
                    }
                  }}
                />
                {error && <p role="alert">{error}</p>}
                <div className="rv-send">
                  {reviewer || replying?.room ? (
                    <span>
                      <Link2 />
                      Everyone on this link
                    </span>
                  ) : room && !replyId ? (
                    <select
                      aria-label="Who can see this comment"
                      value={shareWith ?? ''}
                      onChange={(e) => share(e.target.value || undefined)}
                    >
                      <option value="">Only me</option>
                      <option value={room}>Everyone on this link</option>
                    </select>
                  ) : (
                    <span>
                      <LockKeyhole />
                      Only me
                    </span>
                  )}
                  <button type="submit" className="pv-primary" disabled={!text.trim()}>
                    <Send />
                    {replyId ? 'Send reply' : 'Post'}
                  </button>
                </div>
              </>
            )}
          </form>
        </section>
      </div>
    </dialog>,
    document.body,
  )
}
