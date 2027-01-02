// @module-tag slow
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { answeringSession, filesCall, material, registers, writesBrief } from './answering.ts'
import { inboxOf } from './inbox.ts'
import { agentThat, call, links, reaches, startSlack } from './journey.ts'

const isMaking = (asked: Asked) => asked.mentions('<wanted>') && asked.mentions('IM give')

it(
  'makes nothing where no copy of the workspace can be laid, says why, and makes it right there once the person chose that',
  { timeout: 300_000 },
  async () => {
    const slack = await startSlack()
    const group = slack.room('huadong')
    const { shown } = material()
    // Another repository lies in the plain directory: no copy of that is laid.
    mkdirSync(join(shown, 'inner'))
    execFileSync('git', ['init', '--quiet', join(shown, 'inner')])
    const asks = (id: string, work: string) => () => [
      call(id, 'ask', { question: `${work}，做吗？`, work }),
    ]
    const rests = Array.from({ length: 12 }, () => () => [])
    const answering = agentThat([asks('w1', '退货表'), ...rests])
    const again = agentThat([asks('w2', '盘点表')])
    const making = agentThat(
      [
        () => [filesCall('f1', 'write', { path: '盘点.md', text: '苏州 1320', mode: 'create' })],
        ...Array.from({ length: 6 }, () => () => []),
      ],
      isMaking,
    )
    const options = {
      script(...given: Parameters<typeof making.script>) {
        const [{ asked }] = given
        if (isMaking(asked)) return making.script(...given)
        const isAgain = asked.mentions('那盘点表呢') && again.requests.length === 0
        return (isAgain ? again : answering).script(...given)
      },
      ...reaches(slack.apiUrl),
    }
    try {
      await onReleaseTree(options, async tree => {
        const me = await links(tree)
        const inbox = inboxOf(tree)
        const shows = await registers(tree, shown)
        const brief = await writesBrief(me, { whom: group, name: 'huadong', shows })
        const question = async (session: string, part: string) =>
          pollUntil(
            `the question about ${part}`,
            async () => {
              const cards = await tree.cards({ sessionRef: session, states: ['pending'] })
              return cards.find(each => JSON.stringify(each).includes(part))
            },
            card => card !== undefined,
          ).then(found => found!.card)

        const asked = await slack.say('xiaoli', group, '<@U_IM> 能给张退货表吗')
        const session = await answeringSession(me)
        const first = await question(session, '退货表')
        expect(JSON.stringify(first)).toContain('一份副本')
        await answerCard(tree, first, ['--option', 'start'], 'start-1')
        const told = await inbox.has('给「huadong」做的没开工')
        expect(told).toContain('退货表')
        expect(told).toContain('嵌着别的仓库')
        expect(making.requests).toHaveLength(0)

        await writesBrief(me, {
          whom: group,
          name: 'huadong',
          shows,
          madeThere: true,
          version: brief.version,
        })
        await slack.say('xiaoli', group, '那盘点表呢', { thread: asked })
        const second = await question(session, '盘点表')
        expect(JSON.stringify(second)).toContain('直接在这个工作区里做')
        await answerCard(tree, second, ['--option', 'start'], 'start-2')
        const maker = await pollUntil(
          'the conversation that makes it',
          async () => {
            const listed = await tree.cli(['list-sessions'])
            const { body } = JSON.parse(listed.stdout) as {
              body: { sessions: { session: string; title?: string }[] }
            }
            return body.sessions.find(({ title = '' }) => title.includes('盘点表'))
          },
          each => each !== undefined,
        )
        const write = await pendingCard(tree, maker!.session, 'the file')
        await answerCard(tree, write, ['--option', 'allow-once'], 'write-it')
        await pollUntil(
          'the file to be right there',
          async () => existsSync(join(shown, '盘点.md')),
          isThere => isThere,
        )
      })
    } finally {
      await slack.close()
    }
  },
)
