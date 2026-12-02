import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import { createMediaObjectKind } from '@omne-harness/media-drb'
import { describe, it } from 'vitest'
import { ASKER, object, PICTURE, REFERENCE, ROLE } from './world.ts'

async function subject(): Promise<KindSubject> {
  return {
    kind: createMediaObjectKind({
      look: async (asker, reference) =>
        asker.principal === 'p1' && reference === REFERENCE ? PICTURE : { kind: 'not-found' },
    }),
    blind: createMediaObjectKind({
      look: async () => ({ kind: 'unavailable', reason: 'media is not there' }),
    }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: ROLE,
    found: object(),
    absent: object(REFERENCE.replace('k1', 'k9')),
    queryOnly: object(),
    partial: {},
  }
}

describe('media.object answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})
