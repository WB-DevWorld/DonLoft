// Words that depend on where files live: a DonLoft server must never claim to be a browser preview.
import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyWords } from '../components/EmptyPage'
import { demoGuides, guidesFor, serverWords } from '../lib/guides'
import { demoFaqs, faqsFor, serverAnswers } from '../lib/help'

const previewOnly =
  /browser profile|this preview|local preview|local demo|same browser|local gallery|local link|test files|sample files|disposable|this demonstration/i

test('every replacement still matches the text it replaces', () => {
  const guides = demoGuides.flat().join('\n')
  for (const [from] of serverWords) assert.ok(guides.includes(from), from)
  const questions = demoFaqs.map(([q]) => q)
  for (const q of Object.keys(serverAnswers)) assert.ok(questions.includes(q), q)
})

test('help and guides on a DonLoft server do not describe the browser preview', () => {
  for (const [q, a] of faqsFor(true)) assert.doesNotMatch(q + ' ' + a, previewOnly)
  // Release notes say what each earlier version was, so they stay as written.
  for (const row of guidesFor(true).filter(([slug]) => slug !== 'releases'))
    assert.doesNotMatch(row.join(' '), previewOnly)
})

test('the browser preview keeps saying what it is', () => {
  assert.equal(guidesFor(false), demoGuides)
  assert.equal(faqsFor(false), demoFaqs)
})

test('each empty page says what belongs there', () => {
  const pages = ['Private', 'Shared', 'Public', 'Recent', 'Starred', 'Offline', 'Trash'] as const
  const titles = pages.map((p) => emptyWords(p).title)
  assert.equal(new Set(titles).size, pages.length)
  const tabs = ['All', 'With me', 'By me', 'With apps'].map((t) => emptyWords('Shared', t).title)
  assert.equal(new Set(tabs).size, tabs.length)
  for (const p of pages)
    assert.doesNotMatch(String(emptyWords(p, 'All', false, true).text), /only you|your own files/i)
})
