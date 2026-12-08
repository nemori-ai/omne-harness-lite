import { expect, it } from 'vitest'
import { evidence, ok, operation } from './fixtures/common-journal.ts'
import { append, callOf, issue } from './fixtures/loop-writes.ts'
import { sqlScene } from './fixtures/sql-scene.ts'
import { keptToolCall } from './fixtures/tool-call.ts'

it('takes a withdrawal that reaches the background only once the loop record names why it stops that call (AG-54)', async () => {
  const s = await sqlScene('withdrawal-cause')
  try {
    const { journal } = s.view
    const at = { ...s.access, execution: s.execution }
    ok(await s.view.loopJournal.openLoop(s.openInput))
    const tool = await keptToolCall({ view: s.view, access: s.access, execution: s.execution })
    const waits = [{ kind: 'producer' as const, pending: tool.pending }]
    await issue(s, 'tool-wait', [tool.pending], { events: [{ kind: 'waiting', waits }] })
    const withdraw = (name: string, reach?: 'all') =>
      journal.control({
        ...at,
        operation: operation(name),
        command: {
          kind: 'withdraw-tool',
          call: tool.call,
          reason: evidence(name),
          ...(reach === undefined ? {} : { reach }),
        },
      })

    expect(await withdraw('uncaused', 'all')).toMatchObject({
      failure: { kind: 'invalid', field: 'command' },
    })
    const control = operation('cancel')
    ok(
      await journal.control({
        ...at,
        operation: control,
        command: { kind: 'cancel', reason: evidence('cancel') },
      }),
    )
    ok(await append(s, 'cancelled', { append: [{ kind: 'cancelled', control }] }))
    expect(await withdraw('still-uncaused', 'all')).toMatchObject({
      failure: { kind: 'invalid', field: 'command' },
    })

    // Custody's control asks no cause, as before.
    ok(await withdraw('no-longer-held'))
    const call = await callOf(s, tool.pending.action)
    const cause = { kind: 'stopping', call, action: tool.pending.action } as const
    ok(await append(s, 'stopping', { append: [cause] }))
    ok(await withdraw('caused', 'all'))
  } finally {
    await s.close()
  }
})
