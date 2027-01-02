/** The kind the tool gives the whole of a message under: what a release card shows of it. */
export const IM_MESSAGE_KIND = 'im.message@1'
export type MessageDetail = Readonly<{
  to: string
  outside: boolean
  answers: string | null
  text: string
  /** There for what was made for a colleague, and not for a message. */
  files?: readonly string[] | undefined
  /** What was changed in the copy it was made in comes into the workspace with it. */
  lands?: boolean | undefined
}>

/** Null: it is not such a message, and the card draws its rows. */
export function readMessageDetail(value: string): MessageDetail | null {
  try {
    const { to, outside, answers, text, files, lands } = JSON.parse(value) as Partial<MessageDetail>
    const isWhole =
      typeof to === 'string' &&
      typeof text === 'string' &&
      typeof outside === 'boolean' &&
      (answers === null || typeof answers === 'string') &&
      (files === undefined ||
        (Array.isArray(files) && files.every(name => typeof name === 'string')))
    return isWhole ? { to, outside, answers, text, files, lands: lands === true } : null
  } catch {
    return null
  }
}
