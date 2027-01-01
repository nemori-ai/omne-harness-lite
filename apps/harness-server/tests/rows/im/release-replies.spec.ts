// @module-tag slow
import { describe, expect, it } from 'vitest'
import {
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { reviewing } from '../guardian/reviewing.ts'
import { answeringSession, letsReply, writesBrief } from './answering.ts'
import { agentThat, call, links, reaches, startSlack } from './journey.ts'

const QUESTION = '小李问南京仓能不能周五对完，答应吗？'
const cardOf = async (tree: ReleaseTree, session: string, text: string) => {
  const found = await pollUntil(
    `the card of ${text}`,
    () => tree.cards({ sessionRef: session, states: ['pending'] }),
    cards => cards.some(each => JSON.stringify(each).includes(text)),
  )
  return found.find(each => JSON.stringify(each).includes(text))!.card
}

describe('what only the person can say', () => {
  it(
    'is asked of them in the background: colleagues are answered meanwhile, and an answer of the next day, over a restart, comes back once and is told on',
    { timeout: 300_000 },
    async () => {
      const slack = await startSlack()
      const group = slack.room('huadong')
      const { script, requests } = agentThat([
        () => [call('a1', 'ask', { question: QUESTION, options: ['能，周五', '不能，下周一'] })],
        () => [],
        () => [call('a2', 'propose', { text: '杭州的对完了' })],
        () => [],
        () => [call('a3', 'propose', { text: '南京的下周一给' })],
        () => [],
      ])
      const options = { script, permission: 'bypass-permissions', ...reaches(slack.apiUrl) }
      const ours = () =>
        slack.posted.filter(({ channel }) => channel === group).map(({ text }) => String(text))
      let session = ''
      let thread = ''
      try {
        await onReleaseTreeRuns(options, [
          async tree => {
            const me = await links(tree)
            await writesBrief(me, { whom: group, name: 'huadong' })
            thread = await slack.say('xiaoli', group, '<@U_IM> 南京仓周五能对完吗？')
            session = await answeringSession(me)
            const question = await cardOf(tree, session, QUESTION)
            expect(question.question).toMatchObject({ kind: 'question', answerableOutside: true })
            expect(JSON.stringify(question)).toContain('南京仓周五能对完吗？')
            // Nobody waits in front of it: the round is over, and the exchange goes on.
            await endedRuns(tree, session, 1)
            await slack.say('chenchen', group, '杭州呢？', { thread })
            const draft = await cardOf(tree, session, '杭州的对完了')
            await answerCard(tree, draft, ['--option', 'allow-once'], 'reply-1')
            await pollUntil(
              'the answer',
              async () => ours(),
              all => all.length === 1,
            )
            await endedRuns(tree, session, 2)
          },
          async tree => {
            const question = await pendingCard(tree, session, 'the question after a restart')
            await answerCard(tree, question, ['--option', 'choice-2'], 'reply-2')
            const told = await cardOf(tree, session, '南京的下周一给')
            const asked = requests.at(-1)?.transcript ?? ''
            expect(asked).toContain('不能，下周一')
            await answerCard(tree, told, ['--option', 'allow-once'], 'reply-3')
            await pollUntil(
              'the answer',
              async () => ours(),
              all => all.length === 2,
            )
            await endedRuns(tree, session, 3)
            expect(requests).toHaveLength(6)
            expect(asked.split('They answered').length - 1).toBe(1)
          },
        ])
      } finally {
        await slack.close()
      }
    },
  )
})

describe('answering without the person', () => {
  it(
    'is theirs to allow, group by group: until then nothing goes though the deployment skips asking, and never where somebody from outside reads along',
    { timeout: 240_000 },
    async () => {
      const slack = await startSlack()
      const group = slack.room('huadong')
      const { script, requests } = agentThat([
        () => [call('a1', 'reply', { text: '录了 46 份' })],
        () => [],
        () => [call('a2', 'reply', { text: '杭州的对完了' })],
        () => [],
        () => [call('a3', 'reply', { text: '外人在也自己答' })],
        () => [call('a4', 'propose', { text: '外人在，先给你看' })],
        () => [],
      ])
      // Whoever reviews finds no word of the person that lets it go.
      const review = reviewing(script, () => ({ risk: 'high', basis: 'none' }))
      const options = {
        script: review.script,
        permission: 'bypass-permissions',
        ...reaches(slack.apiUrl),
      }
      const ours = () =>
        slack.posted.filter(({ channel }) => channel === group).map(({ text }) => String(text))
      try {
        await onReleaseTree(options, async tree => {
          const me = await links(tree)
          await writesBrief(me, { whom: group, name: 'huadong' })
          const thread = await slack.say('xiaoli', group, '<@U_IM> 合同录到哪了？')
          const session = await answeringSession(me)
          await pollUntil(
            'the first answer to be held or asked about',
            async () => [requests.length, (await tree.cards({ sessionRef: session })).length],
            ([asked = 0, cards = 0]) => asked > 1 || cards > 0,
          )
          expect(ours()).toEqual([])
          for (const { card } of await tree.cards({ sessionRef: session, states: ['pending'] }))
            await answerCard(tree, card, ['--option', 'deny-once'], 'no-1')
          await endedRuns(tree, session, 1)
          expect(ours()).toEqual([])

          await letsReply(tree, me, group)
          const before = review.asked.length
          await slack.say('xiaoli', group, '杭州仓呢？', { thread })
          await pollUntil(
            'the answer',
            async () => ours(),
            all => all.length === 1,
          )
          expect(ours()[0]).toContain('杭州的对完了')
          expect(review.asked).toHaveLength(before)
          await endedRuns(tree, session, 2)

          await slack.say('guest', group, '我也想知道进度', { thread })
          const card = await cardOf(tree, session, '外人在，先给你看')
          expect(JSON.stringify(card)).toContain('里面有公司外的人')
          expect(requests.at(-1)?.answerTo('a3')).toContain('from outside the company')
          expect(ours()).toHaveLength(1)
        })
      } finally {
        await slack.close()
      }
    },
  )
})
