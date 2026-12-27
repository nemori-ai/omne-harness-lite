// @module-tag slow
import { expect, it } from 'vitest'
import type { Plugin } from '@deepseek-ai/cordis'
import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { SettingDefinitionsSchema, type SettingDefinitions } from '@omne-harness/settings'
import { defineRow } from '../../../src/row.ts'
import { faceOf, settledSession } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import {
  onReleaseTreeRuns,
  toolCallsThenText,
  type AddedRow,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const GONE = { reason: '没人用', now: '不出声' }
const EXPERIMENT = { consequence: '话更多', owner: '示例', review: '9.0.0' }
type Presentation = SettingDefinitions['items'][number]['presentation']
const declared = (version: string, words: string, more: Partial<Presentation> = {}, loud = {}) =>
  SettingDefinitionsSchema.parse({
    providerId: 'fixture',
    definitionId: 'manner',
    version,
    groups: [{ id: 'manner', parentId: null, title: '举止', description: words, order: 0 }],
    items: ['loud', 'quick'].map(id => ({
      id,
      groupId: 'manner',
      category: 'preference',
      presentation: {
        title: id,
        description: words,
        impact: '下一次读取时',
        clear: '回到默认',
        adoption: 'next-read',
        ...more,
        ...(id === 'loud' ? loud : {}),
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: false },
      merge: 'override',
      sensitivity: 'ordinary',
    })),
  })
/** What each start of the release declares, one after the other. */
const DECLARED = [
  declared('1', '旧的说法'),
  declared('2', '新的说法', { experiment: EXPERIMENT }),
  declared('3', '又一种说法', { experiment: EXPERIMENT }, { adoption: 'reload' }),
  declared('4', '不再是实验', {}, { adoption: 'reload' }),
  declared('5', '撤了一项', {}, { adoption: 'reload', retired: GONE }),
]
let run = 0
const plugin: Plugin.Object = {
  name: 'redeclaredFixtureRow',
  apply: ctx => void ctx.plugin(independentSettingsPlugin('redeclared-fixture', DECLARED[run]!)),
}
const ROW: AddedRow = {
  id: 'redeclared-fixture',
  plugin: 'redeclaredFixtureRow',
  config: {},
  definition: defineRow({
    row: 'redeclared-fixture',
    implementation: 'real',
    swap: 'rerun',
    manifest: { provides: [], injects: [], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin,
  }) as never,
}

const OWNER = { kind: 'independent', providerId: 'fixture', definitionId: 'manner' } as const
async function mannerOf(tree: ReleaseTree) {
  await settledSession(tree, 'hello')
  const face = faceOf(tree)
  const { principal, tenant } = await loginAccess(tree)
  const at = (item: string) => ({ principal, tenant, owner: OWNER, item })
  const read = async (item: string) => {
    const got = await face.describe(at(item))
    if (got.kind !== 'described' || got.item.kind !== 'ordinary')
      throw new Error(JSON.stringify(got))
    const { declaration, own, effective, experiment, retired, revision, editable } = got.item
    return { words: declaration.purpose, own, effective, experiment, retired, revision, editable }
  }
  const set = async (item: string, value: boolean) =>
    face.set({
      ...at(item),
      operation: `set-${item}-${String(run)}`,
      expectedRevision: (await read(item)).revision,
      value: { kind: 'ordinary', value },
    })
  return { read, set }
}
const ON = { value: { kind: 'set', value: true }, source: 'tenant' }
const OFF = { value: { kind: 'set', value: false }, source: 'default' }

it(
  'what a person set stays through new words and an experiment face put on or taken off; an item that means something else falls back alone, and one given up is told of (AS-44, AS-45)',
  { timeout: 480_000 },
  async () => {
    const exits = await onReleaseTreeRuns(
      {
        script: toolCallsThenText(() => []),
        addedRows: [ROW],
        beforeRun: async at => void (run = at),
      },
      [
        async tree => {
          const manner = await mannerOf(tree)
          for (const item of ['loud', 'quick'])
            expect(await manner.set(item, true)).toMatchObject({ kind: 'written' })
          expect(await manner.read('loud')).toMatchObject({ words: '旧的说法', effective: ON })
        },
        async tree => {
          const manner = await mannerOf(tree)
          for (const item of ['loud', 'quick'])
            expect(await manner.read(item)).toMatchObject({
              words: '新的说法',
              effective: ON,
              experiment: EXPERIMENT,
              editable: { kind: 'yes' },
            })
        },
        async tree => {
          const manner = await mannerOf(tree)
          expect(await manner.read('loud')).toMatchObject({ effective: OFF })
          expect(await manner.read('quick')).toMatchObject({ effective: ON })
          expect(await manner.set('loud', true)).toMatchObject({ kind: 'written' })
        },
        async tree => {
          const manner = await mannerOf(tree)
          for (const item of ['loud', 'quick']) {
            const seen = await manner.read(item)
            expect(seen).toMatchObject({ words: '不再是实验', effective: ON })
            expect(seen.experiment).toBeUndefined()
          }
        },
        async tree => {
          const manner = await mannerOf(tree)
          expect(await manner.read('loud')).toMatchObject({
            own: { kind: 'set', value: true },
            effective: OFF,
            retired: GONE,
          })
          expect(await manner.read('quick')).toMatchObject({ words: '撤了一项', effective: ON })
          expect(await manner.set('loud', true)).toEqual({
            kind: 'not-writable',
            reason: 'not-a-source',
          })
        },
      ],
    )
    expect(exits).toEqual([0, 0, 0, 0, 0])
  },
)
