// @module-tag slow
import { expect, it } from 'vitest'
import { onReleaseTree, pollUntil, toolResults } from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { reviewing } from '../guardian/reviewing.ts'
import { agentThat, binds, call, links, ownAccount, reaches, startSlack } from './journey.ts'

type Part = Readonly<{ text: string }>
type Block = Readonly<{
  type: string
  text?: Part
  elements?: readonly Readonly<{ action_id: string; text: Part }>[]
}>
const ASKS = '退货的数什么时候能给？'
const GOES_ON = '好，华东的到了也说一声'

it(
  'what waits for the person is put before them in private: pressed there it goes, once, whoever else answers; a question is chosen from, and what may not be answered there only says so',
  { timeout: 240_000 },
  async () => {
    const slack = await startSlack()
    const li = slack.user('xiaoli')
    const exchange = `slack/private/${li}`
    const { script } = agentThat([
      () => [call('c1', 'send', { to: { person: li }, text: ASKS })],
      () => [],
      () => [call('c2', 'follow', { exchange, text: GOES_ON })],
      () => [
        {
          id: 'c3',
          tool: 'Ask',
          arguments: JSON.stringify({
            command: 'ask',
            intent: 'whom to send it to',
            params: {
              questions: [
                {
                  title: '发给谁',
                  description: '数到齐了，先给谁看？',
                  options: [
                    { label: '给老板', description: '直接进周会的表' },
                    { label: '给我', description: '我先过一眼' },
                  ],
                },
              ],
            },
          }),
        },
      ],
      () => [
        {
          id: 'c4',
          tool: 'Shell',
          arguments: JSON.stringify({
            command: 'execute',
            intent: 'test call',
            params: { script: 'echo hi', outside: 'host' },
          }),
        },
      ],
      () => [],
    ])
    // Whoever reviews leaves it to the person.
    const review = reviewing(script, () => ({ risk: 'critical', basis: 'explicit' }))
    try {
      await onReleaseTree(
        { script: review.script, permission: 'auto_permission', ...reaches(slack.apiUrl) },
        async tree => {
          const me = await links(tree)
          const mine = await binds(tree, me, slack)
          const cards = async () =>
            (await slack.reads('me', mine)).map(message => {
              const blocks = (message.blocks ?? []) as readonly Block[]
              return {
                ts: String(message.ts),
                words: blocks.flatMap(({ text }) => text?.text ?? []).join(''),
                text: String(message.text),
                buttons: blocks.flatMap(({ elements = [] }) => elements),
              }
            })
          const cardWith = (word: string) =>
            pollUntil(
              `a card that says ${word}`,
              async () => (await cards()).findLast(({ words }) => words.includes(word)),
              found => found !== undefined,
            ).then(found => found ?? { ts: '', words: '', text: '', buttons: [] })
          const presses = (card: Awaited<ReturnType<typeof cardWith>>, label: string) =>
            slack.press(
              'me',
              mine,
              card.ts,
              card.buttons.find(({ text }) => text.text === label)?.action_id ?? '',
            )
          const ends = (ts: string) =>
            pollUntil(
              'the card to be closed',
              async () => (await cards()).find(each => each.ts === ts),
              card => card?.buttons.length === 0,
            )
          const room = await slack.open('xiaoli')
          const sent = async () => (await slack.messages(room)).map(({ text }) => String(text))

          const session = await tree.startSession('问下小李，退货的数什么时候能给')
          const first = await cardWith(ASKS)
          expect(first.words).toContain('我是王宁的助理')
          expect(first.words).toContain('小李')
          expect(first.buttons.map(({ text }) => text.text)).toEqual(['本次放行', '本次不放行'])
          expect(await sent()).toEqual([])
          await Promise.all([presses(first, '本次放行'), presses(first, '本次放行')])
          expect(toolResults(await endedRuns(tree, session, 1)).at(-1)).toContain('Sent.')
          expect(await sent()).toEqual([expect.stringContaining(ASKS)])
          expect((await ends(first.ts))?.words).toContain('定了：本次放行')

          await slack.say('xiaoli', room, '周四下午')
          const next = await cardWith(GOES_ON)
          const inApp = await pendingCard(tree, session, 'the next word')
          await Promise.allSettled([
            presses(next, '本次放行'),
            answerCard(tree, inApp, ['--option', 'deny-once'], 'reply-1'),
          ])
          const end = (await ends(next.ts))?.words ?? ''
          const asked = await cardWith('先给谁看')
          const wentOut = (await sent()).filter(text => text.includes(GOES_ON)).length
          expect([end.includes('定了：本次放行'), end.includes('定了：本次不放行')]).toEqual(
            wentOut === 1 ? [true, false] : [false, true],
          )

          expect(asked.words).toContain('我先过一眼')
          await presses(asked, '给我')
          await ends(asked.ts)
          await pollUntil('a word that something waits in the application', cards, all =>
            all.some(({ text }) => text.includes('在应用里定')),
          )
          const shell = await pendingCard(tree, session, 'the shell')
          await ownAccount(tree, me).takesOff()
          await answerCard(tree, shell, ['--option', 'deny-once'], 'reply-2')
          expect(toolResults(await endedRuns(tree, session, 2)).join('\n')).toContain('给我')
          expect(tree.clients).toBeDefined()
        },
      )
    } finally {
      await slack.close()
    }
  },
)
