import { isRecord, listOf, textOf, type Plain } from './plain.ts'

type Attached = Readonly<{ key: string; name: string | null; writable: boolean }>

/** One that goes by its identity has no name a person knows. */
const attachedIn = (attached: Plain | undefined): readonly Attached[] =>
  listOf(attached ?? null).flatMap(each => {
    if (!isRecord(each)) return []
    const name = textOf(each['name'])
    const { workspace = null, instance = null, subdirectory = null } = each
    const key = JSON.stringify(workspace === null ? [name] : [workspace, instance, subdirectory])
    const isNamed = name !== undefined && name !== each['workspace']
    return [{ key, name: isNamed ? name : null, writable: each['writable'] !== false }]
  })

const SOME = '一个没记下名字的工作区'
const nameOf = ({ name }: Attached): string => name ?? SOME
const namesOf = (all: readonly Attached[]): string => all.map(nameOf).join('、')
const reads = ({ writable }: Attached): string => (writable ? '' : '，只读')

/** Nothing of what was there is left: the session is somewhere else, with all it has there. */
function elsewhere([main, ...others]: readonly [Attached, ...Attached[]]): string {
  const rest = others.length === 0 ? '' : `，还挂着 ${namesOf(others)}`
  return `从这里起在 ${nameOf(main)} 里干${reads(main)}${rest}`
}

function mainMoved(main: Attached, was: Attached, added: boolean, isGone: boolean): string {
  if (added) return `从这里起在 ${nameOf(main)} 里干${reads(main)}`
  const moved = `从这里起以 ${nameOf(main)} 为主`
  return isGone ? `拿掉了 ${nameOf(was)}，${moved}` : moved
}

/** One after another what became of each, by what was attached before and after. */
function each(
  before: readonly [Attached, ...Attached[]],
  after: readonly [Attached, ...Attached[]],
): readonly string[] {
  const [was, main] = [before[0], after[0]]
  const had = new Map(before.map(one => [one.key, one]))
  const has = new Set(after.map(({ key }) => key))
  const added = after.filter(({ key }) => !had.has(key))
  const gone = before.filter(({ key }) => !has.has(key))
  const isMoved = was.key !== main.key
  const others = added.filter(one => one !== main)
  const taken = gone.filter(one => one !== was)
  return [
    ...(isMoved ? [mainMoved(main, was, added.includes(main), gone.includes(was))] : []),
    ...(taken.length === 0 ? [] : [`拿掉了 ${namesOf(taken)}`]),
    ...others.map(one => `挂上了 ${nameOf(one)}，${one.writable ? '能读能写' : '只读'}`),
    ...after
      .filter(({ key, writable }) => had.has(key) && had.get(key)?.writable !== writable)
      .map(one => `${nameOf(one)} 从这里起${one.writable ? '能写' : '只读'}`),
  ]
}

function changed(payload: Readonly<Record<string, Plain>>): string {
  const before = attachedIn(payload['attachedBefore'])
  const [main, ...others] = attachedIn(payload['attached'])
  const frees = listOf(payload['frees'] ?? null).length
  const freed = `放开了 ${String(frees)} 处只读`
  if (main === undefined) {
    if (payload['emptied'] === true) {
      if (frees > 0 && before.length === 0) return freed
      const known = before.filter(({ name }) => name !== null)
      const taken = known.length === 0 ? '工作区都拿掉了' : `拿掉了 ${namesOf(known)}`
      return `${taken}，从这里起没有工作区，读写都不许`
    }
    return isRecord(payload['drb'])
      ? '从这里起用一份没有工作区的 DRB'
      : '从这里起不选工作区，不限目录'
  }
  const after = [main, ...others] as const
  const kept = new Set(before.map(({ key }) => key))
  const [was, ...rest] = before
  if (was === undefined || !after.some(({ key }) => kept.has(key))) return elsewhere(after)
  const said = each([was, ...rest], after)
  if (said.length > 0) return said.join('；')
  return frees === 0 ? elsewhere(after) : freed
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
