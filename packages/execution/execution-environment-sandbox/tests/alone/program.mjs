// A program of somebody else: no Cordis, no session, no permissions. It confines one command and says itself where that may connect.
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { createEgressProxy } from '@omne-harness/egress-proxy'
import {
  createHostFilesDomain,
  createHostFilesProvider,
} from '@omne-harness/execution-environment-host-local'
import {
  createListeningReader,
  createSandboxProvider,
  createSeatbeltBackend,
  installedPlaces,
  isOwnProcess,
  secretPlaces,
} from '@omne-harness/execution-environment-sandbox'
import { tenantCodec } from '@omne-harness/legal-identity'

const home = await realpath(await mkdtemp('/private/tmp/omne-alone-'))
const work = `${home}/work`
await mkdir(work)
const capacity = 2
const ports = { from: Number(process.argv[2]), count: capacity }
const backend = await createSeatbeltBackend({ doors: capacity })
const proof = await backend.prove()
const proxy = createEgressProxy({ ports, limits: { holdMs: 5_000, connections: 16 } })
const lines = []
const provider = createSandboxProvider({
  host: createHostFilesProvider({ domain: createHostFilesDomain() }),
  backend,
  proxy,
  capacity,
  record: async line => void lines.push(line.kind),
  machine: {
    home: home,
    hidden: secretPlaces(home),
    installed: installedPlaces(home),
    cacheOf: async () => null,
    listening: createListeningReader(),
    isOwn: isOwnProcess,
  },
})
const tenant = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
).value
const [scope, origin] = [{ ref: 'alone' }, 'alone']
const binding = { kind: 'stateless_sandbox', scope, origin }
const fine = async () => 'recorded'
const got = await provider.acquire({
  acquisition: 'one',
  origin,
  scope,
  tenant,
  ledger: {
    closed: new AbortController().signal,
    plan: fine,
    stopped: fine,
    permit: async () => 'confirmed',
    adopt: async () => 'confirmed',
  },
  reach: async ({ destination }) => ({ kind: 'shut', why: `${destination.host} is not for you` }),
  placement: {
    kind: 'placement',
    requirement: { allowedBindings: [binding], facilities: ['command'], isolation: [] },
    binding,
    provider: { name: provider.name, generation: provider.generation, version: provider.version },
    continuity: provider.continuity,
    quotaDomain: provider.quotaDomain,
    filesScope: { write: work },
  },
})
const started = await got.lease.facility('command').start({
  requestId: 'one',
  access: { principal: 'alone', tenant },
  origin,
  binding,
  executable: '/bin/sh',
  args: ['-c', 'echo in > here; cat here; echo out > ~/probe; curl -sS http://a.example/'],
  cwd: work,
  env: { HOME: home, PATH: '/usr/bin:/bin' },
  outputMode: 'separate',
})
let said = ''
for await (const { data } of started.value.output) said += Buffer.from(data).toString()
const { confinement } = await started.value.result
await got.lease.release()
await provider.retire()
await proxy.close()
await backend.close()
await rm(home, { recursive: true, force: true })
console.log(JSON.stringify({ proof, said, refused: confinement.refused, lines }))
