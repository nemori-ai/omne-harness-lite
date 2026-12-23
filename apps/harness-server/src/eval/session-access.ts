import type { SessionCreateInput } from '@omne-harness/session-access/cordis'
import { prepareCreation, sessionAccessRowWith } from '../rows/session-access/index.ts'

export function unattendedCreation(input: SessionCreateInput): SessionCreateInput {
  const prepared = prepareCreation(input)
  return { ...prepared, creation: { ...prepared.creation, attendance: 'unattended' } }
}

export const evalSessionAccessRow = sessionAccessRowWith(unattendedCreation)
