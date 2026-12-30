// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AgentPoint,
  EnabledExtension,
  ExtensionInput,
  ExtensionInvocationResult,
  MemberActed,
  SystemExtensions,
} from '@omne-harness/agent-contract'
import { testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { afterEach, describe, expect, it } from 'vitest'
import {
  answered,
  appendedTo,
  askingAdmission,
  cancelRun,
  nextAfter,
  openOfficial,
  PENDING,
  recordOf,
  seatPerson,
  settleLostCall,
  toolTakesControls,
  waitingOn,
  type Person,
} from './loop-world.ts'
import { TENANT } from './world.ts'
import { nextCheck, replyText, type W2Options, type W2World } from './w2-world.ts'

const settled = () => new Promise(resolve => setTimeout(resolve, 200))

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const digest = `sha256:${'0'.repeat(64)}`
const MEMBER = {
  declaration: { name: 'checks', power: 'veto', position: 'before_terminal' },
  implementation: { owner: 'test', record: 'checks', revision: '1', digest },
} as unknown as EnabledExtension
const PASSED: ExtensionInvocationResult = { kind: 'output', value: { kind: 'observed' } }
const CHECK = { key: 'check', tool: 'read_file', arguments: { path: 'CHECK.md' } } as const
type Told = Readonly<{ passage: string; acted: readonly MemberActed[] }>

const looksAt = (position: AgentPoint) =>
  ({
    declaration: {
      name: `looks-${position}`,
      power: 'observe',
      position,
      ...(position === 'after_action' && { dimension: { scope: 'each' } }),
    },
    implementation: { owner: 'test', record: `looks-${position}`, revision: '1', digest },
  }) as unknown as EnabledExtension

/** A member that has `use` done once on each passage, and then lets the end go on. `looks`: the points of every action at
 * which another extension looks on. */
function checksBeforeTheEnd(
  use: 'run' | 'judge',
  withinMs?: number,
  looks: readonly AgentPoint[] = [],
) {
  const told: Told[] = []
  const looked: AgentPoint[] = []
  const port = {
    read: async ({ position }: { position: AgentPoint }) =>
      succeed(
        position === 'before_terminal'
          ? [MEMBER]
          : looks.includes(position)
            ? [looksAt(position)]
            : [],
      ),
    resolve: async ({ passage: { position } }: { passage: { position: AgentPoint } }) => {
      if (position !== 'before_terminal')
        return succeed({
          implementation: looksAt(position).implementation,
          invoke: async () => {
            looked.push(position)
            return PASSED
          },
        })
      return succeed({
        implementation: MEMBER.implementation,
        invoke: async ({ passage, acted = [] }: ExtensionInput) => {
          told.push({ passage, acted })
          const act = { use, ...CHECK, ...(withinMs !== undefined && { withinMs }) }
          return acted.length === 0 ? { kind: 'act', act } : PASSED
        },
      })
    },
  } as unknown as SystemExtensions<unknown>
  return {
    port,
    told,
    looked,
    ends: () => told.flatMap(({ acted }) => acted.map(({ end }) => end)),
  }
}

async function world(
  use: 'run' | 'judge',
  options: Partial<Pick<W2Options, 'tool' | 'root'>> &
    Readonly<{ withinMs?: number; looks?: readonly AgentPoint[] }> = {},
) {
  const { withinMs, looks, ...more } = options
  const member = checksBeforeTheEnd(use, withinMs, looks)
  const w = await openOfficial(worlds, {
    model: ({ index }) => ({ parts: [replyText(`reply-${index}`, 'done')], reason: 'stop' }),
    tool: () => ({ content: [replyText('checked', '31 of 31')] }),
    systemExtensions: member.port,
    ...more,
  })
  return { w, ...member, landed: appendedTo(w) }
}

describe('what a trusted member of the end has done for it', () => {
  it('runs as an action of the run would, and the member is told what came of it before the end goes on', async () => {
    const { w, told, ends, landed } = await world('run')
    const judged: unknown[] = []
    w.admission.always(async input => {
      judged.push(input)
      return succeed({ kind: 'allow', evidence: testEvidence('admission/yes') })
    })
    await w.createSession('member-runs')
    await w.accept('in-1', 'do it')
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(ends()).toEqual([{ kind: 'ran', ok: true, text: '31 of 31', data: null, brief: null }])
    expect(told.map(({ passage }) => passage)).toEqual([told[0]!.passage, told[0]!.passage])
    expect(judged).toMatchObject([{ original: { name: 'read_file' } }])
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(w.modelCalls).toHaveLength(1)
    const kinds = landed.map(({ kind }) => kind)
    expect(kinds.indexOf('member-asked')).toBeLessThan(kinds.indexOf('judged'))
    expect(kinds.filter(kind => kind === 'said')).toEqual([])
  }, 60_000)

  it.each([
    ['before it', ['before_action']],
    ['after it', ['after_action']],
    ['on both sides of it', ['before_action', 'after_action']],
  ] as const)(
    'passes the extensions that stand %s, as an action of the model does, and the run ends',
    async (_where, looks) => {
      const { w, ends, looked } = await world('run', { looks })
      await w.createSession(`member-looked-at-${looks.join('-')}`)
      await w.accept('in-1', 'do it')
      await w.until(async () => (await w.lastOutcome()) !== null)
      expect(await w.lastOutcome()).toBe('completed')
      expect(ends()).toMatchObject([{ kind: 'ran', ok: true, text: '31 of 31' }])
      expect(looked).toEqual([...looks])
      expect(w.tools.invoke.calls).toHaveLength(1)
    },
    60_000,
  )

  it('is not done where the action would be denied, and the member is told why', async () => {
    const { w, ends } = await world('run')
    w.admission.always(async () =>
      succeed({
        kind: 'deny',
        reason: 'not here',
        category: null,
        evidence: testEvidence('admission/no'),
      } as never),
    )
    await w.createSession('member-denied')
    await w.accept('in-1', 'do it')
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(ends()).toEqual([{ kind: 'denied', reason: 'not here' }])
    expect(w.tools.invoke.calls).toHaveLength(0)
  }, 60_000)

  it('waits for the person whom the action would be put to, one card for it', async () => {
    const { w, told, ends } = await world('run')
    const person: Person = { presented: new Map(), reply: PENDING }
    seatPerson(w, person)
    askingAdmission(w, {
      explanation: 'run the check?',
      options: [{ id: 'yes', label: 'yes' }],
      about: { position: 'before_action' },
    })
    await w.createSession('member-asks')
    await w.accept('in-1', 'do it')
    await w.until(async () => (await waitingOn(w)).length > 0)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(told).toHaveLength(1)
    person.reply = answered('yes')
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(ends()).toMatchObject([{ kind: 'ran', ok: true }])
    expect(person.presented.size).toBe(1)
  }, 60_000)

  it('is only judged where no more is asked for', async () => {
    const { w, ends } = await world('judge')
    await w.createSession('member-judges')
    await w.accept('in-1', 'do it')
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(ends()).toEqual([{ kind: 'allowed' }])
    expect(w.tools.invoke.calls).toHaveLength(0)
  }, 60_000)

  it('waits while nobody can judge it, and goes on when somebody can', async () => {
    const { w, told, ends } = await world('run')
    let isThere = false
    let asked = 0
    w.admission.always(async () => {
      asked += 1
      return succeed(
        isThere
          ? { kind: 'allow', evidence: testEvidence('admission/yes') }
          : ({ kind: 'unavailable', diagnostic: 'away' } as never),
      )
    })
    await w.createSession('member-unjudged')
    await w.accept('in-1', 'do it')
    await w.until(() => asked >= 2)
    expect(told).toHaveLength(1)
    isThere = true
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(ends()).toMatchObject([{ kind: 'ran' }])
  }, 60_000)
})

describe('while what a member had done still runs', () => {
  it('a cancel ends the run, and the call is told that nobody waits for it', async () => {
    const running = Promise.withResolvers<void>()
    const { w, ends } = await world('run', {
      tool: () => ({ content: [replyText('checked', 'late')], hold: running.promise }),
    })
    const controls: { reference: string; intent: string }[] = []
    toolTakesControls(w, controls)
    await w.createSession('member-cancelled')
    await w.accept('in-1', 'do it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled')
    await w.until(() => controls.length > 0)
    expect(controls).toMatchObject([{ intent: 'withdraw' }])
    expect(ends()).toEqual([])
    running.resolve()
  }, 60_000)

  it('an input that comes takes the call back, is answered, and the next end has it done anew', async () => {
    const first = Promise.withResolvers<void>()
    const { w, told, landed } = await world('run', {
      tool: index => ({
        content: [replyText(`checked-${index}`, `run ${index}`)],
        ...(index === 0 ? { hold: first.promise } : {}),
      }),
    })
    const controls: { reference: string; intent: string }[] = []
    toolTakesControls(w, controls, () => first.resolve())
    await w.createSession('member-overtaken')
    await w.accept('in-1', 'do it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    await w.accept('in-2', 'one thing more')
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(controls).toMatchObject([{ intent: 'withdraw' }])
    expect(w.modelCalls).toHaveLength(2)
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(told.map(({ acted }) => acted.length)).toEqual([0, 0, 1])
    expect(new Set(told.map(({ passage }) => passage)).size).toBe(2)
    expect(landed.filter(entry => entry.kind === 'member-asked')).toHaveLength(2)
  }, 60_000)

  it('it is taken back once it ran as long as the member lets it, and the member is told so', async () => {
    const running = Promise.withResolvers<void>()
    const { w, ends } = await world('run', {
      withinMs: 2_500,
      tool: () => ({
        content: [replyText('checked', 'cut off')],
        hold: running.promise,
        terminal: {
          kind: 'interrupted',
          cause: { kind: 'control', withdrawn: true, operation: 'top_w2_control_1' },
        } as never,
      }),
    })
    const controls: { reference: string; intent: string }[] = []
    toolTakesControls(w, controls, () => running.resolve())
    await w.createSession('member-overdue')
    await w.accept('in-1', 'do it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    const isOver = async () => (await w.lastOutcome()) === 'completed'
    for (let checks = 0; checks < 10 && !(await isOver()); checks += 1) {
      await nextCheck(w)
      await settled()
    }
    expect(await isOver()).toBe(true)
    expect(controls).toMatchObject([{ intent: 'withdraw' }])
    expect(ends()).toMatchObject([{ kind: 'ran', ok: false, withdrawn: true }])
  }, 60_000)

  it('another process goes on waiting for the same call and starts no second one', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'member-acts-')))
    roots.push(root)
    const never = Promise.withResolvers<void>()
    const { w: first } = await world('run', {
      root,
      tool: () => ({ content: [replyText('checked', 'never')], hold: never.promise }),
    })
    await first.createSession('member-resumed')
    await first.accept('in-1', 'do it')
    await first.until(() => first.tools.invoke.calls.length === 1)
    const pending = (await recordOf(first, await first.execution())).effects[0]?.pending
    if (pending?.kind !== 'tool' || pending.association !== 'associated')
      throw new Error('Tool did not take the call before the process went')
    const member = checksBeforeTheEnd('run')
    const { next: w } = await nextAfter(worlds, first, gone =>
      openOfficial(worlds, {
        model: () => ({ parts: [replyText('again', 'again')], reason: 'stop' }),
        systemExtensions: member.port,
        root,
        lostContact: instance => (instance === gone ? testEvidence('w2/process-gone') : null),
        deployedTenants: [TENANT],
      }),
    )
    w.tools.queries.contact.always(async () => {
      settleLostCall(w, pending, 'restart').catch(() => undefined)
      return { ok: { kind: 'settled' as const } }
    })
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(w.endedRuns().map(({ outcome }) => outcome)).toEqual(['completed'])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(member.ends()).toHaveLength(1)
  }, 150_000)
})
