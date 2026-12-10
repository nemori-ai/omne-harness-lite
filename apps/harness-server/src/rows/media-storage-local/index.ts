import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { mediaStoresKey } from '@omne-harness/media-cordis-contract/cordis'
import type { ByteStore } from '@omne-harness/media-contract'
import { createLocalByteStore } from '@omne-harness/media-storage-local'
import { fail } from '@omne-harness/operation-result'
import { localDurableFiles } from '@omne-harness/sqlite-provider'
import { z } from 'zod'
import {
  OUTBOUND_GATE_KEY,
  mayLeave,
  outboundGateOf,
  type BeforeOutbound,
} from '../../outbound-gate.ts'
import { defineRow } from '../../row.ts'

export const mediaStorageLocalConfig = z.strictObject({
  root: z.string().refine(isAbsolute, 'the root of the local media store is an absolute path'),
})

/** Bytes are taken away on the strength of a commit: that commit is on disk before they go. */
export function removingOnDisk(store: ByteStore, pass: BeforeOutbound): ByteStore {
  const after =
    <A>(act: (argument: A) => ReturnType<ByteStore['remove']>) =>
    async (argument: A): ReturnType<ByteStore['remove']> => {
      if (!(await mayLeave(pass)))
        return fail({ kind: 'unavailable', diagnostic: 'storage-not-on-disk' })
      return act(argument)
    }
  return {
    ...store,
    remove: after(key => store.remove(key)),
    abort: after(write => store.abort(write)),
  }
}

/** The byte store of media on this machine: registered by name, withdrawn when the row leaves. */
export const mediaStorageLocalRow = defineRow({
  row: 'media-storage-local',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [mediaStoresKey, OUTBOUND_GATE_KEY], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'media-storage-local',
    inject: [mediaStoresKey, OUTBOUND_GATE_KEY],
    Config: mediaStorageLocalConfig,
    apply(ctx: Context, raw: unknown) {
      const { root } = mediaStorageLocalConfig.parse(raw)
      ctx.mediaStores.register(
        removingOnDisk(
          createLocalByteStore({ root, files: localDurableFiles }),
          outboundGateOf(ctx),
        ),
      )
    },
  },
})
