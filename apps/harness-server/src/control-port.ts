import { createHash } from 'node:crypto'
import { chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { askChannel, listenChannel, type Channel, type ChannelHandler } from './control-channel.ts'

export const CONTROL_SOCKET = 'control.sock'

type Line = Readonly<Record<string, unknown>>

export type ControlHandler = ChannelHandler

export type ControlPort = Channel

/** The control port is a file of the state directory: who can write there is the operator. */
export function controlPath(
  stateRoot: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== 'win32') return join(stateRoot, CONTROL_SOCKET)
  return `\\\\.\\pipe\\omne-control-${createHash('sha256').update(stateRoot).digest('hex').slice(0, 32)}`
}

/** Opens the control port of this run. Only this user can connect; the socket of a run that fell is replaced. */
export async function openControl(stateRoot: string, handle: ControlHandler): Promise<ControlPort> {
  const path = controlPath(stateRoot)
  const local = process.platform !== 'win32'
  if (local) rmSync(path, { force: true })
  const channel = await listenChannel(path, handle)
  if (local) chmodSync(path, 0o600)
  return channel
}

/** Sends one request to the serving process of a state directory and gives every line of its reply. */
export function askControl(stateRoot: string, request: Line): Promise<Line[]> {
  return askChannel(controlPath(stateRoot), request)
}

/** Answers `{op:'stop'}` itself and gives every other request to the owner handler. */
export function withStop(handle: ControlHandler, stop: (reason: string) => void): ControlHandler {
  return (request, tell) => {
    if (
      typeof request !== 'object' ||
      request === null ||
      (request as { op?: unknown }).op !== 'stop'
    )
      return handle(request, tell)
    tell({ kind: 'result', outcome: 'stopping' })
    stop('control stop')
    return Promise.resolve()
  }
}

type ParentAsk = Readonly<{ control: number; request: unknown }>

/** The control port of a child of the daemon: requests come over the channel to its parent. */
export function openParentControl(handle: ControlHandler): ControlPort {
  const onMessage = (message: unknown): void => {
    if (typeof message !== 'object' || message === null || !('control' in message)) return
    const { control, request } = message as ParentAsk
    const tell = (line: Line): void => void process.send?.({ control, line })
    void handle(request, tell)
      .catch((error: unknown) => tell({ kind: 'result', outcome: 'failed', detail: String(error) }))
      .finally(() => process.send?.({ control, done: true }))
  }
  process.on('message', onMessage)
  return {
    path: 'parent',
    close: () => {
      process.off('message', onMessage)
      return Promise.resolve()
    },
  }
}
