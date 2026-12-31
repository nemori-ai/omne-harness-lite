import { parentPort } from 'node:worker_threads'
import { readingText, readOffice, written, type ReadLimits } from '@omne-harness/office-files'

export type ReadJob = Readonly<{
  bytes: Uint8Array
  limits: ReadLimits
  /** `page`: for a reader, no longer than `characters`. `lines`: every line and nothing else, to be looked through. */
  as: Readonly<{ kind: 'page'; characters: number }> | Readonly<{ kind: 'lines' }>
}>
export type ReadAnswer =
  | Readonly<{ text: string }>
  | Readonly<{ none: 'encrypted' | 'damaged' | 'too-large' | 'no-text' }>

function answered({ bytes, limits, as }: ReadJob): ReadAnswer {
  const reading = readOffice(bytes, limits)
  if (typeof reading === 'string') return { none: reading }
  if (reading.sections.length === 0) return { none: 'no-text' }
  if (as.kind === 'page') return { text: readingText(reading, as.characters) }
  return { text: reading.sections.flatMap(({ lines }) => lines.map(written)).join('\n') }
}

parentPort?.on('message', (job: ReadJob) => parentPort?.postMessage(answered(job)))
