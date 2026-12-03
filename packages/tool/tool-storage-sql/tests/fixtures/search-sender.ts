import { decodeToolCallId } from '@omne-harness/tool-contract'
import {
  executeBoundWebSearch,
  searchTargetFingerprint,
  searxngSearchCodec,
} from '@omne-harness/tool-host-local/web'
import { openApp, TENANT_A } from './app.ts'

// The test kills this sender after its commit, or after its receiver reads the body.
const [directory, endpoint, mode] = process.argv.slice(2)
if (!directory || !endpoint || !mode) throw new Error('missing sender fixture arguments')
const call = decodeToolCallId('crash-' + mode)
if ('failure' in call) throw new Error('invalid fixture call')
const app = await openApp({ directory, keep: true })
const destination = new URL(endpoint)
const basis = 'accepted-test-target'
const requested = { query: 'wait-for-kill', limit: 1 }
const released = searchTargetFingerprint(basis, destination, {}, requested)
try {
  await executeBoundWebSearch(
    {
      store: app.store,
      call: { tenant: TENANT_A, call: call.ok },
      released,
      basis,
      requested,
      currentTarget: async () => released,
      synchronize: async () => {
        if (mode === 'before-send') {
          process.send?.('claimed')
          await new Promise<never>(() => {})
        }
        return true
      },
    },
    {
      codec: searxngSearchCodec,
      configuration: {},
      destination,
      allowInsecureHttp: true,
      timeoutMs: 15_000,
    },
    { query: 'wait-for-kill', limit: 1 },
    new AbortController().signal,
  )
} finally {
  app.close()
}
