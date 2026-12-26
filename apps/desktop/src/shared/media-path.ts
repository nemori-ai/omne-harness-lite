export const MEDIA = '/bridge/media/'

/** The most one answer of an address holds, and so the most a page is asked to read at once. */
export const MEDIA_PART_BYTES = 1024 * 1024

/** One part of a recording a player wants of the page that holds it; `to` is not in it. */
export type PartAsk = Readonly<{ id: string; ask: string; from: number; to: number }>

/** `past`: there is nothing there any more. `none`: the page holds no such recording, or cannot read it. */
export type PartAnswer =
  | Readonly<{ kind: 'part'; bytes: Uint8Array; total: number; mediaType: string }>
  | Readonly<{ kind: 'past'; total: number }>
  | Readonly<{ kind: 'none' }>

const inPath = (...parts: readonly string[]): string =>
  MEDIA + parts.map(encodeURIComponent).join('/')

export const mediaAddress = (page: string, id: string): string => inPath(page, id)

export function partAnswerPath(
  page: string,
  { id, ask }: Pick<PartAsk, 'id' | 'ask'>,
  answer: PartAnswer,
): string {
  const said = new URLSearchParams({ kind: answer.kind })
  if (answer.kind !== 'none') said.set('total', String(answer.total))
  if (answer.kind === 'part') said.set('type', answer.mediaType)
  return `${inPath(page, id, ask)}?${said.toString()}`
}

const PLAYED = /^(?:audio|video)\/[a-z0-9][a-z0-9.+-]*$/u

/** What an address may say it holds: never a document, which would run as the application. */
export const isPlayed = (mediaType: string): boolean => PLAYED.test(mediaType)
