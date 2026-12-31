// 照成员对外给的入口，把同一件事在宿主机上与沙箱里各做一遍，打印成对的用时（毫秒）。只在 macOS 上跑。
// node cost.mjs <一次性目录> <起几次命令> <开几次连接>
import { randomUUID } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import net from 'node:net'
import { join } from 'node:path'
import { createEgressProxy } from '@omne-harness/egress-proxy'
import {
  acquisitionRef,
  destinationAt,
  originRef,
} from '@omne-harness/execution-environment-contract'
import { createMemoryResourceLedger } from '@omne-harness/execution-environment-contract/testing'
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

const DESTINATIONS = 3
const DOORS = { from: 43_900, count: 8 }

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'0'.repeat(26)}`, account: `acc_${'0'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('the tenant of the suite')
const tenant = parsed.value

async function timed(work) {
  const began = performance.now()
  await work()
  return performance.now() - began
}

/** Starts `/usr/bin/true` in a lease of its own, as a call does, and waits until it is over. */
async function start(provider, kind, directory) {
  const scope = { ref: 'cost' }
  const origin = originRef(randomUUID())
  const binding = { kind, scope, origin }
  const filesScope = { write: directory }
  const got = await provider.acquire({
    acquisition: acquisitionRef(randomUUID()),
    origin,
    scope,
    tenant,
    ledger: createMemoryResourceLedger().ledger,
    placement: {
      kind: 'placement',
      requirement: {
        allowedBindings: [binding],
        facilities: ['command'],
        isolation: provider.isolation,
      },
      binding,
      provider: {
        name: provider.name,
        generation: provider.generation,
        version: provider.version,
      },
      continuity: provider.continuity,
      quotaDomain: provider.quotaDomain,
      ...(kind === 'stateless_sandbox' ? { filesScope } : {}),
    },
  })
  if (got.kind !== 'acquired') throw new Error(`no lease: ${JSON.stringify(got)}`)
  const command = got.lease.facility('command')
  const started = await command?.start({
    requestId: randomUUID(),
    access: { principal: 'cost', tenant },
    origin,
    binding,
    executable: '/usr/bin/true',
    args: [],
    cwd: directory,
    env: {},
    outputMode: 'separate',
  })
  if (started?.kind !== 'done') throw new Error(`not started: ${JSON.stringify(started)}`)
  for await (const _ of started.value.output);
  const outcome = await started.value.result
  if (outcome.kind !== 'completed' || outcome.exit.kind !== 'code' || outcome.exit.code !== 0)
    throw new Error(`not done: ${JSON.stringify(outcome)}`)
  await got.lease.release()
}

const listening = server =>
  new Promise(settle => server.listen(0, '127.0.0.1', () => settle(server.address().port)))

/** What this computer is said to go out by. It takes every name, says it is through, and gives each byte back. */
async function openAbove() {
  const server = net.createServer(client => {
    client.setNoDelay(true)
    client.on('error', () => undefined)
    client.once('data', () => {
      client.write('HTTP/1.1 200 OK\r\n\r\n')
      client.on('data', bytes => client.write(bytes))
    })
  })
  return { port: await listening(server), close: () => server.close() }
}

/** Opens a connection to a destination by this port and has one byte come back over it. */
const connect = (to, by) =>
  new Promise((settle, fail) => {
    const socket = net.connect(by, '127.0.0.1')
    let isOpen = false
    socket.setNoDelay(true)
    socket.on('error', fail)
    socket.on('close', () => fail(new Error(`${to} was closed`)))
    socket.once('connect', () => socket.write(`CONNECT ${to} HTTP/1.1\r\n\r\n`))
    socket.on('data', () => {
      if (isOpen) {
        settle()
        socket.destroy()
      } else {
        isOpen = true
        socket.write('.')
      }
    })
  })

async function connections(proxy, above, count) {
  const places = Array.from({ length: DESTINATIONS }, (_, index) =>
    destinationAt(`place-${index}.example`, 443),
  )
  let asked = 0
  const ask = async () => {
    asked += 1
    return { kind: 'open', because: 'the cost of it' }
  }
  const door = await proxy.open({ holder: { id: 'cost', ask }, write: async () => undefined })
  if (door === undefined) throw new Error('the proxy gives no door')
  try {
    for (const { key } of places) await connect(key, door.port)
    const pairs = []
    for (let turn = 0; turn < count; turn += 1) {
      const { key } = places[turn % places.length]
      const plain = await timed(() => connect(key, above.port))
      pairs.push({ plain, confined: await timed(() => connect(key, door.port)) })
    }
    return { pairs, asked }
  } finally {
    await door.close()
  }
}

async function run(dataDirectory, tier) {
  const directory = await realpath(dataDirectory)
  const work = join(directory, 'work')
  const home = join(directory, 'home')
  await Promise.all([work, home].map(path => mkdir(path, { recursive: true })))
  const host = name =>
    createHostFilesProvider({
      domain: createHostFilesDomain(),
      stateDirectory: join(directory, name),
    })
  const plain = host('host')
  const backend = await createSeatbeltBackend({ doors: DOORS.count })
  const above = await openAbove()
  const proxy = createEgressProxy({
    ports: DOORS,
    limits: { holdMs: 5_000, connections: 256 },
    upstream: { host: '127.0.0.1', port: above.port, bypass: [] },
  })
  const confined = createSandboxProvider({
    host: host('confined'),
    backend,
    proxy,
    capacity: DOORS.count,
    record: async () => undefined,
    machine: {
      home,
      hidden: secretPlaces(home),
      installed: installedPlaces(home),
      cacheOf: async () => null,
      listening: createListeningReader(),
      isOwn: isOwnProcess,
    },
  })
  try {
    // The rules of a place are compiled at its first start and kept: that one is not what a start costs.
    await start(confined, 'stateless_sandbox', work)
    await start(plain, 'host_machine', work)
    const starts = []
    for (let turn = 0; turn < tier.starts; turn += 1) {
      const direct = await timed(() => start(plain, 'host_machine', work))
      starts.push({
        plain: direct,
        confined: await timed(() => start(confined, 'stateless_sandbox', work)),
      })
    }
    const { pairs, asked } = await connections(proxy, above, tier.connections)
    return { starts, connections: pairs, asked }
  } finally {
    await Promise.all([confined.retire(), plain.retire()])
    await proxy.close()
    above.close()
    await backend.close()
  }
}

const [directory, starts, links] = process.argv.slice(2)
process.stdout.write(
  JSON.stringify(await run(directory, { starts: Number(starts), connections: Number(links) })),
)
