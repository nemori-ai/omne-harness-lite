import { afterEach, describe, expect, it } from 'vitest'
import type { HandoffReference, LoopJournalCommit } from '@omne-harness/agent-contract'
import { assistantMessage } from '@omne-harness/session-contract/testing'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { readExecutionRecords } from '../src/cordis/execution-records.ts'
import { readOpenItems } from '../src/cordis/item-read.ts'
import { heldBook } from '../src/cordis/journal-books.ts'
import { readBlob, readerOf } from '../src/cordis/journal-read.ts'
import { itemText } from '../src/testing/closed-items.ts'
import { ok } from './fixtures/common-journal.ts'
import { append, askedOf, nextCall, read, sayWrite, takeLoop } from './fixtures/loop-writes.ts'
import { handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const s of scenes.splice(0)) await s.close()
})

async function scene(name: string) {
  const s = await sqlScene(name)
  scenes.push(s)
  return s
}

const recordReads = (s: SqlScene): number =>
  s.controls!.reads.filter(handler => handler.startsWith('execution-record.')).length

// The same store under another database identity: no journal provider of this process holds it.
const cold = (s: SqlScene): SqlStorage => ({ ...s.storage, database: {} })

function recordsOf(s: SqlScene, handoff: HandoffReference | null, storage = s.storage) {
  const tenantDomainLookup = {
    lookup: () => Promise.resolve({ kind: 'ready' as const, domain: s.domain }),
  }
  return readExecutionRecords(
    { storage, tenantDomainLookup },
    { tenant: s.access.tenant, session: s.access.session, execution: s.execution },
    handoff,
  )
}

// Read through the provider's book and through the store, once for each hand-off: equal, and the first reads nothing.
async function compared(s: SqlScene, handoffs: readonly (HandoffReference | null)[]) {
  for (const handoff of handoffs) {
    const before = recordReads(s)
    const held = await recordsOf(s, handoff)
    const reads = recordReads(s) - before
    const stored = await recordsOf(s, handoff, cold(s))
    expect(held).toEqual(stored)
    expect(reads).toBe(0)
  }
}

// Every closed item the book kept of what it published, body and blocks, against the store: how many it compared.
async function keptAsStored(s: SqlScene): Promise<number> {
  const read = readerOf(cold(s), s.domain)
  const tenant = s.tenantText(s.access.tenant)
  const scope = { tenant, session: s.access.session, execution: s.execution }
  const stored = await readOpenItems(read, scope, null, true)
  if (stored.kind !== 'read') throw new Error(`the items are ${stored.kind}`)
  const book = heldBook(s.storage, tenant, s.access.session)!
  let compared = 0
  for (const item of stored.items.filter(row => !row.open)) {
    const kept = book.closed(itemText({ execution: s.execution, ...item }))
    if (kept === undefined) continue
    expect(kept.body, `${item.family} ${item.item}`).toEqual(item.body)
    for (const [row, payload] of kept.blocks)
      expect(JSON.parse(payload)).toEqual(
        JSON.parse((await readBlob(read, tenant, s.execution, row))!),
      )
    compared += 1
  }
  return compared
}

const referenceOf = (commit: LoopJournalCommit<string>): HandoffReference => {
  if (commit.handoff?.kind !== 'resolve') throw new Error('fixture: a resolving hand-off')
  return commit.handoff.outcome.request.reference
}

describe('the records of an execution its own journal provider published', () => {
  it('are answered from the book as the store holds them, after every write', async () => {
    const s = await scene('held-records')
    const handoffs: (HandoffReference | null)[] = [null]
    const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
    await compared(s, handoffs)
    ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
    await takeLoop(s, 'take')
    await compared(s, handoffs)
    for (const name of ['first', 'second']) {
      ok(await append(s, `${name}-asked`, { append: [askedOf(nextCall(await read(s)), name)] }))
      const said = await sayWrite(s, name, assistantMessage(`the ${name} reply`))
      handoffs.push(referenceOf(said))
      await compared(s, handoffs)
      ok(await s.view.loopJournal.appendLoop(said))
      await compared(s, handoffs)
    }
    expect(await keptAsStored(s)).toBeGreaterThan(10)
    const closed = await recordsOf(s, handoffs[1]!)
    expect(closed.kind === 'read' && closed.execution?.request, 'the closed hand-off').toBeTruthy()
  })

  it('are read from the store while a write of the provider is unknown', async () => {
    const s = await scene('held-records-unknown')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    await takeLoop(s, 'take')
    s.controls!.loseNextReply()
    const lost = await append(s, 'lost', { append: [askedOf(nextCall(await read(s)), 'lost')] })
    expect('failure' in lost && lost.failure.kind).toBe('commit-unknown')
    const before = recordReads(s)
    const held = await recordsOf(s, null)
    expect(recordReads(s)).toBeGreaterThan(before)
    expect(held).toEqual(await recordsOf(s, null, cold(s)))
  })
})
