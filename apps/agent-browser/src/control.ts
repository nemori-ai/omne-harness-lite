import type {
  BrowserCookie,
  HostCommand,
  HostProxy,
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
  /** False when no tab has this target; true once the window is on the screen and in front. */
  show(target: string): Promise<boolean>
  hide(target: string): void
  export(identity: string): Promise<readonly BrowserCookie[]>
  import(identity: string, cookies: readonly BrowserCookie[]): Promise<void>
  proxy(proxy: HostProxy | null): Promise<void>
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
    case 'show':
      return { to: 'show', shown: await tabs.show(command.target) }
    case 'hide':
      tabs.hide(command.target)
      return { to: 'hide' }
    case 'export':
      return { to: 'export', cookies: await tabs.export(command.identity) }
    case 'import':
      await tabs.import(command.identity, command.cookies)
      return { to: 'import' }
    case 'proxy':
      await tabs.proxy(command.proxy)
      return { to: 'proxy' }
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
