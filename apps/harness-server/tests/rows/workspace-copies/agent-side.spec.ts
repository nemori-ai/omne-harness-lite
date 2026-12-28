import type { AgentExecutionId } from '@omne-harness/agent-contract'
import {
  operationId,
  relativePath,
  type LandingStanding,
  type LineOfWork,
  type WorkspaceCopies,
  type WorkspaceLanded,
} from '@omne-harness/workspace-contract'
import type { CopiesAsked } from '@omne-harness/workspace-tools'
import { describe, expect, it } from 'vitest'
import type { AgentSidePorts } from '../../../src/rows/workspace-copies/agent-looks.ts'
import { createAgentSide } from '../../../src/rows/workspace-copies/agent-side.ts'
import { didText } from '../../../src/rows/workspace-copies/steps-seen.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const OWN = 'ses-own'
const file = relativePath('src/fee.ts')!
const line = (name: string) => name as LineOfWork
const copyOf = (name: string, of: string) => ({
  copy: `wsi_${name}`,
  name,
  line: line(of),
  isOwn: true,
  directory: `/copies/${name}`,
  state: { kind: 'open' },
  why: null,
})
const COPIES = [copyOf('mine', OWN), copyOf('theirs', 'ses-worker'), copyOf('other', 'ses-else')]
const landingOf = (of: string, standing: LandingStanding) => ({
  kind: 'own',
  landing: `landing-${of}`,
  line: line(of),
  name: of,
  about: '',
  atMs: 0,
  files: { count: 1, first: [file] },
  isPartly: false,
  checked: { kind: 'no-check' },
  standing,
})
const IN: LandingStanding = { kind: 'in', untilMs: 9, couldNot: null }
const OUT: LandingStanding = { kind: 'out', atMs: 1, untilMs: 9, couldNot: null }
const GOING: LandingStanding = { kind: 'going', toward: 'out', waitsFor: null }

type Faked = Readonly<{
  copies?: Partial<Omit<WorkspaceCopies<unknown>, 'landed'>>
  landed?: Partial<WorkspaceLanded<unknown>>
  ports?: Partial<AgentSidePorts>
  standings?: readonly LandingStanding[]
}>

function world({ copies = {}, landed = {}, ports = {}, standings = [IN] }: Faked = {}) {
  const calls: unknown[][] = []
  let looks = 0
  const clock = { now: 0 }
  const noted =
    (name: string, answer: unknown) =>
    async (_caller: unknown, ...of: unknown[]) => {
      calls.push([name, ...of])
      return answer
    }
  const faked = {
    look: async (_caller: unknown, copy: string) => {
      const found = COPIES.find(each => each.copy === copy)
      const none = { count: 0, first: [] }
      return found === undefined
        ? { kind: 'not-permitted' }
        : { kind: 'read', copy: found, changes: [], repositories: none, places: [] }
    },
    say: noted('say', 'said'),
    goBack: noted('goBack', { kind: 'gone-back', was: {} }),
    ...copies,
    landed: {
      told: async (_caller: unknown, landing: string) => {
        const standing = standings[Math.min(looks, standings.length - 1)]!
        looks += 1
        return { kind: 'read', value: landingOf(landing.replace('landing-', ''), standing) }
      },
      move: noted('move', { kind: 'accepted' }),
      ...landed,
    },
  } as unknown as WorkspaceCopies<unknown>
  const side = createAgentSide({
    copies: () => faked,
    dispatchedBy: async () => [line('ses-worker')],
    stepsOf: async () => [],
    now: () => clock.now,
    pause: async ms => void (clock.now += ms),
    ...ports,
  })
  const ask = (asked: CopiesAsked, execution: string | null = 'run-1') =>
    side(
      {
        principal: {},
        tenant: TENANT,
        session: OWN,
        execution: execution as AgentExecutionId | null,
        operation: operationId('op-1')!,
        signal: new AbortController().signal,
      },
      asked,
    )
  return { ask, calls, clock }
}

describe('an agent', () => {
  it('steers its own copies and those of work it dispatched, and no other', async () => {
    const { ask } = world()
    const show = (copy: string) => ask({ command: 'show', params: { copy } })
    expect(await show('wsi_mine')).toMatchObject({ kind: 'done', value: { of: 'yours' } })
    expect(await show('wsi_theirs')).toMatchObject({
      kind: 'done',
      value: { of: 'dispatched by you, in session ses-worker' },
    })
    const none = { kind: 'refused', reason: 'no-such-copy' }
    expect(await show('wsi_other')).toEqual(none)
    expect(await show('wsi_nowhere')).toEqual(none)
    expect(await ask({ command: 'discard', params: { copy: 'wsi_other' } })).toEqual(none)
    expect(await ask({ command: 'bring_back', params: { copy: 'wsi_other' } })).toEqual(none)
    expect(await ask({ command: 'go_back', params: { copy: 'wsi_theirs', to: 'last' } })).toEqual(
      none,
    )
  })

  it('hears of a copy that was sent back who puts it right', async () => {
    const why = { kind: 'check-failed', command: 'npm test', brief: '1 of 2 failed', said: null }
    const sentBack = async (_caller: unknown, of: string) => ({
      kind: 'read',
      copies: COPIES.filter(each => each.line === of).map(copy => ({
        copy: { ...copy, state: { kind: 'rework', isPartly: false }, why },
        left: { count: 1, first: ['a.ts'] },
        landed: { files: { count: 0, first: [] }, checked: null, isUnseen: false },
        putOff: null,
      })),
    })
    const list = async () => ({ kind: 'read', landings: [] })
    const { ask } = world({ copies: { stands: sentBack }, landed: { list } } as never)
    expect(await ask({ command: 'status', params: {} } as never)).toMatchObject({
      value: {
        copies: [
          { of: 'yours', stands: expect.stringMatching(/^sent back to you: the check/u) },
          {
            of: 'dispatched by you, in session ses-worker',
            stands: expect.stringMatching(
              /^sent back to its session, which is putting it right: the check/u,
            ),
          },
        ],
      },
    })
  })

  it('takes out what it or its workers landed, and is told once it is out', async () => {
    const { ask, calls } = world({ standings: [IN, GOING, GOING, OUT] })
    const answer = await ask({ command: 'undo', params: { landing: 'landing-ses-worker' } })
    expect(answer).toMatchObject({
      kind: 'done',
      value: { stands: expect.stringContaining('undone') },
    })
    expect(calls).toEqual([
      ['move', { operation: 'op-1', landing: 'landing-ses-worker', toward: 'out', by: 'ses-own' }],
    ])
    expect(await ask({ command: 'undo', params: { landing: 'landing-ses-else' } })).toEqual({
      kind: 'refused',
      reason: 'landing-of-others',
    })
  })

  it('does not wait for ever for a landing to be out, and says that it still goes on', async () => {
    const { ask, clock } = world({ standings: [IN, GOING] })
    expect(await ask({ command: 'undo', params: { landing: 'landing-ses-own' } })).toMatchObject({
      value: { stands: 'being taken out' },
    })
    expect(clock.now).toBeLessThan(30_000)
  })

  it('says of its landing what holds for the round it says it in', async () => {
    const { ask, calls } = world()
    const putOff: CopiesAsked = { command: 'put_off', params: { reason: 'waits' } }
    expect(await ask(putOff)).toMatchObject({ kind: 'done' })
    expect(calls).toEqual([['say', OWN, { kind: 'put-off', run: 'run-1', reason: 'waits' }]])
    expect(await ask(putOff, null)).toEqual({ kind: 'not-permitted' })
    const without = world({ copies: { say: async () => 'no-copy' } })
    expect(await without.ask(putOff)).toEqual({ kind: 'refused', reason: 'no-copy-here' })
  })

  it('goes back to a step that changed the copy, and to none that did not', async () => {
    const at = (step: number, checkpoint: string) => ({
      step: `step-${String(step)}`,
      did: `did ${String(step)}`,
      copies: [{ copy: 'wsi_mine', checkpoint, base: 'base' }],
    })
    const steps = [at(1, 'a'), at(2, 'a'), at(3, 'b'), at(4, 'c'), at(5, 'c')]
    const { ask, calls } = world({ ports: { stepsOf: async () => steps } })
    const shown = await ask({ command: 'show', params: { copy: 'wsi_mine' } })
    expect(shown).toMatchObject({
      value: {
        steps: [
          { to: 'step-2', before: 'did 2' },
          { to: 'step-3', before: 'did 3' },
        ],
      },
    })
    const back = (to: string) => ask({ command: 'go_back', params: { copy: 'wsi_mine', to } })
    expect(await back('step-1')).toEqual({ kind: 'refused', reason: 'no-such-step' })
    expect(await back('step-3')).toMatchObject({ kind: 'done' })
    expect(await back('last')).toMatchObject({ kind: 'done' })
    expect(calls).toEqual([
      ['goBack', 'wsi_mine', { checkpoint: 'b', base: 'base' }],
      ['goBack', 'wsi_mine', 'before-it-went-back'],
    ])
  })
})

it('a step is known by what was written in it and the tools it called', () => {
  const field = (key: string, value: string) => ({ key, value: { kind: 'string', value } })
  const call = (command: string, intent?: string) => ({
    kind: 'tool_call',
    name: 'Files',
    arguments: {
      kind: 'object',
      entries: [
        field('command', command),
        ...(intent === undefined ? [] : [field('intent', intent)]),
      ],
    },
  })
  expect(
    didText([{ kind: 'text', text: 'Now the  fee.\n' }, call('edit'), call('write', 'the test')]),
  ).toBe('Now the fee.; Files edit; Files write (the test)')
  expect(didText(Array.from({ length: 8 }, () => call('read')))).toMatch(/; and 2 more$/u)
  expect(didText([])).toBe('')
})
