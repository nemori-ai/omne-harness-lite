// @module-tag slow
import { describe, expect, it } from 'vitest'
import type { CommitRequestV2 } from '@omne-harness/sql-contract'
import { refusedCommit, type SqlStorageFault } from '@omne-harness/sql-contract/testing'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { BUSY, busyStorage } from '../../support/busy-storage.ts'
import {
  answerCard,
  answerWith,
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  toolLedger,
  toolResults,
  unsettledExecutions,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERMISSION = 'bypass-permissions'
const ROUNDS = 3
const shell = (round: number) => ({
  id: `call_${String(round)}`,
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'say the round',
    params: { script: `echo round ${String(round)}` },
  }),
})

const kinds = (entries: readonly Entry[]) => entries.map(entry => entry.kind).sort()
const outcomes = (entries: readonly Entry[]) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(({ payload }) => (payload as { terminal?: { outcome?: unknown } }).terminal?.outcome)
const ended = (world: ReleaseTree, session: string) =>
  pollUntil(
    'the end of the Run',
    () => historyOf(world, session),
    seen => outcomes(seen).length > 0,
  )

/** More than one way of asking again would take: whoever gives up has given up by then. */
const LONG = 20
const askedLong = ({ asked }: ReturnType<typeof busyStorage>) =>
  pollUntil(
    'the storage to be asked for long',
    () => [...asked.values()].reduce((sum, count) => sum + count, 0),
    count => count >= LONG,
  )

async function settled(world: ReleaseTree, sessions: readonly string[]) {
  await pollUntil(
    'every call to settle',
    () => toolLedger(world.storageRoot),
    rows => rows.every(row => row.phase === 'settled' && row.released),
  )
  for (const session of sessions)
    await pollUntil(
      'every execution to settle',
      () => unsettledExecutions(world.storageRoot, session),
      count => count === 0,
    )
}

const named =
  (prefix: string) =>
  ({ identity }: CommitRequestV2): boolean =>
    identity.operation.startsWith(prefix)

const ASK = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: 'Which port?',
        description: 'Pick one.',
        options: [
          { label: '8081', description: 'Free.' },
          { label: '3000', description: 'Default.' },
        ],
      },
    ],
  },
})

type Card = Awaited<ReturnType<ReleaseTree['cards']>>[number]
const answered = (world: ReleaseTree, { card }: Card, replyId: string) =>
  world.cli(
    `submit-reply --request ${card.ref.request.requestId} --card ${card.ref.cardId} --revision ${card.revision} --text ok --reply-id ${replyId}`.split(
      ' ',
    ),
  )

const asksOnce = toolCallsThenText(() => [{ id: 'call_a', tool: 'Ask', arguments: ASK }])

describe('the release while its storage is busy for a while, and after it without a restart', () => {
  it.each(BUSY)(
    'a Run of several rounds with tools ends as it does on a quiet storage when %s, whether the model or a tool is at work',
    { timeout: 300_000 },
    async (_name, fault) => {
      const storage = busyStorage()
      let onAsked = (): void => {}
      const script: GatewayScript = ({ asked }) => {
        onAsked()
        const round = asked.by('tool').length + 1
        return answerWith(asked, round > ROUNDS ? [] : [shell(round)])
      }
      const options = { script, permission: PERMISSION, plugins: storage.plugins }
      await onReleaseTree(options, async world => {
        const quiet = await ended(world, await world.startSession('start: rounds'))
        expect(outcomes(quiet)).toEqual(['completed'])
        const sessions: string[] = []
        for (const working of ['mop_', 'tool.']) {
          // Only once the model of this Run is asked: what the Run before it left behind is past.
          onAsked = () => {
            onAsked = () => {}
            storage.startsAt(named(working), fault)
          }
          const session = await world.startSession('start: rounds')
          sessions.push(session)
          await askedLong(storage)
          expect(outcomes(await historyOf(world, session).catch(() => []))).toEqual([])
          storage.ends()
          const seen = await ended(world, session)
          expect(outcomes(seen)).toEqual(outcomes(quiet))
          expect(kinds(seen)).toEqual(kinds(quiet))
          for (let round = 1; round <= ROUNDS; round += 1)
            expect(toolResults(seen).join()).toContain(`round ${String(round)}`)
        }
        await settled(world, sessions)
      })
    },
  )

  it(
    'a registration the storage does not take now is not told that its name cannot be registered: it says to try again, also when the domain is quarantined, and goes through after it',
    { timeout: 300_000 },
    async () => {
      const storage = busyStorage()
      const options = { script: asksOnce, permission: PERMISSION, plugins: storage.plugins }
      await onReleaseTree(options, async world => {
        const bob = { loginIdentifier: 'bob', credential: 'credential-bob' }
        const registers = async () =>
          (await world.clients.identity['register-and-activate'](bob)).outcome
        for (const reason of ['queue_full', 'domain_unavailable', 'domain_quarantined'] as const) {
          storage.starts({ commit: request => refusedCommit(request, reason) })
          expect([reason, await registers()]).toEqual([reason, 'basis-unavailable'])
        }
        storage.ends()
        expect(await registers()).toBe('succeeded')
        expect(await registers()).toBe('not-loginable')
      })
    },
  )

  it.each(BUSY)(
    'six sessions that wait for a person each get their card and their answer when %s, and a login works again',
    { timeout: 300_000 },
    async (_name, fault) => {
      const storage = busyStorage()
      const together = Promise.withResolvers<void>()
      const script: GatewayScript = async given => {
        const answer = await asksOnce(given)
        return { ...answer, body: '', rest: { after: together.promise, body: answer.body } }
      }
      const options = { script, permission: PERMISSION, plugins: storage.plugins }
      await onReleaseTree(options, async world => {
        const sessions: string[] = []
        for (let index = 0; index < 6; index += 1)
          sessions.push(await world.startSession('start: ask'))
        storage.startsAt(named('hitl.command'), fault)
        together.resolve()
        await askedLong(storage)
        storage.ends()
        for (const session of sessions)
          await pollUntil(
            'one card of each session',
            () => world.cards({ sessionRef: session }),
            cards => cards.length === 1,
          )

        const [first] = await world.cards({ sessionRef: sessions[0]! })
        if (first === undefined) throw new Error('the session has no card')
        const reply = () => answered(world, first, 'reply-busy')
        storage.starts(fault)
        const busy = await reply()
        expect(busy.status).not.toBe(0)
        expect(['basis-unavailable', 'unknown']).toContain(JSON.parse(busy.stdout).outcome)
        const login = await world.relogin().then(
          () => 'in',
          error => String(error),
        )
        expect(login).not.toMatch(/^in$|denied|credential/)
        storage.ends()
        expect(JSON.parse((await reply()).stdout)).toMatchObject({
          outcome: 'succeeded',
          body: { kind: 'decided' },
        })
        await world.relogin()
        for (const session of sessions.slice(1)) await answerCard(world, session, 'Use 8081')
        for (const session of sessions)
          expect(outcomes(await ended(world, session))).toEqual(['completed'])
        await settled(world, sessions)
      })
    },
  )

  it(
    'a registration and an answer that alone find the storage full are not closed for good: the same ones go through',
    { timeout: 300_000 },
    async () => {
      const storage = busyStorage()
      const cardsAreFull: SqlStorageFault = {
        commit: (request, next) =>
          request.commands.some(command => command.participant === 'hitl.requests')
            ? refusedCommit(request, 'queue_full')
            : next(),
      }
      const options = { script: asksOnce, permission: PERMISSION, plugins: storage.plugins }
      await onReleaseTree(options, async world => {
        storage.starts(cardsAreFull)
        const session = await world.startSession('start: ask')
        await pollUntil(
          'the registration to be asked for again and again',
          () => storage.asked.get('hitl.command') ?? 0,
          count => count >= 5,
        )
        expect(outcomes(await historyOf(world, session))).toEqual([])
        storage.ends()
        const [item] = await pollUntil(
          'the card',
          () => world.cards({ sessionRef: session }),
          cards => cards.length === 1,
        )
        if (item === undefined) throw new Error('the session has no card')
        storage.starts(cardsAreFull)
        expect(JSON.parse((await answered(world, item, 'reply-full')).stdout)).toMatchObject({
          outcome: 'basis-unavailable',
        })
        storage.ends()
        expect(JSON.parse((await answered(world, item, 'reply-full')).stdout)).toMatchObject({
          outcome: 'succeeded',
          body: { kind: 'decided' },
        })
        expect(outcomes(await ended(world, session))).toEqual(['completed'])
        await settled(world, [session])
      })
    },
  )
})
