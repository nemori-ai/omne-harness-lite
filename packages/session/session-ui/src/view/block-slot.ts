import { createContext, type ReactNode } from 'react'
import type { CallSaid } from '../model/call-controls.ts'
import type { BlockSource, Part } from '../model/conversation.ts'

/** Draws a block of a message that is not words, by its kind; `fallback` is what stands there with no drawing. */
export type BlockSlot = (kind: string, source: BlockSource, fallback: ReactNode) => ReactNode

export const BlockSlotContext = createContext<BlockSlot | null>(null)

export type ToolCallPart = Extract<Part, { kind: 'tool-call' }>

/** Draws a call of a tool, by the name of the tool; `generic` is the line the transcript draws itself. */
export type ToolCallSlot = (part: ToolCallPart, generic: () => ReactNode) => ReactNode

export const ToolCallSlotContext = createContext<ToolCallSlot | null>(null)

/** Draws the line under the reply of a run: its model and reasoning effort, when they are known. */
export type ReplySlot = (run: string) => ReactNode

export const ReplySlotContext = createContext<ReplySlot | null>(null)

/** What a person can do to a call the run waits on: send it to the background, or stop it; each answers what to say under the call, or null. */
export type CallControlSlot = Readonly<{
  background: (call: string) => Promise<CallSaid>
  stop: (call: string) => Promise<CallSaid>
}>

export const CallControlContext = createContext<CallControlSlot | null>(null)

/** Whether a call of the open session waits for a person's decision: a working call then says no word of its own. */
export const CallsWaitContext = createContext(false)
