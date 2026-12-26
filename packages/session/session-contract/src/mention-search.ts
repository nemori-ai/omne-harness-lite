import type { SessionAccess } from './identity.ts'
import type { Mention } from './mentions.ts'

export type MentionName = Readonly<Pick<Mention, 'source' | 'identity'>>
export type AtHand = 'open' | 'changed' | 'pointed'
export type WorkspaceNamed = Readonly<{ workspace: string; instance: string }>

export type MentionThing = Readonly<{
  identity: string
  version: string | null
  shown: string
  name: string
  kind: string
  icon: string
  directory: string
  workspace: string | null
  match: 'name-start' | 'name' | 'path' | null
  why: AtHand | null
  opens: boolean
  isIgnored: boolean
  isLink: boolean
  atMs?: number
}>

export type UnattachedThing = Readonly<{
  thing: MentionThing
  attach: WorkspaceNamed
  holds: string | null
}>

/** What is found where the session can reach. On from a `time` stop, things given before may come again. */
export type ThingsFound = Readonly<{
  kind: 'found'
  things: readonly MentionThing[]
  unattached: readonly UnattachedThing[]
  missing: readonly Readonly<{ name: string; reason: string }>[]
  end:
    | Readonly<{ kind: 'all' }>
    | Readonly<{ kind: 'more'; after: string; stopped: 'page' | 'time' }>
}>

export type MentionsAsked = Readonly<{
  opening: string
  words: string
  within: MentionName | null
  from: readonly Readonly<{ source: string; after: string | null }>[] | null
  recent: readonly (MentionName & Readonly<{ why: AtHand }>)[]
  used: readonly WorkspaceNamed[]
}>

export type SourceAnswer = Readonly<{
  source: string
  title: string
  icon: string
  answer: ThingsFound | Readonly<{ kind: 'unavailable'; why: 'late' | 'failed' | 'conflict' }>
}>

export type MentionPlace = Readonly<{ path: string }> | MentionName

export type MentionSearch<P> = Readonly<{
  find(
    access: SessionAccess<P>,
    asked: MentionsAsked,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ kind: 'found'; sources: readonly SourceAnswer[] }>
    | Readonly<{ kind: 'unavailable' }>
  >
  /** Null: it is in no place of the session, it is not there, or it may not be seen. */
  locate(
    access: SessionAccess<P>,
    at: MentionPlace,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ kind: 'located'; found: Readonly<{ source: string; thing: MentionThing }> | null }>
    | Readonly<{ kind: 'unavailable' }>
  >
}>
