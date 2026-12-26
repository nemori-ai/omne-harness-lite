const REASONS: Readonly<Record<string, string>> = {
  'not-permitted': '没有在这个工作区里工作的权限',
  'instance-unavailable': '这个实例现在用不了',
  'not-in-use': '这份 DRB 不在用',
  'gives-nothing': '它没有给出目录',
  'no-answer': '现在问不到它',
}
/** What DRB says of one nothing can be done through, by how the sentence begins. */
const SENTENCES: readonly (readonly [string, string])[] = [
  ['this DRB was released', '这份 DRB 已经释放'],
  ['no such DRB', '找不到这份 DRB，或者没有权限'],
]

/** Why the session cannot work in what it selects, by what Session gives. */
export function reasonText(reason: string): string {
  const known = REASONS[reason] ?? SENTENCES.find(([start]) => reason.startsWith(start))?.[1]
  return known ?? '原因没有给出'
}
