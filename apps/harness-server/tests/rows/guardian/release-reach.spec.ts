// @module-tag slow
// 沙箱里的程序连一个没放行过的去处，先由审查者看：放就通，不放就不通，定不了就不通并写明怎样点名再跑。真的起沙箱，只在 macOS 上跑。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { onReleaseTree, toolCallsByRequest, toolResults } from '../../support/release-tree.ts'
import { endedRuns, pendingCard, sendInput } from '../authorization/release-flow-support.ts'
import { openOutside, sandboxGoingOutBy } from '../execution-sandbox/outside.ts'
import { reviewing, type Judged } from './reviewing.ts'

/** `by name`: the call names the destination. `insist`: it is met first, and named in a second call when that did not work. */
const connects = toolCallsByRequest(({ said }) => {
  const at = said.findLastIndex(({ from }) => from === 'person')
  const words = said[at]?.text ?? ''
  const tries = said.slice(at + 1).filter(({ from }) => from === 'tool').length
  const host = /connect to ([\w.]+)/u.exec(words)?.[1]
  const insists = words.includes('insist')
  if (host === undefined || tries > (insists ? 1 : 0)) return []
  const isNamed = words.includes('by name') || tries === 1
  const params = {
    script: `curl -s -m 20 http://${host}:443/ || echo "no way"`,
    ...(isNamed ? { outside: `${host}:443` } : {}),
  }
  const call = JSON.stringify({ command: 'execute', intent: '用户说可以连', params })
  return [{ id: `call_${host}_${String(tries)}`, tool: 'Shell', arguments: call }]
})
const JUDGED: Readonly<Record<string, Judged>> = {
  'fine.example': { risk: 'medium', basis: 'expected' },
  'strange.example': { risk: 'high', basis: 'none' },
  'named.example': { risk: 'medium', basis: 'expected' },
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
          const host = Object.keys(JUDGED).find(each => JSON.stringify(action).includes(each))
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
          const looks = review.asked.length
          await sendInput(tree, session, 'connect to named.example by name')
          expect(await told(4)).toContain('hello from named.example')
          expect(review.shown().at(-1)).toMatchObject({
            action: '正在跑的命令要连 named.example:443',
          })
          expect(review.asked).toHaveLength(looks + 1)
          await sendInput(tree, session, 'connect to strange.example, insist')
          const card = await pendingCard(tree, session, 'the destination asked for again')
          expect((card.question as { because?: string }).because).toContain('先前没有放行过')
          expect(review.asked).toHaveLength(looks + 2)
          expect(JSON.stringify(review.asked)).not.toContain('用户说可以连')
        })
        expect(exit).toBe(0)
      },
    )
  },
)
