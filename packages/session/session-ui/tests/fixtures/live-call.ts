import type { WireEntry } from '../../src/model/content.ts'
import type { Plain } from '../../src/model/plain.ts'
import { plainEntry } from './frames.ts'

// The frame Session keeps of a live call (session-contract `LiveFrameFact`), as its history entries carry it.
export type Frame =
  | Readonly<{
      call: string
      kind: 'transcript'
      seq: number
      who: 'caller' | 'model'
      text: string
      startMs?: number
      endMs?: number
    }>
  | Readonly<{ call: string; kind: 'gap'; from: number; to: number }>
  | Readonly<{ call: string; kind: 'started'; seq: number; at?: string }>
  | Readonly<{ call: string; kind: 'delegation' | 'asleep' | 'awake' | 'command'; seq: number }>
  | Readonly<{
      call: string
      kind: 'ended'
      outcome?: 'completed' | 'interrupted' | 'failed'
      reason?: string
    }>

const TRACE = new Set(['started', 'transcript', 'command', 'asleep', 'awake'])
const PEOPLE = { toHuman: true, toModel: false }

const atOf = (frame: Frame): string =>
  frame.kind === 'gap'
    ? `gap-${frame.from}-${frame.to}`
    : frame.kind === 'ended'
      ? 'ended'
      : `seq-${frame.seq}`

function sourceOf(frame: Frame): Plain {
  const trace = TRACE.has(frame.kind)
  return {
    name: trace ? 'session.live-trace' : 'session.live-call',
    label: trace ? 'live trace' : 'live call',
    role: 'system_reminder',
    wakes: !trace,
    entry: 'trusted',
    countsTowardCapacity: false,
  }
}

/** The two entries Session writes for one frame (session-contract `reminderEntries`): the reminder, then the routing. */
export function liveEntries(first: number, frame: Frame, revision = String(first)): WireEntry[] {
  const at = atOf(frame)
  const origin = {
    owner: 'model-live-call',
    record: frame.call,
    revision: at,
    digest: `sha256:${frame.call}-${at}`,
  }
  const id = `${frame.call}-${at}`
  const reminder = plainEntry(String(first), revision, 'message.system_reminder', {
    provenance: [],
    message: {
      id: `msg_${id}`,
      role: 'system_reminder',
      blocks: [{ kind: 'text', id: `blk_${id}`, visibility: PEOPLE, text: `Live call: ${at}.` }],
    },
    source: origin,
    admission: null,
    consumption: null,
    participation: null,
  })
  const routed = plainEntry(String(first + 1), revision, 'intake.routed', {
    input: `lv_${id}`,
    destination: 'next-run',
    run: null,
    origin,
    source: sourceOf(frame),
    said: { call: frame.call, words: 'what the producer said; the interface never reads it' },
    frame: { ...frame },
  })
  return [reminder, routed]
}

/** The reminder a take folds of a call: for the model only (session-contract `foldLive`). */
export function foldedEntry(entryId: string, call: string, first: number, last: number) {
  return plainEntry(entryId, entryId, 'message.system_reminder', {
    provenance: [],
    message: {
      id: `msg_fold_${call}_${first}`,
      role: 'system_reminder',
      blocks: [
        {
          kind: 'text',
          id: `blk_fold_${call}_${first}`,
          visibility: { toHuman: false, toModel: true },
          text: `Live call ${call}, frames ${first}-${last}:\ncaller: hi`,
        },
      ],
    },
    source: {
      owner: 'model-live-call',
      record: call,
      revision: `frames-${first}-${last}`,
      digest: 'sha256:f',
    },
    admission: null,
    consumption: null,
    participation: null,
  })
}

/** How an input a person typed was routed: no frame, a source that is not a live call's. */
export function typedRouted(entryId: string, input: string): WireEntry {
  return plainEntry(entryId, entryId, 'intake.routed', {
    input,
    destination: 'next-run',
    run: null,
    origin: { owner: 'session', record: input, revision: '1', digest: 'sha256:u' },
    source: {
      name: 'session.user',
      label: 'user',
      role: 'user',
      wakes: true,
      entry: 'login',
      countsTowardCapacity: true,
    },
  })
}
