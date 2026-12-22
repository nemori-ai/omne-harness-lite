import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { HOST_PROTOCOL_KEY } from './host-protocol.ts'

const READ_MS = 5_000

const run = (command: string, args: readonly string[]): Promise<string | undefined> =>
  new Promise(resolve =>
    execFile(command, [...args], { encoding: 'utf8', timeout: READ_MS }, (failure, out) =>
      resolve(failure === null ? out.trim() : undefined),
    ),
  )

/** What the backend reads of the person's seat and of the host bundle; it never changes any of it. */
export interface SeatProbe {
  /** The application that has the keyboard. */
  frontPid(): Promise<number | undefined>
  /** How the system classes a process: `Foreground` is in the Dock and the switcher. */
  appType(pid: number): Promise<string | undefined>
  pasteboardCount(): Promise<number | undefined>
  /** Whether the bundle is marked to stay out of the Dock from its first moment. */
  outOfDock(bundle: string): Promise<boolean | undefined>
  hostProtocol(bundle: string): Promise<number | undefined>
}

const number = (text: string | undefined): number | undefined => {
  const value = text === undefined ? Number.NaN : Number(text)
  return Number.isSafeInteger(value) ? value : undefined
}

/** What the property list of a bundle says under a key; read as the file it is, so a busy machine never leaves it unread. */
async function declared(bundle: string, key: string, value: RegExp): Promise<string | undefined> {
  const list = await readFile(`${bundle}/Contents/Info.plist`, 'utf8').catch(() => '')
  const after = list.split(`<key>${key}</key>`)[1]?.trimStart()
  const found = after === undefined ? null : value.exec(after)
  return found?.index === 0 ? found[1] : undefined
}

export const macosSeatProbe: SeatProbe = {
  async frontPid() {
    const front = await run('/usr/bin/lsappinfo', ['front'])
    if (front === undefined) return undefined
    const info = await run('/usr/bin/lsappinfo', ['info', '-only', 'pid', front])
    return number(/(\d+)/u.exec(info ?? '')?.[1])
  },
  async appType(pid) {
    const list = await run('/usr/bin/lsappinfo', ['list'])
    return new RegExp(`pid = ${String(pid)} [^\\n]*type="(\\w+)"`, 'u').exec(list ?? '')?.[1]
  },
  async pasteboardCount() {
    return number(
      await run('/usr/bin/osascript', [
        '-l',
        'JavaScript',
        '-e',
        'ObjC.import("AppKit"); $.NSPasteboard.generalPasteboard.changeCount',
      ]),
    )
  },
  async outOfDock(bundle) {
    const said = await declared(bundle, 'LSUIElement', /<(true|false)\/>/u)
    return said === undefined ? undefined : said === 'true'
  },
  async hostProtocol(bundle) {
    return number(await declared(bundle, HOST_PROTOCOL_KEY, /<integer>(\d+)<\/integer>/u))
  },
}

/** When this machine booted, in seconds since the epoch, as the kernel keeps it. */
export async function macosBootInstant(): Promise<string | undefined> {
  return /sec = (\d+)/u.exec((await run('/usr/sbin/sysctl', ['-n', 'kern.boottime'])) ?? '')?.[1]
}
