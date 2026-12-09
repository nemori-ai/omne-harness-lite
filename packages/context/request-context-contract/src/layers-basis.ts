import type { SystemPromptResult } from './prompt.js'
import type { Adoption, EpochId } from './refs.js'
import type { ToolDeclarationSet } from './values.js'

/** The system prompt and the tool declarations of one request, with what they were computed from. */
export type FixedLayers = Readonly<{
  definition: string
  /** The resident tools the declarations hold, as each was bound. */
  bindings: readonly Adoption[]
  prompt: Extract<SystemPromptResult, { kind: 'rendered' }>
  declarations: ToolDeclarationSet
}>

export type LayersRead =
  | Readonly<{ kind: 'read'; layers: FixedLayers }>
  | Readonly<{ kind: 'unreadable'; diagnostic: string }>

export type LayersWhy = 'first' | 'other-recipient' | 'compaction' | 'altered' | 'unreadable'

/** Where the two layers of a request come from: the call it continues, or the facts of now. */
export type LayersBasis =
  | Readonly<{ kind: 'carried'; layers: FixedLayers }>
  | Readonly<{ kind: 'computed'; why: LayersWhy }>

export type LayersQuestion = Readonly<{
  /** The call the request continues; `inherited`: adopted in the session this one was forked from. */
  continued: Readonly<{
    recipient: string
    epoch: EpochId
    inherited: boolean
    layers: LayersRead
  }> | null
  compacted: boolean
  rewritten: boolean
  epoch: EpochId
  recipient: string
  definition: string
  bindings: readonly Adoption[]
}>

/** Decides it by the facts of now only. The layers of the call a request continues are not carried yet. */
export function layersBasisOf(question: LayersQuestion): LayersBasis {
  const { continued } = question
  if (continued === null) return { kind: 'computed', why: 'first' }
  if (continued.recipient !== question.recipient)
    return { kind: 'computed', why: 'other-recipient' }
  if (question.compacted || (!continued.inherited && continued.epoch !== question.epoch))
    return { kind: 'computed', why: 'compaction' }
  if (continued.layers.kind === 'unreadable') return { kind: 'computed', why: 'unreadable' }
  return { kind: 'computed', why: 'altered' }
}
