// AD-12 compares these definitions by object identity, so the table is built once and every query
// returns the object it was built from, never a copy.
import type {
  ContextBlockKey,
  DescriptorCatalog,
  NeedBinding,
  StatefulBlockDescriptor,
} from '@omne-harness/runtime-context-contract'
import {
  contributedBlockDefinitions,
  contributedBlockDescriptor,
  sessionModesBindings,
  sessionModesDescriptor,
  workspaceGuidanceBindings,
  workspaceGuidanceDescriptor,
  workingDirectoryBindings,
  workingDirectoryDescriptor,
  type SessionContextDefinitions,
} from '@omne-harness/session-adapters/cordis'
import {
  EARLIER_SESSION_WORKING_DIRECTORIES,
  EARLIER_SESSION_WORKSPACE_GUIDANCES,
  SESSION_WORKSPACE_GUIDANCE,
  SESSION_MODES_PUBLICATION,
  SESSION_MODES_PUBLICATION_BEFORE_CLOSED,
  SESSION_WORKING_DIRECTORY,
} from '@omne-harness/session-adapters'
import type { Adoption } from '@omne-harness/session-contract'
import {
  GOAL_EXAMINING_BLOCK,
  goalExaminingBindings,
  goalExaminingDescriptor,
} from '../rows/goal/examining-block.ts'
import {
  SESSION_RECENT_TOOL_CALLS_BLOCK,
  recentToolCallsBindings,
  recentToolCallsDescriptor,
} from '../rows/session-ad03/recent-tool-calls-block.ts'
import {
  outputTokenBudgetBindings,
  outputTokenBudgetDescriptor,
} from '@omne-harness/model-contract'
import { MODEL_OUTPUT_TOKEN_BUDGET_BLOCK } from '../rows/model-profiles/output-token-budget-block.ts'
import {
  EXECUTION_BROWSER_BLOCK,
  EXECUTION_BROWSER_BLOCK_BEFORE_LOCK,
  executionBrowserBindings,
  executionBrowserBlock,
} from '../rows/browser/live-block.ts'

export type DeclaredContextBlocks = Readonly<{
  definition: Adoption
  bindings: readonly NeedBinding[]
  declarations: readonly StatefulBlockDescriptor<ContextBlockKey, unknown, unknown>[]
}>

type Declaration = StatefulBlockDescriptor<ContextBlockKey, unknown, unknown>

type DefinitionTable = Readonly<{
  bindings: ReadonlyMap<string, NeedBinding>
  declarations: ReadonlyMap<ContextBlockKey, Declaration>
}>

const adoptionKey = (adoption: Adoption): string =>
  JSON.stringify([adoption.owner, adoption.name, adoption.revision, adoption.digest])

const bindingKey = (need: string, key: ContextBlockKey): string => JSON.stringify([need, key])

function tableOf(declared: DeclaredContextBlocks): DefinitionTable {
  const bindings = new Map<string, NeedBinding>()
  for (const binding of declared.bindings) {
    const at = bindingKey(binding.need.name, binding.key)
    if (bindings.has(at))
      throw new Error(
        `definition ${declared.definition.name} binds need "${binding.need.name}" to ${binding.key} twice`,
      )
    bindings.set(at, binding)
  }
  const declarations = new Map<ContextBlockKey, Declaration>()
  for (const declaration of declared.declarations) {
    if (declarations.has(declaration.key))
      throw new Error(
        `definition ${declared.definition.name} declares block ${declaration.key} twice`,
      )
    declarations.set(declaration.key, declaration)
  }
  return { bindings, declarations }
}

export function createContextDefinitions(
  declared: readonly DeclaredContextBlocks[],
): SessionContextDefinitions {
  const tables = new Map<string, DefinitionTable>()
  for (const entry of declared) {
    const at = adoptionKey(entry.definition)
    if (tables.has(at))
      throw new Error(`definition ${entry.definition.name} is listed twice (${at})`)
    tables.set(at, tableOf(entry))
  }
  const definitions: SessionContextDefinitions = {
    binding: ref =>
      tables.get(adoptionKey(ref.definition))?.bindings.get(bindingKey(ref.need, ref.key)),
    declaration: ref => tables.get(adoptionKey(ref.definition))?.declarations.get(ref.key),
  }
  return Object.freeze(definitions)
}

const ADOPTED: readonly DeclaredContextBlocks[] = [
  {
    definition: SESSION_MODES_PUBLICATION,
    bindings: sessionModesBindings,
    declarations: [],
  },
  {
    definition: SESSION_MODES_PUBLICATION_BEFORE_CLOSED,
    bindings: sessionModesBindings,
    declarations: [],
  },
  ...[SESSION_WORKING_DIRECTORY, ...EARLIER_SESSION_WORKING_DIRECTORIES].map(definition => ({
    definition,
    bindings: workingDirectoryBindings,
    declarations: [workingDirectoryDescriptor],
  })),
  ...[SESSION_WORKSPACE_GUIDANCE, ...EARLIER_SESSION_WORKSPACE_GUIDANCES].map(definition => ({
    definition,
    bindings: workspaceGuidanceBindings,
    declarations: [workspaceGuidanceDescriptor],
  })),
  { definition: GOAL_EXAMINING_BLOCK, bindings: goalExaminingBindings, declarations: [] },
  {
    definition: SESSION_RECENT_TOOL_CALLS_BLOCK,
    bindings: recentToolCallsBindings,
    declarations: [],
  },
  {
    definition: MODEL_OUTPUT_TOKEN_BUDGET_BLOCK,
    bindings: outputTokenBudgetBindings,
    declarations: [],
  },
  {
    definition: EXECUTION_BROWSER_BLOCK,
    bindings: executionBrowserBindings,
    declarations: [],
  },
  {
    definition: EXECUTION_BROWSER_BLOCK_BEFORE_LOCK,
    bindings: executionBrowserBindings,
    declarations: [],
  },
]

const releaseDefinitions = createContextDefinitions(ADOPTED)

/** The definitions of the release, and the one every contributed block is read by, from its key. */
export const adoptedContextDefinitions: SessionContextDefinitions = Object.freeze({
  binding: ref => releaseDefinitions.binding(ref) ?? contributedBlockDefinitions.binding(ref),
  declaration: ref => releaseDefinitions.declaration(ref),
} satisfies SessionContextDefinitions)

// The blocks a session of this release is born with; the journal tells the model the ones it may read.
const SESSION_BLOCKS = new Map<string, ReturnType<DescriptorCatalog['get']>>([
  [workspaceGuidanceDescriptor.key, workspaceGuidanceDescriptor],
  [sessionModesDescriptor.key, sessionModesDescriptor],
  [workingDirectoryDescriptor.key, workingDirectoryDescriptor],
  [goalExaminingDescriptor.key, goalExaminingDescriptor],
  [recentToolCallsDescriptor.key, recentToolCallsDescriptor],
  [outputTokenBudgetDescriptor.key, outputTokenBudgetDescriptor],
  [executionBrowserBlock.key, executionBrowserBlock],
])
export const isReleaseBlock = (key: ContextBlockKey): boolean => SESSION_BLOCKS.has(key)
/** A block the model reads that is not of the release is a contributed one. */
export const sessionBlockDescriptors: DescriptorCatalog = Object.freeze({
  get: (key: ContextBlockKey) => SESSION_BLOCKS.get(key) ?? contributedBlockDescriptor(key),
})
