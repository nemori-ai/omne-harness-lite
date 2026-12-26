export type LineRange = Readonly<{ from: number; to: number }>

const letters = (text: string): string => text.replaceAll(/[^\p{L}\p{N}]+/gu, '')

export function linesOfReading(source: string, words: string): LineRange | null {
  const sought = letters(words)
  if (sought === '') return null
  const ends: number[] = []
  let all = ''
  for (const line of source.split('\n')) {
    all += letters(line)
    ends.push(all.length)
  }
  const start = all.indexOf(sought)
  if (start === -1 || all.includes(sought, start + 1)) return null
  const lineOf = (at: number): number => ends.findIndex(end => end > at) + 1
  return { from: lineOf(start), to: lineOf(start + sought.length - 1) }
}

export function rangeWithin(root: Element, chosen: Selection): Range | null {
  const range = chosen.getRangeAt(0)
  if (!root.contains(range.startContainer)) return null
  if (root.contains(range.endContainer)) return range
  const inside = range.cloneRange()
  inside.setEnd(root, root.childNodes.length)
  return letters(inside.toString()) === letters(chosen.toString()) ? inside : null
}

const FENCE = /(?:`{3}|~{3})/u

const codeAround = (node: Node): Element | null =>
  (node instanceof Element ? node : node.parentElement)?.closest('.omne-code[data-line] code') ??
  null

function linesInCode(source: string, code: Element, range: Range): LineRange | null {
  const written = code.textContent
  const isBroken = written.startsWith('\n')
  const before = document.createRange()
  before.setStart(code, 0)
  before.setEnd(range.startContainer, range.startOffset)
  const chosen = range.toString().replace(/\n$/u, '')
  const skipped = before.toString().split('\n').length - (isBroken ? 2 : 1)
  const opens = Number(code.closest<HTMLElement>('.omne-code')?.dataset['line'])
  const all = source.split('\n')
  const from = opens + skipped + (FENCE.test(all[opens - 1] ?? '') ? 1 : 0)
  const first = written.split('\n')[skipped + (isBroken ? 1 : 0)] ?? ''
  return all[from - 1]?.includes(first.trim()) === true
    ? { from, to: from + chosen.split('\n').length - 1 }
    : null
}

export function linesChosen(source: string, range: Range): LineRange | null {
  const code = codeAround(range.startContainer)
  const inCode =
    code !== null && code === codeAround(range.endContainer)
      ? linesInCode(source, code, range)
      : null
  return inCode ?? linesOfReading(source, range.toString())
}
