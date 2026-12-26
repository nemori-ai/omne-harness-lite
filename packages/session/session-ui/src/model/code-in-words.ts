const FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(?<run>`{3,}|~{3,})(?<after>.*)$/u
const ITEM = /^[\s>]*(?:[-*+]|\d+[.)])\s+/u
const TAB = 4

const indentOf = (line: string): number =>
  /^\s*/u.exec(line)![0].replaceAll('\t', ' '.repeat(TAB)).length

function fenceIn(line: string): string | null {
  const { run = null, after = '' } = FENCE.exec(line)?.groups ?? {}
  return run?.startsWith('`') && after.includes('`') ? null : run
}

const closes = (line: string, open: string): boolean => {
  const end = line.replace(/^[\s>]*/u, '').trimEnd()
  return end.length >= open.length && [...end].every(sign => sign === open[0])
}

/** Of the lines before it: an open fence, or lines set in after a blank one, deeper than the list item they are in. */
function isInBlock(lines: readonly string[]): boolean {
  let open: string | null = null
  let least = TAB
  let isApart = true
  let isSetIn = false
  for (const line of lines) {
    if (open !== null) {
      if (closes(line, open)) open = null
      continue
    }
    open = fenceIn(line)
    const isBlank = line.trim() === ''
    isSetIn = !isBlank && (isApart || isSetIn) && indentOf(line) >= least
    if (!isBlank && !isSetIn && (indentOf(line) < TAB || ITEM.test(line)))
      least = TAB + (ITEM.exec(line)?.[0].length ?? 0)
    isApart = isBlank
  }
  return open !== null || isSetIn
}

/** Between two runs of as many backticks, over the lines of one paragraph. */
function isInSpan(before: string, after: string): boolean {
  const start = Math.max(
    0,
    ...[...before.matchAll(/\n[^\S\n]*\n/gu)].map(m => m.index + m[0].length),
  )
  const end = /\n[^\S\n]*\n/u.exec(after)?.index ?? after.length
  const at = before.length - start
  const runs = [...(before.slice(start) + after.slice(0, end)).matchAll(/`+/gu)]
  while (runs.length > 0) {
    const [open] = runs.splice(0, 1)
    const close = runs.findIndex(([run]) => run === open?.[0])
    if (open === undefined || open.index >= at) return false
    if (close === -1) continue
    const [last] = runs.splice(0, close + 1).slice(-1)
    if (last !== undefined && last.index >= at) return true
  }
  return false
}

/** Whether what comes after these words is in code. A backtick that nothing closes on its line counts as one that will. */
export function isInCode(before: string, after = ''): boolean {
  const lines = `${before}@`.split('\n')
  const isOpen = ((lines.at(-1) ?? '').match(/`/gu)?.length ?? 0) % 2 === 1
  return isOpen || isInBlock(lines) || isInSpan(before, after)
}
