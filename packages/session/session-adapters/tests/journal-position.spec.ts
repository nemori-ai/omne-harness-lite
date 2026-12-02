import { describe, expect, it } from 'vitest'
import type { Authority, LoopJournalCommit, Material } from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { evidence } from '@omne-harness/session-contract/testing'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { ok } from './fixtures/common-journal.ts'
import { askedOf, commitOf, nextCall, read, type LoopScene } from './fixtures/loop-writes.ts'
import { random, type Random } from './fixtures/property.ts'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const CONSUMER = { owner: 'suite', work: 'work', position: 'at', purpose: 'action' }

function material(name: string): Material<ContentBlock> {
  return {
    kind: 'facts',
    schema: { owner: 'suite', name: 'payload', revision: '1', digest: 'fixture' },
    value: { kind: 'string', value: name },
  }
}

function sceneOptions(s: SqlScene) {
  return {
    storage: s.storage,
    tenantDomainLookup: {
      lookup: () => Promise.resolve({ kind: 'ready' as const, domain: s.domain }),
    },
    sessionAccessCheck: {
      check: () => Promise.resolve({ kind: 'allowed' as const, evidence: evidence('access') }),
    },
    combination: s.combination,
  }
}

const cold = (s: SqlScene) => createSessionLogJournal<string>(sceneOptions(s)).forSession(s.access)

/** An append whose one entry asks a call, on the revision the writer read. */
async function appendInput(
  s: SqlScene,
  writer: LoopScene['view'],
  authority: Authority,
  name: string,
): Promise<LoopJournalCommit<string>> {
  const at = { access: s.access, execution: s.execution, view: writer }
  const append = [askedOf(nextCall(await read(at)), name)]
  return commitOf(at, name, { append, authority })
}

type Row = Readonly<{ pub: number; kinds: string[] }>

function publications(s: SqlScene): Row[] {
  const rows = s.controls?.select(
    `SELECT pub, kind FROM er_fact WHERE session = '${s.access.session}' ORDER BY pub, ord`,
  ).rows
  const out = new Map<number, string[]>()
  for (const row of rows ?? []) {
    const pub = Number(row[0])
    const kind = String(row[1])
    const kinds = out.get(pub) ?? []
    if (kind !== 'batch' && !kind.startsWith('core.')) kinds.push(kind)
    out.set(pub, kinds)
  }
  return [...out.entries()].map(([pub, kinds]) => ({ pub, kinds }))
}

function familyBytes(s: SqlScene, pub: number): number {
  const rows = s.controls?.select(
    `SELECT kind, body FROM er_fact WHERE session = '${s.access.session}' AND pub = ${String(pub)}`,
  ).rows
  return (rows ?? [])
    .filter(row => !String(row[0]).startsWith('core.'))
    .reduce((sum, row) => sum + unpackText(row[1] as Uint8Array).length, 0)
}

const published = (s: SqlScene): number =>
  Number(
    s.controls?.select(`SELECT published FROM er_root WHERE session = '${s.access.session}'`)
      .rows[0]?.[0] ?? 0,
  )

type Step = Readonly<{ name: string; expectKinds: string[] | null }>

async function run(s: SqlScene, rng: Random, steps: number) {
  let writer = s.view
  const authority = ok(await writer.loopJournal.openLoop(s.openInput)).authority
  const expected: Step[] = [{ name: 'open', expectKinds: null }]
  const bytes: number[] = []
  let materials = 0
  let last: LoopJournalCommit<string> | null = null
  for (let at = 0; at < steps; at += 1) {
    const choice = rng.int(10)
    const before = published(s)
    if (choice < 5) {
      const input = await appendInput(s, writer, authority, `c${String(at)}`)
      if (choice === 4) {
        s.controls?.loseNextReply()
        expect(await writer.loopJournal.appendLoop(input)).toMatchObject({
          failure: { kind: 'commit-unknown' },
        })
        writer = cold(s)
      }
      ok(await writer.loopJournal.appendLoop(input))
      last = input
      expected.push({ name: `append ${String(at)}`, expectKinds: ['loop.entry'] })
    } else if (choice < 8) {
      const fresh = choice !== 7 || materials === 0
      const name = fresh ? `m${String(materials)}` : `m${String(rng.int(materials))}`
      if (fresh) materials += 1
      ok(
        await writer.materials.preserve({
          ...s.access,
          execution: s.execution,
          identity: name,
          consumer: CONSUMER,
          value: material(name),
        }),
      )
      if (fresh) expected.push({ name: `preserve ${name}`, expectKinds: ['material.preserved'] })
      else expect(published(s)).toBe(before)
    } else if (choice === 8) {
      writer = cold(s)
      expect(published(s)).toBe(before)
      continue
    } else {
      // The retry of an append brings no new fact: it publishes nothing.
      if (last !== null) ok(await writer.loopJournal.appendLoop(last))
      expect(published(s)).toBe(before)
      continue
    }
    bytes.push(familyBytes(s, published(s)))
  }
  return { expected, bytes, writer }
}

function guard(rows: readonly Row[], expected: readonly Step[]): string | null {
  if (rows.length !== expected.length)
    return `${String(rows.length)} publications for ${String(expected.length)} writes`
  for (const [index, row] of rows.entries()) {
    if (row.pub !== index + 1) return `publication ${String(row.pub)} at index ${String(index)}`
    const step = expected[index]!
    if (step.expectKinds !== null && JSON.stringify(row.kinds) !== JSON.stringify(step.expectKinds))
      return `${step.name} published ${JSON.stringify(row.kinds)}, expected ${JSON.stringify(step.expectKinds)}`
  }
  return null
}

describe('one source of position across mixed writes, takeovers and crashes', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    it(`seed ${String(seed)}: 40 steps publish one batch per write, with the facts of its kind; a cold provider reads the same`, async () => {
      const s = await sqlScene(`position-${String(seed)}`)
      const { expected, writer } = await run(s, random(seed), 40)
      const rows = publications(s)
      expect(guard(rows, expected), `seed ${String(seed)}`).toBeNull()
      expect(published(s)).toBe(rows.length)
      const warm = ok(await writer.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
      const fresh = ok(await cold(s).loopJournal.loadLoop({ ...s.access, execution: s.execution }))
      expect(fresh.revision).toBe(warm.revision)
      expect(fresh.entries).toEqual(warm.entries)
    })
  }

  it('200 steps: the batch of a late step is no larger than the largest early one', async () => {
    const s = await sqlScene('position-long')
    const { expected, bytes } = await run(s, random(42), 200)
    expect(guard(publications(s), expected)).toBeNull()
    const early = Math.max(...bytes.slice(0, 50))
    const late = Math.max(...bytes.slice(150))
    expect(late).toBeLessThanOrEqual(early + 64)
  })

  it('negative control: a publication the core did not append is what the guard refuses', () => {
    const expected: Step[] = [
      { name: 'open', expectKinds: null },
      { name: 'append', expectKinds: ['loop.entry'] },
    ]
    const good: Row[] = [
      { pub: 1, kinds: ['exec.opened'] },
      { pub: 2, kinds: ['loop.entry'] },
    ]
    expect(guard(good, expected)).toBeNull()
    const extra: Row[] = [good[0]!, { pub: 2, kinds: [] }, { ...good[1]!, pub: 3 }]
    expect(guard(extra, expected)).not.toBeNull()
    const dropped: Row[] = [good[0]!, { pub: 2, kinds: [] }]
    expect(guard(dropped, expected)).not.toBeNull()
  })
})
