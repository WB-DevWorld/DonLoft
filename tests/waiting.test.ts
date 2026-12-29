import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Waiting } from '../lib/api'
import { waitingText } from '../lib/waiting'

const w = (x: Partial<Waiting>): Waiting => ({
  kind: 'files',
  scopeId: 's',
  count: 1,
  at: '2026-12-28T10:00:00.000Z',
  ...x,
})

test('each line says what happened, in the singular and the plural', () => {
  assert.equal(waitingText(w({ name: 'Invoices' })), '1 new file arrived in Invoices')
  assert.equal(waitingText(w({ name: 'Invoices', count: 3 })), '3 new files arrived in Invoices')
  assert.equal(
    waitingText(w({ kind: 'comments', name: 'plan.pdf' })),
    'A comment on plan.pdf waits for an answer',
  )
  const answered = { kind: 'answers', name: 'logo.png', who: 'Kofi' } as const
  assert.equal(waitingText(w({ ...answered, answer: 'approved' })), 'Kofi approved logo.png')
  assert.equal(
    waitingText(w({ ...answered, answer: 'changes' })),
    'Kofi asks for changes to logo.png',
  )
  assert.equal(
    waitingText(w({ ...answered, answer: 'changes', count: 2 })),
    '2 answers from clients about logo.png',
  )
  assert.equal(
    waitingText(
      w({ kind: 'answers', deliveryId: 'd', name: '3 files', who: 'Esi', answer: 'approved' }),
    ),
    'Esi approved 3 files',
  )
  assert.equal(
    waitingText(w({ kind: 'access', name: 'plan.pdf', who: 'Kofi' })),
    'Kofi is asking for access to plan.pdf',
  )
  assert.equal(
    waitingText(w({ kind: 'access', name: 'plan.pdf', who: 'Kofi', count: 2 })),
    '2 requests for access are waiting',
  )
  assert.equal(waitingText(w({ kind: 'members', who: 'Esi' })), 'Esi wants to join the team')
  assert.equal(waitingText(w({ kind: 'members', count: 4 })), '4 people want to join the team')
})
