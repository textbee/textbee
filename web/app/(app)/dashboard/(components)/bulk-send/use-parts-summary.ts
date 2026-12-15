'use client'

import { useDeferredValue, useEffect, useState } from 'react'
import type { RecipientRow } from './bulk-csv'
import {
  addPartsChunk,
  EMPTY_PARTS,
  templateIsGsm,
  type PartsSummary,
} from './bulk-parts'

const CHUNK = 2000

/**
 * Parts per recipient, computed in chunks off the typing path. The template is
 * deferred and each chunk yields to the browser, so a large file never freezes
 * the page. `done` is false while a pass is still running.
 */
export function usePartsSummary(rows: RecipientRow[], template: string) {
  const deferred = useDeferredValue(template)
  const [state, setState] = useState<{ summary: PartsSummary; done: boolean }>({
    summary: EMPTY_PARTS,
    done: true,
  })

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    if (rows.length === 0 || !deferred.trim()) {
      setState({ summary: EMPTY_PARTS, done: true })
      return
    }
    const baseIsGsm = templateIsGsm(deferred)
    let summary = EMPTY_PARTS
    let at = 0
    setState((s) => ({ summary: s.summary, done: false }))
    const step = () => {
      if (cancelled) return
      summary = addPartsChunk(summary, rows.slice(at, at + CHUNK), deferred, baseIsGsm)
      at += CHUNK
      const done = at >= rows.length
      setState({ summary, done })
      if (!done) timer = setTimeout(step, 0)
    }
    timer = setTimeout(step, 0)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [rows, deferred])

  return state
}
