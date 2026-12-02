import { expect, it } from 'vitest'
import { evidence, ok, operation } from './fixtures/common-journal.ts'
import { issue } from './fixtures/loop-writes.ts'
import { sqlScene } from './fixtures/sql-scene.ts'
import { keptToolCall } from './fixtures/tool-call.ts'

it('a tool control read back from the store takes its next stage: the operation it has not named yet is null, not absent', async () => {
  const s = await sqlScene('control-restored')
  try {
    const { journal } = s.view
    ok(await s.view.loopJournal.openLoop(s.openInput))
    const tool = await keptToolCall({ view: s.view, access: s.access, execution: s.execution })
    const waits = [{ kind: 'producer' as const, pending: tool.pending }]
    await issue(s, 'tool-wait', [tool.pending], { events: [{ kind: 'waiting', waits }] })
    const target = operation('withdraw')
    ok(
      await journal.control({
        ...s.access,
        execution: s.execution,
        operation: target,
        command: { kind: 'withdraw-tool', call: tool.call, reason: evidence('withdraw') },
      }),
    )
    // A replica that has only the store: every record of the execution is rebuilt from the facts.
    const cold = s.fresh()
    const restored = ok(
      await cold.loopJournal.loadLoop({ ...s.access, execution: s.execution }),
    ).controls
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({ operation: target, toolOperation: null })
    const staged = await cold.journal.recordControl({
      ...s.access,
      execution: s.execution,
      operation: operation('withdraw-intent'),
      target,
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    })
    expect(staged).toMatchObject({ ok: { state: 'applied' } })
  } finally {
    await s.close()
  }
})
