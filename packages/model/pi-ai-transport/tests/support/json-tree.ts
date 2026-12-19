import { judgeBlockIdentity, type BlockId } from '@omne-harness/content-block'

export { jsonTree } from '../../src/testing/reasoning-round-trip.ts'

export function blockId(id: string): BlockId {
  const judged = judgeBlockIdentity({ id, visibility: { toHuman: true, toModel: true } })
  if ('rejected' in judged) throw new Error(`not a block id: ${id}`)
  return judged.ok.id
}
