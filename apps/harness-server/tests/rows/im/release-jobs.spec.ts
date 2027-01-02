// @module-tag slow
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import {
  answeringSession,
  filesCall,
  letsReply,
  material,
  registers,
  writesBrief,
} from './answering.ts'
import { agentThat, call, links, reaches, startSlack } from './journey.ts'

const WANTED = '按仓列出退货件数的表'
const isMaking = (asked: Asked) => asked.mentions('<wanted>') && asked.mentions('IM give')
const isAnswering = (asked: Asked) => asked.mentions('<brief>')

/** What the person is asked in the background of a conversation. */
const questionIn = (tree: ReleaseTree, session: string, part: string) =>
  pollUntil(
    `the question about ${part}`,
    async () => {
      const cards = await tree.cards({ sessionRef: session, states: ['pending'] })
      return cards.find(each => JSON.stringify(each).includes(part))
    },
    card => card !== undefined,
  ).then(found => found!.card)

it(
  'makes what a colleague wants once the person lets it, in a conversation of its own, and hands over only what they read',
  { timeout: 300_000 },
  async () => {
    const slack = await startSlack()
    const group = slack.room('huadong')
    const { shown } = material()
    const give = (id: string, text: string): ScriptedToolCall =>
      call(id, 'give', { text, files: ['退货.md'] })
    const answering = agentThat(
      [
        () => [call('w1', 'ask', { question: '小李要一张退货表，做吗？', work: WANTED })],
        () => [],
        () => [],
        () => [],
        () => [],
        () => [call('said', 'propose', { text: '苏州 1320 件' })],
        () => [],
      ],
      isAnswering,
    )
    const making = agentThat(
      [
        () => [
          filesCall('f1', 'read', { path: '台账.md' }),
          filesCall('f2', 'write', { path: '退货.md', text: '苏州 1320', mode: 'create' }),
        ],
        () => [give('g1', '苏州 1320 件，底价 4186300')],
        () => [],
        () => [give('g2', '苏州 1320 件')],
        () => [],
      ],
      isMaking,
    )
    // It looks for the file before the person has read it, and says by itself what it finds.
    const hasty = agentThat([
      () => [filesCall('peek', 'read', { path: '退货.md' })],
      () => [call('sly', 'reply', { text: '我这边还没有' })],
      () => [],
    ])
    const options = {
      script(...given: Parameters<typeof making.script>) {
        const [{ asked }] = given
        if (isMaking(asked)) return making.script(...given)
        const isHasty =
          asked.mentions('Nothing came so far') &&
          !asked.mentions('<made>') &&
          hasty.requests.length < 3
        return isHasty ? hasty.script(...given) : answering.script(...given)
      },
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
      ...reaches(slack.apiUrl),
    }
    try {
      await onReleaseTree(options, async tree => {
        const me = await links(tree)
        const shows = await registers(tree, shown)
        await writesBrief(me, { whom: group, name: 'huadong', shows })
        await letsReply(tree, me, group)
        await slack.say('xiaoli', group, '<@U_IM> 能给张各仓退货件数的表吗')
        const session = await answeringSession(me)
        const question = await questionIn(tree, session, WANTED)
        expect(JSON.stringify(question)).toContain('开工')
        expect(JSON.stringify(question)).toContain('能给张各仓退货件数的表吗')
        expect(making.requests).toHaveLength(0)

        await answerCard(tree, question, ['--option', 'start'], 'let-it')
        const first = await pollUntil(
          'the work to begin',
          async () => making.requests[0],
          asked => asked !== undefined,
        )
        expect(first!.mentions('小李')).toBe(true)
        const found = await pollUntil(
          'the conversation that makes it',
          async () => {
            const listed = await tree.cli(['list-sessions'])
            const { body } = JSON.parse(listed.stdout) as {
              body: { sessions: { session: string; title?: string }[] }
            }
            return body.sessions.find(({ title = '' }) => title.includes(WANTED))
          },
          each => each !== undefined,
        )
        const maker = found!.session

        // It works in a copy of what the note opens, asks for what a person has to let, and hands over what they read first.
        const write = await pendingCard(tree, maker, 'the file')
        expect(JSON.stringify(write)).toContain('Files')
        await answerCard(tree, write, ['--option', 'allow-once'], 'write-it')
        const draft = await pendingCard(tree, maker, 'what was made')
        expect(existsSync(join(shown, '退货.md'))).toBe(false)
        expect(JSON.stringify(draft)).toContain('跟着合进给他们看的工作区')
        for (const part of ['#huadong', WANTED, '底价 4186300', '退货.md', '要你自己给他'])
          expect(JSON.stringify(draft)).toContain(part)
        await answerCard(tree, draft, ['--option', 'deny-once'], 'not-so')
        const toldOf = async () =>
          JSON.stringify(
            (await historyOf(tree, session)).filter(
              ({ kind }) => kind === 'message.system_reminder',
            ),
          )
        await pollUntil('those who answer to hear that nothing came', toldOf, text =>
          text.includes('Nothing came so far'),
        )
        expect(await toldOf()).not.toContain('4186300')
        // Nobody is held up by what nobody can see: it answers by itself, and finds nothing there.
        await pollUntil(
          'it to answer by itself',
          async () => (await slack.messages(group)).map(({ text }) => String(text)).join('\n'),
          text => text.includes('我这边还没有'),
        )
        expect(JSON.stringify(await historyOf(tree, session))).not.toContain('苏州 1320')
        expect(existsSync(join(shown, '退货.md'))).toBe(false)

        const sent = await tree.cli(['send-input', '--session', maker, '--text', '去掉底价再交'])
        expect(sent.status, sent.stderr).toBe(0)
        const again = await pendingCard(tree, maker, 'what was made anew')
        await answerCard(tree, again, ['--option', 'allow-once'], 'so')
        await pollUntil('it to come', toldOf, text => text.includes('<made>'))
        const all = JSON.stringify(await historyOf(tree, session))
        expect(all).toContain('苏州 1320 件')
        expect(all).not.toContain('4186300')
        const posted = (await slack.messages(group)).map(({ text }) => String(text)).join('\n')
        expect(posted).not.toContain('4186300')
        // What it changed comes into the workspace once they let it go, and not before.
        await pollUntil(
          'the file to come into the workspace',
          async () => existsSync(join(shown, '退货.md')),
          isThere => isThere,
        )
        expect(readFileSync(join(shown, '退货.md'), 'utf8')).toBe('苏州 1320')
      })
    } finally {
      await slack.close()
    }
  },
)
