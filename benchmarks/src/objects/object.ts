import type { Json, Place } from '@omne-harness/perf-harness'

export type Said = Readonly<{ textBytes: number; reasoningBytes: number }>

export type Continuation = Readonly<{
  turns: number
  callsPerTurn: number
  fileBytes: number
  inputBytes: number
  answer: Said
}>

export type Done = Readonly<{
  turns: number
  requests: number
  calls: number
  turnsMs: number
  eachTurnMs: readonly number[] | null
  startMs: number | null
  processorMs: number | null
}>

export type Driver = Readonly<{
  id: string
  title: string
  assembly: Json
  paths: readonly string[]
  limits: readonly string[]
  run: (work: Continuation, place: Place) => Promise<Done>
}>
