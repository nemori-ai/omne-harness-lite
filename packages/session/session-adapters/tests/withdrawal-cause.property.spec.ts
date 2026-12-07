import fc from 'fast-check'
import { expect, it } from 'vitest'
import { evidence, ok, operation } from './fixtures/common-journal.ts'
import { append, callOf, issue } from './fixtures/loop-writes.ts'
import { sqlScene } from './fixtures/sql-scene.ts'
import { keptToolCall } from './fixtures/tool-call.ts'

type Move = Readonly<{ kind: 'cause' | 'withdraw'; at: number }>

// One to three calls out; each is caused and withdrawn once, the moves over all of them in any order.
const ordersArb = fc.integer({ min: 1, max: 3 }).chain(calls => {
  const moves = Array.from({ length: calls }, (_, at): Move[] => [
    { kind: 'cause', at },
    { kind: 'withdraw', at },
  ]).flat()
  const all = { minLength: moves.length, maxLength: moves.length }
  return fc.shuffledSubarray(moves, all).map(order => ({ calls, order }))
})

it('takes a withdrawal that reaches the background exactly when the loop record already names its cause, in any order over the calls out (AG-54, CauseBeforeStop)', async () => {
  let run = 0
  await fc.assert(
    fc.asyncProperty(ordersArb, async ({ calls, order }) => {
      run += 1
      const s = await sqlScene(`withdrawal-cause-${String(run)}`)
      try {
        const { journal } = s.view
        const at = { ...s.access, execution: s.execution }
        ok(await s.view.loopJournal.openLoop(s.openInput))
        const tools = []
        for (let index = 0; index < calls; index += 1)
          tools.push(
            await keptToolCall(
              { view: s.view, access: s.access, execution: s.execution },
              `tool-${String(index)}`,
            ),
          )
        const waits = tools.map(tool => ({ kind: 'producer' as const, pending: tool.pending }))
        await issue(
          s,
          'tools-wait',
          tools.map(tool => tool.pending),
          { events: [{ kind: 'waiting', waits }] },
        )
        const control = operation('cancel')
        ok(
          await journal.control({
            ...at,
            operation: control,
            command: { kind: 'cancel', reason: evidence('cancel') },
          }),
        )
        ok(await append(s, 'cancelled', { append: [{ kind: 'cancelled', control }] }))
        const caused = new Set<number>()
        for (const move of order) {
          const tool = tools[move.at]
          if (tool === undefined) throw new Error(`no call ${String(move.at)}`)
          const name = `${move.kind}-${String(move.at)}`
          if (move.kind === 'cause') {
            const call = await callOf(s, tool.pending.action)
            ok(
              await append(s, name, {
                append: [{ kind: 'stopping', call, action: tool.pending.action }],
              }),
            )
            caused.add(move.at)
            continue
          }
          const command = {
            kind: 'withdraw-tool',
            call: tool.call,
            reason: evidence(name),
            reach: 'all',
          } as const
          const answer = await journal.control({ ...at, operation: operation(name), command })
          if (caused.has(move.at)) expect(answer).toMatchObject({ ok: expect.anything() })
          else expect(answer).toMatchObject({ failure: { kind: 'invalid', field: 'command' } })
        }
      } finally {
        await s.close()
      }
    }),
    { seed: 20261205, numRuns: 12 },
  )
})
