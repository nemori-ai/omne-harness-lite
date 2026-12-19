import { forkRowOf, type ForkRow } from '@omne-harness/session-contract'
import { canonicalText } from '../codec.ts'

/** What a row of the model view is, without its content: the readers of a fork point need no more. */
export type ViewShape = ForkRow & Readonly<{ id: string | null; call: string | null }>

export const MODEL_VIEW_SHAPE_MIGRATION = { owner: 'session', id: '019-model-view-shape' } as const

export function viewShapeOf(message: unknown): ViewShape {
  const { id, replay } = (message ?? {}) as { id?: unknown; replay?: { call?: unknown } }
  return {
    ...forkRowOf(message),
    id: typeof id === 'string' ? id : null,
    call: typeof replay?.call === 'string' ? replay.call : null,
  }
}

export const viewShapeText = (message: unknown): string => canonicalText(viewShapeOf(message))

export const readViewShape = (stored: string): ViewShape => JSON.parse(stored) as ViewShape
