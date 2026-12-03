import { createAssetKind } from '@omne-harness/assets-drb'
import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import { describe, it } from 'vitest'
import { ASKER, ROLE, asset, held } from './world.ts'

async function subject(): Promise<KindSubject> {
  return {
    kind: createAssetKind({
      describe: async input =>
        input.principal === 'p1' && input.capability.name === 'review'
          ? held({ kind: 'selected' })
          : { kind: 'absent' },
    }),
    blind: createAssetKind({ describe: async () => ({ kind: 'unavailable' }) }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: ROLE,
    found: asset('object'),
    absent: asset('object', 'skill:gone'),
    queryOnly: asset('object'),
    partial: {},
  }
}

describe('asset answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})
