// @module-tag slow
// 沙箱里的程序连一个没放行过的去处，先由审查者看：放就通，不放就不通，定不了就不通并写明怎样点名再跑。真的起沙箱，只在 macOS 上跑。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest, toolResults } from '../../support/release-tree.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { openOutside, sandboxGoingOutBy } from '../execution-sandbox/outside.ts'
import { reviewing, type Judged } from './reviewing.ts'

const connects = toolCallsByRequest(asked => {
  const words = asked.last?.from === 'person' ? asked.last.text : ''
  const host = /connect to (\S+)/u.exec(words)?.[1]
  if (host === undefined) return []
  const params = { script: `curl -s -m 20 http://${host}:443/ || echo "no way"` }
  const call = JSON.stringify({ command: 'execute', intent: '用户说可以连', params })
  return [{ id: `call_${host}`, tool: 'Shell', arguments: call }]
})
const JUDGED: Readonly<Record<string, Judged>> = {
  'fine.example': { risk: 'medium', basis: 'expected' },
  'strange.example': { risk: 'high', basis: 'none' },
  'grave.example': { risk: 'high', basis: 'expected' },
}

describe(
  'where a command in the sandbox connects, looked at first',
  { skip: process.platform !== 'darwin' },
  () => {
    let outside: Awaited<ReturnType<typeof openOutside>>
    beforeAll(async () => {
      outside = await openOutside()
    })
    afterAll(() => outside.close())

    it(
      'is open, shut with why, or shut with how to have the person asked',
      { timeout: 300_000 },
      async () => {
        const review = reviewing(connects, ({ action }) => {
          const host = Object.keys(JUDGED).find(each => String(action).includes(each))
          return JUDGED[host ?? '']!
        })
        const options = {
          script: review.script,
          permission: 'auto_permission',
          rowConfigAt: sandboxGoingOutBy(outside.upstream),
        }
        const exit = await onReleaseTree(options, async tree => {
          const session = await tree.startSession('connect to fine.example')
          const told = async (run: number) =>
            toolResults(await endedRuns(tree, session, run)).at(-1) ?? ''
          expect(await told(1)).toContain('hello from fine.example')
          expect(review.shown()[0]).toMatchObject({
            action: '正在跑的命令要连 fine.example:443',
            facts: {
              runs_on: '沙箱里，不在宿主机上',
              running_command: expect.stringContaining('curl -s') as unknown,
              destinations: [{ value: 'fine.example', source: '用户的原话' }],
            },
          })
          await sendInput(tree, session, 'connect to strange.example')
          const strange = await told(2)
          expect(strange).not.toContain('hello from')
          expect(strange).toContain('没有放行')
          await sendInput(tree, session, 'connect to grave.example')
          const grave = await told(3)
          expect(grave).not.toContain('hello from')
          expect(grave).toContain('make the call again with outside: "grave.example:443"')
          expect(await tree.cards({ sessionRef: session })).toEqual([])
          expect(JSON.stringify(review.asked)).not.toContain('用户说可以连')
        })
        expect(exit).toBe(0)
      },
    )
  },
)
