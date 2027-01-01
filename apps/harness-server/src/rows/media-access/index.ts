import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { MediaFace, TargetTenantPrincipals } from '@omne-harness/media-access'
import type { Preprocess } from '@omne-harness/media-contract'
import { createMediaAccessPlugin } from '@omne-harness/media-access/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { elsewhereOf } from '../work-unit/elsewhere.ts'
import { HEEDED } from '../work-unit/heeded.ts'

function principals(ctx: Context): TargetTenantPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

type Representations = MediaFace['representations']
type Watched = Parameters<Representations['watch']>[0]

/** What `read` answers now, then again after each change this process made of it, or a commit another process made in
 *  the tenant: a medium may be prepared in the worker of the session that needed it. */
async function* watchedEverywhere(
  representations: Representations,
  elsewhere: ReturnType<typeof elsewhereOf>,
  input: Watched,
): AsyncGenerator<Preprocess> {
  const { tenant, ref, signal } = input
  const text = tenantCodec.encode(tenant)
  let pending = true
  let wake: (() => void) | undefined
  const rouse = (): void => {
    pending = true
    const woken = wake
    wake = undefined
    woken?.()
  }
  const unheard = elsewhere(other => {
    if (text.ok && other === text.value) rouse()
  })
  const local = new AbortController()
  const stop = (): void => {
    local.abort()
    rouse()
  }
  signal.addEventListener('abort', stop)
  void (async () => {
    try {
      for await (const _ of representations.watch({ tenant, ref, signal: local.signal })) rouse()
    } catch {
      // A watch of this process that breaks leaves the commits of the others to wake this one.
    }
  })()
  let last: string | undefined
  try {
    while (!signal.aborted) {
      if (!pending) {
        await new Promise<void>(resolve => (wake = resolve))
        continue
      }
      pending = false
      const now = await representations.read({ tenant, ref })
      if ('failure' in now) return
      const said = JSON.stringify(now.ok)
      if (said !== last) yield now.ok
      last = said
    }
  } finally {
    unheard()
    signal.removeEventListener('abort', stop)
    local.abort()
  }
}

/** The media face a client reaches: as the media row gives it, with a watch that hears the other processes too. */
export function mediaFaceOf(ctx: Context): MediaFace | undefined {
  const media = ctx.get(mediaKey)
  if (media === undefined) return undefined
  const elsewhere = elsewhereOf(ctx, { participants: HEEDED.MEDIA })
  const { representations } = media
  return {
    uploads: media.uploads,
    custody: media.custody,
    reads: media.reads,
    representations: {
      read: input => representations.read(input),
      ensure: input => representations.ensure(input),
      watch: input => watchedEverywhere(representations, elsewhere, input),
    },
  }
}

const plugin = createMediaAccessPlugin({ principals, media: mediaFaceOf })

/** media/v1 for clients. The media face is taken at each call: without the media row it is unavailable. */
export const mediaAccessRow = defineRow({
  row: 'media-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: { ...plugin, inject: [accessRegistryKey, principalIssuerKey] },
})
