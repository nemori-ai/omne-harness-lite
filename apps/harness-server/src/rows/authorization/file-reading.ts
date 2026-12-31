import { Service, type Context } from '@deepseek-ai/cordis'
import type { ActionStands, Asked, SessionActionStanding } from './action-standing.ts'

/** Which file it is makes no difference: `read` stands under one gate, whatever its arguments. */
const READ = { tool: 'Files', command: 'read', params: { path: '.' } } as const

/** `asks-first` where a person is asked at each read. */
export type ReadingNow = boolean | 'asks-first' | 'unavailable'

const READING: Readonly<Record<ActionStands, ReadingNow>> = {
  allowed: true,
  denied: false,
  asks: 'asks-first',
  reviews: 'asks-first',
  unavailable: 'unavailable',
}

/** Whether the file tool of a session would read for it now, by the same judgement a call of it gets. */
export const fileReadingOf =
  (standing: SessionActionStanding['of']): SessionFileReading['mayRead'] =>
  async asked =>
    READING[(await standing(asked, READ)).stands]

export const sessionFileReadingKey = 'sessionFileReading'

/**
 * Whether a session may read files now, for whoever would tell it of one.
 * @owner apps/harness-server/src/rows/authorization
 */
export class SessionFileReading extends Service {
  readonly mayRead: (asked: Asked) => Promise<ReadingNow>

  constructor(ctx: Context, mayRead: SessionFileReading['mayRead']) {
    super(ctx, sessionFileReadingKey)
    this.mayRead = mayRead
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionFileReading: SessionFileReading
  }
}
