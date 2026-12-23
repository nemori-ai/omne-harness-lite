// The host rows the entry binds to its evidence, and which of the given rows they replace.
import { describe, expect, it } from 'vitest'
import type { ContactEvidence } from '../../src/contact-evidence.ts'
import { loadEntryHostRows, withEntryRows } from '../../src/entry/host-rows.ts'
import { rowDeclarationOf } from '../../src/row.ts'

describe('the rows the entry binds', () => {
  it('replace a row the caller left out or left as the release default, and keep one the caller bound', () => {
    const released = { name: 'released' }
    const defaults = { agentHostRow: released, modelHostRow: { name: 'default model' } }
    const boundByCaller = { name: 'bound by the caller' }
    const given = { agentHostRow: released, modelHostRow: boundByCaller, other: 'kept' }
    const rows = {
      agentHostRow: { name: 'entry agent' },
      modelHostRow: { name: 'entry model' },
      toolRecordsRow: { name: 'entry tool' },
    }
    const merged = withEntryRows(given, defaults, rows)
    expect(merged).toEqual({
      agentHostRow: rows.agentHostRow,
      modelHostRow: boundByCaller,
      toolRecordsRow: rows.toolRecordsRow,
      other: 'kept',
    })
    expect(Object.isFrozen(merged)).toBe(true)
  })

  // The body loads the source of the four rows, which takes over the limit of the layer when nothing has loaded it yet.
  it(
    'are the four host rows, each a declared row of its own name',
    { timeout: 60_000 },
    async () => {
      const none: ContactEvidence = { agent: () => null, call: () => null, tool: () => null }
      const rows = await loadEntryHostRows(none)
      expect(Object.isFrozen(rows)).toBe(true)
      expect(
        Object.entries(rows).map(([name, plugin]) => [name, rowDeclarationOf(plugin)?.row]),
      ).toEqual([
        ['agentHostRow', 'agent-host'],
        ['modelHostRow', 'model-host'],
        ['modelRecordsRow', 'model-records'],
        ['toolRecordsRow', 'tool-records'],
      ])
    },
  )
})
