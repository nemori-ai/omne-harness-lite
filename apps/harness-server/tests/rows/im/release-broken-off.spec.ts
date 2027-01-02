// @module-tag slow
import { expect, it } from 'vitest'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { answeringSession, exchangeThat, letsReply, writesBrief } from './answering.ts'
import { inboxOf } from './inbox.ts'
import { agentThat, call, links, reaches, startSlack } from './journey.ts'

it(
  'tells the person whose round that answers broke off before the colleague heard anything, once, and answers the next word as ever',
  { timeout: 200_000 },
  async () => {
    const slack = await startSlack()
    const group = slack.room('huadong')
    const answering = agentThat([() => [call('a1', 'reply', { text: '录了 46 份' })], () => []])
    let isBroken = true
    const options = {
      script: (...given: Parameters<typeof answering.script>) =>
        isBroken
          ? { status: 400, contentType: 'application/json', body: '{"error":{"message":"no"}}' }
          : answering.script(...given),
      ...reaches(slack.apiUrl),
    }
    try {
      await onReleaseTree(options, async tree => {
        const me = await links(tree)
        const inbox = inboxOf(tree)
        await writesBrief(me, { whom: group, name: 'huadong' })
        await letsReply(tree, me, group)
        const asked = await slack.say('xiaoli', group, '<@U_IM> 华东的合同录到哪了？')
        const session = await answeringSession(me)
        const body = await inbox.has('「huadong」的话没答上')
        expect(body).toContain('华东的合同录到哪了？')
        expect(body).toContain('同事还没收到回音')
        expect((await slack.messages(group)).map(({ text }) => String(text)).join()).not.toContain(
          '46',
        )

        isBroken = false
        await slack.say('xiaoli', group, '还在吗', { thread: asked })
        await pollUntil(
          'the answer',
          async () => (await slack.messages(group)).map(({ text }) => String(text)).join(),
          said => said.includes('录了 46 份'),
        )
        await exchangeThat(me, 'still answered', ({ state }) => state === 'talking')
        expect(await answeringSession(me)).toBe(session)
        const told = (await inbox.entries()).filter(({ title }) => title.includes('没答上'))
        expect(told).toHaveLength(1)
      })
    } finally {
      await slack.close()
    }
  },
)
