import type { ReportedClient } from '@omne-harness/plugin-access'
import { describe, expect, it } from 'vitest'
import { heldReportsOf } from '../../../src/rows/plugin-access/held-reports.ts'

const DESK = { client: 'desk', plugins: [], points: [], parts: [] } as ReportedClient
const here = (): readonly ReportedClient[] => []

describe('the clients of a tenant, as the process that holds the tenant was told', () => {
  it('are those the holder answers', () => {
    expect(heldReportsOf({ kind: 'answered', answer: { clients: [DESK] } }, here)).toEqual([DESK])
  })

  it('are read here when nobody else holds the tenant', () => {
    expect(heldReportsOf({ kind: 'absent' }, () => [DESK])).toEqual([DESK])
  })

  it('cannot be read when the holder fell or cannot be asked: never "none is connected"', () => {
    expect(heldReportsOf({ kind: 'unavailable', diagnostic: 'unit_holder_down' }, here)).toBe(
      'unavailable',
    )
    expect(heldReportsOf({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' }, here)).toBe(
      'unavailable',
    )
  })
})
