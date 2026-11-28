import type { ReceiptV2 } from '@omne-harness/sql-contract'
import {
  throughSessionLog,
  type SessionCommitHeard,
  type SessionLogAt,
} from '../../src/participants.ts'

export type LandedAnswer = Readonly<{ receipt: ReceiptV2; recalled: boolean }> | null

export const heardOf = (
  answer: LandedAnswer,
  journal?: Readonly<{ published: string | null }>,
): SessionCommitHeard =>
  answer === null
    ? { kind: 'not-applied' }
    : { kind: 'applied', ...answer, ...(journal === undefined ? {} : { journal }) }

export const land = (at: SessionLogAt, heard: SessionCommitHeard): Promise<void> =>
  throughSessionLog(
    at,
    () => Promise.resolve(),
    () => heard,
  )
