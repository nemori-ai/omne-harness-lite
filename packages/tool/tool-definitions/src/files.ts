import type { FacilityResult, FileIdentity } from '@omne-harness/execution-environment-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  describedAdoption,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { createAuthor, type CommandGates } from './author.ts'
import { filesCommands } from './commands.ts'
import type { FilesAuthorEnvironment } from './environment.ts'
import { appendText } from './files-append.ts'
import { editFiles, facilityFailure } from './files-edits.ts'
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
import { explainedRefusal } from './files-refusal.ts'
import { limitField } from './pictures.ts'
import { publishFile } from './files-publish.ts'
import {
  placedFiles,
  placePath,
  RELATIVE_PATH_DIAGNOSTIC,
  workingDirectoryOf,
  type PathNotes,
  type WorkingDirectory,
} from './files-paths.ts'
import { parseConstruction, type Arguments, type Field } from './protocol.ts'
import type { Answer } from './program-side.ts'
import { confirmation, identityText, leftoverNote, writeEffectOf } from './text.ts'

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
    revision: '11',
    returns: 'Published raw value, model body and system offloading policy.',
    changes:
      'Edit and patch replace a file only while it holds what was read. They answer set_aside when another program wrote to it meanwhile and that was put aside, and leftover when a copy left by an earlier change that was stopped midway was.',
    commands: filesCommands,
  }),
  createAuthor: createFilesAuthor,
}

function expected(args: Arguments) {
  const version = args.optionalText('expected_version')
  return version === undefined ? {} : { expectedVersion: version }
}
/** Runs one command against files placed in the working directory; the note says a relative path had none. */
async function placed<T>(
  environment: FilesAuthorEnvironment,
  work: (
    files: FilesAuthorEnvironment['files'],
    directory: WorkingDirectory | undefined,
  ) => Promise<T>,
): Promise<Readonly<{ value: T; note: string }>> {
  // A directory that is not an absolute path resolves nothing: relative paths are refused as with none.
  const directory =
    environment.directory === undefined ? undefined : workingDirectoryOf(environment.directory)
  const notes: PathNotes = { relativeRefused: false }
  const value = await work(placedFiles(environment.files, directory, notes), directory)
  return { value, note: notes.relativeRefused ? `\n${RELATIVE_PATH_DIAGNOSTIC}` : '' }
}
const headerOf = (path: string, directory: WorkingDirectory | undefined): string => {
  const resolved = placePath(path, directory)
  return `path=${JSON.stringify(path)}${resolved === path ? '' : ` resolved_path=${JSON.stringify(resolved)}`}`
}
async function executeFiles(
  command: string,
  args: Arguments,
  environment: FilesAuthorEnvironment,
  maximum: number,
): Promise<Answer> {
  const { value, note } = await placed(environment, async (files, directory) => {
    const answer = await executeCommand(command, args, files, environment.media, maximum, directory)
    const said = { command, args, scope: environment.scope, directory }
    return { ...answer, text: explainedRefusal(answer.text, said) }
  })
  return { ...value, text: `${value.text}${note}` }
}
async function openFile(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  limits: OpenLimits,
  signal: AbortSignal,
) {
  const request = openRequestOf(args)
  if (typeof request === 'string') return openedResult({ line: request, blocks: [] }, '')
  const { media, reader } = environment
  if ('ref' in request)
    return openedResult(
      await openReference(
        request.ref,
        { files: environment.files, media, reader },
        request.fragment,
        signal,
      ),
      '',
    )
  const { path, fragment } = request
  const { value, note } = await placed(environment, async (files, directory) => {
    const reach = { files, media, reader }
    const done = await openPath(
      { path, header: headerOf(path, directory), reach, limits, signal },
      fragment,
    )
    if (done.line === null) return done
    const said = { command: 'open', args, scope: environment.scope, directory }
    return { ...done, line: explainedRefusal(done.line, said) }
  })
  return openedResult(value, note)
}
async function publish(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  maxBytes: number,
  command: 'publish' | 'preview' = 'publish',
) {
  const path = args.text('path')
  const { value, note } = await placed(environment, async (files, directory) => {
    const result = await publishFile(
      path,
      headerOf(path, directory),
      { files, media: environment.media },
      maxBytes,
      command,
    )
    if (!('refused' in result)) return result
    const said = { command, args, scope: environment.scope, directory }
    return { refused: explainedRefusal(result.refused, said) }
  })
  // A delivery that did not happen is a failed call, not a result that reads as one.
  if ('refused' in value) throw new Error(`${value.refused}${note}`)
  return {
    ...value,
    content: value.content.map(block =>
      block.kind === 'text' ? { ...block, text: `${block.text}${note}` } : block,
    ),
  }
}
/** The answer of one facility request: the confirmation as text and, when it was done, a value. */
function answered<T>(
  result: FacilityResult<T>,
  render: (value: T) => string,
  data: (value: T) => unknown,
  readOnly = false,
): Answer {
  const text = confirmation(result, render)
  return result.kind === 'done'
    ? { text, data: data(result.value) }
    : { text, failure: facilityFailure(result, text, readOnly) }
}
type Files = FilesAuthorEnvironment['files']
const writeModeOf = (args: Arguments) => (args.text('mode') === 'create' ? 'create' : 'replace')
async function readPage(
  files: Files,
  args: Arguments,
  header: string,
  maximum: number,
): Promise<Answer> {
  const offset = args.number('offset_bytes', 0)
  const result = await files.read({
    path: args.text('path'),
    offsetBytes: offset,
    limitBytes: Math.min(args.number('limit_bytes', maximum), READ_PAGE_MAX_BYTES),
  })
  if (result.kind !== 'done') {
    const text = confirmation(result, () => '')
    return { text, failure: facilityFailure(result, text, true) }
  }
  const page = result.value
  try {
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(page.bytes)
    return answered(
      result,
      value =>
        `${header} ${identityText(value)}\noffset_bytes=${offset} next_offset_bytes=${value.nextOffsetBytes} eof=${value.eof}\n${content}${value.eof ? '' : `\n[incomplete: eof=false; pass offset_bytes=${value.nextOffsetBytes} to continue]`}`,
      value => ({
        text: content,
        offset_bytes: offset,
        next_offset_bytes: value.nextOffsetBytes,
        eof: value.eof,
        version: value.version,
      }),
      true,
    )
  } catch {
    const text = `rejected reason=unsupported ${header} invalid UTF-8 page; use UTF-8 byte boundaries`
    return { text, failure: { kind: 'failed', effect: 'none', message: text } }
  }
}
async function executeCommand(
  command: string,
  args: Arguments,
  files: Files,
  media: FilesAuthorEnvironment['media'],
  maximum: number,
  directory: WorkingDirectory | undefined,
): Promise<Answer> {
  const path = args.text('path')
  const header = headerOf(path, directory)
  const identified = (value: FileIdentity) => ({ version: value.version })
  const parents = async (): Promise<Answer | undefined> => {
    const parent = args.flag('parents') ? parentOf(path) : undefined
    if (parent === undefined) return undefined
    const made = await files.mkdir({ path: parent, parents: true })
    if (made.kind === 'done' || (made.kind === 'rejected' && made.reason === 'conflict'))
      return undefined
    const text = confirmation(made, () => '')
    return { text, failure: facilityFailure(made, text) }
  }
  const operations: Record<string, () => Promise<Answer>> = {
    read: async () => readPage(files, args, header, maximum),
    save: async () => {
      const original = await media.read({ ref: args.reference('ref') })
      if ('failure' in original) {
        const text = `rejected ${header} reason=${original.failure.reason}`
        return { text, failure: { kind: 'failed', effect: 'none', message: text } }
      }
      const { mediaType, bytes } = original.ok
      const unmade = await parents()
      if (unmade !== undefined) return unmade
      return answered(
        await files.write({ path, bytes, mode: writeModeOf(args) }),
        value =>
          `${header} media_type=${mediaType} bytes=${bytes.byteLength} ${identityText(value)} write_effect=${writeEffectOf(value)}${leftoverNote(value.leftover)}`,
        value => ({
          version: value.version,
          effect: writeEffectOf(value),
          media_type: mediaType,
          bytes: bytes.byteLength,
        }),
      )
    },
    write: async () => {
      if (args.text('mode') === 'append')
        return appendText(files, {
          path,
          header,
          text: args.text('text'),
          expectedVersion: args.optionalText('expected_version'),
          pageBytes: READ_PAGE_MAX_BYTES,
          parents,
        })
      const unmade = await parents()
      if (unmade !== undefined) return unmade
      return answered(
        await files.write({
          path,
          bytes: new TextEncoder().encode(args.text('text')),
          mode: writeModeOf(args),
          ...expected(args),
        }),
        value =>
          `${header} ${identityText(value)} write_effect=${writeEffectOf(value)}${leftoverNote(value.leftover)}`,
        value => ({ version: value.version, effect: writeEffectOf(value) }),
      )
    },
    edit: () =>
      editFiles(
        files,
        [{ path, old_text: args.text('old_text'), new_text: args.text('new_text') }],
        false,
      ),
    patch: () =>
      editFiles(
        files,
        args.edits().map(edit => ({ ...edit, path: placePath(edit.path, directory) })),
        true,
      ),
    list: () => listEntries(files, args, header),
    find: () => findEntries(files, args, header),
    info: () => fileInfo(files, path, header, maximum),
    mkdir: async () =>
      answered(
        await files.mkdir({ path, parents: args.flag('parents') }),
        value => `${header} ${identityText(value)}`,
        identified,
      ),
    delete: async () =>
      answered(
        await files.remove({ path, recursive: args.flag('recursive'), ...expected(args) }),
        value =>
          `${header} removed=${JSON.stringify(value.removed)}${leftoverNote(value.leftover)}`,
        () => ({ removed: true }),
      ),
    move: () => transfer('move'),
    copy: () => transfer('copy'),
  }
  async function transfer(operation: 'move' | 'copy') {
    return answered(
      await files[operation]({
        path,
        target: { path: args.text('target') },
        replace: args.flag('replace'),
        ...expected(args),
      }),
      value =>
        `${header} target=${JSON.stringify(args.text('target'))} source=${JSON.stringify(value.source)} ${identityText(value.target)}`,
      value => identified(value.target),
    )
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
  files: Files,
  path: string,
  pathHeader: string,
  maximum: number,
): Promise<Answer> {
  const result = await files.stat({ path })
  if (result.kind !== 'done') {
    const text = confirmation(result, () => '')
    return { text, failure: facilityFailure(result, text, true) }
  }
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
  const sampled = confirmation(sample, observed => {
    if (observed.version !== value.version || observed.object.token !== value.object.token)
      return 'binary=unknown sample-version-conflict'
    let binary = observed.bytes.includes(0)
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(observed.bytes, { stream: !observed.eof })
    } catch {
      binary = true
    }
    return `binary_sample=${binary ? 'binary-observed' : 'no-binary-observed'} sample_bytes=${observed.bytes.byteLength} sample_eof=${observed.eof} (bounded observation, not a whole-file guarantee)`
  })
  return { text: `done stat\n${header}\n${sampled}`, data }
}
