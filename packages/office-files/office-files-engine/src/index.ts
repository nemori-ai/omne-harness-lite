import type {
  ConverterEngine,
  EngineDeclaration,
  EngineOutput,
  EngineParameters,
} from '@omne-harness/media-contract'
import type { Compared, CompareInput, ReadLimits } from '@omne-harness/office-files'
import type { TimeSource } from '@omne-harness/time-source'
import type { ReadAnswer, ReadInput } from './reading-thread.ts'
import { createReadingThreads, type Done, type ThreadLimits } from './threads.ts'

export { createOfficeLayout } from './office-layout.ts'
export type { OfficeLayout, OfficeLayoutLimits, Seen, Recounted } from './office-layout.ts'
export type { Part, Picture, Unlaid } from './layout.ts'

export type OfficeTextLimits = ReadLimits &
  ThreadLimits &
  Readonly<{
    fileBytes: number
    /** Files read at a time. */
    concurrency: number
  }>

export const OFFICE_TEXT_ENGINE = 'office.read-text'

const OPEN = 'application/vnd.openxmlformats-officedocument'
const declarationOf = ({ fileBytes, concurrency }: OfficeTextLimits): EngineDeclaration => ({
  name: OFFICE_TEXT_ENGINE,
  revision: '1',
  accepts: [
    `${OPEN}.wordprocessingml.document`,
    `${OPEN}.spreadsheetml.sheet`,
    `${OPEN}.presentationml.presentation`,
    'application/vnd.ms-word.document.macroenabled.12',
    'application/vnd.ms-excel.sheet.macroenabled.12',
    'application/vnd.ms-powerpoint.presentation.macroenabled.12',
  ],
  maxBytes: fileBytes,
  egress: { kind: 'in-process' },
  concurrency,
  parameters: {
    type: 'object',
    properties: { characters: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
  },
})

/** How much of a file a converter lets through. Without it, all. */
function charactersOf({ characters }: EngineParameters): number {
  if (characters === undefined) return Infinity
  if (Number.isSafeInteger(characters) && (characters as number) > 0) return characters as number
  throw new TypeError(`${OFFICE_TEXT_ENGINE}: characters is a positive whole number`)
}

function outputOf(answer: Done<ReadAnswer>): EngineOutput {
  if (answer === 'too-large') return { kind: 'inconvertible', reason: answer }
  if (typeof answer === 'string')
    return { kind: 'failed', reason: answer === 'stopped' ? 'unavailable' : 'error' }
  const { done: read } = answer
  return 'text' in read
    ? { kind: 'converted', text: read.text, derived: [] }
    : { kind: 'inconvertible', reason: read.none }
}

async function wholeOf(parts: AsyncIterable<Uint8Array>, size: number): Promise<Uint8Array> {
  const whole = new Uint8Array(size)
  let at = 0
  for await (const part of parts) {
    whole.set(part, at)
    at += part.byteLength
  }
  return whole
}

/** What a Word, Excel or PowerPoint file says, each line with its place, and what of it is not told. */
export function createOfficeTextEngine(
  limits: OfficeTextLimits,
  time: Pick<TimeSource, 'after'>,
): Readonly<{ engine: ConverterEngine; threads(): number; close(): Promise<void> }> {
  const threads = createReadingThreads(limits, time)
  const { entries, expandedBytes, saidCharacters } = limits
  const read = async (bytes: Uint8Array, as: ReadInput['as'], signal: AbortSignal) =>
    outputOf(
      await threads.ask('read', { bytes, as }, { entries, expandedBytes, saidCharacters }, signal),
    )
  return {
    engine: {
      declaration: declarationOf(limits),
      async convert({ media, parameters, signal }) {
        const characters = charactersOf(parameters)
        const bytes = await wholeOf(media.open(), media.bytes)
        return read(bytes, { kind: 'page', characters }, signal)
      },
      convertInPlace: ({ media, signal }) => read(media.bytes, { kind: 'lines' }, signal),
    },
    threads: threads.threads,
    close: threads.close,
  }
}

/** Tells what became of a file against the one it was made from, off the event loop. */
export function createOfficeComparer(
  limits: ReadLimits & ThreadLimits,
  time: Pick<TimeSource, 'after'>,
): Readonly<{
  compare(input: CompareInput, signal: AbortSignal): Promise<Compared | 'failed'>
  threads(): number
  close(): Promise<void>
}> {
  const { entries, expandedBytes, saidCharacters } = limits
  const threads = createReadingThreads(limits, time)
  return {
    async compare(input, signal) {
      const answer = await threads.ask(
        'compare',
        input,
        { entries, expandedBytes, saidCharacters },
        signal,
      )
      if (answer === 'too-large') return { kind: 'not-compared', why: answer }
      return typeof answer === 'string' ? 'failed' : answer.done
    },
    threads: threads.threads,
    close: threads.close,
  }
}
