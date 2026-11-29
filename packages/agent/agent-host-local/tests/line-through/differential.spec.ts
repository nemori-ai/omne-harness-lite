// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { DecisionCardDraft, LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { ModelOperationId } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import { ordinaryInput, operationId } from '@omne-harness/session-contract/testing'
import { scriptedCompaction } from './compaction-world.ts'
import {
  answered,
  appendedTo,
  askingAdmission,
  cancelRun,
  openOfficial,
  seatPerson,
  type Person,
} from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import {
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

type Loop = 'current' | 'official'
type Options = Omit<W2Options, 'loops' | 'reception' | 'model'>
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

async function observe(loop: Loop, scenario: Scenario) {
  const { model, options, drive } = scenario.prepare()
  const requests: unknown[] = []
  const inner = options?.wrapModels
  const opened: Omit<W2Options, 'loops' | 'reception'> = {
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
  let w: W2World
  if (loop === 'official') w = await openOfficial(worlds, opened)
  else {
    w = await openW2World({ reception: 'routed', ...opened })
    worlds.push(w)
  }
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
  }
  // Not compared: what a failed comparison shows of how the official loop went.
  return Object.assign(seen, { record: () => landed.map(entry => entry.kind).join(' ') })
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
    prepare: () => {
      const compaction = scriptedCompaction(() => 'summary')
      return {
        model: byIndex(
          {
            parts: [replyText('long', 'memo '.repeat(1_200)), toolCallBlock('call-read')],
            reason: 'tool-suggestions',
          },
          reply('done', 'done'),
        ),
        options: {
          tool: readme,
          compaction: compaction.service,
          measure: input => Math.ceil(JSON.stringify(input).length / 4),
        },
        async drive(w) {
          await w.createSession('diff-compaction')
          await w.runRound(1, 'read it', 60_000)
        },
      }
    },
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
          ok(
            await w.intake.management.interrupt({
              ...intakeAccess,
              operation: operationId('urgent-1'),
              run: null,
              urgent: ordinaryInput('urgent-1', 'stop and read this'),
              decision: testEvidence('interrupt/urgent-1'),
            }),
          )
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
]

describe('the official loop against the current one, on the same recorded answers', () => {
  for (const scenario of SCENARIOS)
    it(scenario.name, async () => {
      const current = await observe('current', scenario)
      const official = await observe('official', scenario)
      expect({ ...official, record: null }, official.record()).toEqual({ ...current, record: null })
    })
})

describe('where the official loop differs from the current one, as the specification lists', () => {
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
    const current = await observe('current', rejecting)
    const official = await observe('official', rejecting)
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
    const current = await observe('current', vetoing())
    const official = await observe('official', vetoing())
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
        options: { tool: readme, maxRunSteps: 2 },
        async drive(w) {
          await w.createSession('diff-steps')
          await w.accept('in-1', 'read three times')
          await ended(w, 1)
        },
      }),
    }
    const current = await observe('current', stepping)
    const official = await observe('official', stepping)
    expect(current.outcomes).not.toEqual(['completed'])
    expect(official.outcomes).toEqual(['completed'])
    expect(JSON.stringify(official.history)).toContain('all read')
  })
})
