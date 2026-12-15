import type {
  HostCommand,
  HostRefusal,
  HostReply,
} from '@omne-harness/browser-host-local/host-protocol'

export type HostPhase = 'starting' | 'ready' | 'exiting'

export type SeatReading = { readonly visible: number; readonly unmuted: number }

/** The host's tabs as the commands reach them; the entry binds them to windows. */
export interface HostTabs {
  open(identity: string): Promise<string>
  close(target: string): void
  forget(identity: string): Promise<void>
  seat(): SeatReading
}

async function perform(command: HostCommand, tabs: HostTabs): Promise<HostReply> {
  switch (command.do) {
    case 'open':
      return { to: 'open', target: await tabs.open(command.identity) }
    case 'close':
      tabs.close(command.target)
      return { to: 'close' }
    case 'forget':
      await tabs.forget(command.identity)
      return { to: 'forget' }
    case 'seat':
      return { to: 'seat', ...tabs.seat() }
  }
}

export async function answer(
  phase: HostPhase,
  command: HostCommand,
  tabs: HostTabs,
): Promise<HostReply | HostRefusal> {
  if (phase === 'starting') return 'not-ready'
  if (phase === 'exiting') return 'exiting'
  try {
    return await perform(command, tabs)
  } catch {
    return 'failed'
  }
}
