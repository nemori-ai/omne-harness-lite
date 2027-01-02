import type { Counted, LayoutFaults, OfficeKind, ReadLimits } from '@omne-harness/office-files'
import type { TimeSource } from '@omne-harness/time-source'
import {
  createLayout,
  type LayoutKind,
  type LayoutLimits,
  type Part,
  type Picture,
  type Unlaid,
} from './layout.ts'
import type { Act, Acts } from './reading-thread.ts'
import { createReadingThreads, type ThreadLimits } from './threads.ts'

export type OfficeLayoutLimits = LayoutLimits &
  ReadLimits &
  Pick<ThreadLimits, 'heapMegabytes' | 'idleMs'>
/** `fonts`: those the file asks for and this computer has not. */
export type Recounted = Counted & Readonly<{ fonts: readonly string[] }>
export type Seen = LayoutFaults &
  Readonly<{ pictures: readonly Picture[]; pages: number; fonts: readonly string[] }>
export type OfficeLayout = Readonly<{
  /** The workbook with the values of its formulas counted anew, and why some were not. */
  recounted(
    input: Readonly<{ bytes: Uint8Array; base?: Uint8Array }>,
    signal: AbortSignal,
  ): Promise<Recounted | Unlaid>
  /** How a file looks, and what of it is wrong as far as that can be measured. */
  seen(
    input: Readonly<{ bytes: Uint8Array; part: Part }>,
    signal: AbortSignal,
  ): Promise<Seen | Unlaid>
  /** What is wrong in the file itself, which takes no layout. */
  checked(bytes: Uint8Array, signal: AbortSignal): Promise<Readonly<{ said: string }> | Unlaid>
  close(): Promise<void>
}>

const NAMED: Readonly<Record<OfficeKind, LayoutKind>> = {
  word: 'docx',
  excel: 'xlsx',
  powerpoint: 'pptx',
}
const WHY = {
  encrypted: { none: 'unreadable', said: 'it is locked with a password' },
  damaged: { none: 'unreadable', said: 'it is no whole office file' },
  'too-large': { none: 'too-large', said: 'it holds more than is taken' },
  stopped: { none: 'stopped', said: 'the call was stopped' },
  failed: { none: 'failed', said: 'the sums over the file broke or took too long' },
} as const satisfies Readonly<Record<string, Unlaid>>

/** The layout program between the sums over the file that come before and after it. */
export function createOfficeLayout(limits: OfficeLayoutLimits, time: TimeSource): OfficeLayout {
  const { entries, expandedBytes, saidCharacters } = limits
  const layout = createLayout(limits, time)
  const threads = createReadingThreads(limits, time)
  async function summed<A extends Act>(
    act: A,
    given: Parameters<Acts[A]>[0],
    signal: AbortSignal,
  ): Promise<Exclude<ReturnType<Acts[A]>, string> | Unlaid> {
    const sums = { entries, expandedBytes, saidCharacters }
    const answer = await threads.ask(act, given, sums, signal)
    if (typeof answer === 'string') return WHY[answer]
    const done = answer.done as Exclude<ReturnType<Acts[A]>, string> | keyof typeof WHY
    return typeof done === 'string' ? WHY[done] : done
  }

  return {
    async recounted({ bytes, base }, signal) {
      const copy = await summed('withoutMacros', bytes, signal)
      if ('none' in copy) return copy
      if (copy.kind !== 'excel')
        return { none: 'unreadable', said: 'only an Excel workbook has formulas to count' }
      const counted = await layout.recalculated(copy.bytes, signal)
      if ('none' in counted) return counted
      const input = { bytes, counted: counted.bytes, ...(base !== undefined && { base }) }
      const made = await summed('withCounted', input, signal)
      return 'none' in made ? made : { ...made, fonts: counted.fonts }
    },
    async seen({ bytes, part }, signal) {
      const copy = await summed('withoutMacros', bytes, signal)
      if ('none' in copy) return copy
      const drawn = await layout.drawn(copy.bytes, NAMED[copy.kind], part, signal)
      if ('none' in drawn) return drawn
      const { laid, ...pictured } = drawn
      const faults = await summed('faults', { bytes, pages: laid }, signal)
      return 'none' in faults ? faults : { ...pictured, ...faults }
    },
    checked: (bytes, signal) => summed('check', bytes, signal),
    async close() {
      await Promise.all([layout.close(), threads.close()])
    },
  }
}
