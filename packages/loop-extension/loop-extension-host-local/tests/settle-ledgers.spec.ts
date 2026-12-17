import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { settleLedgers } from '../src/commands.ts'
import { openCommandLedger, type CommandLedger } from '../src/ledger.ts'

const intent = (passage: string) => ({
  tenant: 'tenant-1',
  passage,
  implementation: { owner: 'loop-extension', name: 'probe', revision: 'v1', digest: 'asset/probe' },
  mode: 'fresh' as const,
  scope: 'scope-1',
})

async function opened(file: string): Promise<CommandLedger> {
  const ledger = await openCommandLedger(file)
  if (ledger === 'unavailable') throw new Error('the ledger did not open')
  return ledger
}

describe('the ledgers a process that no longer starts left', () => {
  it('settle each call with an intent and no end as unconfirmed, and leave ended calls and other files alone', async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), 'loop-extension-retired-')))
    const left = await opened(join(directory, 'a.jsonl'))
    const hung = await left.intend(intent('pass-1'))
    const done = await left.intend(intent('pass-2'))
    if (hung === 'unavailable' || done === 'unavailable') throw new Error('no intent')
    await left.mark(done.key, {
      at: 'ended',
      end: { outcome: 'exit:0', stop: 'none', stderrBytes: 0 },
    })
    await left.close()
    const copy = readFileSync(join(directory, 'a.jsonl'), 'utf8')
    writeFileSync(join(directory, 'a.jsonl.bak'), copy)
    writeFileSync(join(directory, 'notes.txt'), 'not a ledger\n')
    mkdirSync(join(directory, 'nested.jsonl'))

    expect(await settleLedgers(directory)).toBe(1)
    const read = await opened(join(directory, 'a.jsonl'))
    expect(read.get(hung.key)).toMatchObject({ state: 'settled', end: { stop: 'unconfirmed' } })
    expect(read.get(done.key)?.state).toBe('ended')
    expect(read.unfinished()).toEqual([])
    await read.close()
    expect(readFileSync(join(directory, 'a.jsonl.bak'), 'utf8')).toBe(copy)
    expect(await settleLedgers(directory)).toBe(0)
    expect(await settleLedgers(join(directory, 'missing'))).toBe(0)
  })
})
