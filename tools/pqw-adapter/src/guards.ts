import type { ChangedMember } from './members.ts'
import type { Tier } from './metrics.ts'
import { UsageError } from './options.ts'

/** Sources whose tests live elsewhere: in another member, or in the slow tier of their own. */
export interface Guard {
  readonly files: readonly string[]
  readonly member: string
  readonly tier: Tier
  readonly tests: readonly string[]
}

interface Known {
  readonly hasFile: (path: string) => boolean
  readonly members: readonly { readonly path: string }[]
}

const isTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string')

function shapeOf(value: unknown): Guard | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { files, member, tier, tests } = value as Partial<Record<keyof Guard, unknown>>
  if (!isTexts(files) || !isTexts(tests) || typeof member !== 'string') return undefined
  return tier === 'fast' || tier === 'slow' ? { files, member, tier, tests } : undefined
}

function guardsIn(text: string): readonly unknown[] | undefined {
  try {
    const { guards } = JSON.parse(text) as { guards?: unknown }
    return Array.isArray(guards) ? guards : undefined
  } catch {
    return undefined
  }
}

/** Reads a guard plan and refuses the whole of it when one row names something that is not there. */
export function parseGuards(path: string, text: string, known: Known): Guard[] {
  const refuse = (why: string): never => {
    throw new UsageError(`守护计划 ${path} 用不了，路径从仓库根写：${why}`)
  }
  const rows = guardsIn(text) ?? refuse('要写成 { "guards": [ … ] }')
  return rows.map((row, at) => {
    const guard =
      shapeOf(row) ??
      refuse(`第 ${String(at + 1)} 行要有 files、member、tests，tier 是 fast 或 slow`)
    if (!known.members.some(member => member.path === guard.member))
      refuse(`${guard.member}（不是成员）`)
    for (const file of [...guard.files, ...guard.tests])
      if (!known.hasFile(file)) refuse(`${file}（不是仓库里的一份文件）`)
    const stray = guard.tests.find(test => !test.startsWith(`${guard.member}/`))
    if (stray !== undefined) refuse(`${stray}（不在 ${guard.member} 里）`)
    return guard
  })
}

/** The guards of the changed files of a member, each with only those files. */
export function guardsOf(guards: readonly Guard[], member: ChangedMember): Guard[] {
  return guards.flatMap(guard => {
    const files = guard.files.filter(file => member.files.includes(file))
    return files.length === 0 ? [] : [{ ...guard, files }]
  })
}

/** The guard's test files as its own directory names them. */
export const testsIn = (guard: Guard): string[] =>
  guard.tests.map(test => test.slice(guard.member.length + 1))
