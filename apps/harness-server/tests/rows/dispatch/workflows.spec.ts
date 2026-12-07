import { describe, expect, it } from 'vitest'
import {
  decodeWorkflowDefinition,
  workflowBodyContract,
  workflowDefinitionCategoryDisplay,
} from '@omne-harness/agent-contract'
import { digestBytes, judgePackageContent, type PackageReader } from '@omne-harness/assets'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { usableWorkflows } from '../../../src/rows/dispatch/workflows.ts'
import { layersOf, type Fault } from '../agent-loops/loop-layers.ts'

const GRAPH = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'end' } } },
    end: { kind: 'finish', reply: "'done'", exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}
const triage = { name: 'triage', summary: 'Sorts the items it is given.', graph: GRAPH }
const held = (fault?: Fault) =>
  layersOf(
    [
      { name: 'triage', body: triage },
      { name: 'sort', body: { ...triage, name: 'sort' } },
      { name: 'off', disabled: true, body: { ...triage, name: 'off' } },
      {
        name: 'asking',
        body: { ...triage, name: 'asking', graph: { ...GRAPH, start: 'nowhere' } },
      },
    ],
    fault,
    'WorkflowDefinition',
  )

describe('the workflow definitions a tenant can run now, of the names a loop asks for (AG-53)', () => {
  it('are the ones its layers hold and have not turned off, in the order asked', async () => {
    expect(await usableWorkflows(held(), ['sort', 'off', 'nope', 'triage'])).toEqual([
      'sort',
      'triage',
    ])
    expect(await usableWorkflows(held(), [])).toEqual([])
  })

  it('cannot be told while one of them cannot be read, or what is held does not read as a workflow definition', async () => {
    expect(await usableWorkflows(held('candidates'), ['triage'])).toBeUndefined()
    expect(await usableWorkflows(held(), ['triage', 'asking'])).toBeUndefined()
  })
})

const utf8 = new TextEncoder()

function packageOf(files: Readonly<Record<string, string>>): PackageReader {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [path, utf8.encode(text)]))
  return {
    manifest: async () => ({
      ok: {
        entries: [...bytes].map(([path, content]) => ({
          path,
          bytes: content.byteLength,
          digest: digestBytes(content),
        })),
      },
    }),
    async open(path) {
      const found = bytes.get(path)
      return found === undefined ? { failure: 'entry-not-found' } : { ok: found }
    },
  }
}

describe('the guide to writing a workflow definition (C309)', () => {
  it('shows two files that publish as they stand, by the rules Dispatch gives the category', async () => {
    const guide = workflowDefinitionCategoryDisplay(WORKFLOW_DEFINITION_RULES).authoring ?? ''
    const [, doc = '', rest = ''] = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/mu.exec(guide) ?? []
    const graph = rest.slice(
      rest.indexOf('{ "start"'),
      rest.indexOf('\n', rest.indexOf('"end": {')),
    )
    const judged = await judgePackageContent(
      workflowBodyContract(WORKFLOW_DEFINITION_RULES),
      packageOf({ 'WORKFLOW.md': doc, 'workflow.json': graph }),
      'triage',
    )
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged.failure))
    expect(decodeWorkflowDefinition(WORKFLOW_DEFINITION_RULES, judged.ok.body)).toMatchObject({
      ok: { name: 'triage', input: { type: 'object', required: ['items'] }, outcome: null },
    })
  })
})
