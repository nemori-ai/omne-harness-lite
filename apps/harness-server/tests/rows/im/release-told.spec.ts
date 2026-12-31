// @module-tag slow
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import {
  onReleaseTree,
  pollUntil,
  sqliteFiles,
  toolResults,
  historyOf,
} from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { inboxOf } from './inbox.ts'
import { agentThat, call, links, reaches, startSlack } from './journey.ts'

const registers = (storageRoot: string): number =>
  sqliteFiles(storageRoot).filter(file => {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      return (
        db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'im_exchange'").get() !== undefined
      )
    } finally {
      db.close()
    }
  }).length

it(
  'without an account nothing is linked and no register is made; with one, the person hears of what the assistant did not settle, and what was said while they talked themselves comes with the hand-back',
  { timeout: 200_000 },
  async () => {
    const slack = await startSlack()
    const li = slack.user('xiaoli')
    const exchange = `slack/private/${li}`
    const { script } = agentThat([
      () => [],
      () => [call('c1', 'send', { to: { person: li }, text: '数什么时候能给？' })],
      () => [],
      () => [],
      () => [call('c2', 'follow', { exchange, text: '收到' })],
      () => [],
    ])
    const { rowConfig } = reaches(slack.apiUrl)
    const quick = { ...rowConfig.im.policy.limits, looks: 2, lookMs: 200 }
    const im = { ...rowConfig.im, policy: { limits: quick } }
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder', 'intake.routed'],
      rowConfig: { im },
    }
    try {
      await onReleaseTree(options, async tree => {
        const first = await tree.startSession('你好')
        await endedRuns(tree, first, 1)
        expect([slack.links(), registers(tree.storageRoot)]).toEqual([0, 0])

        const me = await links(tree)
        const inbox = inboxOf(tree)
        expect(slack.links()).toBe(1)
        const session = await tree.startSession('问下小李')
        await endedRuns(tree, session, 1)
        const room = await slack.open('xiaoli')

        // A colleague nobody asked: no conversation hears it, the person does.
        const chen = await slack.open('chenchen')
        await slack.say('chenchen', chen, '王宁在吗？')
        expect(await inbox.has('陈晨 在 IM 里找你')).toContain('王宁在吗？')

        await me.client['take-over']({ tenant: me.tenant, exchange })
        await slack.say('xiaoli', room, '先跟你说，周四')
        await pollUntil(
          'the word to be kept',
          () => me.client['list-exchanges']({ tenant: me.tenant, before: null }),
          read =>
            read.outcome === 'succeeded' &&
            read.body.exchanges.some(({ id, waiting }) => id === exchange && waiting),
        )
        expect(reminders(await historyOf(tree, session)).join('\n')).not.toContain('先跟你说')
        await me.client['hand-back']({ tenant: me.tenant, exchange })
        const handed = reminders(await endedRuns(tree, session, 2)).join('\n')
        expect(handed).toContain('先跟你说，周四')
        expect(handed).toContain('handed it back to you')

        // This one never arrives, and Slack never says so.
        slack.faults.losePosts = 1
        await slack.say('xiaoli', room, '好了吗')
        const card = await pendingCard(tree, session, 'the next word')
        await answerCard(tree, card, ['--option', 'allow-once'], 'reply-1')
        const told = await inbox.has('不知道发没发出去')
        expect(told).toContain('收到')
        expect(toolResults(await historyOf(tree, session)).at(-1)).toContain('Do not send it again')
        // What a review reads as the words of the person is told by this name alone; a colleague's come under others.
        const from = (await historyOf(tree, session))
          .filter(({ kind }) => kind === 'intake.routed')
          .map(({ payload }) => (payload as { source: { name: string } }).source.name)
        expect(from.filter(name => name === 'session.member')).toHaveLength(1)
        expect(new Set(from)).toEqual(new Set(['session.member', 'im.message', 'im.notice']))
        const here = (await slack.messages(room)).map(({ text }) => String(text))
        expect(here.filter(text => text === '收到')).toEqual([])
      })
    } finally {
      await slack.close()
    }
  },
)
