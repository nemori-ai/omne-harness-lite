import { type Context, Service } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  HistoryIndex,
  HistoryLogReader,
  HistorySearch,
  MeaningStanding,
  SearchCursorSeal,
} from '@omne-harness/session-search'

/** The history index: a projection of the session logs. Intake and Runs never take it. */
export abstract class SessionHistoryIndexService extends Service {
  static readonly provide = 'sessionHistoryIndex'
  constructor(ctx: Context) {
    super(ctx, SessionHistoryIndexService.provide)
  }
  abstract readonly index: HistoryIndex
}
export const sessionHistoryIndexKey = SessionHistoryIndexService.provide

/** Finds messages by what they are about. Nothing needs it: without it, the search goes by the words. */
export abstract class SessionHistoryMeaningService extends Service {
  static readonly provide = 'sessionHistoryMeaning'
  constructor(ctx: Context) {
    super(ctx, SessionHistoryMeaningService.provide)
  }
  abstract standing(tenant: TenantId): Promise<MeaningStanding>
}
export const sessionHistoryMeaningKey = SessionHistoryMeaningService.provide

/** How the history search reads the session logs; the session storage provides it. */
export abstract class SessionHistoryLogService extends Service {
  static readonly provide = 'sessionHistoryLog'
  constructor(ctx: Context) {
    super(ctx, SessionHistoryLogService.provide)
  }
  abstract readonly log: HistoryLogReader
}
export const sessionHistoryLogKey = SessionHistoryLogService.provide

/** Seals and opens the cursors of the history search with the session's cursor signing. */
export abstract class SessionSearchCursorsService extends Service {
  static readonly provide = 'sessionSearchCursors'
  constructor(ctx: Context) {
    super(ctx, SessionSearchCursorsService.provide)
  }
  abstract readonly seal: SearchCursorSeal
}
export const sessionSearchCursorsKey = SessionSearchCursorsService.provide

/** The history search of a tenant: every page asks the access check anew. */
export abstract class SessionSearchService<P = unknown>
  extends Service
  implements Pick<HistorySearch<P>, 'search'>
{
  static readonly provide = 'sessionSearch'
  constructor(ctx: Context) {
    super(ctx, SessionSearchService.provide)
  }
  abstract readonly search: HistorySearch<P>['search']
  /** One that cannot tell the languages of a history leaves this out. */
  readonly languages?: HistorySearch<P>['languages']
}
export const sessionSearchKey = SessionSearchService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionHistoryIndex: SessionHistoryIndexService
    sessionHistoryMeaning: SessionHistoryMeaningService
    sessionHistoryLog: SessionHistoryLogService
    sessionSearchCursors: SessionSearchCursorsService
    sessionSearch: SessionSearchService<unknown>
  }
}
