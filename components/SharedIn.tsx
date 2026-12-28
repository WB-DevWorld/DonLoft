'use client'
// Files that came from the phone's share menu: say what arrived and where it will go.
import { useEffect, useState } from 'react'
import { bytes } from '../lib/types'
import { clearSharedIn, sharedFiles } from '../lib/sharedIn'
import { Modal } from './Visual'

export default function SharedIn(p: {
  /** Where they will be saved, such as "Private". */
  place: string
  mayAdd: boolean
  save: (files: File[]) => void
  /** Save them, then go on to a link to them. */
  send?: (files: File[]) => void
  close: () => void
}) {
  const [files, list] = useState<File[]>()
  const { close } = p
  useEffect(() => {
    sharedFiles().then(
      (found) => (found.length ? list(found) : close()),
      () => close(),
    )
    // Once: the files do not change while this is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!files) return null
  const pass = (to: (files: File[]) => void) => {
    to(files)
    // The upload holds the files from here.
    void clearSharedIn()
    close()
  }
  const total = files.reduce((n, f) => n + f.size, 0)
  return (
    <Modal title="Save to DonLoft" close={close}>
      <p>
        {files.length === 1 ? 'This file' : `These ${files.length} files`} from another app will be
        saved in {p.place}. {files.length > 1 && bytes(total) + ' in total.'}
      </p>
      <ul>
        {files.slice(0, 5).map((f, i) => (
          <li key={i} style={{ overflowWrap: 'anywhere' }}>
            {f.name} · {bytes(f.size)}
          </li>
        ))}
        {files.length > 5 && <li>and {files.length - 5} more</li>}
      </ul>
      {!p.mayAdd && (
        <p role="alert" className="red">
          You cannot add files here right now. These wait on this device for a day. Open DonLoft
          again when you are online and in a workspace where you can add files.
        </p>
      )}
      <footer>
        <button
          className="btn"
          onClick={() => {
            void clearSharedIn()
            close()
          }}
        >
          Do not save
        </button>
        <button
          className={p.send ? 'btn' : 'btn primary'}
          disabled={!p.mayAdd}
          onClick={() => pass(p.save)}
        >
          {files.length === 1 ? 'Save file' : 'Save files'}
        </button>
        {p.send && (
          <button className="btn primary" disabled={!p.mayAdd} onClick={() => pass(p.send!)}>
            Save and send a link
          </button>
        )}
      </footer>
    </Modal>
  )
}
