import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  EVAL_COMPACTION_TRIGGER_PERCENT,
  EVAL_DROPPED_ROWS,
  evalServeInputs,
} from '../../src/eval/rows.ts'
import type { ServeInputs } from '../../src/local/serve-command.ts'
import { loadTree } from '../../src/plugin-tree.ts'
import { RELEASE_ALLOWLIST } from '../../src/release-plugins.ts'

type Row = Readonly<{ id: string }>
type Distribution = Readonly<{ rows: readonly Row[]; workers?: number }>

const release = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../config/serve.distribution.json', import.meta.url)),
    'utf8',
  ),
) as Distribution

const inputsOf = (distribution: unknown, operator?: unknown): ServeInputs => ({
  distribution,
  ...(operator === undefined ? {} : { operator }),
  readinessTimeoutMs: 1000,
  shutdownDeadlineMs: 1000,
  drainDeadlineMs: 1000,
  rootDisposalDeadlineMs: 1000,
  dependencyDeadlineMs: 1000,
  publisherKeys: [],
  stateRoot: '/state',
  role: 'worker',
  slot: 1,
})

const idsOf = (distribution: unknown): string[] =>
  (distribution as Distribution).rows.map(row => row.id)

describe('the rows of the eval assembly', () => {
  it('compacts at its own share of the window: both rows that carry the share get it, nothing else changes', () => {
    const profiles = { retryPolicy: { name: 'r' }, compactionTriggerPercent: '95' }
    const sending = {
      kind: 'replace',
      id: 'model-records',
      config: { records: [], sendStage: { warmFirst: { waitMs: 5000 }, profiles } },
    }
    const other = { kind: 'replace', id: 'model-host', config: { compactionTriggerPercent: '95' } }
    const operator = {
      ops: [{ kind: 'replace', id: 'model-profiles', config: profiles }, other, sending],
    }
    const share = EVAL_COMPACTION_TRIGGER_PERCENT
    expect(share).toBe('80')
    expect(evalServeInputs(inputsOf(release, operator)).operator).toEqual({
      ops: [
        {
          kind: 'replace',
          id: 'model-profiles',
          config: { ...profiles, compactionTriggerPercent: share },
        },
        other,
        {
          ...sending,
          config: {
            records: [],
            sendStage: {
              warmFirst: { waitMs: 5000 },
              profiles: { ...profiles, compactionTriggerPercent: share },
            },
          },
        },
      ],
    })
  })

  it('names only rows the release has', () => {
    const shipped = new Set(idsOf(release))
    expect(EVAL_DROPPED_ROWS.filter(id => !shipped.has(id))).toEqual([])
  })

  it('leaves out exactly the listed rows, keeps the others in their order and the rest of the inputs as given', () => {
    const given = inputsOf({ ...release, workers: 3 })
    const taken = evalServeInputs(given)
    expect(idsOf(taken.distribution)).toEqual(
      idsOf(release).filter(id => !EVAL_DROPPED_ROWS.includes(id)),
    )
    expect((taken.distribution as Distribution).workers).toBe(3)
    expect({ ...taken, distribution: null }).toEqual({ ...given, distribution: null })
  })

  it('leaves out the operator entries that name a left-out row, keeps the others in their order', () => {
    const kept = [
      { kind: 'replace', id: 'session-access', config: { defaultDefinition: 'coding' } },
      { kind: 'insert', after: 'session-access', row: { id: 'x-kept', plugin: 'p', config: {} } },
      { kind: 'disable', id: 'goal' },
    ]
    const operator = {
      ops: [
        { kind: 'replace', id: 'calendar', config: {} },
        kept[0],
        { kind: 'disable', id: 'mcp' },
        {
          kind: 'insert',
          after: 'page-bundle-access',
          row: { id: 'x-a', plugin: 'p', config: {} },
        },
        { kind: 'insert', after: 'x-a', row: { id: 'x-b', plugin: 'p', config: {} } },
        kept[1],
        { kind: 'insert', after: 'storage', row: { id: 'live', plugin: 'p', config: {} } },
        kept[2],
      ],
      versionDirectories: ['/versions'],
    }
    expect(evalServeInputs(inputsOf(release, operator)).operator).toEqual({
      ops: kept,
      versionDirectories: ['/versions'],
    })
  })

  it('takes a serve without an operator layer as it was', () => {
    expect('operator' in evalServeInputs(inputsOf(release))).toBe(false)
  })

  it('loads as a tree with none of the listed rows when the operator layer names some of them', () => {
    const operator = {
      ops: [
        { kind: 'replace', id: 'calendar', config: {} },
        { kind: 'replace', id: 'plugin-storage', config: {} },
        { kind: 'replace', id: 'session-access', config: { defaultDefinition: 'assistant' } },
      ],
    }
    const taken = evalServeInputs(inputsOf(release, operator))
    const tree = loadTree(taken.distribution, taken.operator, [
      ...RELEASE_ALLOWLIST,
      'executionHost',
      'telemetry',
    ])
    const ids = tree.rows.map(row => String(row.id))
    expect(ids.filter(id => EVAL_DROPPED_ROWS.includes(id))).toEqual([])
    expect(tree.rows.find(row => row.id === 'session-access')).toMatchObject({
      source: 'operator',
      config: { defaultDefinition: 'assistant' },
    })
  })
})
