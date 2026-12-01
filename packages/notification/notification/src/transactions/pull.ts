import type { PullState } from '@omne-harness/notification-contract'
import type { NotificationTxn } from '../txn.ts'

/** The pull state of one source, as the host decided it after a pull: it replaces the one before. */
export type PullStateCommand = Readonly<{ state: PullState }>

export function writePullState(txn: NotificationTxn, command: PullStateCommand): null {
  txn.putPullState(command.state)
  return null
}
