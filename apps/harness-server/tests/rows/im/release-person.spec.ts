// @module-tag slow
import { expect, it } from 'vitest'
import { onReleaseTree, pollUntil, historyOf } from '../../support/release-tree.ts'
import { endedRuns } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { agentThat, call, links, ownAccount, reaches, startSlack } from './journey.ts'

it(
  'the person is known by the account they bound with a code sent in private: one word of theirs takes an exchange over, naming the assistant gives it back, and taken off they are a colleague again',
  { timeout: 200_000 },
  async () => {
    const slack = await startSlack()
    const group = slack.room('huadong')
    const { script, requests } = agentThat([
      () => [call('c1', 'send', { to: { group }, text: '华东退货的数什么时候能给？' })],
      () => [],
      () => [],
      () => [],
    ])
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
      ...reaches(slack.apiUrl),
    }
    try {
      await onReleaseTree(options, async tree => {
        const me = await links(tree)
        const own = ownAccount(tree, me)
        const mine = await slack.open('me')
        const texts = async (as: string, room: string) =>
          (await slack.reads(as, room)).map(({ text }) => String(text))
        const answered = (count: number) =>
          pollUntil(
            'the assistant to answer in private',
            async () => (await texts('me', mine)).filter(text => /绑|作废/u.test(text)),
            said => said.length === count,
          )

        // Said where others read it, a code is void: whoever sends it after that binds nobody.
        const spilt = await own.code()
        await slack.say('me', group, `码是 ${spilt}`)
        expect((await answered(1)).at(-1)).toContain('已经作废')
        await slack.say('me', mine, spilt)
        expect((await answered(2)).at(-1)).toContain('没绑上')
        expect(await own.bound()).toEqual([])
        const code = await own.code()
        await slack.say('me', mine, code.toLowerCase())
        expect((await answered(3)).at(-1)).toContain('绑上了')
        expect(await own.bound()).toEqual([expect.stringMatching(/^slack\/\w+:\w+$/u)])
        // The same code from somebody else binds nobody.
        const li = await slack.open('xiaoli')
        await slack.say('xiaoli', li, code)
        await pollUntil(
          'the answer',
          () => texts('xiaoli', li),
          said => said.some(text => text.includes('没绑上')),
        )
        expect(await own.bound()).toHaveLength(1)

        const session = await tree.startSession('去华东群问一句')
        await endedRuns(tree, session, 1)
        const thread = String((await slack.messages(group)).at(-1)?.ts)
        const state = async () => {
          const read = await me.client['list-exchanges']({ tenant: me.tenant, before: null })
          return read.outcome === 'succeeded' ? read.body.exchanges[0]?.state : read.outcome
        }
        const turns = (to: string) => pollUntil(`it to be ${to}`, state, now => now === to)
        await slack.say('me', group, '我来跟他说', { thread })
        await turns('taken')
        await slack.say('xiaoli', group, '周四', { thread })
        await slack.say('me', group, '<@U_IM> 剩下的你来', { thread })
        await turns('talking')
        const told = reminders(await endedRuns(tree, session, 2)).join('\n')
        expect(told).toMatch(/<user-said [^>]+>\n我来跟他说/u)
        expect(told).toMatch(/<said by="小李"[^>]*>\n周四/u)
        expect(told).toMatch(/<user-said [^>]+>\n[^<]*剩下的你来/u)

        expect(await own.takesOff()).toBe('succeeded')
        await slack.say('me', group, '还有一件', { thread })
        const after = reminders(await endedRuns(tree, session, 3)).at(-1)
        expect(after).toMatch(/<said by="王宁"[^>]*>\n还有一件/u)
        expect(await state()).toBe('talking')
        expect(requests.length).toBeGreaterThan(3)
        expect(JSON.stringify(await historyOf(tree, session))).not.toMatch(
          new RegExp(`${code}|${spilt}`, 'u'),
        )
      })
    } finally {
      await slack.close()
    }
  },
)
