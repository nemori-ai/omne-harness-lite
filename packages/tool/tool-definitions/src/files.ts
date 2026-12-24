import type { FacilityResult, FileIdentity } from '@omne-harness/execution-environment-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  ToolCallError,
  describedAdoption,
  given,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { createAuthor, type CommandGates } from './author.ts'
import { filesCommands } from './commands.ts'
import type { FilesAuthorEnvironment } from './environment.ts'
import { appendText } from './files-append.ts'
import { editFiles } from './files-edits.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import { oneProblem } from './argument-check.ts'
import { referenceFailure } from './media-failures.ts'
import {
  openedResult,
  openLimitFields,
  openLimits,
  openPath,
  openReference,
  openRequestOf,
  type OpenLimits,
} from './files-open.ts'
import { limitField } from './pictures.ts'
import { publishFile } from './files-publish.ts'
import { placedFiles, placePath, workingDirectoryOf, type WorkingDirectory } from './files-paths.ts'
import { parseConstruction, type Arguments, type Field } from './protocol.ts'
import type { Answer } from './program-side.ts'
import { confirmation, identityText, utf8Length, writeEffectOf } from './text.ts'

/** The most one read takes, whatever the call asks: a page always fits the value a program is given. */
export const READ_PAGE_MAX_BYTES = 1024 * 1024
/** Derived from the product limits of media by the assembly, never an operator value of its own. */
const publishMaximumField = limitField(
  'publishMaxBytes',
  'Required positive safe integer: the largest file publish and preview deliver, in bytes.',
)
export const resultMaximumField: Field = {
  name: 'resultMaxBytes',
  kind: 'positive',
  required: true,
  description: 'Required positive safe integer for the complete returned UTF-8 text.',
}
export function createFilesAuthor(
  construction: JsonValue,
): ReturnType<
  ToolImplementationModule<FilesAuthorEnvironment, ToolMessageContentBlock>['createAuthor']
> {
  const parsed = parseConstruction(construction, [
    resultMaximumField,
    publishMaximumField,
    ...openLimitFields,
  ])
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const maximum = parsed.ok.number('resultMaxBytes', 0)
  const publishMaxBytes = parsed.ok.number('publishMaxBytes', 1)
  const limits = openLimits((name, minimum) => parsed.ok.number(name, minimum))
  return succeed(
    createAuthor<FilesAuthorEnvironment>(
      'Files',
      'Read, search, modify, and publish files in the authorized file scope (relative paths like "." resolve against the session working directory). Delivering a file to the user requires publish or preview (a plain path in prose does not deliver it) and returning the #omne-file/... link.',
      filesCommands,
      ['files'],
      maximum,
      'Paths are absolute or relative to the working directory of the session, the same directory where Shell starts. A call with no working directory takes absolute paths only. Resolution grants no access: a path outside the authorized files is still refused. open takes a path or a content reference: a static PNG, JPEG or WebP picture, a WAV or MP3 recording, a PDF document, or an MP4, M4V, MOV or WebM video. A picture, recording or PDF comes back for the model to perceive. A video is kept as it is at that moment; open without an interval answers its length, size and whether it has sound, and with start_seconds and end_seconds it answers a line of JSON with the time of each frame and of the sound, then the frames and the sound of that part. Read a long video in steps: a few frames a second over all of it, then a closer look at what matters. publish stores the current complete file as an immutable downloadable version. Use publish for deliverables, then copy the returned link into the final response. preview also requests that the current session open the published version; it does not confirm a client displayed it. save writes the original bytes of a content reference this tenant keeps, such as a generated image, video or audio, to a file so programs can work on it; publish the result to hand it back. A path in prose does not publish a file. Text is UTF-8 with original line endings. Patch preflight changes nothing. Unknown batches must be recovered by their original identity, never resubmitted. A version is an observation, not authorization. Every final text has resultMaxBytes as its byte bound. Truncation preserves head and tail when the bound can hold its marker.',
      (command, args, environment) => executeFiles(command, args, environment, maximum),
      {
        gates: FILES_GATES,
        structured: {
          preview: {
            modalities: [],
            execute: (args, environment) => publish(args, environment, publishMaxBytes, 'preview'),
          },
          publish: {
            modalities: [],
            execute: (args, environment) => publish(args, environment, publishMaxBytes),
          },
          open: {
            modalities: ['image', 'voice'],
            execute: (args, environment, execution) =>
              openFile(args, environment, limits, execution.signal),
          },
        },
      },
    ),
  )
}

const FILES_GATES: CommandGates = {
  gates: [
    { id: 'read', title: '读', default: 'auto' },
    { id: 'write', title: '写', default: 'ask' },
  ],
  of: {
    help: 'read',
    read: 'read',
    open: 'read',
    publish: 'read',
    preview: 'read',
    list: 'read',
    find: 'read',
    info: 'read',
    write: 'write',
    save: 'write',
    edit: 'write',
    patch: 'write',
    move: 'write',
    copy: 'write',
    delete: 'write',
    mkdir: 'write',
  },
}
export const filesToolModule: ToolImplementationModule<
  FilesAuthorEnvironment,
  ToolMessageContentBlock
> = {
  executor: describedAdoption({
    owner: '@omne-harness/tool-definitions',
    name: 'Files',
    revision: '8',
    returns: 'Published raw value, model body and system offloading policy.',
    changes:
      'Publish and preview read the file page by page within publishMaxBytes, apart from the open limit, and refuse a file that changed meanwhile.',
    commands: filesCommands,
  }),
  createAuthor: createFilesAuthor,
}

function page(args: Arguments) {
  return {
    ...(args.has('offset') ? { offset: args.number('offset', 0) } : {}),
    ...(args.has('limit') ? { limit: args.number('limit', 1) } : {}),
  }
}
type Reach = Pick<FileAsk, 'files' | 'directory' | 'scope'>
function reachOf(environment: FilesAuthorEnvironment): Reach {
  // A directory that is not an absolute path resolves nothing: relative paths are refused as with none.
  const directory =
    environment.directory === undefined ? undefined : workingDirectoryOf(environment.directory)
  const files = placedFiles(environment.files, directory)
  return { files, directory, scope: environment.scope }
}
const headerOf = (path: string, directory: WorkingDirectory | undefined): string => {
  const resolved = placePath(path, directory)
  return `path=${JSON.stringify(path)}${resolved === path ? '' : ` resolved_path=${JSON.stringify(resolved)}`}`
}
async function openFile(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  limits: OpenLimits,
  signal: AbortSignal,
) {
  const request = openRequestOf(args)
  if ('failure' in request) return openedResult(request)
  const { media, reader } = environment
  if ('ref' in request)
    return openedResult(
      await openReference(request.ref, { media, reader }, request.fragment, signal),
    )
  const { path, fragment } = request
  const reach = reachOf(environment)
  const header = headerOf(path, reach.directory)
  const ask = { ...reach, act: 'read', path } as const
  return openedResult(
    await openPath({ ask, header, reach: { media, reader }, limits, signal }, fragment),
  )
}
async function publish(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  maxBytes: number,
  command: 'publish' | 'preview' = 'publish',
) {
  const path = args.text('path')
  const reach = reachOf(environment)
  const result = await publishFile({
    ask: { ...reach, act: 'read', path },
    header: headerOf(path, reach.directory),
    media: environment.media,
    maxBytes,
    command,
  })
  if ('failure' in result) throw new ToolCallError(result.failure)
  return result
}
/** The answer of one facility request: the confirmation as text and a value, or why it was not done. */
async function answered<T>(
  result: FacilityResult<T>,
  ask: FileAsk,
  render: (value: T) => string,
  data: (value: T) => unknown,
): Promise<Answer> {
  return result.kind === 'done'
    ? { text: confirmation(result, render), data: data(result.value) }
    : { failure: await fileFailure(result, ask) }
}
type Files = FilesAuthorEnvironment['files']
const writeModeOf = (args: Arguments) => (args.text('mode') === 'create' ? 'create' : 'replace')

const invalid = (at: string, got: string, takes: string): Answer => ({
  failure: { kind: 'invalid', problems: oneProblem(at, got, takes) },
})
const CONTINUES = 0b1100_0000
const insideCharacter = (byte: number | undefined) =>
  byte !== undefined && (byte & CONTINUES) === 0b1000_0000

/** The whole characters of a page; the start of one more at its end waits for the next page. */
function charactersOf(page: Readonly<{ bytes: Uint8Array; eof: boolean }>): string | null {
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    return decoder.decode(page.bytes, { stream: !page.eof })
  } catch {
    return null
  }
}
async function readPage(
  ask: FileAsk,
  args: Arguments,
  header: string,
  maximum: number,
): Promise<Answer> {
  const offset = args.number('offset_bytes', 0)
  const limitBytes = Math.min(args.number('limit_bytes', maximum), READ_PAGE_MAX_BYTES)
  const result = await ask.files.read({ path: ask.path, offsetBytes: offset, limitBytes })
  if (result.kind !== 'done') return { failure: await fileFailure(result, ask) }
  const { bytes, eof, version } = result.value
  if (offset > 0 && insideCharacter(bytes[0]))
    return invalid(
      'offset_bytes',
      String(offset),
      'it points into the middle of a character; pass the next_offset_bytes of the page before',
    )
  const content = charactersOf(result.value)
  if (content === null)
    return {
      failure: {
        kind: 'closed',
        why: `${namedPath(ask.path, ask.directory)} is not UTF-8 text`,
        instead:
          'Files open shows a picture, a recording, a PDF or a video; Shell converts other files',
      },
    }
  if (content === '' && !eof)
    return invalid('limit_bytes', String(limitBytes), 'one character needs up to 4 bytes')
  const next = eof ? result.value.nextOffsetBytes : offset + utf8Length(content)
  return answered(
    result,
    ask,
    value =>
      `${header} ${identityText(value)}\noffset_bytes=${offset} next_offset_bytes=${next} eof=${eof}\n${content}${eof ? '' : `\n[incomplete: eof=false; pass offset_bytes=${next} to continue]`}`,
    () => ({ text: content, offset_bytes: offset, next_offset_bytes: next, eof, version }),
  )
}
const isEntryName = (name: unknown): name is string =>
  typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[/\\]/u.test(name)
async function listEntries(ask: FileAsk, args: Arguments, header: string): Promise<Answer> {
  const listed = await ask.files.list({ path: ask.path, ...page(args) })
  if (listed.kind !== 'done') return { failure: await fileFailure(listed, ask) }
  const lines: string[] = []
  const entries: unknown[] = []
  for (const entry of listed.value.entries) {
    const name = 'name' in entry ? entry.name : undefined
    if (!isEntryName(name)) {
      const what = `an entry of ${namedPath(ask.path, ask.directory)} came without a name that can be used`
      return { failure: { kind: 'fault', what, effect: 'none' } }
    }
    lines.push(`${JSON.stringify(name)}\t${entry.type}\t${entry.sizeBytes}\t${identityText(entry)}`)
    entries.push({ name, type: entry.type, size_bytes: entry.sizeBytes })
  }
  return answered(
    listed,
    ask,
    value =>
      `${header} ${identityText(value.directory)}\nnext_offset=${value.nextOffset ?? 'end'}\n${lines.join('\n')}`,
    value => ({ entries, next_offset: value.nextOffset ?? null }),
  )
}
const CREATES = new Set(['write', 'save'])
async function executeFiles(
  command: string,
  args: Arguments,
  environment: FilesAuthorEnvironment,
  maximum: number,
): Promise<Answer> {
  const reach = reachOf(environment)
  const { files, directory } = reach
  const path = args.text('path')
  const header = headerOf(path, directory)
  const identified = (value: FileIdentity) => ({ version: value.version })
  const expectedVersion = args.optionalText('expected_version')
  const expected = expectedVersion === undefined ? {} : { expectedVersion }
  const ask = (act: FileAsk['act'], over: Partial<FileAsk> = {}): FileAsk => ({
    ...reach,
    act,
    path,
    expectedVersion,
    ...over,
  })
  if (CREATES.has(command) && args.text('mode') === 'create' && expectedVersion !== undefined)
    return invalid(
      'expected_version',
      given(expectedVersion),
      'it goes with mode "replace" or "append" only: a file that is made has no version yet',
    )
  const parents = async (): Promise<Answer | undefined> => {
    const parent = args.flag('parents') ? parentOf(path) : undefined
    if (parent === undefined) return undefined
    const made = await files.mkdir({ path: parent, parents: true })
    if (made.kind === 'done' || (made.kind === 'rejected' && made.reason === 'conflict'))
      return undefined
    return { failure: await fileFailure(made, ask('make', { path: parent })) }
  }
  const written = async (bytes: Uint8Array, header: string, more: object = {}) => {
    const mode = writeModeOf(args)
    return answered(
      await files.write({ path, bytes, mode, ...expected }),
      ask(mode),
      value => `${header} ${identityText(value)} write_effect=${writeEffectOf(value)}`,
      value => ({ version: value.version, effect: writeEffectOf(value), ...more }),
    )
  }
  const operations: Record<string, () => Promise<Answer>> = {
    read: () => readPage(ask('read'), args, header, maximum),
    save: async () => {
      const original = await environment.media.read({ ref: args.reference('ref') })
      if ('failure' in original) return { failure: referenceFailure(original.failure) }
      const { mediaType, bytes } = original.ok
      const size = bytes.byteLength
      return (
        (await parents()) ??
        written(bytes, `${header} media_type=${mediaType} bytes=${size}`, {
          media_type: mediaType,
          bytes: size,
        })
      )
    },
    write: async () =>
      args.text('mode') === 'append'
        ? appendText({
            ask: ask('replace'),
            header,
            text: args.text('text'),
            pageBytes: READ_PAGE_MAX_BYTES,
            parents,
          })
        : ((await parents()) ?? written(new TextEncoder().encode(args.text('text')), header)),
    edit: () =>
      editFiles(
        reach,
        [{ path, old_text: args.text('old_text'), new_text: args.text('new_text') }],
        false,
      ),
    patch: () =>
      editFiles(
        reach,
        args.edits().map(edit => ({ ...edit, path: placePath(edit.path, directory) })),
        true,
      ),
    list: () => listEntries(ask('list'), args, header),
    find: () => findEntries(ask('list'), args, header),
    info: () => fileInfo(ask('read'), header, maximum),
    mkdir: async () =>
      answered(
        await files.mkdir({ path, parents: args.flag('parents') }),
        ask('make'),
        value => `${header} ${identityText(value)}`,
        identified,
      ),
    delete: async () => {
      const recursive = args.flag('recursive')
      return answered(
        await files.remove({ path, recursive, ...expected }),
        ask('remove', { allowed: recursive }),
        value => `${header} removed=${JSON.stringify(value.removed)}`,
        () => ({ removed: true }),
      )
    },
    move: () => transfer('move'),
    copy: () => transfer('copy'),
  }
  async function transfer(operation: 'move' | 'copy') {
    const target = args.text('target')
    const replace = args.flag('replace')
    return answered(
      await files[operation]({ path, target: { path: target }, replace, ...expected }),
      ask(operation, { target, allowed: replace }),
      value =>
        `${header} target=${JSON.stringify(target)} source=${JSON.stringify(value.source)} ${identityText(value.target)}`,
      value => identified(value.target),
    )
  }
  const operation = operations[command]
  if (operation === undefined) throw new Error(`Files has no operation for command ${command}`)
  return operation()
}
type SearchResult = Extract<Awaited<ReturnType<Files['search']>>, { kind: 'done' }>['value']

function formatFindResult(header: string, match: string, value: SearchResult): string {
  const rows = value.hits
    .map(
      hit =>
        `${JSON.stringify(hit.path)} offset_bytes=${hit.offsetBytes ?? 'none'} object=${JSON.stringify(hit.object)}`,
    )
    .join('\n')
  const tail = value.truncated
    ? '\n[incomplete scan: facility_truncated=true; narrow path or pattern]'
    : ''
  return `${header} match=${match} ${identityText(value.root)}\nnext_offset=${value.nextOffset ?? 'end'} facility_truncated=${value.truncated}\n${rows}${tail}`
}

async function findEntries(ask: FileAsk, args: Arguments, header: string): Promise<Answer> {
  const match = args.text('match') === 'name' ? 'name' : 'content'
  return answered(
    await ask.files.search({
      path: ask.path,
      pattern: new TextEncoder().encode(args.text('pattern')),
      match,
      recursive: args.flag('recursive'),
      ...page(args),
    }),
    ask,
    value => formatFindResult(header, args.text('match'), value),
    value => ({
      hits: value.hits.map(hit => ({ path: hit.path, offset_bytes: hit.offsetBytes ?? null })),
      next_offset: value.nextOffset ?? null,
      truncated: value.truncated,
    }),
  )
}

function parentOf(path: string): string | undefined {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const parent = path.slice(0, cut)
  return cut <= 0 || parent.endsWith(':') ? undefined : parent
}
async function fileInfo(ask: FileAsk, pathHeader: string, maximum: number): Promise<Answer> {
  const { files, path } = ask
  const result = await files.stat({ path })
  if (result.kind !== 'done') return { failure: await fileFailure(result, ask) }
  const value = result.value
  const data = {
    type: value.type,
    size_bytes: value.sizeBytes,
    modified_ms: value.modifiedMs,
    version: value.version,
  }
  const header = `${pathHeader} ${identityText(value)}\ntype=${value.type} size_bytes=${value.sizeBytes} modified_ms=${value.modifiedMs}`
  if (value.type !== 'file') return { text: `done\n${header}\nbinary=not-sampled`, data }
  const sample = await files.read({ path, offsetBytes: 0, limitBytes: Math.min(4096, maximum) })
  const sampled =
    sample.kind === 'done'
      ? confirmation(sample, observed => sampleText(observed, value))
      : 'binary=not-sampled the content could not be read'
  return { text: `done stat\n${header}\n${sampled}`, data }
}
type Page = Extract<Awaited<ReturnType<Files['read']>>, { kind: 'done' }>['value']
function sampleText(observed: Page, value: FileIdentity): string {
  if (observed.version !== value.version || observed.object.token !== value.object.token)
    return 'binary=unknown sample-version-conflict'
  const binary = observed.bytes.includes(0) || charactersOf(observed) === null
  return `binary_sample=${binary ? 'binary-observed' : 'no-binary-observed'} sample_bytes=${observed.bytes.byteLength} sample_eof=${observed.eof} (bounded observation, not a whole-file guarantee)`
}
