import type { ScheduleCallContext } from './values.ts'
import type {
  ScheduleChangeSubscriptionRequest,
  ScheduleCommand,
  ScheduleCreateRequest,
  ScheduleSubscribeRequest,
} from './commands.ts'
import type { ScheduleFeatureCatalog } from './features.ts'
import type { ScheduleOperationLocator } from './operation.ts'
import type {
  ScheduleCommandResult,
  ScheduleQueryResult,
  ScheduleOperationView,
} from './results.ts'
import type { ScheduleView, ScheduleRevisionView } from './views.ts'
import type { ScheduleExecutionRow } from './history.ts'
import type {
  SchedulePage,
  ScheduleListRequest,
  ScheduleListPage,
  ScheduleGetRequest,
  ScheduleRevisionsRequest,
  ScheduleExecutionsRequest,
  ScheduleAgendaRequest,
  ScheduleAgendaView,
  SchedulePreviewRequest,
  SchedulePreviewView,
  ScheduleFeaturesRequest,
} from './queries.ts'
export interface ScheduleCommands {
  create(
    ctx: ScheduleCallContext,
    input: ScheduleCreateRequest,
  ): Promise<ScheduleCommandResult<ScheduleView>>
  execute(
    ctx: ScheduleCallContext,
    input: ScheduleCommand,
  ): Promise<ScheduleCommandResult<ScheduleView>>
  queryOperation(
    ctx: ScheduleCallContext,
    input: ScheduleOperationLocator,
  ): Promise<ScheduleQueryResult<ScheduleOperationView>>
  /** Subscribes the caller's owner to a system feature: one schedule, the subscription in the same commit. */
  subscribe(
    ctx: ScheduleCallContext,
    input: ScheduleSubscribeRequest,
  ): Promise<ScheduleCommandResult<ScheduleView>>
  /** New parameters for a subscription: its schedule is replaced, the offset kept. */
  changeSubscription(
    ctx: ScheduleCallContext,
    input: ScheduleChangeSubscriptionRequest,
  ): Promise<ScheduleCommandResult<ScheduleView>>
}
export interface ScheduleQueries {
  list(
    ctx: ScheduleCallContext,
    input: ScheduleListRequest,
  ): Promise<ScheduleQueryResult<ScheduleListPage>>
  get(
    ctx: ScheduleCallContext,
    input: ScheduleGetRequest,
  ): Promise<ScheduleQueryResult<ScheduleView>>
  revisions(
    ctx: ScheduleCallContext,
    input: ScheduleRevisionsRequest,
  ): Promise<ScheduleQueryResult<SchedulePage<ScheduleRevisionView>>>
  executions(
    ctx: ScheduleCallContext,
    input: ScheduleExecutionsRequest,
  ): Promise<ScheduleQueryResult<SchedulePage<ScheduleExecutionRow>>>
  agenda(
    ctx: ScheduleCallContext,
    input: ScheduleAgendaRequest,
  ): Promise<ScheduleQueryResult<ScheduleAgendaView>>
  preview(
    ctx: ScheduleCallContext,
    input: SchedulePreviewRequest,
  ): Promise<ScheduleQueryResult<SchedulePreviewView>>
  /** The system features on the point now; an error, not an empty catalog, when the point cannot be read. */
  features(
    ctx: ScheduleCallContext,
    input: ScheduleFeaturesRequest,
  ): Promise<ScheduleQueryResult<ScheduleFeatureCatalog>>
}
