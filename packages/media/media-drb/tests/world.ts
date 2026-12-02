import type { Asker, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'
import { createMediaObjectKind, type MediaObjectLook } from '@omne-harness/media-drb'

export const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
export const ROLE: Role = { name: 'poster', purpose: 'the poster as it was sent' }
export const REFERENCE =
  '{"storage":"local","key":"k1","mediaType":"image/png","bytes":"2048","digest":"sha256:aa"}'
export const object = (identity = REFERENCE, scope?: string): ResourceRef => ({
  kind: 'media.object',
  identity,
  ...(scope === undefined ? {} : { scope }),
})
export const PICTURE: MediaObjectLook = {
  kind: 'found',
  mediaType: 'image/png',
  facts: { kind: 'image', widthPixels: 800, heightPixels: 600 },
}

/** The media port as a double: it answers what the test sets, and keeps every reference asked. */
export function mediaWorld(first: MediaObjectLook | Error = PICTURE) {
  const asked: string[] = []
  let answer = first
  const kind = createMediaObjectKind({
    async look(_asker, reference) {
      asked.push(reference)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  return {
    kind,
    asked,
    answers(next: MediaObjectLook | Error) {
      answer = next
    },
  }
}
