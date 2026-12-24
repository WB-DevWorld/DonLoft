// Words for copying a workspace to the owner's own storage (docs/32-moving-out.md).
import type { MoveOut } from './api'

const count = (n: number, noun: string) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's')

/** Whether to look again by itself, and after how long in ms. */
export const nextCheck = (x?: MoveOut) => (x?.state !== 'running' ? 0 : x.waiting ? 30_000 : 4_000)

export const mayGoOn = (x: MoveOut) => x.state === 'paused' || (x.state === 'done' && x.failed > 0)

const paused: Record<string, string> = {
  refused:
    'Your storage stopped accepting the keys. Check that they still work and may read and write in this bucket.',
  bucket: 'The bucket can no longer be found. Check that it still exists.',
  blocked:
    'The storage address no longer leads to a public address. Stop this copy and start again.',
  unreachable: 'Your storage has not answered for about a day.',
  keys_gone: 'DonLoft no longer has your keys. It keeps them for at most 7 days.',
}

export function moveWords(x: MoveOut): {
  title: string
  tone: 'busy' | 'ok' | 'warn'
  note: string
} {
  const arrived = count(x.copied, 'file version') + ' copied and checked'
  if (x.state === 'running')
    return {
      title: 'Copying to your storage',
      tone: 'busy',
      note: x.waiting
        ? 'Your storage is not answering. DonLoft will try again by itself.'
        : 'You can close this page. DonLoft carries on.',
    }
  if (x.state === 'paused')
    return {
      title: 'Paused: your storage keys are needed',
      tone: 'warn',
      note: paused[x.reason ?? ''] ?? 'Enter the keys again to go on.',
    }
  if (x.state === 'cancelled')
    return {
      title: 'Copy stopped',
      tone: 'warn',
      note:
        (x.reason === 'no_access'
          ? 'The person who started it no longer manages this workspace. '
          : '') +
        arrived +
        ' before that. They are still in your storage.',
    }
  if (x.failed)
    return {
      title: count(x.failed, 'file version') + ' could not be copied',
      tone: 'warn',
      note: 'The rest arrived: ' + arrived + '.',
    }
  return {
    title: 'Everything is in your storage',
    tone: 'ok',
    note: arrived + '. Your files are still in DonLoft too.',
  }
}

export const problemWords: Record<string, string> = {
  damaged: 'DonLoft’s own copy is damaged',
  unreadable: 'DonLoft could not read it',
  mismatch: 'Your storage returned something else than was sent',
  deleted: 'Deleted forever while the copy ran',
  being_checked: 'Still being checked for viruses; try again in a few minutes',
  file_blocked: 'Blocked, because it did not pass the safety check',
}

export const kindChoices = [
  ['images', 'Images'],
  ['video', 'Videos'],
  ['audio', 'Audio'],
  ['other', 'Documents and everything else'],
] as const
