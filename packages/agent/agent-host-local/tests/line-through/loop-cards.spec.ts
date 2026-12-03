// @module-tag slow
import { loopsOf } from './test-loops.ts'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  DecisionCardDraft,
  ExtensionInvocationMode,
  LoopExtensionDeclaration,
  LoopPointDeclaration,
  LoopPointPosition,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { reactLoop, straightLoop } from '@omne-harness/agent-contract/testing'
import { succeed } from '@omne-harness/operation-result'
import {
  PENDING,
  answered,
  appendedTo,
  askingAdmission,
  cancelRun,
  entriesOf,
  heardBy,
  listen,
  openLoop,
  seatPerson,
  type Person,
  waitingOn,
} from './loop-world.ts'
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

const README = 'the readme says hello'
const reads = () => ({ content: [replyText('readme', README)] })

const worker = reactLoop({ hear: 'act' })

function readingModel(): ModelScript {
  let asked = 0
  return () => {
    asked += 1
    return asked === 1
      ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }
  }
}

const LICENSE = JSON.stringify({ path: 'LICENSE' })
const RELEASE: DecisionCardDraft = {
  explanation: 'read the readme?',
  options: [
    { id: 'allow-once', label: 'Allow once' },
    { id: 'narrow', label: 'Read the licence instead' },
  ],
  about: { position: 'before_action' },
  proposedRewrite: { option: 'narrow', effectiveArguments: LICENSE },
}

const seated = (reply = PENDING): Person => ({ presented: new Map(), reply })

const cardKinds = (entries: readonly LoopRecordEntry[]) =>
  entries.flatMap(entry => (entry.kind.startsWith('card-') ? [entry.kind] : []))

async function openWorker(person: Person, options: Pick<W2Options, 'enabledExtensions'> = {}) {
  const w = await openLoop(worlds, worker, { model: readingModel(), tool: reads, ...options })
  seatPerson(w, person)
  return w
}

describe('admission that needs a person, on a batch', () => {
  it('presents the card once, lists it in the session while it waits, and hands the answer back to admission', async () => {
    const person = seated()
    const w = await openWorker(person)
    const landed = appendedTo(w)
    askingAdmission(w, RELEASE)
    await w.createSession('loop-card')
    const round = w.runRound(1, 'what does the readme say', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    expect(await waitingOn(w)).toMatchObject([
      { card: { record: 'card/' + w.cards.present.calls[0]?.requests[0]?.identity } },
    ])
    expect((await waitingOn(w))[0]?.position).toBe('before_action')
    const reads = w.cards.read.calls.length
    w.cards.changes.emit()
    await w.until(() => w.cards.read.calls.length > reads, 15_000)
    person.reply = answered('narrow')
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.cards.lookup.calls).toHaveLength(0)
    expect(w.admission.calls).toHaveLength(2)
    expect(w.admission.calls[0]?.decision).toBeNull()
    expect(w.admission.calls[1]).toMatchObject({
      effectiveArguments: LICENSE,
      decision: { answer: { kind: 'chosen', option: 'narrow' } },
    })
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(heardBy(w)).toMatchObject([
      { outcomes: [{ id: 'call-read', kind: 'result', ok: true }] },
    ])
    expect(await waitingOn(w)).toEqual([])
    expect(cardKinds(landed)).toEqual(['card-opened', 'card-presented', 'card-answered'])
  })

  it('refuses the action when the card is invalidated: the closed card is its denial and the tool does not run', async () => {
    const person = seated({
      kind: 'invalidated',
      evidence: { owner: 'hitl', record: 'gone', revision: '1', digest: 'd' },
    })
    const w = await openWorker(person)
    const landed = appendedTo(w)
    askingAdmission(w, RELEASE)
    await w.createSession('loop-card-gone')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(w.admission.calls).toHaveLength(1)
    expect(heardBy(w)).toMatchObject([
      {
        outcomes: [
          {
            id: 'call-read',
            kind: 'denied',
            ok: false,
            text: 'the card was closed with no answer',
          },
        ],
      },
    ])
    expect(landed.filter(entry => entry.kind === 'card-closed')).toMatchObject([
      { why: 'invalidated' },
    ])
    expect(await waitingOn(w)).toEqual([])
  })

  it('refuses the action when admission asks the card a person just answered again', async () => {
    const person = seated(answered('allow-once'))
    const w = await openWorker(person)
    w.admission.always(async () =>
      succeed({
        kind: 'need-decision',
        card: RELEASE,
        evidence: { owner: 'a', record: 'r', revision: '1', digest: 'd' },
      }),
    )
    await w.createSession('loop-card-again')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.admission.calls).toHaveLength(2)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(heardBy(w)).toMatchObject([
      {
        outcomes: [
          {
            kind: 'denied',
            text: 'admission asked the card a person just answered again',
          },
        ],
      },
    ])
  })
})

describe('a cancel while a card waits on a person', () => {
  it('invalidates the card at the port once, closes its round and ends the execution cancelled', async () => {
    const person = seated()
    const w = await openWorker(person)
    const landed = appendedTo(w)
    askingAdmission(w, RELEASE)
    w.cards.invalidate.always(async input =>
      succeed(
        input.cards.map(card => ({
          card,
          reply: { kind: 'invalidated' as const, evidence: input.reason },
        })),
      ),
    )
    await w.createSession('loop-card-cancel')
    await w.accept('in-1', 'what does the readme say')
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 15_000)
    expect(w.cards.invalidate.calls).toHaveLength(1)
    expect(w.cards.invalidate.calls[0]?.cards).toEqual([...person.presented.values()][0])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(landed.filter(entry => entry.kind === 'card-closed')).toMatchObject([
      { why: 'cancelled' },
    ])
    expect(landed.at(-1)).toMatchObject({ kind: 'finished', outcome: { kind: 'cancelled' } })
    expect(await waitingOn(w)).toEqual([])
  })
})

describe("admission that needs a person, on the program's own tool call", () => {
  it('asks once and, answered, lets the call out', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }], 'hear'], {
      finish: 'read',
    })
    const w = await openLoop(worlds, reader, { model: readingModel(), tool: reads })
    const person = seated()
    seatPerson(w, person)
    askingAdmission(w, RELEASE)
    await w.createSession('loop-card-tool')
    const round = w.runRound(1, 'read it', 30_000)
    await w.until(async () => (await waitingOn(w)).length === 1, 15_000)
    const entries = await entriesOf(w, await w.execution())
    expect(entries.filter(entry => entry.kind === 'card-opened')).toMatchObject([
      { action: null, point: 'admission' },
    ])
    person.reply = answered('allow-once')
    w.cards.changes.emit()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.admission.calls).toHaveLength(2)
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(heardBy(w)).toMatchObject([{ ok: true, text: README }])
  })
})

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const VERSION = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }

const guardAtBeforeAction: W2Options['enabledExtensions'] = {
  async read(input) {
    const members =
      input.position === 'before_action' ? [{ declaration: GUARD, implementation: VERSION }] : []
    return succeed({ members, basis: BASIS })
  },
}

/** A member that asks a person first; called again with the answer, it vetoes on `block` and observes otherwise. */
function asksThenHears(w: W2World, position: string, modes: ExtensionInvocationMode[]) {
  w.extensions.always(async () =>
    succeed({
      implementation: VERSION,
      invoke: async (_input: unknown, _signal: AbortSignal, mode: ExtensionInvocationMode) => {
        modes.push(mode)
        const reply =
          mode.kind === 'replay' ? mode.binding.rounds.at(-1)?.cards[0]?.response?.answer : null
        const value =
          reply === undefined || reply === null
            ? {
                kind: 'ask',
                card: {
                  explanation: 'go on?',
                  options: [
                    { id: 'go', label: 'Go on' },
                    { id: 'block', label: 'Stop it' },
                  ],
                  about: { position },
                },
              }
            : reply.kind === 'chosen' && reply.option === 'block'
              ? { kind: 'veto', reason: 'the person said no' }
              : { kind: 'observed' }
        return { kind: 'output' as const, value }
      },
    }),
  )
}

describe('a member that asks a person', () => {
  it("at Agent's point: the answer goes back to the member, called again with it, and its veto blocks the action", async () => {
    const person = seated(answered('block'))
    const w = await openWorker(person, { enabledExtensions: guardAtBeforeAction })
    const modes: ExtensionInvocationMode[] = []
    asksThenHears(w, 'before_action', modes)
    await w.createSession('loop-card-member')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(w.admission.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(modes.map(mode => mode.kind)).toEqual(['fresh', 'replay'])
    expect(modes[1]).toMatchObject({
      binding: {
        control: 'valid',
        rounds: [{ cards: [{ response: { answer: { option: 'block' } } }] }],
      },
    })
    expect(heardBy(w)).toMatchObject([
      { outcomes: [{ id: 'call-read', kind: 'denied', text: 'the person said no' }] },
    ])
  })

  it("at Agent's point: a card closed with no answer is the member's veto, and the member is not called again", async () => {
    const gone = { owner: 'hitl', record: 'gone', revision: '1', digest: 'd' }
    const person = seated({ kind: 'invalidated', evidence: gone })
    const w = await openWorker(person, { enabledExtensions: guardAtBeforeAction })
    const modes: ExtensionInvocationMode[] = []
    asksThenHears(w, 'before_action', modes)
    await w.createSession('loop-card-member-closed')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(modes.map(mode => mode.kind)).toEqual(['fresh'])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(heardBy(w)).toMatchObject([
      { outcomes: [{ id: 'call-read', kind: 'denied', text: 'card-closed' }] },
    ])
  })

  it("at Agent's point with nobody attending: no card is presented, and the ask is the member's veto saying nobody is there to ask (AG-52)", async () => {
    const person = seated(answered('go'))
    const w = await openWorker(person, { enabledExtensions: guardAtBeforeAction })
    const modes: ExtensionInvocationMode[] = []
    asksThenHears(w, 'before_action', modes)
    await w.createSession('loop-card-member-unattended', { attendance: 'unattended' })
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(0)
    expect(modes.map(mode => mode.kind)).toEqual(['fresh'])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(heardBy(w)).toMatchObject([
      { outcomes: [{ id: 'call-read', kind: 'denied', text: 'nobody-to-ask' }] },
    ])
  })

  it('at a point the loop declares: the answer goes back to the member and the loop hears its conclusion', async () => {
    const REVIEW: LoopPointDeclaration = {
      name: 'review',
      side: 'before',
      shape: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      allows: ['veto', 'ask'],
      rewritable: [],
    }
    const CRITIC: LoopExtensionDeclaration<LoopPointPosition> = {
      name: 'critic',
      position: 'careful.review',
      power: 'veto',
      implementation: { kind: 'builtin', builtinName: 'critic' },
    }
    const careful = straightLoop(['take', ['extend', 'review', { text: 'the draft' }], 'hear'], {
      finish: 'reviewed',
    })
    const loops = loopsOf({ careful }, { careful: [REVIEW] })
    const w = await openW2World({
      model: readingModel(),
      tool: reads,
      loops,
      enabledExtensions: {
        async read() {
          return succeed({ members: [], basis: BASIS })
        },
        async readPoint(input) {
          const put = input.point === 'careful.review'
          return succeed({
            members: put ? [{ declaration: CRITIC, implementation: VERSION }] : [],
            basis: BASIS,
          })
        },
      },
    })
    worlds.push(w)
    listen(w)
    loops.choose('careful')
    seatPerson(w, seated(answered('go')))
    const modes: ExtensionInvocationMode[] = []
    asksThenHears(w, 'careful.review', modes)
    await w.createSession('loop-card-point')
    await w.runRound(1, 'review it', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.cards.present.calls).toHaveLength(1)
    expect(modes.map(mode => mode.kind)).toEqual(['fresh', 'replay'])
    expect(heardBy(w)).toEqual([{ object: { text: 'the draft' } }])
  })
})
