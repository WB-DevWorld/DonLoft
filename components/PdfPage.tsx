'use client'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'

type Props = {
  blob: Blob
  page: number
  onPages: (count: number) => void
  onSize?: (width: number, height: number) => void
  label: string
}

type Source =
  | { blob: Blob; error: string }
  | { blob: Blob; doc: PDFDocumentProxy; annotationMode: number }

const maxBytes = 32 * 1024 * 1024
const maxPixels = 4_000_000
const maxEdge = 3072

export default function PdfPage({ blob, page, onPages, label, onSize }: Props) {
  const [source, setSource] = useState<Source>()
  const reportPages = useEffectEvent(onPages)

  useEffect(() => {
    let closed = false
    let task: PDFDocumentLoadingTask | undefined
    setSource(undefined)
    function fail(error: string) {
      if (!closed) {
        setSource({ blob, error })
        reportPages(0)
      }
    }
    async function load() {
      if (!blob.size) return fail('This PDF is empty.')
      if (blob.size > maxBytes) return fail('PDF preview is limited to 32 MB per version.')
      try {
        // Import only in the browser. Give the parser bytes, never a file URL.
        const [pdf, data] = await Promise.all([import('pdfjs-dist'), blob.arrayBuffer()])
        if (closed) return
        pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
        task = pdf.getDocument({
          data,
          useWorkerFetch: false,
          useWasm: false,
          disableWorkerRendering: true,
          enableXfa: false,
          stopAtErrors: true,
          maxImageSize: 24_000_000,
          canvasMaxAreaInBytes: maxPixels * 4,
        })
        const doc = await task.promise
        if (closed) return
        if (!doc.numPages || doc.isPureXfa) return fail('This PDF has no previewable pages.')
        setSource({ blob, doc, annotationMode: pdf.AnnotationMode.DISABLE })
        reportPages(doc.numPages)
      } catch (e) {
        fail(
          e instanceof Error && e.name === 'PasswordException'
            ? 'This PDF is password protected. Open the download on your device.'
            : 'This PDF could not be opened. Try the downloaded file.',
        )
      }
    }
    void load()
    return () => {
      closed = true
      void task?.destroy().catch(() => {})
    }
  }, [blob])

  if (!source || source.blob !== blob) return <span role="status">Opening PDF…</span>
  if ('error' in source) return <span role="status">{source.error}</span>
  if (!Number.isInteger(page) || page < 1 || page > source.doc.numPages)
    return <span role="status">Page {page} is missing from this version.</span>
  return (
    <PageCanvas
      key={page}
      doc={source.doc}
      page={page}
      label={label}
      annotationMode={source.annotationMode}
      onSize={onSize}
    />
  )
}

// A page change gets a fresh surface immediately, even if the previous draw is still in flight.
function PageCanvas({
  doc,
  page,
  label,
  annotationMode,
  onSize,
}: {
  doc: PDFDocumentProxy
  page: number
  label: string
  annotationMode: number
  onSize?: Props['onSize']
}) {
  const reportSize = useEffectEvent((w: number, h: number) => onSize?.(w, h))
  const ref = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'drawing' | 'ready' | 'failed'>('drawing')
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let closed = false
    let current: PDFPageProxy | undefined
    let draw: RenderTask | undefined
    async function render(target: HTMLCanvasElement) {
      try {
        const sheet = await doc.getPage(page)
        if (closed) return
        current = sheet
        const { width, height } = sheet.getViewport({ scale: 1 })
        if (!(width > 0 && height > 0 && Number.isFinite(width * height)))
          throw Error('Invalid PDF dimensions')
        const scale = Math.min(
          3,
          maxEdge / Math.max(width, height),
          Math.sqrt(maxPixels / (width * height)),
        )
        const viewport = sheet.getViewport({ scale })
        target.width = Math.max(1, Math.floor(viewport.width))
        target.height = Math.max(1, Math.floor(viewport.height))
        draw = sheet.render({ canvas: target, viewport, annotationMode, background: '#fff' })
        await draw.promise
        if (!closed) {
          setState('ready')
          reportSize(target.width, target.height)
        }
      } catch {
        if (!closed) setState('failed')
      }
    }
    void render(canvas)
    return () => {
      closed = true
      draw?.cancel()
      current?.cleanup()
      canvas.width = canvas.height = 0
    }
  }, [doc, page, annotationMode])

  return (
    <>
      {state !== 'ready' && (
        <span role="status">
          {state === 'failed' ? 'This page could not be rendered.' : 'Rendering page…'}
        </span>
      )}
      <canvas
        ref={ref}
        role="img"
        aria-label={label + ', page ' + page + ' of ' + doc.numPages}
        style={{
          display: state === 'ready' ? 'block' : 'none',
          width: '100%',
          height: '100%',
          objectFit: 'contain',
        }}
      />
    </>
  )
}
