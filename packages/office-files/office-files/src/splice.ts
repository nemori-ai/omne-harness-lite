/** What stands between two places of a text, and what is to stand there. */
export type Splice = Readonly<{ start: number; end: number; text: string }>

/** A text with pieces of it changed. None of them reaches into another. */
export function spliced(source: string, splices: readonly Splice[]): string {
  const pieces: string[] = []
  let at = 0
  for (const { start, end, text } of splices.toSorted(
    (a, b) => a.start - b.start || a.end - b.end,
  )) {
    pieces.push(source.slice(at, start), text)
    at = end
  }
  return pieces.join('') + source.slice(at)
}

const WRITTEN: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\r': '&#13;',
}
export const xmlWritten = (text: string): string =>
  text.replace(/[&<>"\r]/gu, sign => WRITTEN[sign]!)

/** Whether XML can hold a text at all: most signs that control a machine it cannot. */
export const isXmlText = (text: string): boolean =>
  // oxlint-disable-next-line no-control-regex
  text.isWellFormed() && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(text)
