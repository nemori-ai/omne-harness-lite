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
import type { SeenFiles } from './seen-files.ts'
import { appendText } from './files-append.ts'
import { editFiles } from './files-edits.ts'
import { READ_PAGE_MAX_BYTES, seenBy } from './files-now.ts'
import { receiptOf, replaceWhole } from './files-replace.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import { oneProblem } from './argument-check.ts'
import { REFERENCE_SEALED, referenceFailure } from './media-failures.ts'
import {
  openedResult,
  openLimitFields,
  openLimits,
  openPath,
  openReference,
  openRequestOf,
  type OpenLimits,
} from './files-open.ts'
import { findEntries, listEntries } from './files-look.ts'
import { limitField } from './pictures.ts'
import { publishFile } from './files-publish.ts'
import { pathSaid, placedFiles, placePath, workingDirectoryOf } from './files-paths.ts'
import { parseConstruction, type Arguments, type Field } from './protocol.ts'
import type { Answer } from './program-side.ts'
import { oldNamesBrief, oldNamesData, oldNamesOf, oldNamesText } from './old-names.ts'
import { confirmation, versionText, leftoverNote, utf8Length, writeEffectOf } from './text.ts'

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
      'Paths are absolute or relative to the working directory of the session; with Shell among your tools, commands start there too. A call with no working directory takes absolute paths only. Resolution grants no access: a path outside the authorized files is still refused. open takes a path or a content reference: a static PNG, JPEG or WebP picture, a WAV or MP3 recording, a PDF document, or an MP4, M4V, MOV or WebM video. A picture, recording or PDF comes back for the model to perceive. A video is kept as it is at that moment; open without an interval answers its length, size and whether it has sound, and with start_seconds and end_seconds it answers a line of JSON with the time of each frame and of the sound, then the frames and the sound of that part. Read a long video in steps: a few frames a second over all of it, then a closer look at what matters. publish stores the current complete file as an immutable downloadable version. Use publish for deliverables, then copy the returned link into the final response. preview also requests that the current session open the published version; it does not confirm a client displayed it. save writes the original bytes of a content reference this tenant keeps, such as a generated image, video or audio, to a file so programs can work on it; publish the result to hand it back. A path in prose does not publish a file. Text is UTF-8 with original line endings. Patch preflight changes nothing. Unknown batches must be recovered by their original identity, never resubmitted. A version is an observation, not authorization. Every final text has resultMaxBytes as its byte bound. Truncation preserves head and tail when the bound can hold its marker.',
      (command, args, environment) => executeFiles(command, args, environment, maximum),
      {
        gates: FILES_GATES,
        structured: {
          preview: {
            modalities: [],
            execute: (args, environment, { signal }) =>
              publish(args, environment, { maxBytes: publishMaxBytes, signal, command: 'preview' }),
          },
          publish: {
            modalities: [],
            execute: (args, environment, { signal }) =>
              publish(args, environment, { maxBytes: publishMaxBytes, signal, command: 'publish' }),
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
    revision: '16',
    returns: 'Published raw value, model body and system offloading policy.',
    changes:
      'List and find go on after a name or a place instead of an offset, tell what they skipped and why, and find takes a glob for names, a text or an RE2 expression for lines, and gives the line of each match. Edit and patch replace a file only while it holds what was read. They answer set_aside when another program wrote to it meanwhile and that was put aside, and leftover when a copy left by an earlier change that was stopped midway was, and unguarded where the disk cannot check that at the very moment of the write. A write in mode replace, and save, replace a file only when what is in it was seen before, or was empty; edit and patch are made on top of what changed since and say so, or answer what stands there now. A change another program gets in the way of is judged and tried anew. A receipt gives the version of a file and no other number of it, nor one of the request. The receipt of a move tells where the old name is still written. Publish and preview take base, base_ref and meant; a file of a kind that is compared is handed over only when nothing else changed since its base, and the receipt says what was found.',
    commands: filesCommands,
  }),
  createAuthor: createFilesAuthor,
}

type Reach = Pick<FileAsk, 'files' | 'directory' | 'noDirectory' | 'scope'>
function reachOf(environment: FilesAuthorEnvironment): Reach {
  // A directory that is not an absolute path resolves nothing: relative paths are refused as with none.
  const directory =
    environment.directory === undefined ? undefined : workingDirectoryOf(environment.directory)
  const files = placedFiles(environment.files, directory)
  return { files, directory, noDirectory: environment.noDirectory, scope: environment.scope }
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
      environment.sealed === true
        ? { failure: REFERENCE_SEALED }
        : await openReference(request.ref, { media, reader }, request.fragment, signal),
    )
  const { path, fragment } = request
  const reach = reachOf(environment)
  const header = pathSaid('path', path, reach.directory)
  const ask = { ...reach, act: 'read', path } as const
  return openedResult(
    await openPath({ ask, header, reach: { media, reader }, limits, signal }, fragment),
  )
}
async function publish(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  by: Readonly<{ maxBytes: number; signal: AbortSignal; command: 'publish' | 'preview' }>,
) {
  const path = args.text('path')
  if (args.has('base') && args.has('base_ref'))
    throw new ToolCallError({
      kind: 'invalid',
      problems: oneProblem(
        'base and base_ref',
        'both',
        'one of the two says what the file was made from',
      ),
    })
  const reach = reachOf(environment)
  const result = await publishFile({
    ask: { ...reach, act: 'read', path },
    header: pathSaid('path', path, reach.directory),
    media: environment.media,
    comparers: environment.comparers,
    origin: {
      base: args.optionalText('base'),
      reference: args.has('base_ref') ? args.reference('base_ref') : undefined,
      meant: args.strings('meant'),
    },
    now: Date.now,
    ...by,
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
          'open shows a picture, a recording, a PDF, an Office file or a video; with Shell among your tools, convert another file there first',
      },
    }
  if (content === '' && !eof)
    return invalid('limit_bytes', String(limitBytes), 'one character needs up to 4 bytes')
  const next = eof ? result.value.nextOffsetBytes : offset + utf8Length(content)
  return answered(
    result,
    ask,
    value =>
      `${header} ${versionText(value)}\noffset_bytes=${offset} next_offset_bytes=${next} eof=${eof}\n${content}${eof ? '' : `\n[incomplete: eof=false; pass offset_bytes=${next} to continue]`}`,
    () => ({ text: content, offset_bytes: offset, next_offset_bytes: next, eof, version }),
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
  const seen = seenBy(environment, directory)
  const path = args.text('path')
  const header = pathSaid('path', path, directory)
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
    if (mode === 'replace') {
      const put = await replaceWhole(ask(mode), bytes, seen)
      if ('failure' in put) return put
      const receipt = confirmation(put.done, () => receiptOf(put, header))
      return { text: `${receipt}${put.note}`, data: { ...put.data, ...more } }
    }
    return answered(
      await files.write({ path, bytes, mode }),
      ask(mode),
      value =>
        `${header} ${versionText(value)} write_effect=${writeEffectOf(value)}${leftoverNote(value.leftover)}`,
      value => ({ version: value.version, effect: writeEffectOf(value), ...more }),
    )
  }
  const operations: Record<string, () => Promise<Answer>> = {
    read: () => readPage(ask('read'), args, header, maximum),
    save: async () => {
      if (environment.sealed === true) return { failure: REFERENCE_SEALED }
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
            seen,
            parents,
          })
        : ((await parents()) ?? written(new TextEncoder().encode(args.text('text')), header)),
    edit: () =>
      editFiles(
        reach,
        [{ path, old_text: args.text('old_text'), new_text: args.text('new_text') }],
        seen,
        false,
      ),
    patch: () =>
      editFiles(
        reach,
        args.edits().map(edit => ({ ...edit, path: placePath(edit.path, directory) })),
        seen,
        true,
      ),
    list: () => listEntries(ask('list'), args, header),
    find: () => findEntries(ask('list'), args, header),
    info: () => fileInfo(ask('read'), header, maximum, seen.look),
    mkdir: async () =>
      answered(
        await files.mkdir({ path, parents: args.flag('parents') }),
        ask('make'),
        value => `${header} ${versionText(value)}`,
        identified,
      ),
    delete: async () => {
      const recursive = args.flag('recursive')
      return answered(
        await files.remove({ path, recursive, ...expected }),
        ask('remove', { allowed: recursive }),
        value =>
          `${header} removed=${JSON.stringify(value.removed)}${leftoverNote(value.leftover)}`,
        () => ({ removed: true }),
      )
    },
    move: () => transfer('move'),
    copy: () => transfer('copy'),
  }
  async function transfer(operation: 'move' | 'copy') {
    const target = args.text('target')
    const replace = args.flag('replace')
    const isMove = operation === 'move'
    const names = isMove ? await oldNamesOf(files, { path, target, directory }) : null
    const answer = await answered(
      await files[operation]({ path, target: { path: target }, replace, ...expected }),
      ask(operation, { target, allowed: replace }),
      value =>
        `${header} ${pathSaid('target', target, directory)} ${versionText(value.target)}${oldNamesText(names)}`,
      value => ({ ...identified(value.target), ...(isMove && oldNamesData(names)) }),
    )
    const brief = oldNamesBrief(names)
    return 'failure' in answer || brief === undefined ? answer : { ...answer, brief }
  }
  const operation = operations[command]
  if (operation === undefined) throw new Error(`Files has no operation for command ${command}`)
  return operation()
}
function parentOf(path: string): string | undefined {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const parent = path.slice(0, cut)
  return cut <= 0 || parent.endsWith(':') ? undefined : parent
}
async function fileInfo(
  ask: FileAsk,
  pathHeader: string,
  maximum: number,
  look: SeenFiles['look'],
): Promise<Answer> {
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
  const header = `${pathHeader} ${versionText(value)}\ntype=${value.type} size_bytes=${value.sizeBytes} modified_ms=${value.modifiedMs}`
  if (value.type !== 'file') return { text: `done\n${header}\nbinary=not-sampled`, data }
  const sample = await look({ path, offsetBytes: 0, limitBytes: Math.min(4096, maximum) })
  const sampled =
    sample.kind === 'done'
      ? sampleText(sample.value, value)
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
