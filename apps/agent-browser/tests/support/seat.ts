import { execFileSync } from 'node:child_process'

const run = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, { encoding: 'utf8' }).trim()

export const frontPid = (): string | undefined =>
  /(\d+)/.exec(run('lsappinfo', ['info', '-only', 'pid', run('lsappinfo', ['front'])]))?.[1]

/** How the system classes a process: `Foreground` is in the Dock and the switcher, `UIElement` is not. */
export const appType = (pid: number): string | undefined =>
  new RegExp(`pid = ${pid} [^\\n]*type="(\\w+)"`).exec(run('lsappinfo', ['list']))?.[1]

export function descendants(pid: number): number[] {
  const rows = run('ps', ['-A', '-o', 'pid=,ppid='])
    .split('\n')
    .map(line => line.trim().split(/\s+/).map(Number) as [number, number])
  const found = new Set([pid])
  for (let grew = true; grew;) {
    grew = false
    for (const [child, parent] of rows)
      if (found.has(parent) && !found.has(child)) {
        found.add(child)
        grew = true
      }
  }
  return [...found]
}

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

/**
 * Runs `work` and puts the person's pasteboard back if it changed. Plain text is kept in this process
 * alone and handed back over standard input, never on a command line or in a log.
 */
/** Whether the pasteboard holds nothing but plain text, the only kind a case may touch and put back. */
export function pasteboardIsPlainText(): boolean {
  const types = JSON.parse(
    jxa(`${PASTEBOARD} JSON.stringify(ObjC.deepUnwrap(p.types) || [])`),
  ) as string[]
  return types.every(type => type === 'public.utf8-plain-text' || type === 'NSStringPboardType')
}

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
