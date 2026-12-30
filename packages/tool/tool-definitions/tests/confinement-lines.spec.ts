import { expect, it } from 'vitest'
import type {
  CommandOutcome,
  ConfinementReport,
} from '@omne-harness/execution-environment-contract'
import { confinementLines, neverBegan } from '../src/confinement-lines.ts'

const NOTHING: ConfinementReport = {
  reached: [],
  unreached: [],
  refused: [],
  local: [],
  denied: { kind: 'not-observed' },
  missing: [],
}
const ended = (code: number, confinement?: Partial<ConfinementReport>): CommandOutcome =>
  ({
    kind: 'completed',
    exit: { kind: 'code', code },
    ...(confinement && { confinement: { ...NOTHING, ...confinement } }),
  }) as unknown as CommandOutcome

it('says nothing of a command that ran outside a sandbox, or did its work and met nothing', () => {
  expect(confinementLines(undefined)).toEqual([])
  expect(confinementLines(ended(1))).toEqual([])
  expect(confinementLines(ended(0, {}))).toEqual([])
})

it('says that a refusal of the system was not observed, never that there was none', () => {
  const [line, ...more] = confinementLines(ended(1, {}))
  expect(more).toEqual([])
  expect(line).toContain('was not observed')
  expect(confinementLines(ended(1, { denied: { kind: 'seen', what: [] } }))).toEqual([])
})

it('tells where it connected, what stopped it, and what to write next', () => {
  const lines = confinementLines(
    ended(0, {
      reached: [{ to: 'a.example:443', times: 2, sentBytes: 10, receivedBytes: 20 }],
      unreached: [{ to: 'b.example:443', times: 1, why: 'no answer' }],
      refused: [{ to: 'c.example:443', times: 1, why: 'the user decides', next: 'call again' }],
      local: [5173],
      missing: ['/x cannot be written here'],
      more: true,
    } as unknown as Partial<ConfinementReport>),
  )
  expect(lines).toEqual([
    'sandbox connected: a.example:443 (2 times) sent_bytes=10 received_bytes=20',
    'sandbox open ports of this computer: 5173',
    'sandbox let through, but not reached: b.example:443: no answer',
    'sandbox blocked: c.example:443: the user decides; call again',
    'sandbox did not give: /x cannot be written here',
    'sandbox: there is more than is listed here',
  ])
})

it('tells a command that never began from one that ended', () => {
  const missing = ['the sandbox could not be made']
  const failed = { kind: 'failed', reason: 'unavailable', confinement: { ...NOTHING, missing } }
  expect(neverBegan(failed as unknown as CommandOutcome)).toBe(missing[0])
  expect(neverBegan(ended(1, { missing }))).toBeUndefined()
  expect(neverBegan(undefined)).toBeUndefined()
})
