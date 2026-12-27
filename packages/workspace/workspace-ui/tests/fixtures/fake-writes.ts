import { createHash } from 'node:crypto'
import { mergeByLines } from '@omne-harness/file-view-contract/testing'

export type FakeChange = Readonly<{
  files: readonly string[]
  moved: readonly Readonly<{ from: string; to: string }>[]
  by: Readonly<{ kind: string; name?: string; who?: string }>
}>

export const versionOf = (content: string): string =>
  `sha256:${createHash('sha256').update(content).digest('hex')}`

type Name = Readonly<{ id: string; atMs: number }>
type Given =
  | Readonly<{ kind: 'whole'; bytes: Uint8Array }>
  | Readonly<{ kind: 'parts'; count: number; version: string }>
type Role = 'content' | 'base' | 'left' | 'right'
type Answer = Readonly<{ outcome: string; body?: unknown }>
type End = Readonly<{
  kind: string
  version?: string
  overwritten?: string | null
  leftover?: string | null
  path?: string
  present?: string | null
}>
type Put = Readonly<{ kind: 'put'; content: Given; over: string | null }>
type Seen =
  | Readonly<{ kind: 'file'; version: string }>
  | Readonly<{ kind: 'directory'; modifiedMs: number }>
type InTree =
  | Readonly<{ kind: 'make-directory' }>
  | Readonly<{ kind: 'move'; to: string; seen: Seen }>
  | Readonly<{ kind: 'remove'; seen: Seen }>
type ChangedInTree =
  | Readonly<{ kind: 'removed'; path: string }>
  | Readonly<{ kind: 'moved'; from: string; path: string }>

const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const wrote = (
  version: string,
  { overwritten = null, leftover = null }: Pick<End, 'overwritten' | 'leftover'> = {},
): End => ({ kind: 'written', version, overwritten, leftover })

/** The writes of one instance as its service takes them, and what can go wrong with the next one. */
export function fakeWrites(held: Map<string, unknown>) {
  const fates = new Map<string, End>()
  const parts = new Map<string, Uint8Array>()
  const aside = new Map<string, string>()
  const never = new Set<string>()
  const state = {
    saving: { kind: 'offered' } as Readonly<{ kind: string; why?: string }> | null,
    /** Answered instead of taking up the next write. */
    refuse: null as Answer | null,
    /** The next answer to a write does not come back; the write itself is made, or is not. */
    lose: null as 'answer' | 'write' | null,
    /** Another writes this at the very moment of the next write. */
    race: null as string | null,
    met: null as string | null,
    /** An earlier change stopped midway and left this: the next write comes upon it. */
    left: null as string | null,
    forgottenMs: 0,
    /** How late it is here; a name given later than that is not taken. */
    nowMs: Number.POSITIVE_INFINITY,
    /** How much later it is there by the next write. */
    passesMs: 50,
    dropParts: 0,
    directories: null as readonly string[] | null,
    /** When a directory was changed; one that is not here was at 1. */
    times: new Map<string, number>(),
    /** Hears what was moved and removed before that is answered, as the record does. */
    changedInTree: (_file: ChangedInTree): void => undefined,
  }
  const within = (path: string) =>
    [...held.keys()].filter(each => each === path || each.startsWith(`${path}/`))
  const there = (path: string): Seen | 'nothing' => {
    const content = held.get(path)
    if (typeof content === 'string') return { kind: 'file', version: versionOf(content) }
    return within(path).length === 0
      ? 'nothing'
      : { kind: 'directory', modifiedMs: state.times.get(path) ?? 1 }
  }

  function changeTree(path: string, write: InTree, id: string): Answer {
    const above = (at: string) => at.split('/').slice(0, -1).join('/')
    const presentAt = (at: string) => {
      const is = there(at)
      return typeof is === 'object' && is.kind === 'file' ? is.version : null
    }
    const met = (at: string): Answer => {
      const body = { path: at, present: presentAt(at), overwritten: null }
      fates.set(id, { kind: 'conflict', ...body })
      return { outcome: 'conflict', body }
    }
    if (
      write.kind !== 'make-directory' &&
      JSON.stringify(there(path)) !== JSON.stringify(write.seen)
    )
      return met(path)
    if (write.kind !== 'remove') {
      const goal = write.kind === 'move' ? write.to : path
      if (above(goal) !== '' && there(above(goal)) === 'nothing')
        return { outcome: 'not-found', body: { what: 'path' } }
      if (there(goal) !== 'nothing') return met(goal)
      if (write.kind === 'make-directory') held.set(path, { kind: 'directory' })
      else
        for (const each of within(path)) {
          held.set(goal + each.slice(path.length), held.get(each))
          held.delete(each)
        }
    } else for (const each of within(path)) held.delete(each)
    if (write.kind === 'move') state.changedInTree({ kind: 'moved', from: path, path: write.to })
    if (write.kind === 'remove') state.changedInTree({ kind: 'removed', path })
    const body = { version: null, overwritten: null, leftover: null }
    fates.set(id, { kind: 'written', ...body } as never)
    return { outcome: 'succeeded', body }
  }
  const missing = (id: string, of: Role, given: Given): readonly number[] =>
    given.kind === 'whole'
      ? []
      : Array.from({ length: given.count }, (_, index) => index).filter(
          index => !parts.has(`${id} ${of} ${index}`),
        )
  const read = (id: string, of: Role, given: Given): string =>
    given.kind === 'whole'
      ? textOf(given.bytes)
      : textOf(
          Buffer.concat(
            Array.from({ length: given.count }, (_, index) => parts.get(`${id} ${of} ${index}`)!),
          ),
        )
  const wanted = (id: string, all: Partial<Record<Role, Given>>): Answer | null => {
    for (const [of, given] of Object.entries(all) as [Role, Given][]) {
      const gone = missing(id, of, given)
      if (gone.length > 0)
        return { outcome: 'not-committed', body: { why: 'parts-missing', of, missing: gone } }
    }
    return null
  }

  function take(path: string, { content, over }: Put, id: string): Answer {
    const there = held.get(path)
    if (
      state.directories !== null &&
      !state.directories.includes(path.split('/').slice(0, -1).join('/'))
    )
      return { outcome: 'not-found', body: { what: 'path' } }
    const present = typeof there === 'string' ? versionOf(there) : null
    if (present !== over) {
      const body = { path, present, overwritten: state.met }
      state.met = null
      fates.set(id, { kind: 'conflict', ...body })
      return { outcome: 'conflict', body }
    }
    const put = read(id, 'content', content)
    const { race, left } = state
    state.race = null
    state.left = null
    if (race !== null) aside.set(`kept-${id}`, race)
    if (left !== null) aside.set(`left-${id}`, left)
    held.set(path, put)
    const end = wrote(versionOf(put), {
      ...(race !== null && { overwritten: `kept-${id}` }),
      ...(left !== null && { leftover: `left-${id}` }),
    })
    fates.set(id, end)
    const { kind: _, ...body } = end
    return { outcome: 'succeeded', body }
  }

  const operations = {
    'write-file'({
      operation: { id, atMs },
      path,
      write,
    }: {
      operation: Name
      path: string
      write: Put | InTree
    }) {
      const { refuse, lose } = state
      state.refuse = null
      state.lose = null
      if (refuse !== null) return refuse
      if (lose === 'write') return { outcome: 'uncertain' }
      if (never.has(id)) return { outcome: 'not-committed', body: { why: 'asked-before' } }
      if (atMs > state.nowMs) {
        const { nowMs } = state
        state.nowMs += state.passesMs
        return { outcome: 'not-committed', body: { why: 'ahead', nowMs } }
      }
      if (atMs <= state.forgottenMs)
        return { outcome: 'not-committed', body: { why: 'forgotten', afterMs: state.forgottenMs } }
      const answer =
        write.kind === 'put'
          ? (wanted(id, { content: write.content }) ?? take(path, write, id))
          : changeTree(path, write, id)
      return lose === 'answer' ? { outcome: 'uncertain' } : answer
    },
    'query-write-file'({ operation: { id, atMs } }: { operation: Name }) {
      const end = fates.get(id)
      if (end !== undefined) return { outcome: 'succeeded', body: { kind: 'ended', end } }
      const isForgotten = atMs <= state.forgottenMs
      if (!isForgotten) never.add(id)
      const body = isForgotten
        ? { kind: 'forgotten', afterMs: state.forgottenMs }
        : { kind: 'never-seen' }
      return { outcome: 'succeeded', body }
    },
    'send-file-part'(body: {
      operation: Name
      of: Role
      index: number
      version: string
      bytes: Uint8Array
    }) {
      if (state.dropParts > 0) state.dropParts -= 1
      else parts.set(`${body.operation.id} ${body.of} ${body.index}`, body.bytes)
      return { outcome: 'succeeded', body: {} }
    },
    'merge-files'(body: { operation: Name; base: Given; left: Given; right: Given }) {
      const { id } = body.operation
      const { base, left, right } = body
      const asked = wanted(id, { base, left, right })
      if (asked !== null) return asked
      const texts = {
        base: read(id, 'base', base),
        draft: read(id, 'left', left),
        now: read(id, 'right', right),
      }
      const merged = mergeByLines(texts)
      if (merged.kind === 'unmerged') return { outcome: 'unsupported', body: { reason: 'no git' } }
      const spans = ({ base, draft, now }: { base: object; draft: object; now: object }) => ({
        base,
        left: draft,
        right: now,
      })
      const by = { draft: 'left', now: 'right', both: 'both' } as const
      const changes = merged.changes.map(each => ({ ...spans(each), by: by[each.by] }))
      if (merged.kind === 'overlapping')
        return {
          outcome: 'succeeded',
          body: { kind: 'overlapping', overlaps: merged.overlaps.map(spans), changes },
        }
      const version = versionOf(String(merged.content))
      return { outcome: 'succeeded', body: { kind: 'merged', version, bytes: 0, changes } }
    },
    'read-overwritten'(body: { overwritten: string; from: number; limit: number }) {
      const kept = aside.get(body.overwritten)
      if (kept === undefined) return { outcome: 'not-found', body: { what: 'path' } }
      const bytes = new TextEncoder().encode(kept)
      return {
        outcome: 'succeeded',
        body: {
          version: versionOf(kept),
          bytes: bytes.byteLength,
          from: body.from,
          part: bytes.slice(body.from, body.from + body.limit),
        },
      }
    },
  }

  return Object.assign(state, {
    operations,
    fates,
    /** Started anew: it knows of what was written from its record alone, and of nothing asked before. */
    restart(nowMs: number, hasRecord = true) {
      state.forgottenMs = nowMs
      parts.clear()
      never.clear()
      if (!hasRecord) fates.clear()
    },
    partsHeld: () => parts.size,
    keep: (id: string, text: string) => void aside.set(id, text),
  })
}
