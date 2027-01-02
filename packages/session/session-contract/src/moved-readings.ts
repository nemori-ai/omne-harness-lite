import type { SessionEntryKind } from './entries.ts'

/** What a reader may keep on show of a session beside its history: each is read by itself, and most commits move none of them. */
export const SESSION_READINGS = ['model', 'mode', 'places', 'queue', 'calls'] as const
export type SessionReading = (typeof SESSION_READINGS)[number]

const MOVERS: Readonly<Record<SessionReading, readonly SessionEntryKind[]>> = {
  model: ['session.created', 'session.model-selected'],
  mode: ['session.created', 'session.mode-changed', 'session.permission-assigned'],
  places: ['session.created', 'session.workspace-changed'],
  queue: [
    'intake.routed',
    'intake.handed-over',
    'intake.taken-back',
    'intake.dropped',
    'intake.released',
    'message.delivered',
    'run.started',
    'run.batch-taken',
    'run.terminal',
    'session.archived',
  ],
  calls: ['extension.passage', 'run.terminal', 'session.archived'],
}

/** The readings a batch of these entry kinds may have moved. A batch that moves one always names a kind of it. */
export const movedReadings = (kinds: readonly string[]): readonly SessionReading[] =>
  SESSION_READINGS.filter(reading => MOVERS[reading].some(kind => kinds.includes(kind)))
