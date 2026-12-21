import {
  readHostAsk,
  readHostRequest,
  type BrowserCookie,
  type BrowserStorageOrigin,
  type HostAnswer,
  type HostCommand,
  type HostProxy,
  type HostRefusal,
  type HostReply,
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
  exportStorage(identity: string): Promise<readonly BrowserStorageOrigin[]>
  importStorage(identity: string, origins: readonly BrowserStorageOrigin[]): Promise<void>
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
    case 'export-storage':
      return { to: 'export-storage', origins: await tabs.exportStorage(command.identity) }
    case 'import-storage':
      await tabs.importStorage(command.identity, command.origins)
      return { to: 'import-storage' }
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

/** What the host sends back for one message from its parent: a request it cannot read but whose ask it can is
 * refused at once, so its caller does not wait out its time; one without an ask gets nothing. */
export async function respond(
  phase: HostPhase,
  raw: unknown,
  tabs: HostTabs,
  heard: (command: HostCommand) => void = () => {},
): Promise<HostAnswer | undefined> {
  const request = readHostRequest(raw)
  if (request === undefined) {
    const ask = readHostAsk(raw)
    return ask === undefined ? undefined : { ask, refused: 'failed' }
  }
  heard(request.command)
  const result = await answer(phase, request.command, tabs)
  return typeof result === 'string'
    ? { ask: request.ask, refused: result }
    : { ask: request.ask, reply: result }
}
