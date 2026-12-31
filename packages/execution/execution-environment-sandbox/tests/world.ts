import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  acquisitionRef,
  originRef,
  type CommandOutcome,
  type EnvironmentProvider,
  type FilesScope,
  type ProcessHandle,
  type ProviderAcquireInput,
  type TerminalRef,
} from '@omne-harness/execution-environment-contract'
import { createMemoryResourceLedger } from '@omne-harness/execution-environment-contract/testing'
import {
  createHostFilesDomain,
  createHostFilesProvider,
} from '@omne-harness/execution-environment-host-local'
import {
  createEgressProxy,
  type ConnectionRecord,
  type UpstreamSetting,
} from '@omne-harness/egress-proxy'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  createListeningReader,
  createSandboxProvider,
  createSeatbeltBackend,
  installedPlaces,
  isOwnProcess,
  secretPlaces,
  type SandboxBackend,
} from '@omne-harness/execution-environment-sandbox'

const parsed = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)
if (!parsed.ok) throw new Error('tenant fixture')
export const tenant = parsed.value
export const scopeRef = (ref: string) => ({ ref }) as ProviderAcquireInput['scope']

type More = Partial<Pick<ProviderAcquireInput, 'reach' | 'opened' | 'retention'>>
export type Ran = Readonly<{ said: string; outcome: CommandOutcome }>

async function ranBy(handle: ProcessHandle): Promise<Ran> {
  let said = ''
  for await (const { data } of handle.output) said += Buffer.from(data).toString()
  return { said: said.trim(), outcome: await handle.result }
}

/** Who keeps what a call leaves running, for one line of work. */
export function keeping(line: string) {
  const released = new AbortController()
  return {
    end: () => released.abort(),
    retention: {
      scope: scopeRef(line),
      ledger: createMemoryResourceLedger().ledger,
      processes: createMemoryResourceLedger().ledger,
      released: released.signal,
    },
  }
}

let worlds = 0
/** A made-up person on this machine: a home with keys and sign-ins that open nothing, the state of this system, a workspace. */
export async function sandboxWorld(
  options: Readonly<{
    capacity?: number
    backend?: (own: SandboxBackend) => SandboxBackend
    upstream?: UpstreamSetting
  }> = {},
) {
  const root = await realpath(await mkdtemp('/private/tmp/omne-world-'))
  const home = join(root, 'home')
  const state = join(home, 'Library', 'omne')
  const places = {
    work: join(home, 'work'),
    documents: join(home, 'Documents'),
    ssh: join(home, '.ssh'),
    assets: join(state, 'assets'),
    storage: join(state, 'storage'),
    ownWork: join(state, 'workspace', 'default'),
    otherWork: join(state, 'workspace', 'other'),
    cache: join(state, 'sandbox-cache'),
  }
  await Promise.all(Object.values(places).map(path => mkdir(path, { recursive: true })))
  await Promise.all(
    [
      [join(places.ssh, 'id_ed25519'), 'PLANTED-KEY\n'],
      [join(home, '.netrc'), 'PLANTED-LOGIN\n'],
      [join(home, '.zshrc'), 'export A=1\n'],
      [join(places.documents, 'plan.md'), 'plan\n'],
      [join(places.storage, 'db'), 'PLANTED-STATE\n'],
      [join(places.assets, 'tool.sh'), 'echo from-a-skill\n'],
      [join(places.otherWork, 'theirs'), 'PLANTED-OTHER\n'],
    ].map(([path, text]) => writeFile(path!, text!)),
  )
  const capacity = options.capacity ?? 8
  const own = await createSeatbeltBackend({ doors: capacity })
  worlds += 1
  const records: ConnectionRecord[] = []
  const proxy = createEgressProxy({
    ports: { from: 44_000 + ((process.pid * 16 + worlds) % 280) * 16, count: capacity },
    limits: { holdMs: 5_000, connections: 256 },
    ...(options.upstream === undefined ? {} : { upstream: options.upstream }),
  })
  const backend = options.backend?.(own) ?? own
  const read = createListeningReader()
  const domain = createHostFilesDomain()
  const provider: EnvironmentProvider = createSandboxProvider({
    host: createHostFilesProvider({
      domain,
      stateDirectory: join(root, 'host'),
    }),
    backend,
    capacity,
    proxy,
    record: async line => void records.push(line),
    machine: {
      home,
      hidden: [
        ...secretPlaces(home),
        {
          root: state,
          as: 'absent',
          shown: [places.assets],
          mayHold: [join(state, 'workspace'), places.cache],
        },
      ],
      installed: installedPlaces(home),
      cacheOf: async () => places.cache,
      listening: read,
      isOwn: isOwnProcess,
    },
  })

  async function acquire(filesScope?: FilesScope, more: More = {}) {
    const scope = more.retention?.scope ?? scopeRef('world')
    const binding = {
      kind: 'stateless_sandbox',
      scope,
      origin: originRef('world'),
    } as const
    const origin = originRef(randomUUID())
    const input: ProviderAcquireInput = {
      acquisition: acquisitionRef(randomUUID()),
      origin,
      scope,
      tenant,
      ledger: createMemoryResourceLedger().ledger,
      placement: {
        kind: 'placement',
        requirement: {
          allowedBindings: [binding],
          facilities: ['command', 'terminal'],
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
        ...(filesScope === undefined ? {} : { filesScope }),
      },
      ...more,
    }
    const got = await provider.acquire(input)
    if (got.kind !== 'acquired') return got
    const command = got.lease.facility('command')
    if (command === undefined) throw new Error('no command facility')
    const start = (script: string, cwd = places.work, env: Record<string, string> = {}) =>
      command.start({
        requestId: randomUUID(),
        access: { principal: 'world', tenant },
        origin,
        binding,
        executable: '/bin/bash',
        args: ['-c', script],
        cwd,
        env: { HOME: home, PATH: process.env['PATH'] ?? '/usr/bin:/bin', ...env },
        outputMode: 'separate',
      })
    const run = async (...given: Parameters<typeof start>): Promise<Ran> => {
      const started = await start(...given)
      if (started.kind !== 'done') throw new Error(`not started: ${JSON.stringify(started)}`)
      return ranBy(started.value)
    }
    const terminal = got.lease.facility('terminal')
    if (terminal === undefined) throw new Error('no terminal facility')
    const request = () => ({
      requestId: randomUUID(),
      access: { principal: 'world', tenant },
      origin,
      binding,
    })
    /** Opens one, or takes one up that an earlier call opened. */
    const terminalOf = async (known?: TerminalRef) => {
      const env = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' }
      const opened =
        known === undefined
          ? await terminal.create({ ...request(), cwd: places.work, env, retain: 'scope' })
          : await terminal.retention!.attach({ ...request(), terminal: known })
      if (opened.kind !== 'done') throw new Error(`no terminal: ${JSON.stringify(opened)}`)
      const { terminal: ref } = opened.value
      return {
        ref,
        async run(script: string, env?: Record<string, string>): Promise<Ran> {
          const started = await terminal.execute({
            ...request(),
            terminal: ref,
            script,
            ...(env && { env }),
          })
          if (started.kind !== 'done') throw new Error(`not run: ${JSON.stringify(started)}`)
          return ranBy(started.value)
        },
        close: () => terminal.close({ ...request(), terminal: ref }),
      }
    }
    return { ...got, input, start, run, command, terminal, request, terminalOf }
  }

  /** One command in a sandbox of its own, which may write the workspace and read the rest. */
  async function once(
    script: string,
    filesScope: FilesScope = { write: places.work },
    cwd?: string,
  ) {
    const got = await acquire(filesScope)
    if (got.kind !== 'acquired') throw new Error(`not acquired: ${JSON.stringify(got)}`)
    try {
      return await got.run(script, cwd)
    } finally {
      await got.lease.release()
    }
  }

  return {
    root,
    home,
    state,
    ...places,
    backend: own,
    provider,
    proxy,
    records,
    maintain: () => domain.maintain(),
    acquire,
    once,
    async close() {
      await provider.retire()
      await proxy.close()
      await own.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}
export type SandboxWorld = Awaited<ReturnType<typeof sandboxWorld>>
