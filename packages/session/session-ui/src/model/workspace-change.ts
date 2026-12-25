import { isRecord, listOf, textOf, type Plain } from './plain.ts'

/** One that goes by its identity has no name a person knows. */
const namesOf = (attached: Plain | undefined): readonly string[] =>
  listOf(attached ?? null).flatMap(each => {
    const name = isRecord(each) ? textOf(each['name']) : undefined
    return name === undefined || (isRecord(each) && name === each['workspace']) ? [] : [name]
  })

function changed(payload: Readonly<Record<string, Plain>>): string {
  const [main, ...others] = namesOf(payload['attached'])
  if (main !== undefined) {
    const rest = others.length === 0 ? '' : `，还挂着 ${others.join('、')}`
    return `从这里起在 ${main} 里干${rest}`
  }
  if (payload['emptied'] === true) {
    const before = namesOf(payload['attachedBefore'])
    const taken = before.length === 0 ? '工作区都拿掉了' : `拿掉了 ${before.join('、')}`
    return `${taken}，从这里起没有工作区，读写都不许`
  }
  return isRecord(payload['drb'])
    ? '从这里起用一份没有工作区的 DRB'
    : '从这里起不选工作区，不限目录'
}

function mainOf(payload: Plain, side: 'attached' | 'attachedBefore'): string | null {
  const [main] = isRecord(payload) ? listOf(payload[side] ?? null) : []
  return isRecord(main) ? JSON.stringify([main['workspace'], main['instance']]) : null
}

/** Whether changes, from the first to the last, put the session in another workspace than it had before them; false when it was not written down what it had. */
export function movedBy(first: Plain, last: Plain): boolean {
  if (!isRecord(first) || !Array.isArray(first['attachedBefore'])) return false
  const now = mainOf(last, 'attached')
  return now !== null && now !== mainOf(first, 'attachedBefore')
}

/** What the transcript says where a session's workspaces changed; null for an entry from before it was written which. */
export function workspaceChangeWords(payload: Plain): string | null {
  if (!isRecord(payload) || !Array.isArray(payload['attached'])) return null
  const by = isRecord(payload['by']) ? payload['by'] : {}
  const where = by['session'] === 'another' ? '在另一个会话里，' : ''
  const who = by['who'] === 'agent' ? 'agent ' : ''
  const when = payload['duringRun'] === true ? '，从下一步起' : ''
  return `${where}${who}${changed(payload)}${when}`
}
