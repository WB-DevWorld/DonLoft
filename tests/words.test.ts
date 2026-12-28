// Words that depend on where files live: a DonLoft server must never claim to be a browser preview.
import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyWords } from '../components/EmptyPage'
import { siteDescription } from '../lib/about-site'
import { demoGuides, guidesFor } from '../lib/guides'
import { demoWords } from './demoWords.mjs'
import { demoFaqs, faqsFor, serverAnswers } from '../lib/help'

test('a DonLoft server has every guide the browser preview has, at the same address', () => {
  const addresses = (connected: boolean) => guidesFor(connected).map(([slug]) => slug)
  assert.deepEqual(addresses(true), addresses(false))
  const questions = demoFaqs.map(([q]) => q)
  for (const q of Object.keys(serverAnswers)) assert.ok(questions.includes(q), q)
})

test('help, guides and descriptions on a DonLoft server do not describe the browser preview', () => {
  for (const [q, a] of faqsFor(true)) assert.doesNotMatch(q + ' ' + a, demoWords)
  for (const row of guidesFor(true)) assert.doesNotMatch(row.join(' '), demoWords)
  assert.doesNotMatch(siteDescription(true), demoWords)
  assert.match(siteDescription(false), demoWords)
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
