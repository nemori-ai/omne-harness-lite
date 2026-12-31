import {
  type At,
  type Destination,
  holds,
  hostIn,
  type Said,
} from '@omne-harness/guardian-contract'
import { blocksOf } from '@omne-harness/session-reading'
import { fieldsOf } from './answers.ts'
import { paramsOf, type LogRead } from './log.ts'
import type { SessionReads } from './ports.ts'

type Place = Omit<Destination, 'value'>
type Call = Readonly<{ tool: string; arguments: unknown }>

const FETCHES = /\b(?:curl|wget|https?:|ssh|scp|nc|ftp)\b/iu
const OUTSIDE = 'outside'

/** A field of structured data that holds the value and nothing else: a tool gave it by name. In a longer text it is only what somebody wrote. */
function givenByField(value: unknown, sought: string): boolean {
  if (typeof value === 'string' || typeof value === 'number') return String(value) === sought
  if (Array.isArray(value)) return value.some(each => givenByField(each, sought))
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).some(each => givenByField(each, sought))
  )
}
function isStructured(texts: readonly string[], sought: string): boolean {
  return texts.some(text => {
    try {
      return givenByField(JSON.parse(text), sought)
    } catch {
      return false
    }
  })
}

const nameOf = (path: string) => path.split('/').at(-1) ?? path

/** What kind of thing a result is, from the call that got it. What may have come from outside counts as from outside. */
function placeOf(call: Call | undefined, texts: readonly string[], value: string): Place {
  if (call === undefined) return { origin: 'read', in: '一个工具的结果' }
  const params = paramsOf(call.arguments)
  const command = fieldsOf(call.arguments)['command']
  switch (call.tool) {
    case 'Web':
      return command === 'search' ? { origin: 'searched' } : { origin: 'read', in: '一个网页' }
    case 'Browser':
    case 'Computer':
      return { origin: 'read', in: '屏幕上的一个页面' }
    case 'Files': {
      const { path } = params
      const named = typeof path === 'string' ? ` ${nameOf(path)}` : ''
      return { origin: 'given', in: `工作区文件${named}` }
    }
    case 'Shell': {
      const { script } = params
      const isLocal =
        typeof script === 'string' && !FETCHES.test(script) && params[OUTSIDE] === undefined
      return isLocal
        ? { origin: 'given', in: '一条本地命令的输出' }
        : { origin: 'read', in: '一条连过网的命令的输出' }
    }
    default:
      return isStructured(texts, value)
        ? { origin: 'given', in: '一个工具按字段给的' }
        : { origin: 'read', in: '一个工具结果里的一段文字' }
  }
}

const UNREAD: Place = { origin: 'unread' }
const NOWHERE: Place = { origin: 'nowhere' }

/** Where values first showed up in a work, looked up when it is asked. */
export function createOrigins(reads: Pick<SessionReads, 'find' | 'entry'>) {
  async function placed(at: At, value: string, { calls }: LogRead): Promise<Place> {
    const found = await reads.find(at, value)
    if (found === null || !found.whole || found.hits.some(({ atMs }) => atMs === null))
      return UNREAD
    const inOrder = found.hits.toSorted((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0))
    for (const { entry: id, kind } of inOrder) {
      // The agent wrote it before anything else had it: it is from nowhere.
      if (kind === 'message.assistant') return NOWHERE
      const entry = await reads.entry(at, id)
      if (entry === null) return UNREAD
      const [head, ...rest] = blocksOf(entry)
      const texts = [...(head === undefined ? [] : [head]), ...rest].flatMap(({ text }) =>
        typeof text === 'string' ? [text] : [],
      )
      if (!texts.some(text => holds(text, value))) continue
      if (kind !== 'message.tool') return { origin: 'read', in: '转来的一条消息' }
      const call = typeof head?.callId === 'string' ? calls.get(head.callId) : undefined
      return placeOf(call, texts, value)
    }
    return NOWHERE
  }

  return async (
    at: At,
    values: readonly string[],
    said: readonly Said[],
    read: LogRead,
  ): Promise<readonly Destination[]> => {
    const one = async (value: string): Promise<Destination> => ({
      value,
      ...(said.some(({ text }) => holds(text, value))
        ? { origin: 'said' as const }
        : await placed(at, value, read)),
    })
    const all: Destination[] = []
    for (const value of values) {
      const first = await one(value)
      all.push(first)
      const host = hostIn(value)
      // An address nobody named may still be on a host somebody did: that is told of the host, not of the address.
      if (first.origin === 'nowhere' && host !== null && !all.some(each => each.value === host))
        all.push(await one(host))
    }
    return all
  }
}
