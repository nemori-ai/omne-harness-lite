import { execFileSync } from 'node:child_process'

const run = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, { encoding: 'utf8' }).trim()

export const frontPid = (): string | undefined =>
  /(\d+)/.exec(run('lsappinfo', ['info', '-only', 'pid', run('lsappinfo', ['front'])]))?.[1]

/** How the system classes a process: `Foreground` is in the Dock and the switcher, `UIElement` is not. */
export const appType = (pid: number): string | undefined =>
  new RegExp(`pid = ${pid} [^\\n]*type="(\\w+)"`).exec(run('lsappinfo', ['list']))?.[1]

/** Every helper of the system's web engine; the system starts them, so those of a host are the ones new since it. */
export const engineHelpers = (): number[] =>
  run('ps', ['-A', '-o', 'pid=,comm='])
    .split('\n')
    .filter(line => line.includes('com.apple.WebKit.'))
    .map(line => Number(line.trim().split(/\s+/u)[0]))

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const jxa = (source: string, input?: string): string =>
  execFileSync('osascript', ['-l', 'JavaScript', '-e', source], { encoding: 'utf8', input }).trim()

const PASTEBOARD = 'ObjC.import("AppKit"); var p = $.NSPasteboard.generalPasteboard;'

export const pasteboardCount = (): number => Number(jxa(`${PASTEBOARD} p.changeCount`))

/** Puts plain text on the pasteboard, handed over standard input, never on a command line. */
export const setPasteboardText = (text: string): void => {
  jxa(
    `${PASTEBOARD} var d = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile; p.clearContents; p.setStringForType($.NSString.alloc.initWithDataEncoding(d, $.NSUTF8StringEncoding), $.NSPasteboardTypeString)`,
    text,
  )
}

/** Whether the pasteboard holds nothing but plain text, the only kind a case may touch and put back. */
export function pasteboardIsPlainText(): boolean {
  const types = JSON.parse(
    jxa(`${PASTEBOARD} JSON.stringify(ObjC.deepUnwrap(p.types) || [])`),
  ) as string[]
  return types.every(type => type === 'public.utf8-plain-text' || type === 'NSStringPboardType')
}

/**
 * Runs `work` and puts the person's pasteboard back if it changed. Plain text is kept in this process
 * alone and handed back over standard input, never on a command line or in a log.
 */
export async function keepingPasteboard<T>(work: () => Promise<T>): Promise<T> {
  const plain = pasteboardIsPlainText()
  const before = pasteboardCount()
  const text = plain
    ? (JSON.parse(
        jxa(`${PASTEBOARD} JSON.stringify(p.stringForType($.NSPasteboardTypeString).js || "")`),
      ) as string)
    : undefined
  try {
    return await work()
  } finally {
    if (text !== undefined && pasteboardCount() !== before) setPasteboardText(text)
  }
}

/** How many windows of a process are on the screen now, menus and panels included. */
export const windowsOf = (pid: number): number =>
  Number(
    jxa(
      `ObjC.import("CoreGraphics"); ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))).filter(w => w.kCGWindowOwnerPID === ${String(pid)}).length`,
    ),
  )
