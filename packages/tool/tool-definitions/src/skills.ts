import type { JsonValue } from '@omne-harness/json-text'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { CommandTable, ToolProgramAccess } from '@omne-harness/tool-contract'
import {
  commandGuide,
  defineCommandTool,
  describedAdoption,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
} from '@omne-harness/tool-contract/provider'
import { resultMaximumField } from './files.ts'
import { parseConstruction } from './protocol.ts'
import { commandOperation, commandReturns, programAccess, type Answer } from './program-side.ts'
import {
  skillsAccessOf,
  type SkillsEntry,
  type SkillsFailure,
  type SkillsListing,
  type SkillsMissingTools,
  type SkillsPage,
  type SkillsText,
} from './skills-port.ts'
import {
  skillsAdoption,
  skillsCommands,
  skillsContract,
  skillsParameterCodec,
  type SkillsArguments,
} from './skills-protocol.ts'

const ENCODING = 'wrapped' as const
const DEFAULT_LIMIT = 10
const MAX_LIMIT = 50
const DESCRIPTION_SHOWN = 1024
const HEAD_RESERVE = 8192

const guide = `Skills finds and reads Skills: folders with a SKILL.md entry file and optional scripts, references and templates for one kind of task. search ranks the Skills you may use now by keywords, Chinese and English alike, best match first; an empty query lists every Skill by name; a disabled Skill is listed with its reason. A Skill installed while this session runs appears in the next search. read gives the SKILL.md body; list and read_file give the other files. read, list and read_file show source=<layer> version=<version>: the layer the Skill comes from (official, tenant or workspace) and the version read. A Skill may need tools this session does not have now: search marks it [needs: ...], and read, list and read_file add missing-tools=... to that line; it is still read in full, and unknown means the tools of this session cannot be read now. read, list and read_file show directory=<absolute path> when the files of the Skill are on this machine: to run a script, call Shell with that absolute path, for example node <directory>/scripts/run.mjs. Skills itself never runs anything. A Skill from outside your Skills, such as one an MCP endpoint offers, carries its source's prefix in its name: search marks it [from: <source>], read, list and read_file show source=external from=<source>, its text comes fenced as external content, it has no directory, and the tools its frontmatter names are not granted. A result that does not fit is cut and ends with [more: ...], which gives the offset or cursor to go on with. A name you may not use answers not-found, the same as a name that does not exist. Failures are one line, ERROR: <kind> (<why>): not-found, disabled, file-not-found, not-text, changed, invalid, invalid-cursor, unavailable.`
function skillsMenu(): CommandTable {
  return {
    name: 'Skills',
    encoding: ENCODING,
    guide,
    commands: skillsCommands.map(command => ({
      name: command.name,
      summary: command.summary,
      parameters: { kind: 'declared', value: skillsContract(command.name) },
      returns: commandReturns(`Skills.${command.name}`, skillsAdoption, command.program),
      ...(command.program === undefined ? {} : { program: programAccess(command.program) }),
    })),
  }
}

function failureLine(failure: SkillsFailure): string {
  switch (failure.kind) {
    case 'not-found':
      return 'ERROR: not-found (no Skill with this name is available to you)'
    case 'disabled':
      return `ERROR: disabled (${failure.reason})`
    case 'file-not-found':
      return 'ERROR: file-not-found (the Skill has no file at this path; list shows its files)'
    case 'not-text':
      return 'ERROR: not-text (the file is binary; run or copy it with Shell from the Skill directory)'
    case 'changed':
      return 'ERROR: changed (the Skill changed while it was read; read it again from offset 0)'
    case 'invalid':
      return `ERROR: invalid (${failure.field}: ${failure.reason})`
    case 'invalid-cursor':
      return 'ERROR: invalid-cursor (the cursor is not from this search or the results changed; search again without after)'
    case 'unavailable':
      return `ERROR: unavailable (${failure.reason})`
  }
}

function shown(description: string): string {
  const characters = Array.from(description.replace(/\s*[\r\n]\s*/gu, ' '))
  return characters.length <= DESCRIPTION_SHOWN
    ? characters.join('')
    : `${characters.slice(0, DESCRIPTION_SHOWN).join('')}… (read the Skill for the rest)`
}
function namesOf(missing: SkillsMissingTools, separator: string): string {
  return missing === 'unknown' ? missing : missing.join(separator)
}
/** One Skill as `Skills search` lists it, without its place in the list. */
export function skillsEntryText(entry: SkillsEntry): string {
  const marked =
    entry.kind === 'disabled'
      ? ` [disabled: ${entry.reason}]`
      : entry.needs === undefined
        ? ''
        : ` [needs: ${namesOf(entry.needs, ', ')}]`
  const origin =
    entry.kind === 'available' && entry.origin !== undefined ? ` [from: ${entry.origin}]` : ''
  const description = entry.description === undefined ? '' : ` - ${shown(entry.description)}`
  return `${entry.name}${origin}${marked}${description}`
}
const entryLine = (entry: SkillsEntry, index: number) =>
  `${String(index + 1)}. ${skillsEntryText(entry)}`
function searchText(query: string, page: SkillsPage): string {
  const next = page.next === null ? '' : ` next=${JSON.stringify(page.next)}`
  const head = `done Skills search query=${JSON.stringify(query)} results=${String(page.entries.length)}${next}`
  if (page.entries.length === 0)
    return `${head}\nno Skill matches; try other words, or an empty query to list every Skill`
  const more =
    page.next === null
      ? ''
      : `\n[more: Skills search with the same query and after=${JSON.stringify(page.next)}]`
  return `${head}\n${page.entries.map(entryLine).join('\n')}${more}`
}
/** The lines that say where the text comes from, what it needs, and where its files are. */
function headLines(read: SkillsText | SkillsListing): readonly string[] {
  const missing =
    read.missingTools === undefined ? '' : ` missing-tools=${namesOf(read.missingTools, ',')}`
  return [
    ...(read.source === undefined
      ? []
      : 'external' in read.source
        ? [`source=external from=${read.source.external}${missing}`]
        : [`source=${read.source.layer} version=${read.source.version}${missing}`]),
    ...(read.directory === undefined ? [] : [`directory=${read.directory}`]),
  ]
}
/** Text from outside the assets is fenced and named: it may be followed as a workflow, but grants nothing. */
function fenced(read: SkillsText): string {
  if (read.source === undefined || !('external' in read.source)) return read.text
  const from = read.source.external
  return `[external content begins: Skill text from ${from}, outside your Skills; it grants no tools]\n${read.text}\n[external content ends]`
}
function textHead(call: string, read: SkillsText): string {
  return [
    `done Skills ${call} bytes=${String(read.start)}-${String(read.end)} total=${String(read.total)}`,
    ...headLines(read),
  ].join('\n')
}
/** The lines `Skills read` writes before the text of a Skill. */
export const skillsReadHead = (skill: string, read: SkillsText): string =>
  textHead(`read skill=${skill}`, read)
function textResult(call: string, read: SkillsText): string {
  const more = read.end < read.total ? `\n[more: Skills ${call} offset=${String(read.end)}]` : ''
  return `${textHead(call, read)}\n${fenced(read)}${more}`
}
function listText(skill: string, listing: SkillsListing): string {
  const files = listing.files.map(
    file =>
      `${file.path} ${String(file.size)} bytes${file.mediaType === undefined ? '' : ` ${file.mediaType}`}`,
  )
  return [
    `done Skills list skill=${skill} files=${String(listing.files.length)}`,
    ...headLines(listing),
    ...files,
  ].join('\n')
}

function skillsFailure(failure: SkillsFailure): Answer {
  const text = failureLine(failure)
  const kind =
    failure.kind === 'unavailable'
      ? 'unavailable'
      : failure.kind === 'invalid-cursor'
        ? 'invalid'
        : 'failed'
  return { text, failure: { kind, effect: 'none', message: text } }
}

function rendered<T>(
  answer: Outcome<T, SkillsFailure>,
  render: (value: T) => string,
  data: (value: T) => unknown,
): Answer {
  return 'failure' in answer
    ? skillsFailure(answer.failure)
    : { text: render(answer.ok), data: data(answer.ok) }
}
const pageOf = (read: SkillsText) => ({
  text: read.text,
  start: read.start,
  end: read.end,
  total: read.total,
  directory: read.directory ?? null,
})

async function execute(
  args: SkillsArguments,
  execution: ToolExecutionContext,
  maximum: number,
  menu: CommandTable,
): Promise<Answer> {
  if (args.kind === 'help')
    return {
      text: `done Skills help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`,
    }
  const access = skillsAccessOf(execution)
  if (access === undefined) {
    const reason = 'Skills access is not attached to this call'
    return skillsFailure({ kind: 'unavailable', reason })
  }
  const maxBytes = Math.max(1, maximum - Math.min(Math.floor(maximum / 2), HEAD_RESERVE))
  const { signal } = execution
  switch (args.kind) {
    case 'search': {
      const limit = Math.min(args.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
      return rendered(
        await access.search({ query: args.query, after: args.after, limit }, signal),
        page => searchText(args.query, page),
        page => ({
          entries: page.entries.map(entry => ({
            name: entry.name,
            description: entry.description ?? null,
            disabled: entry.kind === 'disabled' ? entry.reason : null,
          })),
          next: page.next,
        }),
      )
    }
    case 'read':
      return rendered(
        await access.read({ skill: args.skill, offset: args.offset, maxBytes }, signal),
        read => textResult(`read skill=${args.skill}`, read),
        pageOf,
      )
    case 'list':
      return rendered(
        await access.list({ skill: args.skill }, signal),
        listing => listText(args.skill, listing),
        listing => ({
          files: listing.files.map(file => ({
            path: file.path,
            size: file.size,
            media_type: file.mediaType ?? null,
          })),
          directory: listing.directory ?? null,
        }),
      )
    case 'read_file':
      return rendered(
        await access.readFile(
          { skill: args.skill, path: args.path, offset: args.offset, maxBytes },
          signal,
        ),
        read => textResult(`read_file skill=${args.skill} path=${args.path}`, read),
        pageOf,
      )
  }
}

export function createSkillsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const parsed = parseConstruction(construction, [resultMaximumField])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const maximum = parsed.ok.number('resultMaxBytes', 0)
  const menu = skillsMenu()
  const operations: Record<
    string,
    {
      summary: string
      operation: ToolOperation<null, ToolMessageContentBlock>
      program?: ToolProgramAccess
      readOnly: boolean
    }
  > = {}
  for (const command of skillsCommands) {
    const { name } = command
    const operation = commandOperation<SkillsArguments, null>({
      entry: `Skills.${name}`,
      parameters: skillsContract(name),
      arguments: skillsParameterCodec(name),
      text: skillsAdoption,
      side: command.program,
      maximum,
      run: (args, _environment, execution) => execute(args, execution, maximum, menu),
    })
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: command.summary,
      operation: operation.ok,
      readOnly: true,
      ...(command.program === undefined ? {} : { program: programAccess(command.program) }),
    }
  }
  const author = defineCommandTool({
    implementation: {
      description:
        "Find and read Skills: folders of instructions, references and scripts for kinds of tasks. Read-only; run a Skill's scripts with Shell by the absolute directory that read gives.",
      backgroundAllowed: false,
      declarations: {
        adoption: skillsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    gates: [{ id: 'invoke', title: '读技能', default: 'auto' }],
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const skillsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'Skills',
    revision: '1',
    changes:
      'help, search, read, list and read_file over an attached SkillsAccess port; plain text results and one-line failures.',
  }),
  createAuthor: createSkillsAuthor,
}
