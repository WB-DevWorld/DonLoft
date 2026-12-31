'use client'
import { useEffect } from 'react'
import { onePressOnly } from '../lib/heldKey'
/** On every page: a held Enter presses a button once. */
export function OnePress() {
  useEffect(() => onePressOnly(document), [])
  return null
}
