import type { RoutedInput, WorkPort } from '@omne-harness/session-contract'
import type { At, PageBack, PageOf, Read } from '@omne-harness/session-reading'

export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** What a long run asks of Session. A history is read as the session itself; what the system tells a line goes out as the system principal of long runs. */
export type LineReads = Readonly<{
  work: Pick<WorkPort, 'standing' | 'send'>
  /** The latest entry of the history, or null when it has none yet. */
  head(at: At): Promise<Read<string | null>>
  /** Words of the person and reminders of the system after an entry. */
  saidAfter: PageOf
  /** The same, with the calls that were made. */
  doneAfter: PageOf
  doneBack: PageBack
  /** One entry as plain data; null when it is not there or cannot be read. */
  entry(at: At & Readonly<{ entry: string }>): Promise<unknown>
}>
/** The files a reminder tells were changed by others; null: it tells of none. */
export type ChangedIn = (reminder: string) => readonly string[] | null
