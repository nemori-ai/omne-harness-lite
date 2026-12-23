import { describe, expect, it } from 'vitest'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import { createSchemaProvider } from '@omne-harness/schema-provider'
import type { ToolAvailability, ToolReleaseTargeter } from '@omne-harness/tool-contract'
import {
  DEFAULT_RELEASE_DETAIL_POLICY,
  defineCommandTool,
  defineToolOperation,
  type ToolImplementationModule,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { ordinaryReturnFixture } from '@omne-harness/tool-contract/testing'
import { createLocalReleaseDetails, type ReleaseDetailAttach } from '@omne-harness/tool-host-local'
import { authorAccess, authorAuthority, loadAuthor, unbox } from './author-values.ts'
import { fiberedRegistry, scriptedVerifier } from './binding-values.ts'
import { adoption, request } from './coordinator-values.ts'

type Args = Readonly<{ title: string }>

function operation(releaseTarget?: ToolReleaseTargeter<Args>) {
  const definition = request().availability
  if (definition.kind !== 'available' || definition.definition.kind !== 'function')
    throw new Error('function fixture')
  const made = defineToolOperation<
    Args,
    unknown,
    unknown,
    ContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: definition.definition.parameters },
    returns: ordinaryReturnFixture(adoption('codec')),
    author: {
      kind: 'ordinary',
      parameters: {
        adoption: adoption('parameters'),
        parse: args => {
          const value = JSON.parse(args.effective) as { title?: unknown }
          return typeof value.title === 'string'
            ? succeed({ title: value.title })
            : fail({ kind: 'invalid', reason: 'title' })
        },
      },
      waits: [],
      executor: { execute: async () => ({ kind: 'final' }) as never },
      codec: {
        adoption: adoption('codec'),
        encode: () => succeed(new Uint8Array()),
        decode: () => succeed({}),
      },
      output: { adoption: adoption('output'), check: ({ value }) => succeed(value) },
      renderer: { render: () => succeed('done') },
      program: { kind: 'none' },
    },
    ...(releaseTarget === undefined ? {} : { releaseTarget }),
  })
  return unbox(made)
}

function probeModule(
  releaseTarget: ToolReleaseTargeter<Args>,
): ToolImplementationModule<unknown, ContentBlock> {
  return {
    executor: { ...adoption('executor'), owner: 'conformance' },
    createAuthor() {
      const declarations = request().availability
      if (declarations.kind !== 'available') throw new Error('available fixture')
      return defineCommandTool({
        implementation: {
          description: 'A test tool whose act command lands on a site',
          backgroundAllowed: false,
          declarations: declarations.definition.declarations,
        },
        encoding: 'wrapped',
        commands: {
          act: {
            summary: 'Act on a site.',
            operation: operation(releaseTarget),
            release: { gate: null, target: true },
          },
          peek: { summary: 'Read the last message.', operation: operation() },
        },
      })
    },
  }
}

async function targetsOf(
  releaseTarget: ToolReleaseTargeter<Args>,
  built: Readonly<{
    absent?: true
    timeoutMs?: number
    attach?: ReleaseDetailAttach<unknown>
  }> = {},
) {
  const loaded = unbox(await loadAuthor(probeModule(releaseTarget)))
  const { registry } = fiberedRegistry(scriptedVerifier([authorAuthority]))
  unbox(registry.register({ ...authorAccess, authority: authorAuthority, loaded }))
  const availability: Extract<ToolAvailability, { kind: 'available' }> = {
    kind: 'available',
    definition: loaded.definition,
    executor: loaded.executor,
    layer: loaded.key.layer,
  }
  const details = createLocalReleaseDetails({
    registry: () => (built.absent === true ? undefined : registry),
    provider: createSchemaProvider({
      maxSnapshots: 8,
      maxConstructDepth: 32,
      maxConstructNodes: 4096,
      maxAttempts: 1,
      failureBackoffMs: 0,
    }),
    policy: { ...DEFAULT_RELEASE_DETAIL_POLICY, timeoutMs: built.timeoutMs ?? 2000 },
    ...(built.attach === undefined ? {} : { attach: built.attach }),
  })
  return (command: string, params: unknown) =>
    details.target({
      ...authorAccess,
      availability,
      command,
      effectiveArguments: JSON.stringify({ command, params }),
    })
}

const SITE = { key: 'https://a.test', rows: [{ label: '网站', value: 'https://a.test' }] } as const
const reading: ToolReleaseTargeter<Args> = async ({ arguments: args }) =>
  args.title === 'here'
    ? { kind: 'target', ...SITE }
    : args.title === 'down'
      ? { kind: 'unavailable', reason: 'the site cannot be read now' }
      : args.title === 'busy'
        ? { kind: 'unavailable', reason: 'the site is busy', later: true }
        : { kind: 'none' }

describe('Tool asks the implementer where one call lands, and only reads', () => {
  it('lands a command not declared to land on a target on none, and asks nothing', async () => {
    let asked = 0
    const target = await targetsOf(async input => {
      asked += 1
      return reading(input)
    })
    expect(await target('peek', { title: 'here' })).toEqual({ kind: 'none' })
    expect(asked).toBe(0)
  })

  it('gives each of the three readings of a declared command as its function reads it', async () => {
    const target = await targetsOf(reading)
    expect(await target('act', { title: 'here' })).toEqual({ kind: 'target', ...SITE })
    expect(await target('act', { title: 'elsewhere' })).toEqual({ kind: 'none' })
    expect(await target('act', { title: 'down' })).toEqual({
      kind: 'unavailable',
      reason: 'the site cannot be read now',
    })
    expect(await target('act', { title: 'busy' })).toEqual({
      kind: 'unavailable',
      reason: 'the site is busy',
      later: true,
    })
  })

  it('lands a call whose arguments its command cannot read on none', async () => {
    const target = await targetsOf(reading)
    expect(await target('act', { title: 5 })).toEqual({ kind: 'none' })
  })

  it.each([
    ['an empty key', { kind: 'target', key: '', rows: SITE.rows }, 'key'],
    ['no rows', { kind: 'target', key: SITE.key, rows: [] }, 'rows'],
    ['a field it does not know', { kind: 'none', site: 'x' }, 'unknown-field'],
    ['a kind it does not know', { kind: 'maybe' }, 'kind'],
    ['a later that is not true', { kind: 'unavailable', reason: 'x', later: false }, 'later'],
  ] as const)('cannot read a target given with %s', async (_name, given, reason) => {
    const target = await targetsOf(async () => given as never)
    expect(await target('act', { title: 'here' })).toEqual({ kind: 'unavailable', reason })
  })

  it('says a target it cannot read past its time or with no registry may be read later, and one whose function throws may not', async () => {
    expect(
      await (
        await targetsOf(() => new Promise(() => {}), { timeoutMs: 20 })
      )('act', { title: 'here' }),
    ).toEqual({ kind: 'unavailable', reason: 'timeout', later: true })
    const threw = await targetsOf(async () => {
      throw new Error('boom')
    })
    expect(await threw('act', { title: 'here' })).toEqual({ kind: 'unavailable', reason: 'threw' })
    expect(await (await targetsOf(reading, { absent: true }))('act', { title: 'here' })).toEqual({
      kind: 'unavailable',
      reason: 'no-registry',
      later: true,
    })
  })

  it('attaches what the function reads under its own signal and detaches it after', async () => {
    const attached: unknown[] = []
    let detached = 0
    let signal: AbortSignal | undefined
    const target = await targetsOf(
      async input => {
        signal = input.signal
        return reading(input)
      },
      {
        attach: input => {
          attached.push({ name: input.name, signal: input.signal })
          return () => {
            detached += 1
          }
        },
      },
    )
    expect(await target('act', { title: 'here' })).toEqual({ kind: 'target', ...SITE })
    expect(attached).toEqual([{ name: expect.any(String), signal }])
    expect(signal?.aborted).toBe(true)
    expect(detached).toBe(1)
  })
})
