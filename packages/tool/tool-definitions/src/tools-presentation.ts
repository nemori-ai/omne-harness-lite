import { judgeContentBlock } from '@omne-harness/content-block'
import { writeJsonText } from '@omne-harness/json-text'
import {
  commandSignature,
  programSignature,
  returnGuide,
  returnSummary,
} from '@omne-harness/tool-contract/provider'
import type {
  SearchPage,
  ToolResult,
  ToolsExecuteAnswer,
  ToolUsageView,
} from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'

export function toolsText(text: string): ToolResult<ToolMessageContentBlock> {
  const block = judgeContentBlock({
    kind: 'text',
    id: 'Tools.status',
    visibility: { toHuman: true, toModel: true },
    text,
  })
  if ('rejected' in block || block.ok.kind !== 'text') throw new TypeError('Invalid Tools text')
  return {
    content: [block.ok],
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments: [],
  }
}

function searchHeader(count: number, functions: boolean, asked?: number): string {
  if (count === 0) return '0 tools.'
  const shrunk = asked === undefined ? '' : ` of ${asked} asked (shrunk to fit one result)`
  const plural = count === 1 ? '' : 's'
  if (functions) return `${count} programmable tool${plural}${shrunk}.`
  return `${count} tool${plural}${shrunk}. Invoke a nonresident target via Tools {"command": "execute", "params": {"name": "<tool>", "command": "<cmd>", "arguments": {...}}} (omit "command" for function targets); Tools inspect shows full parameter and return schemas.`
}

function entryHeading(entry: SearchPage['entries'][number], functions: boolean): string {
  const { definition } = entry
  const shape =
    definition.kind === 'commands'
      ? `${definition.commands.length} command${definition.commands.length === 1 ? '' : 's'}`
      : 'function'
  const notes = [shape]
  if (functions && definition.programmable) notes.push('programmable')
  if (entry.kind !== 'available') notes.push(entry.kind)
  if (entry.resident) notes.push('resident: call directly')
  return `${definition.name} (${notes.join('; ')})`
}

function formatSearchEntry(entry: SearchPage['entries'][number], functions: boolean): string[] {
  const { definition } = entry
  const lines = [
    entryHeading(entry, functions),
    ...definition.description
      .split('\n')
      .filter(line => line.trim() !== '')
      .map(line => `  ${line}`),
  ]
  if (definition.kind === 'function')
    lines.push(`  ${commandSignature({ kind: 'declared', value: definition.parameters })}`)
  else
    for (const command of definition.commands)
      lines.push(`  ${command.name} ${commandSignature(command.parameters)} - ${command.summary}`)
  if (functions)
    lines.push(
      ...programSignature(definition)
        .split('\n')
        .map(line => `  ${line}`),
    )
  return lines
}

export function presentSearch(
  page: SearchPage,
  functions: boolean,
  asked?: number,
): ToolResult<ToolMessageContentBlock> {
  const lines = [
    searchHeader(page.entries.length, functions, asked),
    ...page.entries.flatMap(entry => formatSearchEntry(entry, functions)),
    ...(page.withheld ?? []).map(item => `${item.name}: not callable now, ${item.reason}`),
  ]
  if (page.next !== null)
    lines.push(
      `More results: Tools {"command": "search", "params": {"query": <same>, "after": ${JSON.stringify(page.next)}}}`,
    )
  return toolsText(lines.join('\n'))
}

export function tooLarge(name: string, next: string | null): ToolResult<ToolMessageContentBlock> {
  return toolsText(
    [
      `${name} has too many commands to list in one search result. Call Tools {"command": "inspect", "params": {"name": ${JSON.stringify(name)}}} for its overview, or add "command" to inspect one command.`,
      ...(next === null
        ? []
        : [
            `More results: Tools {"command": "search", "params": {"query": <same>, "after": ${JSON.stringify(next)}}}`,
          ]),
    ].join('\n'),
  )
}

export function presentInspection(view: ToolUsageView): ToolResult<ToolMessageContentBlock> {
  const definition = view.definition
  const overview = {
    name: definition.name,
    description: definition.description,
    programmable: definition.programmable,
    availability: view.kind,
  }
  if (view.usage !== null) {
    const parameters = view.usage.parameters
    return toolsText(
      `${JSON.stringify(overview)}\ncommand: ${view.usage.command ?? 'null'}\n${view.usage.description}\nparameters: ${'schema' in parameters ? writeJsonText(parameters.schema) : parameters.usage}\n${returnGuide(view.usage.returns)}`,
    )
  }
  const program = programSignature(definition)
  return toolsText(
    JSON.stringify({
      ...overview,
      ...(program === '' ? {} : { program }),
      commands:
        definition.kind === 'commands'
          ? definition.commands.map(command => ({
              name: command.name,
              summary: command.summary,
              returns: returnSummary(command.returns),
            }))
          : [],
      next: 'Inspect one command for its parameter and return schemas.',
    }),
  )
}

const WAITS =
  "The target waits at a checkpoint: for the person's answer on a card in 待你决定, or for work it started elsewhere. Tell the person it waits"

// commit-unknown keeps the way to recover it: whether the target was taken is not known.
function pendingNote({ reason, told }: Extract<ToolsExecuteAnswer, { kind: 'pending' }>): string {
  const comes = told === true && reason !== 'commit-unknown'
  if (reason === 'suspended')
    return comes
      ? `${WAITS}. What comes of it reaches you as a system reminder, also after you end your turn: do not wait for it or call it again.`
      : `${WAITS}, and read it again later.`
  return comes
    ? 'The target goes on. What comes of it reaches you as a system reminder, also after you end your turn: do not call it again.'
    : 'Ending observation does not stop the target.'
}

type Unfinished = Extract<ToolsExecuteAnswer, { kind: 'pending' | 'association-unknown' }>
export function presentUnfinished(answer: Unfinished): ToolResult<ToolMessageContentBlock> {
  switch (answer.kind) {
    case 'association-unknown':
      return toolsText(
        JSON.stringify({
          state: answer.kind,
          parent: answer.parent,
          next: {
            command: 'read_result',
            params: { kind: 'forwarding', reference: answer.parent, after: null },
          },
          note: 'Whether the target was taken cannot be told now. Recover this slot: the read says whether it goes on or did not run. Do not execute a replacement before that.',
        }),
      )
    case 'pending':
      return toolsText(
        JSON.stringify({
          state: 'pending',
          reason: answer.reason,
          reference: answer.reference,
          parent: answer.parent,
          next: {
            command: 'read_result',
            params: {
              kind: answer.reason === 'commit-unknown' ? 'forwarding' : 'invocation',
              reference: answer.reason === 'commit-unknown' ? answer.parent : answer.reference,
              after: null,
            },
          },
          ...(answer.note === undefined ? {} : { says: answer.note }),
          note: `This is not target completion. ${pendingNote(answer)}`,
        }),
      )
  }
}
