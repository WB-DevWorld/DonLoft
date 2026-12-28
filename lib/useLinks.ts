// What a visitor sees through a link to this site: a review link, a public page, a published
// collection or a file request. All come from the server, signed in or not. Moved out of
// the main page (App.tsx) unchanged.
import { useEffect, useRef, useState } from 'react'
import { Item, Model } from './types'
import { annotationScope, applyAnnotation, type AnnotationAccess, type Thread } from './annotations'
import {
  connected,
  loadLink,
  unlockLink,
  answerLink,
  type NewAnswer,
  onLinkMoved,
  loadReviewThreads,
  planNotes,
  sendReviewNotes,
  loadGallery,
  loadDrop,
} from './remote'
import { ApiProblem } from './api'

const asProblem = (e: unknown) => (e instanceof ApiProblem ? e : undefined)

export function useLinks(
  section: string,
  slug: string | undefined,
  notify: (message: string) => void,
) {
  const [linked, setLinked] = useState<{
    token: string
    item?: Item
    done: boolean
    /** Why it did not open. */
    problem?: ApiProblem
    threads?: Thread[]
  }>()
  const linkedThreads = useRef<Thread[]>([])
  const refreshLinkThreads = (token: string, item: Item) =>
    loadReviewThreads(token, item.id).then((threads) => {
      linkedThreads.current = threads
      setLinked((l) => (l?.token === token ? { ...l, threads } : l))
    })
  useEffect(() => {
    if (!connected || (section !== 'review' && section !== 'public') || !slug) return
    if (linked?.token === slug) return
    setLinked({ token: slug, done: false })
    linkedThreads.current = []
    const open = (tries: number) =>
      loadLink(slug).then(
        (item) => {
          setLinked({ token: slug, item, done: true })
          if (item.reviewRoom) refreshLinkThreads(slug, item).catch(() => {})
        },
        (e) => {
          // Its only version is still being checked for viruses, which takes seconds.
          if (e instanceof ApiProblem && e.code === 'being_checked' && tries < 24)
            setTimeout(() => open(tries + 1), 5000)
          else setLinked({ token: slug, done: true, problem: asProblem(e) })
        },
      )
    open(0)
  }, [section, slug, linked])
  // The file got a newer version while its link was open: show that version's details and contents.
  useEffect(() => {
    onLinkMoved((token) => {
      loadLink(token).then(
        (item) => setLinked((l) => (l?.token === token ? { ...l, item, problem: undefined } : l)),
        (e) => {
          if (e instanceof ApiProblem)
            setLinked((l) => (l?.token === token ? { token, done: true, problem: e } : l))
        },
      )
    })
    return () => onLinkMoved(undefined)
  }, [])
  // A reviewer's comments on a connected review link: shown at once, then sent through the link.
  function linkNotes(): AnnotationAccess | undefined {
    const x = linked?.item
    if (!linked || !x?.reviewRoom) return
    const token = linked.token
    const scope = annotationScope(x, linked.threads ?? [], token)
    if (!scope) return
    return {
      ...scope,
      commit: (cmd) => {
        const before = linkedThreads.current
        const after = applyAnnotation(x, before, cmd, token)
        linkedThreads.current = after
        setLinked((l) => (l?.token === token ? { ...l, threads: after } : l))
        sendReviewNotes(token, planNotes(before, after))
          .catch((e) => notify(e instanceof Error ? e.message : 'Could not save your comment.'))
          .finally(() => refreshLinkThreads(token, x).catch(() => {}))
      },
    }
  }
  // Connected mode: galleries and file requests also come from the server.
  const [outside, setOutside] = useState<{
    key: string
    done: boolean
    /** DonLoft did not answer, so nothing is known about the link. */
    failed?: boolean
    gallery?: Awaited<ReturnType<typeof loadGallery>>
    drop?: Model | null
  }>()
  useEffect(() => {
    if (!connected || (section !== 'gallery' && section !== 'drop') || !slug) return
    const key = section + '/' + slug
    if (outside?.key === key) return
    setOutside({ key, done: false })
    const failed = () => setOutside({ key, done: true, failed: true })
    if (section === 'gallery')
      loadGallery(slug).then((gallery) => setOutside({ key, done: true, gallery }), failed)
    else loadDrop(slug).then((drop) => setOutside({ key, done: true, drop }), failed)
  }, [section, slug, outside])
  /** Give the open link's password, then show what it holds. */
  async function unlock(password: string) {
    const token = slug!
    await unlockLink(token, password)
    // Right password, but the link may still have ended or be used up: say that instead.
    await loadLink(token).then(
      (item) => {
        setLinked({ token, item, done: true })
        if (item.reviewRoom) refreshLinkThreads(token, item).catch(() => {})
      },
      (e) => {
        const problem = asProblem(e)
        if (!problem) throw e
        // Still being checked for viruses: start over, which waits for the check.
        if (problem.code === 'being_checked') return setLinked(undefined)
        setLinked({ token, done: true, problem })
      },
    )
  }
  /** Send a visitor's answer about the version on screen. Shown once the server has saved it. */
  async function answer(a: NewAnswer) {
    const x = linked?.item
    if (!x) return
    const { token } = linked
    const answered = await answerLink(token, x.versions[0].id, a)
    setLinked((l) =>
      l?.token === token && l.item ? { ...l, item: { ...l.item, asks: { answered } } } : l,
    )
  }
  return { linked, linkNotes, outside, unlock, answer }
}
