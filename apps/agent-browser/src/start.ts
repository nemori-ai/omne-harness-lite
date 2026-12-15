import { isAbsolute } from 'node:path'
import { HOST_DATA_SWITCH, type HostExit } from '@omne-harness/browser-host-local/host-protocol'

export type StartLine = {
  readonly hasSwitch: (name: string) => boolean
  readonly switchValue: (name: string) => string
  readonly channel: boolean
}

export type StartRefusal = Exclude<HostExit, 'disconnected' | 'failed' | 'tripped'>

/** Why the host must not run with this command line: a debugging port is never opened, and only the process that started it, over its pipe and channel, commands it. */
export function refusalAtStart(line: StartLine): StartRefusal | undefined {
  if (line.hasSwitch('remote-debugging-port')) return 'debugPort'
  if (!line.hasSwitch('remote-debugging-pipe')) return 'noPipe'
  if (!line.channel) return 'noChannel'
  return isAbsolute(line.switchValue(HOST_DATA_SWITCH)) ? undefined : 'noDataDirectory'
}
