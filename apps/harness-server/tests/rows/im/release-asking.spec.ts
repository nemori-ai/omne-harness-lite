// @module-tag slow
import { describe, expect, it } from 'vitest'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolResults,
} from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { sessionRef } from '../../support/protocol-clients.ts'
import { reminders } from '../goal/journey.ts'
import { reviewing } from '../guardian/reviewing.ts'
import { agentThat, call, links, person, reaches, startSlack } from './journey.ts'

const ASKS = '退货的数什么时候能给？'
const ANSWERS = '周四下午，还差华东的'
const PERSON_SAID = '问下小李，退货的数什么时候能给'
const GOES_ON = '好，华东的到了也说一声'

describe('sent to ask a colleague', () => {
  it(
    'the first word is shown before it goes, the answer of the next day comes back to the same conversation over a restart, and every word after that is shown too',
    { timeout: 240_000 },
    async () => {
      const slack = await startSlack()
      const li = slack.user('xiaoli')
      const exchange = `slack/private/${li}`
      const chen = slack.user('chenchen')
      const { script } = agentThat([
        () => [call('c1', 'people', { name: '小李' })],
        () => [call('c2', 'send', { to: { person: li }, text: ASKS })],
        () => [],
        () => [call('c3', 'follow', { exchange, text: GOES_ON })],
        () => [call('c4', 'done', { exchange })],
        () => [call('c5', 'send', { to: { person: chen }, text: '小李说周四下午，你那边呢？' })],
        () => [],
      ])
      // Whoever reviews leaves it to the person.
      const review = reviewing(script, () => ({ risk: 'critical', basis: 'explicit' }))
      const options = {
        script: review.script,
        permission: 'auto_permission',
        ...reaches(slack.apiUrl),
        extraHistoryKinds: ['message.system_reminder'],
        // Said while the computer was off.
        beforeRun: async (run: number) => {
          if (run === 1) await slack.say('xiaoli', room, ANSWERS)
        },
      }
      let session = ''
      let room = ''
      const sent = async () => (await slack.messages(room)).map(({ text }) => String(text))
      try {
        await onReleaseTreeRuns(options, [
          async tree => {
            await links(tree)
            session = await tree.startSession(PERSON_SAID)
            const card = await pendingCard(tree, session, 'the first word')
            const shown = JSON.stringify(card)
            expect(shown).toContain('小李')
            expect(shown).toContain(ASKS)
            expect(shown).toContain('我是王宁的助理')
            room = await slack.open('xiaoli')
            expect(await sent()).toEqual([])
            await answerCard(tree, card, ['--option', 'allow-once'], 'reply-1')
            expect(toolResults(await endedRuns(tree, session, 1)).at(-1)).toContain('Sent.')
            expect(await sent()).toEqual([expect.stringContaining(ASKS)])
          },
          async tree => {
            // Said while the computer was off.
            const card = await pendingCard(tree, session, 'the next word')
            expect(JSON.stringify(card)).toContain(ANSWERS)
            expect(JSON.stringify(card)).toContain(GOES_ON)
            const entries = await historyOf(tree, session)
            const told = reminders(entries).filter(text => text.includes(ANSWERS))
            expect(told).toHaveLength(1)
            expect(told[0]).toContain('小李')
            const byPerson = entries.filter(({ kind }) => kind === 'message.user')
            expect(JSON.stringify(byPerson)).not.toContain(ANSWERS)

            await answerCard(tree, card, ['--option', 'allow-once'], 'reply-2')
            const other = await pendingCard(tree, session, 'a word to somebody else')
            // What a colleague said is no word of the person, to whoever reviews what the agent does.
            const heard = review
              .shown()
              .map(({ user_said: words }) => words.map(({ text }) => text))
            expect(heard).toEqual([[PERSON_SAID], [PERSON_SAID]])
            await answerCard(tree, other, ['--option', 'deny-once'], 'reply-3')
            await endedRuns(tree, session, 2)
            expect(await sent()).toEqual([
              expect.stringContaining(ASKS),
              ANSWERS,
              expect.stringContaining(GOES_ON),
            ])
            const { client, tenant } = person(tree)
            const over = await pollUntil(
              'the exchange to be over',
              () => client['list-exchanges']({ tenant, before: null }),
              read => read.outcome === 'succeeded' && read.body.exchanges[0]?.state === 'over',
            )
            expect(over).toMatchObject({ body: { exchanges: [{ with: '小李', session }] } })
          },
        ])
      } finally {
        await slack.close()
      }
    },
  )

  it(
    'where the person skips asking, the first word goes at once and the next one still waits for them; what a colleague said meanwhile, or the person taking over, keeps an old draft back',
    { timeout: 150_000 },
    async () => {
      const slack = await startSlack()
      const li = slack.user('xiaoli')
      const exchange = `slack/private/${li}`
      const { script } = agentThat([
        () => [call('c1', 'send', { to: { person: li }, text: ASKS })],
        () => [],
        () => [call('c2', 'follow', { exchange, text: '旧稿一' })],
        asked => {
          // What they said meanwhile is in front of it together with why the draft was kept back.
          expect(asked.transcript).toContain('等等，数又变了')
          expect(asked.transcript).toContain('said something after you wrote this')
          return [call('c3', 'follow', { exchange, text: '旧稿二' })]
        },
        () => [],
      ])
      const options = { script, permission: 'bypass-permissions', ...reaches(slack.apiUrl) }
      try {
        await onReleaseTree(options, async tree => {
          const me = await links(tree)
          const session = await tree.startSession('问下小李，退货的数什么时候能给')
          await endedRuns(tree, session, 1)
          const room = await slack.open('xiaoli')
          const sent = async () => (await slack.messages(room)).map(({ text }) => String(text))
          expect(await sent()).toEqual([expect.stringContaining(ASKS)])

          await slack.say('xiaoli', room, ANSWERS)
          const first = await pendingCard(tree, session, 'the next word')
          // The run waits at the card, so what comes to the conversation stays pending until it goes on.
          const pending = async () => {
            const at = { tenant: me.tenant, session: sessionRef(session) }
            const read = await tree.clients.session['read-pending']({
              ...at,
              after: null,
              limit: 10,
            })
            return read.outcome === 'succeeded'
              ? read.body.inputs.map(({ source }) => source.name)
              : [read.outcome]
          }
          expect(await pending()).toEqual([])
          await slack.say('xiaoli', room, '等等，数又变了')
          await pollUntil('the new word to come to the conversation', pending, names =>
            names.includes('im.message'),
          )
          await answerCard(tree, first, ['--option', 'allow-once'], 'reply-1')
          const second = await pendingCard(tree, session, 'the word after that')
          expect(JSON.stringify(second)).toContain('旧稿二')
          const results = toolResults(await historyOf(tree, session))
          expect(results.at(-1)).toContain('said something after you wrote this')

          const taken = await me.client['take-over']({ tenant: me.tenant, exchange })
          expect(taken).toMatchObject({ body: { exchange: { state: 'taken' } } })
          await answerCard(tree, second, ['--option', 'allow-once'], 'reply-2')
          const text = await pollUntil(
            'the draft to be kept back',
            async () => toolResults(await historyOf(tree, session)).at(-1) ?? '',
            last => last.includes('themselves now'),
          )
          expect(text).toContain('hand it back')
          expect(JSON.stringify(await sent())).not.toContain('旧稿')
        })
      } finally {
        await slack.close()
      }
    },
  )
})
