import {
  SESSION_MODES_PUBLICATION,
  SESSION_MODES_PUBLICATION_BEFORE_CLOSED,
  SESSION_WORKING_DIRECTORY,
  EARLIER_SESSION_WORKING_DIRECTORIES,
} from '@omne-harness/session-adapters'
import {
  sessionInquiryBinding,
  sessionModesModelBinding,
  workingDirectoryDescriptor,
  workingDirectoryModelBinding,
} from '@omne-harness/session-adapters/cordis'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  ContextBlockKey,
  NeedBinding,
  StatefulBlockDescriptor,
} from '@omne-harness/runtime-context-contract'
import type { Adoption } from '@omne-harness/session-contract'
import { adoption } from '@omne-harness/session-contract/testing'
import {
  adoptedContextDefinitions,
  createContextDefinitions,
} from '../../src/assembly/context-definitions.ts'
import {
  EXECUTION_BROWSER_BLOCK,
  EXECUTION_BROWSER_BLOCK_BEFORE_LOCK,
  executionBrowserBindings,
} from '../../src/rows/browser/live-block.ts'
import { agentAdoptionsConfig } from '../../src/rows/agent-adoptions/config.ts'

const numberShape = {
  '~standard': {
    version: 1 as const,
    vendor: 'context-definitions-spec',
    validate: (value: unknown) =>
      typeof value === 'number' ? { value } : { issues: [{ message: 'Expected number' }] },
  },
}

const NOTES: ContextBlockKey = 'test.notes'
const DRAFT: ContextBlockKey = 'test.draft'

function stateful(
  key: ContextBlockKey,
): StatefulBlockDescriptor<ContextBlockKey, unknown, unknown> {
  return {
    kind: 'stateful',
    key,
    schema: numberShape,
    required: false,
    consumers: ['model'],
    disclosure: 'plain',
    carriesPrevious: true,
    volatility: 'stable',
    writers: ['tool'],
    singleWriterPerStep: true,
    persistence: 'checkpointed',
    reduce: (previous, update) => Number(previous ?? 0) + Number(update),
  }
}

function need(name: string, key: ContextBlockKey): NeedBinding {
  return {
    key,
    need: { name, shape: numberShape, consumer: 'model', purpose: 'test', necessity: 'optional' },
  }
}

const definition: Adoption = adoption('definition-a')
const other: Adoption = adoption('definition-b')
const notesModel = need('notes', NOTES)
const notesTool = need('tool:notes', NOTES)
const draftModel = need('draft', DRAFT)
const notesDeclaration = stateful(NOTES)

function table() {
  return createContextDefinitions([
    {
      definition,
      bindings: [notesModel, notesTool, draftModel],
      declarations: [notesDeclaration],
    },
  ])
}

describe('createContextDefinitions: one table over the declared blocks', () => {
  it('gives back the binding of a need and key as the same object on every query', () => {
    const definitions = table()
    const ref = { definition, need: 'tool:notes', key: NOTES }
    const first = definitions.binding(ref)
    expect(first).toBe(notesTool)
    expect(definitions.binding({ ...ref })).toBe(first)
    expect(definitions.binding({ definition, need: 'draft', key: DRAFT })).toBe(draftModel)
  })

  it('gives back the declaration of a key as the same object on every query', () => {
    const definitions = table()
    const first = definitions.declaration({ definition, key: NOTES })
    expect(first).toBe(notesDeclaration)
    expect(definitions.declaration({ definition, key: NOTES })).toBe(first)
  })

  it('answers undefined for a need bound to another key, an unknown need and an undeclared key', () => {
    const definitions = table()
    expect(definitions.binding({ definition, need: 'notes', key: DRAFT })).toBeUndefined()
    expect(definitions.binding({ definition, need: 'absent', key: NOTES })).toBeUndefined()
    expect(definitions.declaration({ definition, key: DRAFT })).toBeUndefined()
  })

  it('answers undefined for an adoption that differs in any field, including the digest', () => {
    const definitions = table()
    expect(definitions.binding({ definition: other, need: 'notes', key: NOTES })).toBeUndefined()
    expect(definitions.declaration({ definition: other, key: NOTES })).toBeUndefined()
    const sameButDigest = { ...definition, digest: 'sha256:another' }
    expect(
      definitions.binding({ definition: sameButDigest, need: 'notes', key: NOTES }),
    ).toBeUndefined()
    expect(definitions.declaration({ definition: sameButDigest, key: NOTES })).toBeUndefined()
  })

  it('refuses a table that binds one need and key twice, declares one key twice, or lists one definition twice', () => {
    expect(() =>
      createContextDefinitions([
        { definition, bindings: [notesModel, need('notes', NOTES)], declarations: [] },
      ]),
    ).toThrow(/notes/)
    expect(() =>
      createContextDefinitions([
        { definition, bindings: [], declarations: [notesDeclaration, stateful(NOTES)] },
      ]),
    ).toThrow(/test\.notes/)
    expect(() =>
      createContextDefinitions([
        { definition, bindings: [], declarations: [] },
        { definition, bindings: [], declarations: [] },
      ]),
    ).toThrow(/definition-a/)
  })
})

describe('adoptedContextDefinitions: the definitions the release adopted', () => {
  type Distribution = Readonly<{
    rows: readonly Readonly<{ id: string; config: unknown }>[]
  }>
  const distribution = JSON.parse(
    readFileSync(join(import.meta.dirname, '../../config/serve.distribution.json'), 'utf8'),
  ) as Distribution
  const row = distribution.rows.find(item => item.id === 'agent-adoptions')
  if (row === undefined) throw new Error('the release has no agent-adoptions row')
  const mappings = agentAdoptionsConfig.parse(row.config).mappings

  it('the release adopts assistant, coding and the examiner of goals, and no definition has a member that could declare a Context block', () => {
    expect(mappings.map(entry => entry.name)).toEqual(['assistant', 'coding', 'examiner'])
    for (const entry of mappings) {
      expect(Object.keys(entry.definition).sort()).toEqual(
        entry.name !== 'assistant'
          ? ['attributes', 'category', 'instructions', 'name', 'references', 'summary', 'type']
          : ['attributes', 'category', 'name', 'references', 'summary', 'type'],
      )
      expect(entry.definition).toMatchObject({
        category: 'AgentDefinition',
        type: entry.name === 'coding' ? 'master' : 'non-master',
        name: entry.name,
      })
    }
    const assistant = mappings.find(entry => entry.name === 'assistant')
    expect(assistant?.definition).toEqual({
      category: 'AgentDefinition',
      type: 'non-master',
      summary: expect.stringMatching(/^A general assistant without tools\./u),
      name: 'assistant',
      references: [],
      attributes: [],
    })
    const coding = mappings.find(entry => entry.name === 'coding')
    if (coding === undefined) throw new Error('the release has no coding entry')
    expect(coding.definition).toMatchObject({
      references: [
        { capability: { category: 'tool', name: 'Files' }, resident: true },
        { capability: { category: 'tool', name: 'Shell' }, resident: true },
        { capability: { category: 'tool', name: 'Tools' }, resident: true },
        { capability: { category: 'tool', name: 'TodoItems' }, resident: true },
        { capability: { category: 'tool', name: 'BkgToolCalls' }, resident: true },
        { capability: { category: 'tool', name: 'Ask' }, resident: true },
        { capability: { category: 'tool', name: 'Web' }, resident: true },
        { capability: { category: 'tool', name: 'Calendar' }, resident: true },
        { capability: { category: 'tool', name: 'Schedules' }, resident: true },
        { capability: { category: 'tool', name: 'Notifications' }, resident: true },
        { capability: { category: 'tool', name: 'DRB' }, resident: true },
        { capability: { category: 'tool', name: 'Canvas' }, resident: true },
        { capability: { category: 'tool', name: 'Sessions' }, resident: true },
        { capability: { category: 'tool', name: 'Agents' }, resident: true },
        { capability: { category: 'tool', name: 'DynamicWorkflow' }, resident: true },
        { capability: { category: 'tool', name: 'Models' }, resident: true },
        { capability: { category: 'tool', name: 'Goal' }, resident: true },
        { capability: { category: 'tool', name: 'SwitchWorkspace' }, resident: true },
        { capability: { category: 'tool', name: 'OmneExtensionPoints' }, resident: true },
        { capability: { category: 'tool', name: 'OmneExtensions' }, resident: true },
        { capability: { category: 'tool', name: 'Screen' }, resident: true },
        { capability: { category: 'tool', name: 'Browser' }, resident: true },
        { capability: { category: 'tool', name: 'Computer' }, resident: true },
        { capability: { category: 'tool', name: 'AppView' }, resident: true },
        { capability: { category: 'tool', name: 'Skills' }, resident: true },
        { capability: { category: 'tool', name: 'Code' }, resident: true },
        { capability: { category: 'tool', name: 'Loops' }, resident: false },
        { capability: { category: 'tool', name: 'Usage' }, resident: false },
        { capability: { category: 'skill', name: 'skill-authoring' }, resident: true },
        { capability: { category: 'skill', name: 'extending-the-app' }, resident: true },
        { capability: { category: 'skill', name: 'connect-service' }, resident: true },
        { capability: { category: 'skill', name: 'connect-source' }, resident: true },
        { capability: { category: 'skill', name: 'watch-and-report' }, resident: true },
      ],
      attributes: [{ item: 'model' }],
    })
    expect((coding.definition as { instructions?: unknown[] }).instructions).toHaveLength(13)
  })

  it('does not mistake an Agent definition for the independently adopted modes carrier', () => {
    for (const entry of mappings) {
      const ref = { definition: entry.candidate, key: 'session.modes' as ContextBlockKey }
      expect(adoptedContextDefinitions.binding({ ...ref, need: 'modes' })).toBeUndefined()
      expect(adoptedContextDefinitions.declaration(ref)).toBeUndefined()
    }
  })
})

it('restores the exact adopted modes binding without declaring a stateful block', () => {
  const ref = {
    definition: SESSION_MODES_PUBLICATION,
    key: sessionInquiryBinding.key,
    need: sessionInquiryBinding.need.name,
  }
  expect(adoptedContextDefinitions.binding(ref)).toBe(sessionInquiryBinding)
  expect(adoptedContextDefinitions.declaration(ref)).toBeUndefined()
  expect(
    adoptedContextDefinitions.binding({
      ...ref,
      definition: { ...ref.definition, digest: 'wrong' },
    }),
  ).toBeUndefined()
})

it('a session that registered an earlier revision of the working directory keeps its binding and its block', () => {
  const before = {
    owner: '@omne-harness/session-adapters',
    name: 'session.working-directory',
    revision: '2',
    digest: 'sha256:7aa57b0505ab9fca91098b66228a74b461fcc5188e376278a37c9d1657db9af2',
  }
  const beforeExcluded = {
    ...before,
    revision: '3',
    digest: 'sha256:59463b98aacdc88c5472526f6e705127eaf280fa7a7e93b5ce2e28c495df17ff',
  }
  const beforeMarks = {
    ...before,
    revision: '4',
    digest: 'sha256:4f1b4716e84ec7caeb09a4ad65f96e1a2d765f8d3ae57ebe0a409fb4045ec50e',
  }
  const earlier = [before, beforeExcluded, beforeMarks]
  expect(EARLIER_SESSION_WORKING_DIRECTORIES).toEqual(earlier)
  for (const definition of [...earlier, SESSION_WORKING_DIRECTORY]) {
    const ref = { definition, key: workingDirectoryModelBinding.key }
    const need = workingDirectoryModelBinding.need.name
    expect(adoptedContextDefinitions.binding({ ...ref, need })).toBe(workingDirectoryModelBinding)
    expect(adoptedContextDefinitions.declaration(ref)).toBe(workingDirectoryDescriptor)
  }
  const other = { ...before, revision: '1' }
  expect(
    adoptedContextDefinitions.declaration({
      definition: other,
      key: workingDirectoryDescriptor.key,
    }),
  ).toBeUndefined()
})

it('a session that registered the session modes before they listed the closed commands keeps its bindings', () => {
  const before = {
    owner: '@omne-harness/session-adapters',
    name: 'session.modes-publication',
    revision: '3',
    digest: 'sha256:055b9d5c0c9a94dc65477960f3bd03410396a3d499158b88bf3eaa463f95cdfe',
  }
  expect(SESSION_MODES_PUBLICATION_BEFORE_CLOSED).toEqual(before)
  expect(SESSION_MODES_PUBLICATION.revision).toBe('4')
  expect(SESSION_MODES_PUBLICATION.digest).not.toBe(before.digest)
  for (const definition of [before, SESSION_MODES_PUBLICATION])
    for (const bound of [sessionInquiryBinding, sessionModesModelBinding]) {
      const ref = { definition, key: bound.key, need: bound.need.name }
      expect(adoptedContextDefinitions.binding(ref)).toBe(bound)
    }
})

it('a session that registered the open tabs before one could be locked keeps its binding', () => {
  const before = {
    owner: '@omne-harness/harness-server',
    name: 'execution.browser-block',
    revision: '1',
    digest: 'sha256:c111ed3cbcc32274660d19b35378a223a973bfa798ae97f377c5c4b382671da9',
  }
  expect(EXECUTION_BROWSER_BLOCK_BEFORE_LOCK).toEqual(before)
  expect(EXECUTION_BROWSER_BLOCK.revision).toBe('2')
  expect(EXECUTION_BROWSER_BLOCK.digest).not.toBe(before.digest)
  const [bound] = executionBrowserBindings
  for (const definition of [before, EXECUTION_BROWSER_BLOCK]) {
    const ref = { definition, key: bound!.key, need: bound!.need.name }
    expect(adoptedContextDefinitions.binding(ref)).toBe(bound)
  }
})
