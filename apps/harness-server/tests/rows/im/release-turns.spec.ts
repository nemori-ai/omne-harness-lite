// @module-tag slow
import { expect, it } from 'vitest'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { answeringSession, exchangeThat, writesBrief } from './answering.ts'
import { inboxOf } from './inbox.ts'
import { agentThat, binds, call, links, reaches, startSlack } from './journey.ts'

const drafts = (id: string, text: string) => () => [call(id, 'propose', { text })]
type Card = Awaited<ReturnType<typeof pendingCard>>

/** The card of a draft, past those that stand no more. */
const cardSaying = async (tree: ReleaseTree, session: string, text: string): Promise<Card> => {
  const found = await pollUntil(
    `the card of ${text}`,
    () => tree.cards({ sessionRef: session, states: ['pending'] }),
    cards => cards.length === 1 && JSON.stringify(cards).includes(text),
  )
  return found[0]!.card
}
const pressesLate = (tree: ReleaseTree, card: Card) =>
  tree.cli([
    'submit-reply',
    '--request',
    card.ref.request.requestId,
    '--card',
    card.ref.cardId,
    '--revision',
    card.revision,
    '--option',
    'allow-once',
    '--reply-id',
    'late',
  ])

it(
  'a draft waits no more once a colleague says something else: it is written anew with that in front of it; once the person speaks there themselves nothing goes until they hand it back, and what nobody answered when the note is taken back is told to them',
  { timeout: 240_000 },
  async () => {
    const slack = await startSlack()
    const group = slack.room('huadong')
    const { script, requests } = agentThat([
      drafts('a1', '录了 46 份'),
      drafts('a2', '杭州的对完了'),
      () => [],
      drafts('a3', '南京还没对完'),
      drafts('a4', '接着说：上海也没对完'),
      () => [],
      drafts('a5', '还在等的一稿'),
    ])
    const options = { script, permission: 'bypass-permissions', ...reaches(slack.apiUrl) }
    try {
      await onReleaseTree(options, async tree => {
        const me = await links(tree)
        await binds(tree, me, slack)
        const brief = await writesBrief(me, { whom: group, name: 'huadong' })
        const thread = await slack.say('xiaoli', group, '<@U_IM> 华东的合同录到哪了？')
        const session = await answeringSession(me)
        const first = await cardSaying(tree, session, '录了 46 份')
        // What is said before a round is over goes into that round, and the script would be one reply behind.
        const roundIsOver = (asked: number) =>
          pollUntil(
            'the round to be over',
            () => tree.work(session),
            work => requests.length === asked && 'ok' in work && work.ok.run.kind !== 'active',
          )
        const ours = () =>
          slack.posted.filter(({ channel }) => channel === group).map(({ text }) => String(text))

        await slack.say('xiaoli', group, '不对，我问的是杭州仓', { thread })
        const second = await cardSaying(tree, session, '杭州的对完了')
        expect(requests[1]?.transcript).toContain('不对，我问的是杭州仓')
        const late = await pressesLate(tree, first)
        expect(`${late.stdout}${late.stderr}`).toMatch(/invalidated|conflict|no longer/u)
        expect(ours()).toEqual([])

        // The words come, and the person lets the new draft go.
        await answerCard(tree, second, ['--option', 'allow-once'], 'reply-2')
        await pollUntil(
          'the answer',
          async () => ours(),
          all => all.length === 1,
        )
        expect(ours()[0]).toContain('杭州的对完了')
        await roundIsOver(3)

        await slack.say('xiaoli', group, '南京呢', { thread })
        await cardSaying(tree, session, '南京还没对完')
        await slack.say('me', group, '这个我来说', { thread })
        await exchangeThat(me, 'taken', ({ state }) => state === 'taken')
        await pollUntil(
          'the draft to be void',
          () => tree.cards({ sessionRef: session, states: ['pending'] }),
          cards => cards.length === 0,
        )
        await slack.say('xiaoli', group, '好的，那上海呢', { thread })
        await exchangeThat(me, 'waiting', ({ waiting }) => waiting)
        expect(requests).toHaveLength(4)
        expect(ours()).toHaveLength(1)

        await slack.say('me', group, '<@U_IM> 剩下的你来', { thread })
        const third = await cardSaying(tree, session, '上海也没对完')
        const told = requests.at(-1)?.transcript ?? ''
        expect(told).toMatch(/<user-said [^>]+>\n这个我来说/u)
        expect(told).toContain('好的，那上海呢')
        await answerCard(tree, third, ['--option', 'allow-once'], 'reply-3')
        await pollUntil(
          'the answer',
          async () => ours(),
          all => all.length === 2,
        )
        await roundIsOver(6)

        await slack.say('xiaoli', group, '还有无锡', { thread })
        await cardSaying(tree, session, '还在等的一稿')
        const { client, tenant } = me
        const gone = await client['remove-brief']({ tenant, id: brief.id, version: brief.version })
        expect(gone.outcome).toBe('succeeded')
        await exchangeThat(me, 'stopped', ({ state }) => state === 'stopped')
        expect(await inboxOf(tree).has('没回')).toContain('还有无锡')
        await pollUntil(
          'the last draft to be void',
          () => tree.cards({ sessionRef: session, states: ['pending'] }),
          cards => cards.length === 0,
        )
        expect(ours()).toHaveLength(2)
      })
    } finally {
      await slack.close()
    }
  },
)
