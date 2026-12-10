import { describe, expect, it } from 'vitest'
import type { Message, MessageId } from '@omne-harness/message'
import {
  expectedRevision,
  type ResidentKey,
  type ResidentTool,
} from '@omne-harness/session-contract'
import { creation, evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { decodeEntries, toJsonValue } from '../src/entries.ts'
import { scene } from './scene.ts'

// Judged by EpochDeltas.tla (docs/architecture/verification/epoch-deltas): ToldTheTruth, for the tools a session keeps.

const NAMES = ['Ask', 'Files', 'Goal', 'Search', 'Shell'] as const
const tool = (name: string): ResidentTool => ({
  capability: name,
  version: '1',
  shape: toJsonValue({ name }),
  admitted: evidence(`${name}@1`),
})
const keyed = (names: readonly string[]) =>
  names.map(name => ({ capability: name, key: name.toLowerCase() as ResidentKey }))
const PREFIX = 'adopted: '
const noticeOf = (names: readonly string[], at: string): Message =>
  ({
    id: `msg_${at}` as MessageId,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${at}` as never,
        visibility: { toHuman: true, toModel: true },
        text: `${PREFIX}${names.join(',')}`,
      },
    ],
  }) as Message

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

/** A run adopts the tools it names when it starts, then sends requests; a fold begins the next epoch. */
type Step = Readonly<{ kind: 'run'; adopts: readonly string[]; sends: number } | { kind: 'fold' }>

function walkOf(seed: number, length: number): readonly Step[] {
  const next = seeded(seed)
  return Array.from({ length }, (): Step => {
    if (next() < 0.25) return { kind: 'fold' }
    const adopts = NAMES.filter(() => next() < 0.3)
    return { kind: 'run', adopts, sends: 1 + Math.floor(next() * 2) }
  })
}

type Sent = Readonly<{ told: readonly string[]; kept: readonly string[] }>

/** Walks one session. `late`: the defective teller writes the notice of a run after that run sent its requests. */
async function walk(steps: readonly Step[], late: boolean): Promise<readonly Sent[]> {
  const s = scene()
  await s.create(
    creation({ residentAdoption: { residents: [tool('Files')], keys: keyed(['Files']) } }),
  )
  const sent: Sent[] = []
  let declared: readonly string[] | null = null
  let from = 0
  const rowsOf = () => s.port.controls.entriesOf(s.access.tenant, s.access.session)
  const noticed = () =>
    decodeEntries(rowsOf().slice(from), null).flatMap(entry => {
      if (!('ok' in entry) || entry.ok.kind !== 'message.system_reminder') return []
      const [block] = entry.ok.message.blocks
      const text = block?.kind === 'text' ? block.text : ''
      return text.startsWith(PREFIX) ? text.slice(PREFIX.length).split(',') : []
    })
  for (const [index, step] of steps.entries()) {
    if (step.kind === 'fold') {
      declared = null
      from = rowsOf().length
      continue
    }
    const before = await s.read()
    const kept = (before.residents ?? []).map(resident => resident.capability)
    const fresh = step.adopts.filter(name => !kept.includes(name))
    const notice = noticeOf(fresh, `run-${index}`)
    await s.accept(`input-${index}`)
    succeeded(
      await s.commit({
        kind: 'startRun',
        input: {
          ...s.base,
          operation: operationId(`run-${index}`),
          entry: 'interactive',
          candidate: creation().definition.candidate,
          instance: { owner: 'agent', id: `run-${index}` },
          residentAdoption: {
            residents: fresh.map(tool),
            keys: keyed([...kept, ...fresh]),
            ...(late || fresh.length === 0 ? {} : { notice }),
          },
        },
      }),
      'start',
    )
    const now = await s.read()
    const residents = (now.residents ?? []).map(resident => resident.capability).sort()
    for (let request = 0; request < step.sends; request++) {
      declared ??= residents
      sent.push({ told: [...new Set([...declared, ...noticed()])].sort(), kept: residents })
    }
    if (late && fresh.length > 0)
      succeeded(
        await s.commit({
          kind: 'commitDerived',
          input: {
            ...s.base,
            operation: operationId(`late-${index}`),
            expected: now.revision,
            value: { kind: 'context-reminder', message: notice, source: evidence(`late-${index}`) },
          },
        }),
        'late notice',
      )
    const { run } = await s.active()
    succeeded(
      await s.commit({
        kind: 'finishRun',
        input: {
          ...s.base,
          operation: operationId(`end-${index}`),
          run: run.run,
          expected: expectedRevision(await s.read(), 'finishRun'),
          bounded: { kind: 'uninterpretable', evidence: evidence(`bounded-${index}`) },
        },
      }),
      'end',
    )
  }
  return sent
}

const SEEDS = Array.from({ length: 30 }, (_, index) => 104729 * (index + 1))
const truthful = (sent: readonly Sent[]): boolean =>
  sent.every(each => JSON.stringify(each.told) === JSON.stringify(each.kept))

describe('what a request tells the model of the tools its session keeps', () => {
  it('walks sessions that differ: runs that adopt tools after a request was sent, and folds', () => {
    const walks = SEEDS.map(seed => walkOf(seed, 8))
    expect(new Set(walks.map(steps => JSON.stringify(steps))).size).toBe(SEEDS.length)
    const adopting = walks.filter(steps =>
      steps.some((step, at) => at > 0 && step.kind === 'run' && step.adopts.length > 0),
    )
    expect(adopting.length).toBeGreaterThan(SEEDS.length / 2)
    expect(walks.some(steps => steps.some(step => step.kind === 'fold'))).toBe(true)
  })

  it.each(SEEDS)(
    'is every tool it keeps: those its epoch declared and those a notice of the epoch named (seed %i)',
    async seed => {
      const sent = await walk(walkOf(seed, 8), false)
      expect(sent.length).toBeGreaterThan(0)
      expect(sent.map(each => each.told)).toEqual(sent.map(each => each.kept))
    },
  )

  it('is not, in most walks, once the notice is written a step after the request was fixed', async () => {
    const told = await Promise.all(
      SEEDS.map(async seed => truthful(await walk(walkOf(seed, 8), true))),
    )
    expect(told.filter(Boolean).length).toBeLessThan(SEEDS.length / 2)
  })
})
