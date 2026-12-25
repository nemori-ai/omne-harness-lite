import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ArgumentIssue,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import type { SwitchTarget } from './port.ts'

const OWNER = '@omne-harness/workspace-tools'
export const switchAdoption = describedAdoption({
  owner: OWNER,
  name: 'switch-workspace-protocol',
  revision: '1',
  changes: 'One target of three: a directory, a workspace, or none.',
})
const vocabulary = describedAdoption({
  owner: OWNER,
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 16_384,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 16,
  maxStringLength: 4096,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('SwitchWorkspace protocol JSON is not bounded')
  return read.value
}

const text = { type: 'string', minLength: 1, maxLength: 4096 }
const DESCRIPTIONS = {
  directory:
    'The absolute path of a directory: the root of an instance of a workspace you can use, or another working copy of the repository of one. Such a working copy is first made an instance of the workspace that takes it, of the current one when several do; create it beforehand, for example with git worktree add.',
  workspace: 'The id of a workspace you can use. It must have exactly one instance.',
  none: 'true: take away every workspace this session has. The files are then out of reach until you switch to one again.',
}

export const switchContract: ParameterContract = {
  schema: tree({
    type: 'object',
    additionalProperties: false,
    properties: {
      directory: { ...text, description: DESCRIPTIONS.directory },
      workspace: { ...text, description: DESCRIPTIONS.workspace },
      none: { const: true, description: DESCRIPTIONS.none },
    },
  }),
  vocabulary,
  descriptions: Object.entries(DESCRIPTIONS).map(([path, description]) => ({
    path,
    text: description,
  })),
}

const shape = z.strictObject({
  directory: z.string().min(1).max(4096).optional(),
  workspace: z.string().min(1).max(4096).optional(),
  none: z.literal(true).optional(),
})
const ONE = 'give exactly one of directory, workspace, none'

function targetOf({ directory, workspace, none }: z.infer<typeof shape>): SwitchTarget | null {
  const given = [directory, workspace, none].filter(value => value !== undefined).length
  if (given !== 1) return null
  if (directory !== undefined) return { kind: 'directory', directory }
  return workspace === undefined ? { kind: 'none' } : { kind: 'workspace', workspace }
}

const strictJson = createDefaultParameterCodec(limits)

/** Unknown fields, a wrong type, and none or more than one target are invalid. */
export function switchParameterCodec(): ParameterCodec<SwitchTarget> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: switchAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const invalid = (issues: readonly ArgumentIssue[]) =>
        fail({
          kind: 'invalid' as const,
          reason: 'arguments',
          problems: argumentProblems(issues, value),
        })
      const params = shape.safeParse(value)
      if (!params.success) return invalid(params.error.issues)
      const target = targetOf(params.data)
      return target === null ? invalid([{ path: [], message: ONE }]) : succeed(target)
    },
  }
}
