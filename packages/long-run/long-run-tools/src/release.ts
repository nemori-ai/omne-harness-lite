import {
  releaseRowsOf,
  type ReleaseDescription,
  type ToolReleaseDescriber,
} from '@omne-harness/tool-contract'
import type { LongRunArguments } from './protocol.ts'

const THEN = [
  '你说的每句话都记着去向，还差什么随时能看',
  '不限交接次数：写满了就换一段接着做',
  '开了不能关',
]

/** What a person reads before they let a conversation have a book: what would stand in it at once, and what it changes. */
export const describeOpen: ToolReleaseDescriber<LongRunArguments> = async ({ arguments: args }) => {
  if (args.command !== 'open') throw new Error(`no release of ${args.command} is described`)
  const { why, asks, rules = [] } = args.params
  return {
    title: `给这段对话开「长程」，先记下 ${String(asks.length + rules.length)} 条`,
    rows: [
      { label: '为什么', value: why },
      ...releaseRowsOf('先记下', asks),
      ...(rules.length === 0 ? [] : releaseRowsOf('一直要守', rules)),
      { label: '开了以后', value: THEN },
    ],
  } satisfies ReleaseDescription
}
