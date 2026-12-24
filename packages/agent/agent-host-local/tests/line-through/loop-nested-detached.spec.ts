// @module-tag slow
// A program whose Code call went to the background: what it calls next is judged by the detached judge, with the chain
// its parent batch fixed and the official admission, also after the run that made the call has ended.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAgentActionQualification, type NestedPositions } from '@omne-harness/agent'
import {
  nestedActionOf,
  type ActionAdmission,
  type ActionId,
  type LoopExtensionDeclaration,
  type NestedActionTarget,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import {
  agentJournalEntriesKey,
  agentLoopJournalKey,
  agentMaterialsKey,
  agentNestedActionsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { testAdoption, testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { entriesOf, loopJournal, openLoop } from './loop-world.ts'
import { replyText, toolCallBlock, type W2Options, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
const held: Array<() => void> = []
afterEach(async () => {
  for (const release of held.splice(0)) release()
  for (const world of worlds.splice(0)) await world.close()
})

const coder = straightLoop(['take', 'model', ['if-actions', 'act'], 'model'], { finish: 'done' })
const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const VERSION = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }
const TARGET: NestedActionTarget = {
  definition: testAdoption('w2-read_file'),
  name: 'read_file',
  command: null,
  arguments: JSON.stringify({ path: 'README.md' }),
}
const DENIED = { failure: { kind: 'denied', action: 'qualify-action' } }
const GO_ON = {
  explanation: 'let the program call it?',
  options: [
    { id: 'go', label: 'Go on' },
    { id: 'block', label: 'Stop it' },
  ],
  about: { position: 'before_action' },
}

type Enabled = NonNullable<W2Options['enabledExtensions']>
type Admit = Parameters<ActionAdmission<unknown>['admit']>[0]
type Scene = Readonly<{
  /** The Code call starts in the background, or stays out in the foreground. */
  call: 'background' | 'foreground' | 'answered'
  /** The parent batch is judged with a member that vetoes the calls of a program, or asks a person about them. */
  guarded?: boolean | 'asks' | 'rewrites'
  /** The model does not answer after the call, so the run stays active. */
  running?: boolean
}>

async function programWorld(scene: Scene) {
  const program = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  held.push(
    () => program.resolve(),
    () => reply.resolve(),
  )
  let reads = 0
  // Enabled for the pass of the batch only: what a later read gives is not what the parent batch fixed.
  const enabledExtensions: Enabled = {
    async read(input) {
      const given =
        scene.guarded !== undefined &&
        scene.guarded !== false &&
        input.position === 'before_action' &&
        reads++ === 0
      const members = given ? [{ declaration: GUARD, implementation: VERSION }] : []
      return succeed({ members, basis: BASIS })
    },
  }
  const w = await openLoop(worlds, coder, {
    model: a =>
      a.index === 0
        ? { parts: [toolCallBlock('call-code', 'Code')], reason: 'tool-suggestions' }
        : {
            parts: [replyText('done', 'started it')],
            reason: 'stop',
            ...(scene.running === true ? { hold: reply.promise } : {}),
          },
    tool: () => ({
      content: [replyText('ran', 'the program ran')],
      ...(scene.call === 'answered' ? {} : { hold: program.promise }),
      ...(scene.call === 'background' ? { background: true } : {}),
    }),
    enabledExtensions,
  })
  const invoked: string[] = []
  const forNested = (subject: unknown) =>
    scene.guarded === 'asks'
      ? { kind: 'ask', card: GO_ON }
      : scene.guarded === 'rewrites'
        ? {
            kind: 'rewrite',
            subject: { ...(subject as object), effectiveArguments: '{"path":"LICENSE"}' },
          }
        : { kind: 'veto', reason: 'no calls of its own' }
  w.extensions.always(async () =>
    succeed({
      implementation: VERSION,
      invoke: async (input: Readonly<{ subject?: unknown }>) => {
        const nested = JSON.stringify(input).includes('/nested/')
        invoked.push(nested ? 'nested' : 'batch')
        return {
          kind: 'output' as const,
          value: nested ? forNested(input.subject) : { kind: 'observed' },
        }
      },
    }),
  )
  await w.createSession('nested-detached')
  await w.accept('in-1', 'run the program')
  if (scene.call === 'foreground') await w.until(() => w.tools.invoke.calls.length === 1, 30_000)
  else if (scene.running === true) await w.until(() => w.modelCalls.length === 2, 30_000)
  else await w.until(() => w.endedRuns().length === 1, 30_000)
  const execution = await w.execution()
  const parent = (await entriesOf(w, execution)).flatMap(entry =>
    entry.kind === 'asked' && entry.target.kind === 'act' ? entry.target.actions : [],
  )[0]
  if (parent === undefined) throw new Error('the execution acted no batch')
  const port = w.ctx.get(agentNestedActionsKey)
  if (port === undefined) throw new Error('no nested action admission is assembled')
  const ask = (relation: 'foreground' | 'background', ordinal = 1, target = TARGET) =>
    port.admit({
      ...w.agentAccess,
      execution,
      parent,
      ordinal,
      target,
      relation,
      asking: false,
      signal: new AbortController().signal,
    })
  return {
    w,
    execution,
    parent,
    ask,
    invoked,
    release: () => program.resolve(),
    finish: () => reply.resolve(),
  }
}

describe('AG-71 the detached judge of a program whose call is in the background, after its run ended', () => {
  it('AG-32 a caller that still says foreground after the run ended hears moved, with no conclusion: no step is left to tell it', async () => {
    const world = await programWorld({ call: 'background' })
    const before = world.w.admission.calls.length
    expect(await world.ask('foreground')).toEqual({ kind: 'moved' })
    expect(world.w.admission.calls.length).toBe(before)
    expect(await world.ask('background')).toEqual({ kind: 'allowed' })
  })

  it('allows what the official admission allows, asked for the nested position with no drive', async () => {
    const world = await programWorld({ call: 'background' })
    const before = world.w.admission.calls.length
    expect(await world.ask('background')).toEqual({ kind: 'allowed' })
    const asked = world.w.admission.calls.slice(before)
    expect(asked.map(input => input.nested)).toEqual([{ parent: world.parent, ordinal: 1 }])
    expect(asked[0]).toMatchObject({ execution: world.execution, advance: null, decision: null })
  })

  it('goes through the chain the parent batch fixed: the member is invoked after the run ended and its veto holds', async () => {
    const world = await programWorld({ call: 'background', guarded: true })
    expect(world.invoked).toEqual(['batch'])
    const before = world.w.admission.calls.length
    expect(await world.ask('background')).toEqual({ kind: 'denied', reason: 'no calls of its own' })
    expect(world.invoked).toEqual(['batch', 'nested'])
    expect(world.w.admission.calls.length).toBe(before)
  })

  it('refuses with no card what a member of the chain would ask a person: the member hears that nobody is there', async () => {
    const world = await programWorld({ call: 'background', guarded: 'asks' })
    const before = world.w.admission.calls.length
    expect(await world.ask('background')).toEqual({ kind: 'denied', reason: 'nobody-to-ask' })
    expect(world.invoked).toEqual(['batch', 'nested'])
    expect(world.w.cards.present.calls.length).toBe(0)
    expect(world.w.admission.calls.length).toBe(before)
  })

  it('refuses what a member of the chain rewrites: a call the program fixed is not changed behind its back', async () => {
    const world = await programWorld({ call: 'background', guarded: 'rewrites' })
    const before = world.w.admission.calls.length
    expect(await world.ask('background')).toEqual({
      kind: 'denied',
      reason: 'an extension rewrote an action the program fixed',
    })
    expect(world.invoked).toEqual(['batch', 'nested'])
    expect(world.w.admission.calls.length).toBe(before)
  })

  it('refuses with no card what the admission would ask a person', async () => {
    const world = await programWorld({ call: 'background' })
    world.w.admission.always(async () =>
      succeed({
        kind: 'need-decision',
        card: {
          explanation: 'let the program read?',
          options: [{ id: 'allow-once', label: 'Allow once' }],
          about: { position: 'before_action' },
        },
        evidence: testEvidence('admission/asks'),
      }),
    )
    expect(await world.ask('background')).toMatchObject({ kind: 'denied' })
    expect(world.w.cards.present.calls.length).toBe(0)
  })

  it('answers what the admission denies, and cannot answer while the admission is away', async () => {
    const world = await programWorld({ call: 'background' })
    world.w.admission.always(async () =>
      succeed({
        kind: 'deny',
        reason: 'not this file',
        category: 'rule',
        evidence: testEvidence('admission/deny'),
      }),
    )
    expect(await world.ask('background')).toEqual({ kind: 'denied', reason: 'not this file' })
    world.w.admission.always(async () => succeed({ kind: 'unavailable', diagnostic: 'away' }))
    expect(await world.ask('background')).toEqual({ kind: 'unanswerable', diagnostic: 'away' })
  })

  it('writes nothing to the record of the ended execution', async () => {
    const world = await programWorld({ call: 'background' })
    const before = (await entriesOf(world.w, world.execution)).length
    for (let ordinal = 1; ordinal <= 3; ordinal += 1)
      expect(await world.ask('background', ordinal)).toEqual({ kind: 'allowed' })
    expect((await entriesOf(world.w, world.execution)).length).toBe(before)
  })

  it('C10 reads the record once for the parent, however many positions it judges: 10 and 100 cost one read each for the entry of the host and none for the judge', async () => {
    const world = await programWorld({ call: 'background' })
    const reads = vi.spyOn(loopJournal(world.w), 'loadLoop')
    const judged = async (from: number, to: number) => {
      const before = reads.mock.calls.length
      for (let ordinal = from; ordinal <= to; ordinal += 1)
        expect((await world.ask('background', ordinal)).kind).toBe('allowed')
      return reads.mock.calls.length - before
    }
    expect(await judged(1, 10)).toBe(11)
    expect(await judged(11, 110)).toBe(100)
  })

  it('refuses a target that is not the tool named, and arguments that are not JSON', async () => {
    const world = await programWorld({ call: 'background' })
    const other = { ...TARGET, definition: testAdoption('another-tool') }
    expect(await world.ask('background', 1, other)).toMatchObject({ kind: 'denied' })
    expect(await world.ask('background', 2, { ...TARGET, arguments: '{' })).toEqual({
      kind: 'denied',
      reason: 'the arguments are not JSON',
    })
  })
})

describe('AG-32 who answers follows who waits on the parent', () => {
  it('the detached judge does not answer for a parent the step still waits on', async () => {
    const world = await programWorld({ call: 'foreground' })
    expect((await world.ask('background')).kind).toBe('unanswerable')
    world.release()
  })

  it('the detached judge refuses for a parent that has its result', async () => {
    const world = await programWorld({ call: 'answered', running: true })
    expect(await world.ask('background')).toEqual({
      kind: 'denied',
      reason: 'the tool call that made this action is no longer waiting',
    })
  })

  it('the host refuses once the execution has ended and its record is settled', async () => {
    const world = await programWorld({ call: 'answered', running: true })
    const { w, execution } = world
    world.finish()
    await w.until(
      async () => 'failure' in (await loopJournal(w).loadLoop({ ...w.agentAccess, execution })),
      30_000,
    )
    expect(await world.ask('background')).toEqual({
      kind: 'denied',
      reason: 'the execution has ended',
    })
  })

  it('the step hands over once the parent is in the background: it answers moved and gives no conclusion', async () => {
    const world = await programWorld({ call: 'background', running: true })
    const before = (await entriesOf(world.w, world.execution)).length
    expect(await world.ask('foreground')).toEqual({ kind: 'moved' })
    expect((await entriesOf(world.w, world.execution)).length).toBe(before)
    expect(await world.ask('background')).toEqual({ kind: 'allowed' })
  })
})

describe('AG-72 the qualification of an action of a program whose call is in the background', () => {
  async function asked(scene: Scene = { call: 'background' }) {
    const world = await programWorld(scene)
    const { w } = world
    const need = <T>(value: T | undefined): T => {
      if (value === undefined) throw new Error('a port the qualification reads is not assembled')
      return value
    }
    const sources = {
      entries: need(w.ctx.get(agentJournalEntriesKey)),
      materials: need(w.ctx.get(agentMaterialsKey)),
      loops: need(w.ctx.get(agentLoopJournalKey)),
      toolRequests: w.toolRequestSource,
    }
    const inputs: Admit[] = []
    w.admission.always(async input => {
      inputs.push(input)
      return succeed({ kind: 'allow', evidence: testEvidence('admission/allow') })
    })
    await world.ask(scene.call === 'foreground' ? 'foreground' : 'background')
    const [input] = inputs
    if (input === undefined) throw new Error('the judge asked no admission')
    const looked: Parameters<NestedPositions<unknown>['awaits']>[0][] = []
    const positions = (answer: boolean): NestedPositions<unknown> => ({
      async awaits(at) {
        looked.push(at)
        return succeed(answer)
      },
    })
    const qualify = (given: Admit, held: NestedPositions<unknown> | null = positions(true)) =>
      createAgentActionQualification({ ...sources, positions: held ?? undefined }).qualify(given)
    return { ...world, input, looked, positions, qualify }
  }

  it('qualifies by the placeholder in the record and the position its caller holds, with no drive to compare', async () => {
    const { input, qualify, looked, parent, execution } = await asked()
    expect(await qualify(input)).toMatchObject({
      ok: { version: 1, request: { execution, action: input.action, advance: null } },
    })
    expect(looked).toMatchObject([
      {
        parent: { work: execution, position: parent },
        ordinal: 1,
        effectiveArguments: TARGET.arguments,
      },
    ])
  })

  it('does not qualify a position its caller does not hold for this action', async () => {
    const { input, qualify, positions } = await asked()
    expect(await qualify(input, positions(false))).toEqual(DENIED)
  })

  it('cannot qualify without the positions of the caller', async () => {
    const { input, qualify } = await asked()
    expect(await qualify(input, null)).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('does not qualify under a parent that is not in the background, and asks its caller nothing', async () => {
    const { input, qualify, looked, parent } = await asked()
    const other = nestedActionOf(`${parent}x` as ActionId, 1)
    if ('failure' in other) throw new Error('the action cannot be named')
    expect(await qualify({ ...input, action: other.ok })).toEqual(DENIED)
    expect(looked).toEqual([])
  })

  it('does not qualify without a drive an action whose parent the step still waits on', async () => {
    const { input, qualify, looked, release } = await asked({ call: 'foreground' })
    expect(input.advance).not.toBeNull()
    expect(await qualify({ ...input, advance: null })).toEqual(DENIED)
    expect(looked).toEqual([])
    release()
  })

  it('does not qualify another tool, other arguments, another passage, or a drive that claims the action', async () => {
    const { input, qualify, w } = await asked()
    const drive = w.admission.calls.find(call => call.advance !== null)?.advance
    if (drive === undefined || drive === null) throw new Error('no drive asked admission')
    expect(await qualify({ ...input, definition: testAdoption('another-tool') })).toEqual(DENIED)
    expect(await qualify({ ...input, effectiveArguments: '{"path":"LICENSE"}' })).toEqual(DENIED)
    expect(await qualify({ ...input, passage: `${input.passage}x` as Admit['passage'] })).toEqual(
      DENIED,
    )
    expect(await qualify({ ...input, advance: drive })).toEqual(DENIED)
  })
})
