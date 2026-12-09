// The port `intake` lent to plugins (C10): what it checks itself before Live is asked, and how it says what Live answers.
import type { IntakeGive, IntakeGiven } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import {
  INTAKE_PORT,
  intakePort,
  intakePortEntry,
  type IntakePortDeps,
} from '../../../src/rows/live/intake-port.ts'

const CALLER = { principal: 'erin-acting', tenant: 'tenant-text', plugin: 'notes' }
const GIVE = { source: 'notes.screen', session: 'ses_1', entry: { text: 'now' }, request: 'r-1' }

function portAnswering(given: IntakeGiven, caller = CALLER) {
  const asked: IntakeGive[] = []
  const deps: IntakePortDeps = {
    async give(input) {
      asked.push(input)
      return given
    },
    declaredBy: (tenant, source, plugin) =>
      tenant === 'tenant-text' && source === 'notes.screen' && plugin === 'notes',
    accountOf: principal => (principal === 'erin-acting' ? 'acc_erin' : undefined),
  }
  const port = intakePort(deps)(caller) as { give(input: unknown): Promise<unknown> }
  return { give: port.give, asked }
}

describe('the intake port: one entry of a source of this plugin, as the caller', () => {
  it('asks Live to take the entry as the account of the caller, and says done', async () => {
    const { give, asked } = portAnswering({ kind: 'accepted' })
    expect(await give(GIVE)).toEqual({ outcome: 'done', value: null })
    expect(asked).toEqual([
      {
        tenant: 'tenant-text',
        session: 'ses_1',
        source: 'notes.screen',
        member: 'acc_erin',
        entry: { text: 'now' },
        request: 'r-1',
      },
    ])
  })

  it('refuses a source this plugin did not put on the point, by its name, without asking Live', async () => {
    const { give, asked } = portAnswering({ kind: 'accepted' })
    expect(await give({ ...GIVE, source: 'other.screen' })).toEqual({
      outcome: 'refused',
      reason: 'not-its-source: other.screen is not a source notes put on live.intake-sources',
    })
    const other = portAnswering({ kind: 'accepted' }, { ...CALLER, plugin: 'mallory' })
    expect(await other.give(GIVE)).toMatchObject({ outcome: 'refused' })
    expect([asked, other.asked]).toEqual([[], []])
  })

  it('refuses what is no give, naming the field, without asking Live', async () => {
    const { give, asked } = portAnswering({ kind: 'accepted' })
    expect(await give('an entry')).toEqual({
      outcome: 'refused',
      reason: 'invalid: the input is { source, session, entry, request }',
    })
    expect(await give({ ...GIVE, source: 'screen' })).toEqual({
      outcome: 'refused',
      reason: 'invalid: source is <domain>.<name>',
    })
    expect(await give({ ...GIVE, session: '' })).toEqual({
      outcome: 'refused',
      reason: 'invalid: session is the id of a session',
    })
    expect(await give({ ...GIVE, request: 7 })).toEqual({
      outcome: 'refused',
      reason: 'invalid: request is a text that is not empty',
    })
    expect(asked).toEqual([])
  })

  it('a caller that is no person of the tenant is in no call', async () => {
    const { give, asked } = portAnswering({ kind: 'accepted' }, { ...CALLER, principal: 'work' })
    expect(await give(GIVE)).toEqual({
      outcome: 'refused',
      reason: 'no-call: this session has no call open that the caller is in',
    })
    expect(asked).toEqual([])
  })
})

describe("the intake port: Live's answer", () => {
  it.each([
    [
      {
        kind: 'refused',
        why: 'no-call',
        detail: 'this session has no call open that the caller is in',
      },
      {
        outcome: 'refused',
        reason: 'no-call: this session has no call open that the caller is in',
      },
    ],
    [
      { kind: 'refused', why: 'source-off', detail: 'this source is not on in the call' },
      { outcome: 'refused', reason: 'source-off: this source is not on in the call' },
    ],
    [
      {
        kind: 'refused',
        why: 'invalid',
        detail: 'the entry has 9 contents; it may have at most 8',
      },
      { outcome: 'refused', reason: 'invalid: the entry has 9 contents; it may have at most 8' },
    ],
    [
      { kind: 'too-fast', waitMs: 1501 },
      { outcome: 'refused', reason: 'too-fast: wait 1501 ms' },
    ],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
    [{ kind: 'unavailable' }, { outcome: 'unavailable', reason: 'Live cannot answer now' }],
  ] as const)('%j is said as %j', async (given, said) => {
    expect(await portAnswering(given).give(GIVE)).toEqual(said)
  })

  it('is the item intake on plugin.ports, and says what too fast looks like and that the request makes the entry', () => {
    const entry = intakePortEntry({
      give: async () => ({ kind: 'accepted' }),
      declaredBy: () => true,
      accountOf: () => 'acc',
    })
    expect([entry.point, entry.key, Object.keys(entry.item.methods)]).toEqual([
      'plugin.ports',
      INTAKE_PORT,
      ['give'],
    ])
    expect(entry.item.methods.give.takes).toContain('the same request is the same entry')
    expect(entry.item.methods.give.answers).toContain('too-fast: wait <n> ms')
  })
})
