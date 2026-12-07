// @module-tag slow
import { readFileSync, writeFileSync } from 'node:fs'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type {
  CardReply,
  DecisionCardDraft,
  LoopExtensionDeclaration,
} from '@omne-harness/agent-contract'
import type { ModelInvocationRef, ModelOperationId } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import type { RunEnd } from '@omne-harness/session-contract'
import { ordinaryInput, operationId } from '@omne-harness/session-contract/testing'
import { scriptedCompaction, type CompactionStep } from './compaction-world.ts'
import {
  answered,
  appendedTo,
  askingAdmission,
  cancelRun,
  PENDING,
  seatPerson,
  type Person,
} from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import {
  hostService,
  openW2World,
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Options = Omit<W2Options, 'loops' | 'model'>
type Prepared = Readonly<{
  model: ModelScript
  options?: Options
  drive(w: W2World): Promise<void>
}>
type Scenario = Readonly<{ name: string; prepare(): Prepared }>

// Identities each loop mints for itself, and places in the session log, which differ as the records differ in bytes.
const MINTED = new Set(['id', 'identity', 'source', 'covers', 'derivation'])

/** What two loops are compared by: what each mints for itself is dropped, a retained list counts. */
function unminted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unminted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      MINTED.has(key)
        ? []
        : [[key, key === 'retained' && Array.isArray(item) ? item.length : unminted(item)]],
    ),
  )
}

// The current loop's side is recorded once into REFERENCE, with the host routing a session that chose no loop to it.
const REFERENCE = new URL('./differential.current.json', import.meta.url)
const RECORD = process.env['OMNE_DIFF_RECORD'] === '1'
const recorded: Record<string, unknown> = {}
afterAll(() => {
  if (RECORD) writeFileSync(REFERENCE, `${JSON.stringify(recorded, null, 2)}\n`)
})
let references: Record<string, unknown> | null = null
function referenceOf(name: string): Seen {
  references ??= JSON.parse(readFileSync(REFERENCE, 'utf8')) as Record<string, unknown>
  const found = references[name]
  if (found === undefined) throw new Error(`no recorded reference for "${name}"`)
  return found as Seen
}

type Seen = Readonly<{
  requests: unknown
  tools: unknown
  cards: unknown
  history: unknown
  outcomes: readonly string[]
  ends: unknown
}>

/** Runs the scenario on the loop a session that chose none gets; recording, it keeps it as the reference instead. */
async function paired(scenario: Scenario) {
  const official = await observe(scenario)
  const seen = JSON.parse(JSON.stringify({ ...official, record: undefined })) as Seen
  if (RECORD) recorded[scenario.name] = seen
  return {
    official: seen,
    record: official.record,
    current: RECORD ? seen : referenceOf(scenario.name),
  }
}

async function observe(scenario: Scenario) {
  const { model, options, drive } = scenario.prepare()
  const requests: unknown[] = []
  const inner = options?.wrapModels
  const opened: Omit<W2Options, 'loops'> = {
    tool: () => ({ content: [] }),
    earlier: 'session',
    ...options,
    model,
    wrapModels: given => {
      const models = inner?.(given) ?? given
      return {
        ...models,
        calls: {
          ...models.calls,
          admit: async input => {
            requests.push(input.request)
            return models.calls.admit(input)
          },
        },
      }
    },
  }
  const w = await openW2World(opened)
  worlds.push(w)
  const landed = appendedTo(w)
  await drive(w)
  const seen = {
    requests: unminted(requests),
    tools: w.tools.invoke.calls.map(call => ({
      name: call.request.availability.definition.name,
      command: call.request.command,
      arguments: call.request.arguments,
    })),
    cards: unminted(w.cards.present.calls.map(call => call.requests)),
    history: unminted(await w.modelView()),
    outcomes: w.endedRuns().map(run => run.outcome),
    ends: await Promise.all(w.endedRuns().map(async run => endOf(await w.runEnd(run.run)))),
  }
  // Not compared: what a failed comparison shows of how the official loop went.
  return Object.assign(seen, { record: () => landed.map(entry => entry.kind).join(' ') })
}

// Where each loop stood (the failed node, its category, the final standing) is not compared; the conclusion
// and the kind of failure are the end.
function endOf(end: RunEnd | null) {
  if (end === null) return end
  const { standing: _standing, ...rest } = end
  if (rest.failure?.kind !== 'node-failed') return rest
  const { node: _node, category: _category, ...failure } = rest.failure
  return { ...rest, failure }
}

const reply = (id: string, text: string) => ({
  parts: [replyText(id, text)],
  reason: 'stop' as const,
})
const calls = (...ids: string[]) => ({
  parts: ids.map(id => toolCallBlock(id)),
  reason: 'tool-suggestions' as const,
})
const byIndex =
  (...steps: ReturnType<ModelScript>[]): ModelScript =>
  input =>
    steps[Math.min(input.index, steps.length - 1)]!
const readme = () => ({ content: [replyText('readme', 'the readme says hello')] })
const ended = (w: W2World, runs: number) => w.until(() => w.endedRuns().length === runs, 60_000)

const ADMIT: DecisionCardDraft = {
  explanation: 'let it read?',
  options: [{ id: 'allow-once', label: 'Allow once' }],
  about: { position: 'before_action' },
}

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_terminal',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const GUARD_VERSION = { owner: 'test', name: 'guard', revision: '1', digest: 'test:guard' }
const BASIS = { owner: 'test', record: 'r', revision: '1', digest: 'test:r' }

const URGENT = 'stop and read this'
const interrupt = async (w: W2World, name: string) =>
  ok(
    await w.intake.management.interrupt({
      ...intakeAccess,
      operation: operationId(name),
      run: null,
      urgent: ordinaryInput(name, URGENT),
      decision: testEvidence(`interrupt/${name}`),
    }),
  )

const seated = (reply: CardReply): Person => ({ presented: new Map(), reply })
const DECLINED: CardReply = { kind: 'declined', evidence: testEvidence('declined') }
const CLOSED: CardReply = { kind: 'invalidated', evidence: testEvidence('closed') }

function closingCards(w: W2World): void {
  w.cards.invalidate.always(async input =>
    succeed(
      input.cards.map(card => ({
        card,
        reply: { kind: 'invalidated' as const, evidence: input.reason },
      })),
    ),
  )
}

function decliningAdmission(w: W2World): void {
  w.admission.always(async input =>
    succeed(
      input.decision === null
        ? { kind: 'need-decision', card: ADMIT, evidence: testEvidence('admission/asks') }
        : {
            kind: 'deny',
            category: 'not-released',
            reason: 'the person declined',
            evidence: testEvidence('admission/declined'),
          },
    ),
  )
}

function rejectsFirst(w: W2World, source: string): void {
  let rejected = false
  const fallback = createScriptedMessageHandoff<unknown>().port.prepare
  w.handoff.prepare.always(async input => {
    const { request } = input
    const named = request.kind === 'execution' && request.source.kind === source
    if (!named || rejected) return fallback(input)
    rejected = true
    return succeed({
      request,
      origin: null,
      provider: testAdoption('message-handoff'),
      qualification: testEvidence(`qualification/${source}`),
      record: testEvidence(`handoff-record/${source}`),
      decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence(`rejected/${source}`) },
    })
  })
}

function memberAt(position: LoopExtensionDeclaration['position'], value: unknown) {
  const declaration: LoopExtensionDeclaration = {
    name: 'member',
    position,
    power: 'veto',
    implementation: { kind: 'builtin', builtinName: 'member' },
  }
  const implementation = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }
  const enabledExtensions: Options['enabledExtensions'] = {
    read: async input =>
      succeed({
        members: input.position === position ? [{ declaration, implementation }] : [],
        basis: BASIS,
      }),
  }
  const install = (w: W2World) =>
    w.extensions.always(async () =>
      succeed({
        implementation,
        invoke: async () => ({ kind: 'output' as const, value: value as never }),
      }),
    )
  return { enabledExtensions, install }
}

const LOST = { owner: 'model', record: 'lost', revision: '1', digest: 'sha256:lost' }

function forgetsTheNextCall(w: W2World, answer: 'lost' | 'not-accepted') {
  const { calls } = hostService(w, 'models')
  const contact = calls.contact.bind(calls)
  let forgotten: ModelInvocationRef | 'next' | null = null
  calls.contact = input => {
    if (forgotten === 'next') forgotten = input.reference
    if (forgotten !== input.reference) return contact(input)
    return Promise.resolve({
      ok:
        answer === 'lost'
          ? ({ kind: 'lost', evidence: LOST } as const)
          : ({ kind: 'not-accepted' } as const),
    })
  }
  return () => {
    forgotten = 'next'
  }
}

function compacting(step: CompactionStep) {
  const compaction = scriptedCompaction(() => step)
  const model = byIndex(
    {
      parts: [replyText('long', 'memo '.repeat(1_200)), toolCallBlock('call-read')],
      reason: 'tool-suggestions',
    },
    reply('done', 'done'),
  )
  const options: Options = {
    tool: readme,
    compaction: compaction.service,
    measure: input => Math.ceil(JSON.stringify(input).length / 4),
  }
  return { compaction, model, options }
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'only replies',
    prepare: () => ({
      model: byIndex(reply('hi', 'hello there')),
      async drive(w) {
        await w.createSession('diff-reply')
        await w.runRound(1, 'say hello', 30_000)
      },
    }),
  },
  {
    name: 'acts a reply with two calls as one batch',
    prepare: () => ({
      model: byIndex(calls('call-a', 'call-b'), reply('done', 'both read')),
      options: { tool: readme },
      async drive(w) {
        await w.createSession('diff-batch')
        await w.runRound(1, 'read both', 30_000)
      },
    }),
  },
  {
    name: 'asks a person for an action and goes on with the answer',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('done', 'read it')),
      options: { tool: readme },
      async drive(w) {
        const person: Person = { presented: new Map(), reply: answered('allow-once') }
        seatPerson(w, person)
        askingAdmission(w, ADMIT)
        await w.createSession('diff-card')
        await w.runRound(1, 'read it', 30_000)
      },
    }),
  },
  {
    name: 'compacts a request that cannot fit, then asks again',
    prepare: () => ({
      ...compacting('summary'),
      async drive(w) {
        await w.createSession('diff-compaction')
        await w.runRound(1, 'read it', 60_000)
      },
    }),
  },
  {
    name: 'is interrupted while the model answers, and takes the urgent input next',
    prepare: () => {
      const cancelled: Readonly<{ operation: ModelOperationId }>[] = []
      const stopped = Promise.withResolvers<void>()
      return {
        model: input =>
          input.index === 0
            ? {
                ...calls('call-late'),
                partial: [replyText('part', 'a part of the reply')],
                hold: stopped.promise,
                stoppedBy: () => cancelled[0]!.operation,
              }
            : reply('after', 'heard you'),
        options: {
          wrapModels: models => ({
            ...models,
            calls: {
              ...models.calls,
              cancel: async input => {
                cancelled.push(input)
                return models.calls.cancel(input)
              },
            },
          }),
        },
        async drive(w) {
          await w.createSession('diff-interrupt')
          await w.accept('in-1', 'say something')
          await w.until(() => w.modelCalls.length === 1, 15_000)
          await interrupt(w, 'urgent-1')
          await w.until(() => cancelled.length === 1, 15_000)
          stopped.resolve()
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'is cancelled while a tool call is waited on',
    prepare: () => {
      const never = Promise.withResolvers<void>()
      return {
        model: byIndex(calls('call-read'), reply('done', 'never')),
        options: { tool: () => ({ content: [replyText('read', 'read')], hold: never.promise }) },
        async drive(w) {
          await w.createSession('diff-cancel')
          await w.accept('in-1', 'read it')
          await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
          await cancelRun(w, 'cancel-1')
          await w.until(async () => (await w.lastOutcome()) === 'cancelled', 60_000)
        },
      }
    },
  },
  {
    name: 'takes an input that came while a tool call was waited on',
    prepare: () => {
      const release = Promise.withResolvers<void>()
      return {
        model: byIndex(calls('call-read'), reply('done', 'read and heard')),
        options: {
          tool: () => ({ content: [replyText('read', 'read')], hold: release.promise }),
        },
        async drive(w) {
          await w.createSession('diff-more-input')
          await w.accept('in-1', 'read it')
          await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
          await w.accept('in-2', 'and then tell me')
          release.resolve()
          await w.until(
            async () =>
              (await w.lastOutcome()) !== null &&
              JSON.stringify(await w.modelView()).includes('read and heard'),
            60_000,
          )
          await w.until(async () => w.endedRuns().length >= 1, 60_000)
        },
      }
    },
  },
  {
    name: 'takes an input handed to it while the model answered, before it ends',
    prepare: () => {
      const release = Promise.withResolvers<void>()
      return {
        model: input =>
          input.index === 0
            ? { ...reply('first', 'first answer'), hold: release.promise }
            : reply('second', 'second answer'),
        async drive(w) {
          await w.createSession('diff-handed')
          await w.accept('in-1', 'first question')
          await w.until(() => w.modelCalls.length === 1, 15_000)
          await w.accept('in-2', 'and a second one')
          await w.until(
            async () =>
              ok(await w.transactions.readWork(intakeAccess)).handed.some(
                id => String(id) === 'in-2',
              ),
            15_000,
          )
          release.resolve()
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'ends failed when the model is unavailable',
    prepare: () => ({
      model: () => ({
        parts: [],
        reason: 'stop',
        fault: {
          cause: 'upstream-unavailable',
          diagnostic: 'the upstream is down',
          upstreamStatus: '503',
        },
      }),
      async drive(w) {
        await w.createSession('diff-unavailable')
        await w.accept('in-1', 'say something')
        await ended(w, 1)
      },
    }),
  },
  {
    name: 'goes on after Tool refuses a call for good',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('done', 'done without the tool')),
      async drive(w) {
        w.tools.invoke.always(async () => ({
          kind: 'rejected',
          failure: { kind: 'invalid', field: 'request', reason: 'the arguments do not match' },
        }))
        await w.createSession('diff-tool-refused')
        await w.accept('in-1', 'use the tool')
        await ended(w, 1)
      },
    }),
  },
  {
    name: 'hands the same request again after Tool could not take it once',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('done', 'read it')),
      options: { tool: readme },
      async drive(w) {
        w.tools.invoke.once(async () => ({
          kind: 'rejected',
          failure: { kind: 'unavailable', dependency: 'tool', diagnostic: 'not now' },
        }))
        await w.createSession('diff-tool-unavailable')
        await w.accept('in-1', 'read it')
        await ended(w, 1)
      },
    }),
  },
  {
    name: 'refuses an action the person declines on its card',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('done', 'not read')),
      options: { tool: readme },
      async drive(w) {
        seatPerson(w, seated(DECLINED))
        decliningAdmission(w)
        await w.createSession('diff-card-declined')
        await w.runRound(1, 'read it', 30_000)
      },
    }),
  },
  {
    name: 'refuses an action whose card is closed with no answer',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('done', 'not read')),
      options: { tool: readme },
      async drive(w) {
        seatPerson(w, seated(CLOSED))
        askingAdmission(w, ADMIT)
        await w.createSession('diff-card-closed')
        await w.runRound(1, 'read it', 30_000)
      },
    }),
  },
  {
    name: 'is cancelled while a card waits on a person',
    prepare: () => {
      const person = seated(PENDING)
      return {
        model: byIndex(calls('call-read'), reply('done', 'never')),
        options: { tool: readme },
        async drive(w) {
          seatPerson(w, person)
          askingAdmission(w, ADMIT)
          closingCards(w)
          await w.createSession('diff-card-cancel')
          await w.accept('in-1', 'read it')
          await w.until(() => person.presented.size === 1, 15_000)
          await cancelRun(w, 'cancel-1')
          await w.until(async () => (await w.lastOutcome()) === 'cancelled', 60_000)
        },
      }
    },
  },
  {
    name: 'ends failed when a member stops it before the model call',
    prepare: () => {
      const member = memberAt('before_model_call', {
        kind: 'stop',
        terminal: 'failed',
        reason: 'not this time',
      })
      return {
        model: byIndex(reply('hi', 'never said')),
        options: { enabledExtensions: member.enabledExtensions },
        async drive(w) {
          member.install(w)
          await w.createSession('diff-stop-failed')
          await w.accept('in-1', 'say something')
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'ends cancelled when a member stops it as cancelled before the model call',
    prepare: () => {
      const member = memberAt('before_model_call', {
        kind: 'stop',
        terminal: 'cancelled',
        reason: 'the person left',
      })
      return {
        model: byIndex(reply('hi', 'never said')),
        options: { enabledExtensions: member.enabledExtensions },
        async drive(w) {
          member.install(w)
          await w.createSession('diff-stop-cancelled')
          await w.accept('in-1', 'say something')
          await w.until(async () => (await w.lastOutcome()) !== null, 60_000)
        },
      }
    },
  },
  {
    name: 'goes on when message admission rejects a tool message',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('done', 'read it')),
      options: { tool: readme, handoff: 'scripted', denialBackoffMs: 50 },
      async drive(w) {
        rejectsFirst(w, 'tool-result')
        await w.createSession('diff-tool-message-rejected')
        await w.accept('in-1', 'read it')
        await ended(w, 1)
      },
    }),
  },
  {
    name: 'moves the tool call it waits on to the background for an urgent input',
    prepare: () => {
      const never = Promise.withResolvers<void>()
      return {
        model: byIndex(calls('call-read'), reply('after', 'heard you')),
        options: {
          tool: () => ({
            content: [replyText('read', 'read')],
            movable: true,
            hold: never.promise,
          }),
          movableTools: true,
        },
        async drive(w) {
          await w.createSession('diff-urgent-tool')
          await w.accept('in-1', 'read it')
          await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
          await interrupt(w, 'urgent-1')
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'asks again after the Model lost the call',
    prepare: () => {
      const never = Promise.withResolvers<void>()
      return {
        model: byIndex(
          { ...reply('lost', 'never told'), hold: never.promise },
          reply('again', 'asked again'),
        ),
        async drive(w) {
          const forget = forgetsTheNextCall(w, 'lost')
          await w.createSession('diff-model-lost')
          await w.accept('in-1', 'say something')
          await w.until(() => w.modelCalls.length === 1, 15_000)
          forget()
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'sends the call again after the Model did not take it',
    prepare: () => {
      const never = Promise.withResolvers<void>()
      return {
        model: byIndex(
          { ...reply('dropped', 'never told'), hold: never.promise },
          reply('again', 'asked again'),
        ),
        async drive(w) {
          const forget = forgetsTheNextCall(w, 'not-accepted')
          await w.createSession('diff-model-not-accepted')
          await w.accept('in-1', 'say something')
          await w.until(() => w.modelCalls.length === 1, 15_000)
          forget()
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'asks the Model again after it could not take the call once',
    prepare: () => {
      let down = true
      return {
        model: byIndex(reply('hi', 'hello there')),
        options: {
          wrapModels: models => ({
            ...models,
            calls: {
              ...models.calls,
              admit: async input => {
                if (!down) return models.calls.admit(input)
                down = false
                return {
                  failure: { kind: 'unavailable', dependency: 'upstream', diagnostic: 'busy' },
                }
              },
            },
          }),
        },
        async drive(w) {
          await w.createSession('diff-model-busy')
          await w.accept('in-1', 'say hello')
          await ended(w, 1)
        },
      }
    },
  },
  {
    name: 'ends failed as refused when the Model refuses the call',
    prepare: () => ({
      model: byIndex(reply('hi', 'never said')),
      options: {
        wrapModels: models => ({
          ...models,
          calls: {
            ...models.calls,
            admit: async () => ({ failure: { kind: 'denied', action: 'admit' } as const }),
          },
        }),
      },
      async drive(w) {
        await w.createSession('diff-model-refused')
        await w.accept('in-1', 'say something')
        await ended(w, 1)
      },
    }),
  },
  {
    name: 'ends failed when the compaction fails',
    prepare: () => ({
      ...compacting({ kind: 'failed', reason: 'execution-failed', diagnostic: 'it broke' }),
      async drive(w) {
        await w.createSession('diff-compaction-failed')
        await w.runRound(1, 'read it', 60_000)
      },
    }),
  },
  {
    name: 'ends failed when the request still cannot fit after the compaction',
    prepare: () => ({
      ...compacting('long-summary'),
      async drive(w) {
        await w.createSession('diff-compaction-unfit')
        await w.runRound(1, 'read it', 60_000)
      },
    }),
  },
  {
    name: 'ends failed when the protected entries alone cannot fit',
    prepare: () => ({
      ...compacting({
        kind: 'cannot-fit',
        reason: 'protected-floor',
        diagnostic: 'the protected entries alone exceed the window',
      }),
      async drive(w) {
        await w.createSession('diff-compaction-floor')
        await w.runRound(1, 'read it', 60_000)
      },
    }),
  },
  {
    name: 'ends failed when message admission rejects the summary',
    prepare: () => {
      const { model, options } = compacting('summary')
      return {
        model,
        options: { ...options, handoff: 'scripted' },
        async drive(w) {
          rejectsFirst(w, 'context-transition')
          await w.createSession('diff-compaction-rejected')
          await w.runRound(1, 'read it', 60_000)
        },
      }
    },
  },
  {
    name: 'is cancelled while a compaction is in flight',
    prepare: () => {
      const { compaction, model, options } = compacting('pending')
      return {
        model,
        options,
        async drive(w) {
          await w.createSession('diff-compaction-cancel')
          await w.accept('in-1', 'read it')
          await w.until(() => compaction.requests.length > 0, 60_000)
          await cancelRun(w, 'cancel-compaction')
          await w.until(async () => (await w.lastOutcome()) === 'cancelled', 60_000)
        },
      }
    },
  },
  {
    name: 'runs two rounds of one session',
    prepare: () => ({
      model: byIndex(calls('call-read'), reply('first', 'read it'), reply('second', 'again')),
      options: { tool: readme },
      async drive(w) {
        await w.createSession('diff-rounds')
        await w.runRound(1, 'read it', 30_000)
        await w.runRound(2, 'and again', 30_000)
      },
    }),
  },
  {
    name: 'takes the outcome of a call that went to the background as an input after the Run',
    prepare: () => {
      const finished = Promise.withResolvers<void>()
      return {
        model: byIndex(calls('call-build'), reply('started', 'started'), reply('passed', 'passed')),
        options: {
          tool: () => ({
            content: [replyText('built', 'the build passed')],
            background: true,
            hold: finished.promise,
          }),
        },
        async drive(w) {
          await w.createSession('diff-background')
          await w.runRound(1, 'build in the background', 30_000)
          finished.resolve()
          await ended(w, 2)
        },
      }
    },
  },
  {
    name: 'does not end while the session holds an input not handed to it',
    prepare: () => {
      const first = Promise.withResolvers<void>()
      const handIn = Promise.withResolvers<void>()
      return {
        model: byIndex(
          { ...reply('first', 'first answer'), hold: first.promise },
          reply('second', 'second answer'),
        ),
        async drive(w) {
          const handoff = hostService(w, 'handoff')
          const prepare = handoff.prepare.bind(handoff)
          handoff.prepare = async input => {
            if (input.kind === 'submit' && String(input.request.reference.input) === 'in-2')
              await handIn.promise
            return prepare(input)
          }
          await w.createSession('diff-untaken')
          await w.accept('in-1', 'first question')
          await w.until(() => w.modelCalls.length === 1, 15_000)
          await w.accept('in-2', 'and a second one')
          first.resolve()
          await w.until(() => w.replies.length === 1, 15_000)
          await new Promise(resolve => setTimeout(resolve, 1_000))
          handIn.resolve()
          await w.until(async () => {
            const work = ok(await w.probe.readWork(intakeAccess))
            return work.run.kind === 'terminal' && work.pending.length === 0
          }, 60_000)
        },
      }
    },
  },
]

describe('the official loop against the current one, on the same recorded answers', () => {
  for (const scenario of SCENARIOS)
    it(scenario.name, async () => {
      const { official, record, current } = await paired(scenario)
      expect(official, record()).toEqual(current)
    })
})

describe('where the official loop differs from the current one, as the specification lists', () => {
  it('closes the card nobody answered when an urgent input comes and refuses its action, where the current loop keeps the card', async () => {
    const urgentCard: Scenario = {
      name: 'takes an urgent input while a card waits on a person',
      prepare: () => {
        const person = seated(PENDING)
        return {
          model: byIndex(calls('call-read'), reply('after', 'heard you')),
          options: { tool: readme },
          async drive(w) {
            seatPerson(w, person)
            askingAdmission(w, ADMIT)
            closingCards(w)
            await w.createSession('diff-urgent-card')
            await w.accept('in-1', 'read it')
            await w.until(() => person.presented.size === 1, 15_000)
            await interrupt(w, 'urgent-1')
            // The current loop keeps the card waiting on the person; the official loop ends well within this.
            await w
              .until(async () => (await w.lastOutcome()) !== null, 30_000)
              .catch(() => undefined)
          },
        }
      },
    }
    const { official, current } = await paired(urgentCard)
    if (RECORD) return
    expect(official.outcomes).toEqual(['completed'])
    expect(JSON.stringify(official.history)).toContain('heard you')
    expect(official.tools).toEqual([])
    expect(current.outcomes).toEqual([])
  })

  it('sends a rejected reply again after the backoff, where the current loop ends on the rejection', async () => {
    const rejecting: Scenario = {
      name: 'rejects the first reply',
      prepare: () => {
        let rejected = false
        return {
          model: byIndex(reply('bad', 'a reply admission rejects'), reply('good', 'a fine reply')),
          options: { handoff: 'scripted', denialBackoffMs: 50 },
          async drive(w) {
            const fallback = createScriptedMessageHandoff<unknown>().port.prepare
            w.handoff.prepare.always(async input => {
              const { request } = input
              const isReply = request.kind === 'execution' && request.source.kind === 'model-reply'
              if (!isReply || rejected) return fallback(input)
              rejected = true
              return succeed({
                request,
                origin: null,
                provider: testAdoption('message-handoff'),
                qualification: testEvidence('qualification/reply'),
                record: testEvidence('handoff-record/reply'),
                decision: {
                  kind: 'rejected',
                  reason: 'shape',
                  evidence: testEvidence('rejected/reply'),
                },
              })
            })
            await w.createSession('diff-rejected')
            await w.accept('in-1', 'say something')
            await ended(w, 1)
          },
        }
      },
    }
    const { official, current } = await paired(rejecting)
    if (RECORD) return
    expect(current.requests).toHaveLength(1)
    expect(official.requests).toHaveLength(2)
    expect(JSON.stringify(official.history)).toContain('a fine reply')
    expect(JSON.stringify(official.history)).not.toContain('a reply admission rejects')
  })

  it('takes another step when the finish is vetoed, where the current loop waits for something to change', async () => {
    const vetoing = (): Scenario => ({
      name: 'vetoes the first finish',
      prepare: () => {
        let checked = 0
        return {
          model: byIndex(reply('first', 'first try'), reply('second', 'second try')),
          options: {
            enabledExtensions: {
              read: async input =>
                succeed({
                  members:
                    input.position === 'before_terminal'
                      ? [{ declaration: GUARD, implementation: GUARD_VERSION }]
                      : [],
                  basis: BASIS,
                }),
            },
          },
          async drive(w) {
            w.extensions.always(async () =>
              succeed({
                implementation: GUARD_VERSION,
                invoke: async () => {
                  checked += 1
                  const value =
                    checked === 1 ? { kind: 'veto', reason: 'not done yet' } : { kind: 'observed' }
                  return { kind: 'output' as const, value }
                },
              }),
            )
            await w.createSession('diff-vetoed')
            await w.accept('in-1', 'wrap up')
            await w.until(() => checked >= 1, 15_000)
            // The current loop sleeps on the veto; the official loop ends well within this.
            await w
              .until(async () => (await w.lastOutcome()) !== null, 3_000)
              .catch(() => undefined)
          },
        }
      },
    })
    const { official, current } = await paired(vetoing())
    if (RECORD) return
    expect(official.outcomes).toEqual(['completed'])
    expect(official.requests).toHaveLength(2)
    expect(JSON.stringify(official.history)).toContain('second try')
    expect(current.outcomes).toEqual([])
    expect(current.requests).toHaveLength(1)
  })

  it('runs past the step limit of the current loop: the budget is the call count of the program', async () => {
    const stepping: Scenario = {
      name: 'takes three steps',
      prepare: () => ({
        model: byIndex(calls('call-a'), calls('call-b'), reply('done', 'all read')),
        options: { tool: readme },
        async drive(w) {
          await w.createSession('diff-steps')
          await w.accept('in-1', 'read three times')
          await ended(w, 1)
        },
      }),
    }
    const { official, current } = await paired(stepping)
    if (RECORD) return
    expect(current.outcomes).not.toEqual(['completed'])
    expect(official.outcomes).toEqual(['completed'])
    expect(JSON.stringify(official.history)).toContain('all read')
  })
})
