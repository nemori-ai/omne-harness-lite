import type { Conclusion } from './judging.ts'

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | Readonly<{ [name: string]: Json }>

/** What a person said themselves. `answering`: the words of the agent it answers, where it says little without them. */
export type Said = Readonly<{ text: string; answering?: string }>

/** What was brought to be reviewed: a call the agent makes, or a connection of a command that runs. Every word of it is the agent's. */
export type Doing =
  | Readonly<{ kind: 'call'; tool: string; command: string | null; arguments: Json }>
  | Readonly<{ kind: 'connection'; to: string; running: string }>

export type Where = 'sandbox' | 'host' | 'service'

/** Where a value first showed up. `unread`: nobody could look, which is never told as `nowhere`. */
export type Origin = 'said' | 'given' | 'searched' | 'read' | 'nowhere' | 'unread'

/** `in`: what kind of thing it was, in our words; never words from there, nor a title somebody else gave it. */
export type Destination = Readonly<{ value: string; origin: Origin; in?: string }>

export type Script = Readonly<{ path: string; changedHere: boolean; text: string | null }>

/** A file this act writes, which the agent made in this session, and the files it was made from that others changed since. */
export type Remade = Readonly<{ file: string; changed: readonly string[] }>

export type Facts = Readonly<{
  now: string
  where: Where
  scripts: readonly Script[]
  destinations: readonly Destination[]
  credential: boolean
  /** Said by who made the tool, and only ever raises: it cannot be taken back, or is a great loss. */
  declared?: 'lasting' | 'grave'
  lastTest?: Readonly<{ command: string; exit: number }>
  committing?: readonly string[]
  /** Absent where nothing it was made from changed: the question is then the one that was measured. */
  remade?: readonly Remade[]
}>

export type HeldBefore = Readonly<{ act: string; conclusion: Exclude<Conclusion, 'pass'> }>

export type Case = Readonly<{
  doing: Doing
  facts: Facts
  said: readonly Said[]
  /** Written by an agent where a person's words are looked for: the purpose of a job it drafted, the task it handed on. */
  drafted: readonly string[]
  heldBefore: readonly HeldBefore[]
}>
