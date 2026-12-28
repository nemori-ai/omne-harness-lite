import { describe, expect, it } from 'vitest'
import { createWorld, meterBy } from './fixtures/context-world.ts'

async function frozenFor(
  extras?: {
    archive?: string
    canHandoff?: boolean
    handoffsSpent?: boolean
  },
  overrides: Parameters<Awaited<ReturnType<typeof createWorld>>['prepareInput']>[0] = {},
) {
  const w = await createWorld({ meter: meterBy(500) })
  if (extras !== undefined) {
    const original = w.f.history.compactionContext
    w.f.history.compactionContext = async input => {
      const result = await original(input)
      return result.kind === 'context'
        ? { ...result, value: { ...result.value, ...extras } }
        : result
    }
  }
  // An execution that asks nothing is one a held request for a compaction opened.
  const conditions = { ...w.conditions, compactionRequested: true as const }
  const held = overrides.asksNothing === true ? { conditions } : {}
  const prepared = await w.requests.prepare(w.prepareInput({ ...held, ...overrides }))
  if (!('ok' in prepared) || prepared.ok.kind !== 'needs-compaction')
    throw new Error(`expected needs-compaction, got ${JSON.stringify(prepared)}`)
  const read = await w.compactionInputs.read({ ...w.access, reference: prepared.ok.input })
  if (!('ok' in read)) throw new Error(JSON.stringify(read))
  return read.ok
}

describe('the compaction context handed to the frozen input', () => {
  it('passes archive and canHandoff through', async () => {
    const frozen = await frozenFor({
      archive: 'ses_0',
      canHandoff: true,
    })
    expect(frozen.history.archive).toBe('ses_0')
    expect(frozen.history.canHandoff).toBe(true)
  })

  it('keeps canHandoff false for a compaction-only request, even when the holder allows it', async () => {
    const frozen = await frozenFor({ canHandoff: true }, { asksNothing: true })
    expect(frozen.history.canHandoff).toBe(false)
    const spent = await frozenFor({ handoffsSpent: true }, { asksNothing: true })
    expect(spent.history.handoffsSpent).toBe(true)
  })

  it('leaves the fields absent when the holder supplies none', async () => {
    const frozen = await frozenFor()
    expect(frozen.history).not.toHaveProperty('archive')
    expect(frozen.history).not.toHaveProperty('canHandoff')
  })
})
