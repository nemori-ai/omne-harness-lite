import type { Context } from '@deepseek-ai/cordis'
import type { ModelStreamObservation, ModelStreamReferences } from '@omne-harness/model-contract'
import type { ModelObservationHost } from '@omne-harness/model/commands'
import {
  ModelStreamObservationService,
  ModelStreamReferencesService,
} from '@omne-harness/model-cordis-contract/cordis'

/** The two stream faces this host publishes. */
export type ModelStreamFaces = Readonly<{
  references: ModelStreamReferences<unknown>
  observation: ModelStreamObservation<unknown>
}>

/** What an assembly puts before the stream faces of this host; a face it leaves out is the host's own. */
export type ModelStreamsBetween = (
  local: ModelStreamFaces,
  ctx: Context,
) => Partial<ModelStreamFaces>

export function createModelStreamLocalPlugin(
  input: Readonly<{ source: ModelObservationHost<unknown>; streams?: ModelStreamsBetween }>,
): (ctx: Context) => void {
  const { source } = input
  return ctx => {
    const local: ModelStreamFaces = {
      references: { current: access => source.references.current(access) },
      observation: { observe: access => source.observation.observe(access) },
    }
    const between = input.streams?.(local, ctx) ?? {}
    const references = between.references ?? local.references
    const observation = between.observation ?? local.observation
    class References extends ModelStreamReferencesService<unknown> {
      readonly current: ModelStreamReferencesService<unknown>['current'] = access =>
        references.current(access)
    }
    class Observation extends ModelStreamObservationService<unknown> {
      readonly observe: ModelStreamObservationService<unknown>['observe'] = access =>
        observation.observe(access)
    }
    new References(ctx)
    new Observation(ctx)
  }
}
