import type { StepOutcome } from '@omne-harness/browser-contract'
import type { DriverOutcome } from './backend.ts'
import { itemOf, type RefFor } from './outline.ts'

export function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

const CURSOR_RE = /^(0|[1-9]\d{0,9})$/

export function cursorIndexOf(cursor: string): number | undefined {
  return CURSOR_RE.test(cursor) ? Number(cursor) : undefined
}

export function webAddress(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

export function stepOutcomeOf(outcome: DriverOutcome, ref: RefFor): StepOutcome {
  switch (outcome.kind) {
    case 'done':
    case 'unknown':
      return { kind: outcome.kind }
    case 'obscured':
      return {
        kind: 'refused',
        reason: 'obscured',
        candidates: outcome.by === null ? [] : [itemOf(outcome.by, ref)],
      }
    case 'no-option':
      return { kind: 'refused', reason: 'not-found', candidates: [] }
    case 'disabled':
    case 'unsuitable':
    case 'stopped':
      return { kind: 'refused', reason: outcome.kind, candidates: [] }
  }
}
