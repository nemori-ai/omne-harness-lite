import type { PortRead } from '@omne-harness/dispatch'
import type { InterruptedNodes } from '@omne-harness/dispatch-contract'
import type { HistoryEntry, HistoryPage } from '@omne-harness/session-contract'
import type { Called } from './ports.ts'

export const REPLY_KINDS = ['message.assistant', 'run.started', 'run.terminal'] as const
export const STANDING_KINDS = ['run.terminal', 'history.annotated'] as const
export const SILENT_REPLY = 'The run ended without a final reply.'
/** How many pages are read back for the end of one run before the reply counts as not readable now. */
const PAGES = 8
const PAGE_BYTES = 262_144

type Json = HistoryEntry['payload']

function member(tree: Json | undefined, key: string): Json | undefined {
  return tree?.kind === 'object' ? tree.entries.find(entry => entry.key === key)?.value : undefined
}
const textOf = (tree: Json | undefined): string | undefined =>
  tree?.kind === 'string' ? tree.value : undefined

function said(entry: HistoryEntry): string {
  const blocks = member(member(entry.payload, 'message'), 'blocks')
  const texts = blocks?.kind === 'array' ? blocks.items : []
  return texts
    .filter(block => textOf(member(block, 'kind')) === 'text')
    .map(block => textOf(member(block, 'text')) ?? '')
    .join('\n')
}

const outcomeOf = (entry: HistoryEntry): string | undefined =>
  entry.kind === 'run.terminal'
    ? textOf(member(member(entry.payload, 'terminal'), 'outcome'))
    : undefined

type Read = (cursor: string | null, pageBytes: number) => Promise<Called<HistoryPage>>

const failureOf = (entry: HistoryEntry, key: 'diagnostic' | 'node'): string | null =>
  textOf(member(member(member(entry.payload, 'end'), 'failure'), key)) ?? null

export type RunEnd = Readonly<{
  outcome: string
  reason: string | null
  node: string | null
  reply: string
}>

export function failedDetail(reason: string | null, node: string | null = null): string {
  const failed = node === null ? 'the run failed' : `the run failed at node ${node}`
  return reason === null ? failed : `${failed}: ${reason}`
}

function namesOf(standing: Json, key: 'exits' | 'stopped'): string[] {
  const counts = member(standing, key)
  const items = counts?.kind === 'array' ? counts.items : []
  const counted = items.filter(item => {
    const times = member(item, 'times')
    return times?.kind === 'number' && Number(times.lexeme) > 0
  })
  return [...new Set(counted.map(item => textOf(member(item, 'node')) ?? ''))]
}

/** The standing a run ended on, as Session keeps it: on its terminal entry, or noted on the history once a cancelled run's execution settled. */
function standingOf(entry: HistoryEntry, run: string): Json | undefined {
  const terminal = entry.kind === 'run.terminal'
  const of = terminal ? member(entry.payload, 'terminal') : entry.payload
  if (textOf(member(of, 'run')) !== run) return undefined
  return terminal
    ? member(member(entry.payload, 'end'), 'standing')
    : member(entry.payload, 'standing')
}

/** The nodes a run left by an exit and those it was stopped at, once its execution settled; null while it has not. */
export async function settledNodesOf(
  read: Read,
  run: string,
): Promise<PortRead<InterruptedNodes | null>> {
  let cursor: string | null = null
  for (let page = 0; page < PAGES; page += 1) {
    const answer: Called<HistoryPage> = await read(cursor, PAGE_BYTES).catch(
      () => 'unknown' as const,
    )
    if (answer === 'unknown' || 'failure' in answer) return { kind: 'unavailable' }
    for (const entry of answer.ok.entries) {
      const standing = standingOf(entry, run)
      if (standing !== undefined)
        return {
          kind: 'read',
          value: { done: namesOf(standing, 'exits'), stopped: namesOf(standing, 'stopped') },
        }
    }
    cursor = answer.ok.next
    if (cursor === null) break
  }
  return { kind: 'read', value: null }
}

/** How the latest run of a session ended and the text of its last assistant message, read back from the end of the history.
 * Runs of one session do not overlap: after the end of the run is seen, the next assistant message is its last. */
export async function latestEndOf(read: Read): Promise<PortRead<RunEnd>> {
  let cursor: string | null = null
  let outcome: string | undefined
  let reason: string | null = null
  let node: string | null = null
  for (let page = 0; page < PAGES; page += 1) {
    const answer: Called<HistoryPage> = await read(cursor, PAGE_BYTES).catch(
      () => 'unknown' as const,
    )
    if (answer === 'unknown' || 'failure' in answer) return { kind: 'unavailable' }
    for (const entry of answer.ok.entries) {
      if (outcome === undefined) {
        outcome = outcomeOf(entry)
        reason = failureOf(entry, 'diagnostic')
        node = failureOf(entry, 'node')
      } else if (entry.kind === 'message.assistant')
        return {
          kind: 'read',
          value: { outcome, reason, node, reply: said(entry) || SILENT_REPLY },
        }
      else if (entry.kind === 'run.started')
        return { kind: 'read', value: { outcome, reason, node, reply: SILENT_REPLY } }
    }
    cursor = answer.ok.next
    if (cursor === null) break
  }
  return { kind: 'unavailable' }
}
