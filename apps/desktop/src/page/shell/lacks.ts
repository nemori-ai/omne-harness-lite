import type { ProtocolKey, ProtocolStanding } from '@omne-harness/client-assembly'
import type { Missing } from '@omne-harness/dynamis'
import { PROTOCOLS_POINT } from '@omne-harness/shell-contract'

export type Standing = (key: ProtocolKey) => ProtocolStanding

type Why = 'absent' | 'conflict' | 'doubled' | 'unheld'

/** What one page cannot be drawn without now. */
export type Lack =
  | Readonly<{ kind: 'connecting' }>
  | Readonly<{ kind: 'point'; point: string }>
  | Readonly<{ kind: 'protocol'; wanted: string; why: Why }>
  | Readonly<{
      kind: 'protocol'
      wanted: string
      why: 'other-major'
      served: readonly number[]
      majors: readonly number[]
    }>

/** The slots whose item is drawn as what its module lacks; an item of another slot is not put at all. */
export type LackSlot = 'pages' | 'gate'

export type PageLacks = Readonly<{
  of(slot: LackSlot, id: string): readonly Lack[]
  subscribe(listener: () => void): () => void
}>

const KEY = /^(.+)\/v(\d+)$/u

function keyOf(text: string): ProtocolKey | undefined {
  const [, name, major] = KEY.exec(text) ?? []
  return name === undefined ? undefined : { name, major: Number(major) }
}

/** One missing reference of a module as what its page lacks: the registry says it is missing, the connection says why. */
export function lackOf(missing: Missing, standing: Standing): Lack {
  const { point, anyOf } = missing.reference
  const keys = anyOf.flatMap(text => keyOf(text) ?? [])
  const [first] = anyOf
  if (point !== PROTOCOLS_POINT || missing.answer === 'unavailable' || first === undefined)
    return { kind: 'point', point }
  if (missing.answer === 'conflict') return { kind: 'protocol', wanted: first, why: 'doubled' }
  const stands = keys.map(standing)
  const kinds = new Set(stands.map(stand => stand.kind))
  if (kinds.has('connecting')) return { kind: 'connecting' }
  if (kinds.has('conflict')) return { kind: 'protocol', wanted: first, why: 'conflict' }
  if (kinds.has('open')) return { kind: 'protocol', wanted: first, why: 'unheld' }
  const served = stands.flatMap(stand => (stand.kind === 'other-major' ? stand.served : []))
  if (served.length === 0) return { kind: 'protocol', wanted: first, why: 'absent' }
  const majors = keys.map(key => key.major)
  return {
    kind: 'protocol',
    wanted: first,
    why: 'other-major',
    served: [...new Set(served)],
    majors,
  }
}

const WHAT: Readonly<Record<LackSlot, string>> = { pages: '这一页', gate: '登录' }

const WHY: Readonly<Record<Why, string>> = {
  absent: '服务端没有提供它要的功能。',
  conflict: '服务端有两份它要的功能，互相冲突。',
  doubled: '这个应用里装了两份它要的部分，互相冲突。',
  unheld: '这个应用里缺它要的一部分。',
}

function olderSide(served: readonly number[], majors: readonly number[]): string {
  if (served.every(major => major > Math.max(...majors))) return '这个应用的版本旧了，需要更新。'
  if (served.every(major => major < Math.min(...majors))) return '服务端的版本旧了。'
  return ''
}

/** What a page that lacks something says: one sentence for the person, and under 详情 which protocol or point it is. */
export type LackSaid = Readonly<{ text: string; detail: string }>

/** The sentence a page that lacks something is drawn as. A connecting page is drawn as loading, with no sentence. */
export function lackText(
  lack: Exclude<Lack, { kind: 'connecting' }>,
  slot: LackSlot = 'pages',
): LackSaid {
  const LEAD = `${WHAT[slot]}现在用不了：`
  if (lack.kind === 'point') return { text: `${LEAD}${WHY.unheld}`, detail: lack.point }
  if (lack.why !== 'other-major') return { text: `${LEAD}${WHY[lack.why]}`, detail: lack.wanted }
  const served = lack.served.map(major => `v${major}`).join('、')
  return {
    text: `${LEAD}它和服务端的版本对不上。${olderSide(lack.served, lack.majors)}`,
    detail: `${lack.wanted}，服务端是 ${served}`,
  }
}
