import type { JsonValue } from '@omne-harness/json-text'
import type { OfficeLayout, Part } from '@omne-harness/office-files-engine'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  describedAdoption,
  ToolCallError,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import {
  blocksResult,
  createAuthor,
  fileFailure,
  limitField,
  namedPath,
  parseConstruction,
  pathSaid,
  placedFiles,
  productBlock,
  storeFailure,
  textBlock,
  wholeFile,
  workingDirectoryOf,
  type Answer,
  type Arguments,
  type CommandGates,
  type Field,
  type FileAsk,
  type FilesAuthorEnvironment,
} from '@omne-harness/tool-definitions/authoring'
import { officeCommands } from './commands.ts'
import { officeLayoutOf } from './port.ts'
import { recountText, renderText, unlaidFailure } from './words.ts'

const OWNER = '@omne-harness/office-files-tools'
const PURPOSE =
  'Look at a Word, Excel or PowerPoint file as it is laid out, find what is wrong in it, and count the formulas of a workbook anew. It works on files in the authorized file scope.'
const RULES = [
  'After a file was made or changed, render it and look: what is found wrong is put right and looked at again, a few times at most.',
  'Measured are words out of their box or off the page, words on each other, words hardly to be seen, and numbers parted. Looked for in the file are errors, formulas without a value, typed numbers among formulas, links to other files and words left to fill in. What the pictures show beyond that is for you to judge.',
  'Recalc writes values into formula cells and nothing else. Run it after formulas or the numbers they take from changed, then hand the file over.',
].join('\n')

const construction: readonly Field[] = [
  limitField('resultMaxBytes', 'Required positive safe integer: the bytes of one result.'),
  limitField('fileMaxBytes', 'Required positive safe integer: the largest file taken.'),
]

const GATES: CommandGates = {
  gates: [
    { id: 'look', title: '看排版', default: 'auto' },
    { id: 'recalc', title: '重算并写回', default: 'ask' },
  ],
  of: { help: 'look', render: 'look', recalc: 'recalc' },
}

const invalid = (at: string, got: string, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at, got, takes }],
})

const PAGE = /^(\d{1,4})(?:-(\d{1,4}))?$/u
const PAGES_MOST = 100
function partOf(args: Arguments): Part {
  const pages: number[] = []
  for (const each of args.strings('pages')) {
    const [, from, to = from] = PAGE.exec(each.trim()) ?? []
    const [first, last] = [Number(from), Number(to)]
    if (from === undefined || first < 1 || last < first || last - first >= PAGES_MOST)
      throw new ToolCallError(
        invalid('pages', each, 'a page from 1 on, or the first and the last, such as "3-5"'),
      )
    for (let page = first; page <= last; page += 1) pages.push(page)
  }
  const [sheet, range] = [args.optionalText('sheet'), args.optionalText('range')]
  if (range !== undefined && sheet === undefined)
    throw new ToolCallError(invalid('range', range, 'it goes with sheet'))
  return {
    ...(pages.length > 0 && { pages: [...new Set(pages)] }),
    ...(sheet !== undefined && { sheet }),
    ...(range !== undefined && { range }),
  }
}

/** One file of the call: how it is asked for, what it is called, and its bytes in one state of it. */
function fileOf(environment: FilesAuthorEnvironment, path: string, maxBytes: number) {
  const directory =
    environment.directory === undefined ? undefined : workingDirectoryOf(environment.directory)
  const ask: FileAsk = {
    files: placedFiles(environment.files, directory),
    directory,
    noDirectory: environment.noDirectory,
    scope: environment.scope,
    act: 'read',
    path,
  }
  const name = namedPath(path, directory)
  async function taken() {
    const stat = await ask.files.stat({ path })
    if (stat.kind !== 'done') throw new ToolCallError(await fileFailure(stat, ask))
    const { version, type } = stat.value
    if (type !== 'file')
      throw new ToolCallError({
        kind: 'closed',
        why: `${name} is not a file`,
        instead: 'give the path of one file',
      })
    const bytes = await wholeFile(ask, maxBytes, version)
    if (bytes === 'too-large')
      throw new ToolCallError({
        kind: 'closed',
        why: `${name} is larger than the ${String(maxBytes)} bytes that are taken`,
        instead: null,
      })
    if (!(bytes instanceof Uint8Array)) throw new ToolCallError(bytes.failure)
    return { bytes, version }
  }
  return { ask, name, header: pathSaid('path', path, directory), taken }
}

function layoutFor(execution: ToolExecutionContext): OfficeLayout {
  const layout = officeLayoutOf(execution)
  if (layout !== undefined) return layout
  throw new ToolCallError({ kind: 'fault', what: 'the layout program is away now', effect: 'none' })
}

async function render(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  execution: ToolExecutionContext,
  maxBytes: number,
) {
  const part = partOf(args)
  const file = fileOf(environment, args.text('path'), maxBytes)
  const { bytes } = await file.taken()
  const layout = layoutFor(execution)
  const [seen, checked] = await Promise.all([
    layout.seen({ bytes, part }, execution.signal),
    layout.checked(bytes, execution.signal),
  ])
  if ('none' in seen && seen.none !== 'unavailable')
    throw new ToolCallError(unlaidFailure(seen, file.name))
  const content: ToolMessageContentBlock[] = [
    textBlock(
      'Office.render.text',
      `done Office render ${file.header}\n${renderText(seen, checked)}`,
    ),
  ]
  const { pictures = [], found = [] } = 'none' in seen ? {} : seen
  for (const [index, { bytes: picture, page, sheet, range }] of pictures.entries()) {
    const stored = await environment.media.put({
      mediaType: 'image/png',
      bytes: picture,
      declaredBytes: picture.byteLength,
    })
    if ('failure' in stored) throw new ToolCallError(storeFailure(stored.failure, 'a picture'))
    const id = `Office.render.${String(index + 1)}`
    const named =
      page === undefined ? [sheet, range].filter(Boolean).join('!') : `page ${String(page)}`
    content.push(textBlock(`${id}.name`, named), productBlock(id, stored.ok))
  }
  const count = found.length
  return {
    ...blocksResult(content),
    brief:
      'none' in seen
        ? '没看成排版，只查了文件'
        : count === 0
          ? '看过排版，没量出毛病'
          : `看过排版，量出 ${String(count)} 处毛病`,
  }
}

async function recalc(
  args: Arguments,
  environment: FilesAuthorEnvironment,
  execution: ToolExecutionContext,
  maxBytes: number,
): Promise<Answer> {
  const layout = layoutFor(execution)
  const file = fileOf(environment, args.text('path'), maxBytes)
  const basePath = args.optionalText('base')
  const { bytes, version } = await file.taken()
  const base =
    basePath === undefined
      ? undefined
      : (await fileOf(environment, basePath, maxBytes).taken()).bytes
  const input = { bytes, ...(base !== undefined && { base }) }
  const counted = await layout.recounted(input, execution.signal)
  if ('none' in counted) return { failure: unlaidFailure(counted, file.name) }
  const { written, apart, uncounted } = counted
  const { length } = written
  const brief = length === 0 ? '重算过，没有要写的' : `重算，写回 ${String(length)} 格`
  const answer = (at: string): Answer => ({
    text: `done Office recalc ${file.header} version=${JSON.stringify(at)}\n${recountText(counted, base !== undefined)}`,
    data: { version: at, written, apart, uncounted },
    brief,
  })
  if (length === 0) return answer(version)
  const ask = { ...file.ask, act: 'replace', expectedVersion: version } as const
  const put = await ask.files.write({
    path: ask.path,
    bytes: counted.bytes,
    mode: 'replace',
    expectedVersion: version,
  })
  return put.kind === 'done' ? answer(put.value.version) : { failure: await fileFailure(put, ask) }
}

export const officeToolModule: ToolImplementationModule<
  FilesAuthorEnvironment,
  ToolMessageContentBlock
> = {
  executor: describedAdoption({
    owner: OWNER,
    name: 'Office',
    revision: '1',
    changes:
      'Render shows pages and what is measured wrong in them. Recalc writes the values of formulas.',
    commands: officeCommands,
  }),
  createAuthor: createOfficeAuthor,
}

export function createOfficeAuthor(
  given: JsonValue,
): ReturnType<
  ToolImplementationModule<FilesAuthorEnvironment, ToolMessageContentBlock>['createAuthor']
> {
  const parsed = parseConstruction(given, construction)
  if ('failure' in parsed) return fail({ field: 'construction', reason: parsed.failure.reason })
  const maximum = parsed.ok.number('resultMaxBytes', 0)
  const maxBytes = parsed.ok.number('fileMaxBytes', 0)
  try {
    return succeed(
      createAuthor<FilesAuthorEnvironment>(
        'Office',
        PURPOSE,
        officeCommands,
        ['files'],
        maximum,
        RULES,
        (_command, args, environment, execution) => recalc(args, environment, execution, maxBytes),
        {
          gates: GATES,
          structured: {
            render: {
              modalities: ['image'],
              execute: (args, environment, execution) =>
                render(args, environment, execution, maxBytes),
            },
          },
        },
      ),
    )
  } catch (error) {
    return fail({
      field: 'commands',
      reason: error instanceof Error ? error.message : 'it is invalid',
    })
  }
}
