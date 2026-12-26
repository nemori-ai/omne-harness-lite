import type { Modifier } from './acting.ts'

/** What a person does in the picture of a window they have. A place and a way turned are in ten thousandths, of the sides of
 *  the window and of its width, and may lie past them, where something of the application is open over the window; a key is called as in the steps of an agent. */
export type PersonInput =
  | (Readonly<{ act: 'move' }> & Pointed)
  | (Readonly<{ act: 'down' | 'up'; button: 'left' | 'right'; clicks: number }> & Pointed)
  | (Readonly<{ act: 'wheel'; dx: number; dy: number }> & Pointed)
  | Readonly<{ act: 'key'; key: string; held: readonly Modifier[] }>
  | Readonly<{ act: 'text'; text: string }>
type Pointed = Readonly<{ x: number; y: number; held: readonly Modifier[] }>
/** Sent again under the same number while nobody knows whether it arrived, and then not done twice. */
export type PersonBatch = Readonly<{
  by: string
  number: number
  inputs: readonly PersonInput[]
}>
/** `not-taken`: the window did not take it, and what of it came through nobody can say. */
export type PersonUse = 'done' | 'not-operating' | 'not-taken'
