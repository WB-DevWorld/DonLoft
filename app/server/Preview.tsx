'use client'

import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { usePanelFocus } from '../../lib/dialogFocus'

const PdfPage = dynamic(() => import('../../components/PdfPage'), { ssr: false })

/** Largest file the browser downloads just to show it. */
export const PREVIEW_MAX_BYTES = 50 * 1024 * 1024
const TEXT_MAX_BYTES = 256 * 1024

type Kind = 'image' | 'pdf' | 'text' | 'audio' | 'video'

/** How a file can be shown in the browser, judged from its type and name; null when it cannot. */
export function previewKind(mediaType = '', name = ''): Kind | null {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (/^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(mediaType)) return 'image'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg'].includes(ext)) return 'image'
  if (mediaType === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (/^audio\//.test(mediaType) || ['mp3', 'wav', 'ogg', 'm4a', 'flac'].includes(ext))
    return 'audio'
  if (/^video\//.test(mediaType) || ['mp4', 'webm', 'mov'].includes(ext)) return 'video'
  if (
    /^text\//.test(mediaType) ||
    /^application\/(json|xml|x-yaml|yaml)$/.test(mediaType) ||
    [
      'txt',
      'md',
      'csv',
      'tsv',
      'json',
      'xml',
      'yml',
      'yaml',
      'log',
      'html',
      'css',
      'js',
      'ts',
    ].includes(ext)
  )
    return 'text'
  return null
}

type Props = {
  name: string
  kind: Kind
  blob: Blob
  onDownload: () => void
  onClose: () => void
}

/**
 * Shows one file version inside the page. Everything is rendered from the downloaded bytes:
 * images in <img> (SVG cannot run scripts there), PDFs through pdf.js, text as plain text
 * (never as HTML), audio and video with the browser's own players.
 */
export function Preview({ name, kind, blob, onDownload, onClose }: Props) {
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(0)

  useEffect(() => {
    if (kind === 'text') {
      blob
        .slice(0, TEXT_MAX_BYTES)
        .text()
        .then((t) =>
          setText(blob.size > TEXT_MAX_BYTES ? t + '\n\n… (preview shows the first 256 KB)' : t),
        )
      return
    }
    if (kind === 'pdf') return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob, kind])

  const closeButton = useRef<HTMLButtonElement>(null)
  usePanelFocus(closeButton)
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`Preview of ${name}`}>
      <header>
        <h2>{name}</h2>
        {kind === 'pdf' && pages > 1 && (
          <span className="pager">
            <button
              className="btn"
              aria-label="Previous page"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft />
            </button>
            Page {page} of {pages}
            <button
              className="btn"
              aria-label="Next page"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight />
            </button>
          </span>
        )}
        <button className="btn" onClick={onDownload}>
          <Download /> <span className="wide">Download</span>
        </button>
        <button ref={closeButton} className="btn" onClick={onClose} aria-label="Close preview">
          <X />
        </button>
      </header>
      <div className="stage">
        {kind === 'image' && url && <img src={url} alt={name} />}
        {kind === 'pdf' && (
          <PdfPage blob={blob} page={page} onPages={setPages} label={`${name}, page ${page}`} />
        )}
        {kind === 'text' && <pre>{text}</pre>}
        {kind === 'audio' && url && <audio controls src={url} />}
        {kind === 'video' && url && <video controls src={url} />}
      </div>
    </div>
  )
}
