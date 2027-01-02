import { parentPort } from 'node:worker_threads'
import {
  checkedText,
  checkOffice,
  compareOffice,
  layoutFaults,
  readingText,
  readOffice,
  withCounted,
  withoutMacros,
  written,
  type CompareInput,
  type CountInput,
  type LaidPage,
  type ReadLimits,
} from '@omne-harness/office-files'

export type ReadInput = Readonly<{
  bytes: Uint8Array
  /** `page`: for a reader, no longer than `characters`. `lines`: every line and nothing else, to be looked through. */
  as: Readonly<{ kind: 'page'; characters: number }> | Readonly<{ kind: 'lines' }>
}>
export type ReadAnswer =
  | Readonly<{ text: string }>
  | Readonly<{ none: 'encrypted' | 'damaged' | 'too-large' | 'no-text' }>

function read({ bytes, as }: ReadInput, limits: ReadLimits): ReadAnswer {
  const reading = readOffice(bytes, limits)
  if (typeof reading === 'string') return { none: reading }
  if (reading.isSilent) return { none: 'no-text' }
  if (as.kind === 'page') return { text: readingText(reading, as.characters) }
  return { text: reading.sections.flatMap(({ lines }) => lines.map(written)).join('\n') }
}

/** What a thread can be asked: all of it sums over a file, and none of it waits for anything. */
const ACTS = {
  read,
  check: (bytes: Uint8Array, limits: ReadLimits) => ({
    said: checkedText(checkOffice({ bytes }, limits)),
  }),
  compare: (input: CompareInput, limits: ReadLimits) => compareOffice(input, limits),
  withoutMacros: (bytes: Uint8Array, limits: ReadLimits) => withoutMacros(bytes, limits),
  withCounted: (input: CountInput, limits: ReadLimits) => withCounted(input, limits),
  faults: (
    { bytes, pages }: Readonly<{ bytes: Uint8Array; pages: readonly LaidPage[] }>,
    limits: ReadLimits,
  ) => layoutFaults(bytes, pages, limits),
}
export type Acts = typeof ACTS
export type Act = keyof Acts
export type Job = Readonly<{ act: Act; given: unknown; limits: ReadLimits }>

parentPort?.on('message', ({ act, given, limits }: Job) => {
  const done = (ACTS[act] as (given: unknown, limits: ReadLimits) => unknown)(given, limits)
  parentPort?.postMessage({ done })
})
