import { isAbsolute, resolve } from 'node:path'
import { canonicalHostPath, hostPathStyle } from '@omne-harness/execution-environment-host-local'
import type { JsonValue } from '@omne-harness/json-text'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { ToolCallDirectory, ToolCallLabel, ToolDefinition } from '@omne-harness/tool-contract'
import { ownerOf } from '@omne-harness/tool-contract/provider'
import { declaredFacilities } from '../rows/tool-bindings/availability.ts'

type Params = Extract<JsonValue, { kind: 'object' }>

function textIn(params: Params, name: string): string | undefined {
  const value = params.entries.find(entry => entry.key === name)?.value
  return value?.kind === 'string' ? value.value : undefined
}

/** Where the command of a call starts; undefined when the call does not say. One sent to a terminal starts where that terminal stands. */
async function startOf(
  tool: string,
  params: Params,
  { path }: ToolCallDirectory,
): Promise<string | undefined> {
  if (tool !== 'Shell') return path ?? undefined
  if (textIn(params, 'terminal') !== undefined) return undefined
  const named = textIn(params, 'cwd')
  if (named === undefined) return path ?? undefined
  if (path === null && !isAbsolute(named)) return undefined
  return canonicalHostPath(resolve(path ?? '', named), true)
}

/** The workspace of its session that a call starts a command in; undefined when it starts none, or it cannot be told which. */
export async function openedIn(
  definition: ToolDefinition,
  params: Params,
  directory: ToolCallDirectory | undefined,
): Promise<ToolCallLabel['openedIn']> {
  if (directory === undefined || declaredFacilities(definition)?.includes('command') !== true)
    return undefined
  const start = await startOf(definition.name, params, directory)
  const owner =
    start === undefined ? null : ownerOf(directory.roots, start, hostPathStyle())?.workspace
  const workspace = owner == null ? undefined : workspaceCodec.encode(owner.id)
  return owner == null || workspace?.ok !== true
    ? undefined
    : { workspace: workspace.value, instance: owner.instance }
}
