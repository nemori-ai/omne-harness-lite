import { z } from 'zod'
import { writeJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { limits, tree, vocabulary } from './protocol.ts'

export const workspaceAdoption = describedAdoption({
  owner: '@omne-harness/workspace-tools',
  name: 'workspace-protocol',
  revision: '1',
  changes: 'Declares what a directory of a workspace is, and takes that back.',
})

export const workspaceCommandNames = ['help', 'convention set', 'convention clear'] as const
export type WorkspaceCommandName = (typeof workspaceCommandNames)[number]

const text = z.string().min(1).max(4096)
const into = z.enum(['shared', 'local']).optional()

const shapes = {
  help: z.strictObject({ name: z.enum(workspaceCommandNames).optional() }),
  'convention set': z.strictObject({
    directory: text,
    convention: z.string().min(1).max(200),
    into,
  }),
  'convention clear': z.strictObject({ directory: text, into }),
} as const satisfies Record<WorkspaceCommandName, z.ZodType>

export type WorkspaceArguments = {
  [K in WorkspaceCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[WorkspaceCommandName]
export type ConventionArguments = Exclude<WorkspaceArguments, { command: 'help' }>

export const workspaceSummaries: Readonly<Record<WorkspaceCommandName, string>> = {
  help: 'Read command usage.',
  'convention set': 'Declare it.',
  'convention clear': 'Take back what is declared of exactly this directory.',
}

export function workspaceContract(name: WorkspaceCommandName): ParameterContract {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(shapes[name]) as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

export function workspaceParameterCodec(
  name: WorkspaceCommandName,
): ParameterCodec<WorkspaceArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: workspaceAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[name].safeParse(value)
      return parsed.success
        ? succeed({ command: name, params: parsed.data } as WorkspaceArguments)
        : fail({
            kind: 'invalid',
            reason: 'arguments',
            problems: argumentProblems(parsed.error.issues, value),
          })
    },
  }
}
