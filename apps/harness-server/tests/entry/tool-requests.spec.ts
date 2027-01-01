import { Service, type Context } from '@deepseek-ai/cordis'
import { switchWorkspaceToolModule } from '@omne-harness/workspace-tools'
import { relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { executionScopeBindingKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import type { PrincipalIssuer } from '@omne-harness/identity'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { ScopeBindingSource } from '@omne-harness/runtime-context-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import type { FilesScope } from '@omne-harness/execution-environment-contract'
import type { SessionFaces, WorkSnapshot } from '@omne-harness/session-contract'
import { SessionService } from '@omne-harness/session-cordis-contract/cordis'
import {
  pinnedFiles,
  type ToolAvailability,
  type ToolCatalog,
  type ToolDefinition,
  type ToolInvokeRequest,
} from '@omne-harness/tool-contract'
import { toolCatalogKey } from '@omne-harness/tool-cordis-contract/cordis'
import {
  deriveDefinition,
  judgeToolDefinition,
  judgeToolInvokeRequest,
} from '@omne-harness/tool-contract/provider'
import {
  askToolModule,
  filesToolModule,
  shellToolModule,
  todoItemsToolModule,
  toolsToolModule,
} from '@omne-harness/tool-definitions'
import { sessionWorkIssuerOf } from '../../src/entry/principals.ts'
import { releaseOf } from '../../src/entry/tool-release.ts'
import { governanceOf } from '../../src/entry/tool-release-manifest.ts'
import {
  callOf,
  createReleaseToolRequests,
  releaseToolRequestsOf,
  TOOL_REQUESTS_OWNER,
  type ReleaseToolRequests,
  type ToolRequestPorts,
} from '../../src/entry/tool-requests.ts'
import { ToolOperatorSettingsImpl } from '../../src/rows/tool-host/operator-settings.ts'
import { toolRuntimeHolder } from '../../src/rows/tool-runtime/holder.ts'
import { runToolScope } from '../../src/rows/tool-runtime/scope.ts'
import { TEST_CONSTRUCTION, entryOf, releaseFixture, tree } from '../rows/tool-host/support.ts'
import { fixtureTenant, okOf } from './support.ts'
import { commandReads, factsRead } from '../support/command-reads.ts'

const SCOPE = okOf(decodeScopeRef({ ref: 'session-scope:tool-b-test' }), 'scope')
const TENANT_A = fixtureTenant('a')
const TENANT_B = fixtureTenant('b')

function json(text: string): JsonValue {
  const read = readJsonText(text, {
    maxBytes: 4096,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 64,
    maxStringLength: 1024,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('fixture: not JSON')
  return read.value
}

async function world() {
  const fixture = await releaseFixture()
  const release = releaseOf(fixture.root)
  if (release.kind !== 'trusted') throw new Error('fixture: release snapshot unavailable')
  const definitions = new Map<string, ToolDefinition>()
  const facts = {
    Shell: okOf(shellToolModule.createAuthor(tree(TEST_CONSTRUCTION.Shell)), 'Shell').facts,
    Files: okOf(filesToolModule.createAuthor(tree(TEST_CONSTRUCTION.Files)), 'Files').facts,
    Ask: okOf(askToolModule.createAuthor(tree(TEST_CONSTRUCTION.Ask)), 'Ask').facts,
    TodoItems: okOf(
      todoItemsToolModule.createAuthor(tree(TEST_CONSTRUCTION.TodoItems)),
      'TodoItems',
    ).facts,
    Tools: okOf(toolsToolModule.createAuthor(tree(TEST_CONSTRUCTION.Tools)), 'Tools').facts,
    SwitchWorkspace: okOf(
      switchWorkspaceToolModule.createAuthor(tree({ resultMaxBytes: 4096 })),
      'SwitchWorkspace',
    ).facts,
  }
  for (const name of ['Shell', 'Files', 'Ask', 'TodoItems', 'Tools', 'SwitchWorkspace'] as const)
    definitions.set(
      name,
      okOf(
        judgeToolDefinition(
          deriveDefinition(governanceOf(entryOf(fixture.manifest, name)), facts[name]),
        ),
        'definition',
      ),
    )
  const issue = sessionWorkIssuerOf(fixture.env)
  const principalA = okOf(issue({ tenant: TENANT_A, session: 'ses-a' }), 'issue A')
  const principalB = okOf(issue({ tenant: TENANT_B, session: 'ses-b' }), 'issue B')
  const inspect: ToolCatalog<unknown>['inspect'] = async input => {
    const definition = definitions.get(input.name)
    if (definition === undefined)
      return fail({ kind: 'invalid', field: 'name', reason: 'unknown-tool' })
    const availability: ToolAvailability = {
      kind: 'available',
      definition,
      executor: entryOf(fixture.manifest, input.name).module.executor,
      layer: { kind: 'official' },
    }
    return succeed(availability)
  }
  const catalog: ToolCatalog<unknown> = {
    inspect,
    inspectEach: async input =>
      succeed(
        await Promise.all(input.names.map(name => inspect({ ...input, name, command: null }))),
      ),
    usage: async () => fail({ kind: 'unavailable', dependency: 'test', diagnostic: 'unused' }),
    search: async () => fail({ kind: 'unavailable', dependency: 'test', diagnostic: 'unused' }),
  }
  const snapshot = {
    contextScopes: [{ generation: '1', scope: SCOPE.ref, operation: 'op-1', ended: null }],
  } as unknown as WorkSnapshot
  const bindings: ScopeBindingSource = {
    lookup: async scope =>
      scope.ref === SCOPE.ref ? { kind: 'bound', tenant: TENANT_A } : { kind: 'unbound' },
  }
  const ports: ToolRequestPorts = {
    verifier: () => fixture.root.get('principalVerifier'),
    catalog: () => catalog,
    readWork: async () => succeed(snapshot),
    scopeBinding: () => bindings,
    release: () => releaseOf(fixture.root),
    operatorSettings: () => ({}),
    tenantSettings: async () => succeed({}),
    commands: factsRead({
      attendance: 'attended',
      humanInteraction: true,
      child: false,
      deepest: false,
    }),
    workingDirectory: async () =>
      succeed({ state: 'default', directory: '/srv/default', files: {} }),
  }
  return { fixture, ports, principalA, principalB, snapshot, definitions }
}

const EXECUTE = '{"command":"execute","intent":"test call","params":{"script":"echo tool-b"}}'
const LIST_TODOS = '{"command":"list","params":{}}'
const SEARCH_TOOLS = '{"command":"search","params":{"query":"echo"}}'

function actionInput(principal: unknown, tenant = TENANT_A, name = 'Shell', args = EXECUTE) {
  return {
    principal,
    tenant,
    execution: 'exec-1',
    action: 'step-1/tool/0',
    original: {
      kind: 'tool_call',
      id: 'block-1',
      visibility: 'model',
      callId: 'call-1',
      name,
      arguments: json(args),
    },
    effectiveArguments: args,
    consumer: {
      owner: '@omne-harness/agent',
      work: 'exec-1',
      position: 'step-1/tool/0',
      purpose: 'action',
    },
  } as unknown as Parameters<ReturnType<typeof createReleaseToolRequests>['describe']>[0]
}

function parsedWorkspace(text: string) {
  const parsed = workspaceCodec.parse(text)
  return parsed.ok ? succeed(parsed.value) : fail('not a workspace')
}

async function prepared(ports: ToolRequestPorts, principal: unknown, tenant = TENANT_A) {
  return preparedBy(createReleaseToolRequests(ports), principal, tenant)
}

async function preparedBy(source: ReleaseToolRequests, principal: unknown, tenant = TENANT_A) {
  const input = actionInput(principal, tenant)
  const described = await source.describe(input)
  if ('failure' in described) return described
  if (described.ok.kind === 'answered') throw new Error(`describe answered: ${described.ok.text}`)
  return source.prepare({ ...input, definition: described.ok.definition.adoption })
}

describe('the trusted Tool request source', () => {
  it('selects the command from the call: a known command routes there, any other call is answered with the guide', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests(ports)
    const request = async (args: string) => {
      const input = actionInput(principalA, TENANT_A, 'Shell', args)
      const described = await source.describe(input)
      if ('failure' in described || described.ok.kind === 'answered') return described
      return source.prepare({ ...input, definition: described.ok.definition.adoption })
    }
    expect(await request('{"command":"info","params":{}}')).toMatchObject({
      ok: { command: 'info' },
    })
    expect(await request('{"command":"info","params":[]}')).toMatchObject({
      ok: { command: 'info' },
    })
    const unknown = await request('{"command":"nope"}')
    expect(unknown).toMatchObject({ ok: { kind: 'answered' } })
    const text = 'ok' in unknown && 'text' in unknown.ok ? unknown.ok.text : ''
    expect(text.split('\n')[0]).toBe('Shell: there is no command "nope".')
    expect(text).toContain('\nexecute {script, terminal?')
    expect(await request('{"script":"echo"}')).toMatchObject({
      ok: {
        kind: 'answered',
        text: expect.stringMatching(/^Shell: the arguments name no command\./),
      },
    })
  })

  it('AG-33 says of each call whether it may run beside the others: from the readOnly of its command, and for Tools execute from the command it carries', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests(ports)
    const beside = async (name: string, args: string) => {
      const described = await source.describe(actionInput(principalA, TENANT_A, name, args))
      if ('failure' in described || described.ok.kind !== 'tool')
        throw new Error(JSON.stringify(described))
      return described.ok.concurrent
    }
    const carried = (name: string, command: string, args: object) =>
      JSON.stringify({ command: 'execute', params: { name, command, arguments: args } })
    expect(await beside('Shell', '{"command":"info","params":{}}')).toBe(true)
    expect(await beside('Shell', EXECUTE)).toBe(false)
    expect(await beside('TodoItems', LIST_TODOS)).toBe(true)
    expect(await beside('TodoItems', '{"command":"add","params":{"text":"x"}}')).toBe(false)
    expect(await beside('Tools', SEARCH_TOOLS)).toBe(true)
    expect(await beside('Tools', carried('Files', 'read', { path: 'a.txt' }))).toBe(true)
    expect(await beside('Tools', carried('Files', 'write', { path: 'a.txt', text: '' }))).toBe(
      false,
    )
    expect(await beside('Tools', carried('Nowhere', 'read', {}))).toBe(false)
    expect(await beside('Tools', carried('Files', 'no-such-command', {}))).toBe(false)
  })

  it('lets the domain of a release tool answer one call before anybody is asked, whichever way the call comes', async () => {
    const { ports, principalA } = await world()
    const asked: unknown[] = []
    const source = createReleaseToolRequests({
      ...ports,
      async answeredByDomain({ tenant, tool, command, params }) {
        asked.push([tenant === TENANT_A, tool, command, JSON.parse(writeJsonText(params))])
        return tool === 'Files' ? 'use another way' : null
      },
    })
    const kindOf = async (name: string, args: string) => {
      const described = await source.describe(actionInput(principalA, TENANT_A, name, args))
      if ('failure' in described) throw new Error(JSON.stringify(described))
      return described.ok
    }
    const read = { command: 'read', params: { path: 'a.txt' } }
    const carried = { name: 'Files', command: 'read', arguments: { path: 'a.txt' } }
    const answered = { kind: 'answered', text: 'use another way' }
    expect(await kindOf('Files', JSON.stringify(read))).toEqual(answered)
    expect(await kindOf('Tools', JSON.stringify({ command: 'execute', params: carried }))).toEqual(
      answered,
    )
    expect(await kindOf('Shell', EXECUTE)).toMatchObject({ kind: 'tool' })
    expect(asked).toEqual([
      [true, 'Files', 'read', { path: 'a.txt' }],
      [true, 'Files', 'read', { path: 'a.txt' }],
      [true, 'Shell', 'execute', { script: 'echo tool-b' }],
    ])
    await kindOf(
      'Tools',
      JSON.stringify({ command: 'execute', params: { ...carried, name: 'Nowhere' } }),
    )
    expect(asked).toHaveLength(3)
  })

  it('answers an execute without an intent with the usage, and never prepares it (C5)', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests(ports)
    const describe = (args: string) =>
      source.describe(actionInput(principalA, TENANT_A, 'Shell', args))
    const missing = await describe('{"command":"execute","params":{"script":"pnpm build"}}')
    expect(missing).toMatchObject({ ok: { kind: 'answered' } })
    const text = 'ok' in missing && 'text' in missing.ok ? missing.ok.text : ''
    expect(text.split('\n')[0]).toBe(
      'Shell: "execute" needs "intent": one line saying why you make this call.',
    )
    expect(text).toContain(
      'Usage: Shell {"command": "execute", "intent": "<one line: why you make this call>", "params": {script',
    )
    const multiline = await describe(
      '{"command":"execute","intent":"one\\ntwo","params":{"script":"pnpm build"}}',
    )
    expect(multiline).toMatchObject({
      ok: { kind: 'answered', text: expect.stringMatching(/^Shell: "intent" must be one line/) },
    })
  })

  it('fixes the label of the call from the envelope: intent, tool, command and preview (C2)', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests(ports)
    const labelOf = async (args: string) => {
      const input = actionInput(principalA, TENANT_A, 'Shell', args)
      const described = await source.describe(input)
      if ('failure' in described || described.ok.kind === 'answered') throw new Error('describe')
      const answer = await source.prepare({
        ...input,
        definition: described.ok.definition.adoption,
      })
      return (okOf(answer, 'prepare') as ToolInvokeRequest).label
    }
    expect(
      await labelOf(
        '{"command":"execute","intent":"build the front end","params":{"script":"pnpm build\\nls"}}',
      ),
    ).toEqual({
      intent: 'build the front end',
      tool: 'Shell',
      command: 'execute',
      preview: 'pnpm build',
    })
    expect(await labelOf('{"command":"info","params":{}}')).toEqual({
      intent: null,
      tool: 'Shell',
      command: 'info',
      preview: '',
    })
  })

  it('reads the time limits from the Shell settings before admission (C6)', async () => {
    const { ports, principalA } = await world()
    const limitsOf = async (
      args: string,
      operator = ports.operatorSettings,
      tenantSettings = ports.tenantSettings,
    ) => {
      const source = createReleaseToolRequests({
        ...ports,
        operatorSettings: operator,
        tenantSettings,
      })
      const input = actionInput(principalA, TENANT_A, 'Shell', args)
      const described = await source.describe(input)
      if ('failure' in described || described.ok.kind === 'answered') throw new Error('describe')
      return source.prepare({ ...input, definition: described.ok.definition.adoption })
    }
    const once = '{"command":"execute","intent":"build","params":{"script":"pnpm build"}}'
    const terminal =
      '{"command":"execute","intent":"build","params":{"script":"pnpm build","terminal":{"id":"t","generation":"g"}}}'
    const limits = (answer: Awaited<ReturnType<typeof limitsOf>>) =>
      (okOf(answer, 'prepare') as ToolInvokeRequest).limits
    expect(limits(await limitsOf(once))).toEqual({
      concurrency: null,
      scopeBudget: null,
      foregroundMs: null,
      backgroundAfterMs: 60_000,
    })
    const lowered = () => ({ backgroundAfterMs: 1500, foregroundMs: 9000 })
    expect(limits(await limitsOf(once, lowered))).toMatchObject({
      foregroundMs: 9000,
      backgroundAfterMs: 1500,
    })
    // What the tenant sets holds over the operator's, item by item, for its next call.
    expect(
      limits(await limitsOf(once, lowered, async () => succeed({ backgroundAfterMs: 5000 }))),
    ).toMatchObject({ foregroundMs: 9000, backgroundAfterMs: 5000 })
    // The tenant holds its permission for the tool beside its settings: that one sets no limit and spoils none.
    const permitted = async () => succeed({ run: { choice: 'deny' }, backgroundAfterMs: 5000 })
    expect(limits(await limitsOf(once, lowered, permitted))).toMatchObject({
      foregroundMs: 9000,
      backgroundAfterMs: 5000,
    })
    expect(
      await limitsOf(once, lowered, async () => fail('the settings of Shell are unavailable')),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
    // A call that may not go to the background gets no threshold, only the foreground limit.
    expect(limits(await limitsOf(terminal, lowered))).toMatchObject({
      foregroundMs: 9000,
      backgroundAfterMs: null,
    })
    expect(await limitsOf(once, () => undefined)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(await limitsOf(once, () => ({ backgroundAfterMs: 'soon' }))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(await limitsOf(once, () => ({ nothing: 1 }))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('does not read operator settings for a tool that declares none', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests({
      ...ports,
      operatorSettings: () => {
        throw new Error('read')
      },
      tenantSettings: () => {
        throw new Error('read')
      },
    })
    const input = actionInput(principalA, TENANT_A, 'Files', '{"command":"list","params":{}}')
    const described = await source.describe(input)
    if ('failure' in described || described.ok.kind === 'answered') throw new Error('describe')
    const answer = await source.prepare({ ...input, definition: described.ok.definition.adoption })
    expect((okOf(answer, 'prepare') as ToolInvokeRequest).limits).toMatchObject({
      foregroundMs: null,
      backgroundAfterMs: null,
    })
  })

  it('prepares the complete request of the admitted action, and it passes the public Tool judgement', async () => {
    const { ports, principalA, definitions } = await world()
    const answer = await prepared(ports, principalA)
    const request = okOf(answer, 'prepare') as ToolInvokeRequest
    expect(okOf(judgeToolInvokeRequest(request), 'judge')).toBeDefined()
    expect(request).toMatchObject({
      command: 'execute',
      arguments: {
        original: EXECUTE,
        effective: EXECUTE,
        complete: true,
      },
      requesterScope: SCOPE,
      scope: runToolScope(TENANT_A, actionInput(principalA).consumer),
      workspace: null,
      directory: { path: '/srv/default', roots: [], files: {} },
      resources: [],
      mode: 'foreground',
      consumer: { owner: '@omne-harness/agent', work: 'exec-1', purpose: 'action' },
    })
    expect(request.availability.definition).toEqual(definitions.get('Shell')?.adoption)
    expect(request.availability).toMatchObject({ name: 'Shell' })
    expect(request).not.toHaveProperty('environment')
  })

  it('keeps the course the tool settles with the call: what is said of it in the label, what its executor needs beside it', async () => {
    const { ports, principalA } = await world()
    const noted: unknown[] = []
    const made = async (
      settled: Awaited<ReturnType<NonNullable<ToolRequestPorts['courseOf']>>>,
    ) => {
      const courseOf: ToolRequestPorts['courseOf'] = async (call, access) => {
        noted.push([call.definition.name, call.effectiveArguments, access.tenant])
        noted.push(call.settings.get('backgroundAfterMs'))
        return settled
      }
      const request = okOf(await prepared({ ...ports, courseOf }, principalA), 'prepare')
      return request as ToolInvokeRequest
    }
    const note = 'It goes the usual way.'
    const plain = await made({ note })
    expect(plain.label).toMatchObject({ tool: 'Shell', note })
    expect(plain).not.toHaveProperty('course')
    expect(await made({ note, course: 'slowly' })).toMatchObject({ course: 'slowly' })
    expect((await made(undefined)).label).not.toHaveProperty('note')
    expect(noted.slice(0, 2)).toEqual([
      ['Shell', EXECUTE, TENANT_A],
      plain.limits.backgroundAfterMs,
    ])
  })

  it('pins the call to the working directory the coordinator reads for its session when the call is prepared', async () => {
    const { ports, principalA } = await world()
    const read: unknown[] = []
    const blog = 'wsp_00000000000000000000000001'
    const reading = (value: WorkingDirectory): ToolRequestPorts => ({
      ...ports,
      workingDirectory: async access => {
        read.push(access)
        return succeed(value)
      },
    })
    const attached = okOf(
      await prepared(
        reading({
          state: 'attached',
          workspace: blog,
          instance: 'wsi_blog',
          directory: '/srv/blog',
          files: { read: '/srv/blog', write: '/srv/blog' },
        }),
        principalA,
      ),
      'attached',
    ) as ToolInvokeRequest
    expect(attached.directory).toEqual({
      path: '/srv/blog',
      roots: [
        {
          path: '/srv/blog',
          workspace: {
            id: okOf(parsedWorkspace(blog), 'workspace'),
            instance: 'wsi_blog',
            root: '/srv/blog',
          },
        },
      ],
      files: { read: '/srv/blog', write: '/srv/blog' },
    })
    expect(okOf(judgeToolInvokeRequest(attached), 'judge').directory).toEqual(attached.directory)
    // It is read when the call is described, to answer a call that has none, and again to pin it.
    const access = { principal: principalA, tenant: TENANT_A, session: expect.any(String) }
    expect(read).toEqual([access, access])
  })

  describe('says with the call which workspace of its session it opens in', () => {
    const [shop, docs] = ['1', '2'].map(n => `wsp_${n.padStart(26, '0')}`) as [string, string]
    const instanceOf = (workspace: string) => workspace.replace('wsp_', 'wsi_')
    const placeOf = (workspace: string, name: string, more = {}) => ({
      member: name,
      name,
      purpose: '',
      main: name === 'shop',
      writable: true,
      ref: { kind: 'workspace', identity: workspace, scope: { instance: instanceOf(workspace) } },
      state: 'usable',
      directory: `/srv/${name}`,
      files: { read: `/srv/${name}`, write: `/srv/${name}` },
      ...more,
    })
    const both = {
      state: 'drb',
      drb: 'drb_1',
      directory: '/srv/shop',
      places: [placeOf(shop, 'shop'), placeOf(docs, 'docs')],
      files: { read: ['/srv/shop', '/srv/docs'], write: ['/srv/shop', '/srv/docs'] },
    } as unknown as WorkingDirectory
    const mainGone = {
      ...both,
      directory: undefined,
      places: [placeOf(shop, 'shop', { state: 'unusable', reason: 'gone' }), placeOf(docs, 'docs')],
    } as unknown as WorkingDirectory
    const shell = (params: object) =>
      JSON.stringify({
        command: 'execute',
        intent: 'wait',
        params: { script: 'sleep 9', ...params },
      })
    const forwarded = (params: object) =>
      JSON.stringify({
        command: 'execute',
        params: {
          name: 'Shell',
          command: 'execute',
          intent: 'wait',
          arguments: { script: 'sleep 9', ...params },
        },
      })
    const openedIn = async (at: WorkingDirectory, name: string, args: string) => {
      const { ports, principalA } = await world()
      const source = createReleaseToolRequests({
        ...ports,
        workingDirectory: async () => succeed(at),
      })
      const input = actionInput(principalA, TENANT_A, name, args)
      const described = await source.describe(input)
      if ('failure' in described || described.ok.kind === 'answered') throw new Error('describe')
      const answer = await source.prepare({
        ...input,
        definition: described.ok.definition.adoption,
      })
      const request = okOf(answer, 'prepare') as ToolInvokeRequest
      expect(okOf(judgeToolInvokeRequest(request), 'judge').label).toEqual(request.label)
      return request.label.openedIn
    }
    const inShop = { workspace: shop, instance: instanceOf(shop) }
    const inDocs = { workspace: docs, instance: instanceOf(docs) }

    it.each<[string, WorkingDirectory, string, string, unknown]>([
      ['a command, in the main one', both, 'Shell', shell({}), inShop],
      ['a command that names another', both, 'Shell', shell({ cwd: '/srv/docs/api' }), inDocs],
      ['one named from the main one', both, 'Shell', shell({ cwd: '../docs' }), inDocs],
      ['one sent through Tools', both, 'Tools', forwarded({ cwd: '/srv/docs' }), inDocs],
      ['one that names none, through Tools', both, 'Tools', forwarded({}), inShop],
      ['one outside all of them', both, 'Shell', shell({ cwd: '/srv' }), undefined],
      ['one sent to a terminal', both, 'Shell', shell({ terminal: 't-1' }), undefined],
      ['no main one now', mainGone, 'Shell', shell({ cwd: relative('.', '/srv/docs') }), undefined],
      [
        'another while there is no main one',
        mainGone,
        'Shell',
        shell({ cwd: '/srv/docs' }),
        inDocs,
      ],
      ['a call that starts no command', both, 'Files', '{"command":"list","params":{}}', undefined],
      ['a call in no workspace', both, 'TodoItems', LIST_TODOS, undefined],
    ])('%s', async (_name, at, tool, args, expected) => {
      expect(await openedIn(at, tool, args)).toEqual(expected)
    })
  })

  describe('the files a call may read and write, pinned when it is prepared (table two)', () => {
    const blog = 'wsp_00000000000000000000000001'
    const attachedTo = (files: FilesScope): WorkingDirectory => ({
      state: 'attached',
      workspace: blog,
      instance: 'wsi_blog',
      directory: '/srv/blog',
      files,
    })

    it.each<[FilesScope]>([
      [{ read: '/srv/blog', write: '/srv/blog' }],
      [{ write: '/srv/blog' }],
      [{}],
    ])('a session with a usable workspace pins the reach its block holds: %j', async files => {
      const { ports, principalA } = await world()
      const source: ToolRequestPorts = {
        ...ports,
        workingDirectory: async () => succeed(attachedTo(files)),
      }
      const request = okOf(await prepared(source, principalA), 'prepared') as ToolInvokeRequest
      expect(request.directory?.files).toEqual(files)
    })

    it('a session with no workspace pins the reach its block holds: neither side is limited', async () => {
      const { ports, principalA } = await world()
      const source: ToolRequestPorts = {
        ...ports,
        workingDirectory: async () =>
          succeed({ state: 'default', directory: '/srv/default', files: {} }),
      }
      const request = okOf(await prepared(source, principalA), 'prepared') as ToolInvokeRequest
      expect(request.directory).toEqual({ path: '/srv/default', roots: [], files: {} })
      expect(pinnedFiles(request.directory!)).toEqual({})
    })
  })

  it.each<[string, WorkingDirectory | null, string]>([
    [
      'the selected workspace cannot be used',
      { state: 'unusable', workspace: 'wsp_x', instance: 'wsi_x', reason: 'not-permitted' },
      'unavailable: the workspace selected for this session cannot be used now (reason: not-permitted). Nothing ran, and no other directory was used in its place. Tell the user. The call works again when the workspace can be used or when the session selects another one.',
    ],
    [
      'the session has no working directory, as a session made before it was recorded',
      null,
      'unavailable: this session has no working directory to use, so file and command tools cannot run in it. Nothing ran. Tell the user: a session created now has one.',
    ],
  ])(
    'answers the call, so the step goes on, and prepares nothing when %s',
    async (_name, value, text) => {
      const { ports, principalA } = await world()
      const source = createReleaseToolRequests({
        ...ports,
        workingDirectory: async () => succeed(value),
      })
      const input = actionInput(principalA)
      // Waiting here would wait for ever: the directory changes only when the next step begins.
      expect(await source.describe(input)).toEqual({ ok: { kind: 'answered', text } })
      const prepared = await source.prepare({ ...input, definition: {} as never })
      expect(prepared).toEqual({
        failure: {
          kind: 'unavailable',
          owner: TOOL_REQUESTS_OWNER,
          diagnostic: 'the call is answered, not run',
        },
      })
    },
  )

  it.each<[string, Outcome<WorkingDirectory | null, string>, string]>([
    [
      'the working directory cannot be read',
      fail('eligibility: unavailable'),
      'the working directory of the session is not readable: eligibility: unavailable',
    ],
    [
      'the working directory names a workspace that is not one',
      succeed({
        state: 'attached',
        workspace: 'nope',
        instance: 'wsi_x',
        directory: '/srv/x',
        files: {},
      }),
      'the working directory names a workspace that is not one',
    ],
  ])('is unavailable, to be asked again, when %s', async (_name, answer, diagnostic) => {
    const { ports, principalA } = await world()
    const failure = { kind: 'unavailable', owner: TOOL_REQUESTS_OWNER, diagnostic }
    const reading = { ...ports, workingDirectory: async () => answer }
    expect(await createReleaseToolRequests(reading).describe(actionInput(principalA))).toEqual({
      failure,
    })
  })

  it.each([
    ['the forwarding tool', 'Tools', SEARCH_TOOLS],
    ['the workspace switch', 'SwitchWorkspace', '{"directory":"/a"}'],
  ])(
    'pins %s when the session has a directory, and never answers or fails it for the lack of one',
    async (_what, tool, call) => {
      const { ports, principalA } = await world()
      const directoryFor = async (answer: Outcome<WorkingDirectory | null, string>) => {
        const source = createReleaseToolRequests({ ...ports, workingDirectory: async () => answer })
        const input = actionInput(principalA, TENANT_A, tool, call)
        const described = okOf(await source.describe(input), 'describe')
        if (described.kind !== 'tool') throw new Error(`describe answered: ${described.text}`)
        const prepared = await source.prepare({
          ...input,
          definition: described.definition.adoption,
        })
        return (okOf(prepared, 'prepare') as ToolInvokeRequest).directory
      }
      const atDefault = { state: 'default', directory: '/srv/default', files: {} } as const
      expect(await directoryFor(succeed(atDefault))).toEqual({
        path: '/srv/default',
        roots: [],
        files: {},
      })
      const blog = {
        state: 'attached',
        workspace: 'wsp_00000000000000000000000001',
        instance: 'wsi_x',
        directory: '/srv/blog',
        files: {},
      }
      expect(await directoryFor(succeed(blog as WorkingDirectory))).toMatchObject({
        path: '/srv/blog',
        roots: [{ path: '/srv/blog', workspace: { instance: 'wsi_x' } }],
      })
      const unusable = { state: 'unusable', workspace: 'w', instance: 'i', reason: 'not-permitted' }
      for (const none of [succeed(null), succeed(unusable as WorkingDirectory), fail('read: x')])
        expect(await directoryFor(none)).toBeUndefined()
    },
  )

  it('does not read the working directory for a tool that works in no environment', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests({
      ...ports,
      workingDirectory: async () => {
        throw new Error('a tool without an environment has no directory')
      },
    })
    const input = actionInput(principalA, TENANT_A, 'TodoItems', LIST_TODOS)
    const described = okOf(await source.describe(input), 'describe')
    if (described.kind !== 'tool') throw new Error('describe answered')
    const request = okOf(
      await source.prepare({ ...input, definition: described.definition.adoption }),
      'prepare',
    ) as ToolInvokeRequest
    expect('environment' in request).toBe(false)
    expect('directory' in request).toBe(false)
  })

  it('reads the wait mode from run_in_background in the call: true is a launch in the background, anything else the foreground', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests(ports)
    const modeOf = async (params: string) => {
      const args = `{"command":"execute","intent":"test call","params":${params}}`
      const input = actionInput(principalA, TENANT_A, 'Shell', args)
      const described = await source.describe(input)
      if ('failure' in described || described.ok.kind === 'answered') throw new Error('describe')
      const answer = await source.prepare({
        ...input,
        definition: described.ok.definition.adoption,
      })
      return (okOf(answer, 'prepare') as ToolInvokeRequest).mode
    }
    expect(await modeOf('{"script":"sleep 9","run_in_background":true}')).toBe('background')
    expect(await modeOf('{"script":"sleep 9","run_in_background":false}')).toBe('foreground')
    expect(await modeOf('{"script":"sleep 9","run_in_background":"true"}')).toBe('foreground')
    expect(await modeOf('{"script":"sleep 9"}')).toBe('foreground')
    // A call that names the command but does not decode waits in the foreground; admission answers it.
    expect(await modeOf('[{"run_in_background":true}]')).toBe('foreground')
    // Admission, not the entry, refuses a terminal execution in the background.
    expect(await modeOf('{"script":"x","terminal":"t1","run_in_background":true}')).toBe(
      'background',
    )
  })

  it('prepares in the background a call a loop node makes without waiting, whatever the call says; admission judges (C209)', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests(ports)
    const args = '{"command":"execute","intent":"test call","params":{"script":"sleep 9"}}'
    const input = {
      ...actionInput(principalA, TENANT_A, 'Shell', args),
      mode: 'background' as const,
    }
    const described = await source.describe(input)
    if ('failure' in described || described.ok.kind === 'answered') throw new Error('describe')
    const answer = await source.prepare({ ...input, definition: described.ok.definition.adoption })
    expect((okOf(answer, 'prepare') as ToolInvokeRequest).mode).toBe('background')
  })

  it('answers unavailable when the principal verifier is absent (authorization source missing)', async () => {
    const { ports, principalA } = await world()
    expect(await prepared({ ...ports, verifier: () => undefined }, principalA)).toMatchObject({
      failure: { kind: 'unavailable', owner: 'agentToolRequests' },
    })
  })

  it('answers denied for a principal the verifier does not trust', async () => {
    const { ports, principalA } = await world()
    expect(await prepared(ports, structuredClone(principalA))).toMatchObject({
      failure: { kind: 'denied' },
    })
  })

  it('denies a verified principal that names a session but was issued for another component (N3)', async () => {
    const { fixture, ports } = await world()
    const issuer = fixture.env
      .readTrusted(principalIssuerKey)
      .get(principalIssuerKey) as PrincipalIssuer
    const actor = okOf(issuer.issueSystem({ component: 'notSessionWork' }), 'actor')
    const other = okOf(
      issuer.issueActingForTenant({
        actor,
        tenant: TENANT_A,
        work: { owner: 'session', work: 'ses-a' },
      }),
      'principal',
    )
    expect(await prepared(ports, other)).toMatchObject({ failure: { kind: 'denied' } })
  })

  it('answers unavailable without the catalog', async () => {
    const { ports, principalA } = await world()
    expect(await prepared({ ...ports, catalog: () => undefined }, principalA)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'tool catalog absent' },
    })
  })

  it('answers unavailable without the trusted scope binding, and denied for an unbound scope', async () => {
    const { ports, principalA } = await world()
    expect(await prepared({ ...ports, scopeBinding: () => undefined }, principalA)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'execution scope binding absent' },
    })
    expect(
      await prepared(
        { ...ports, scopeBinding: () => ({ lookup: async () => ({ kind: 'unbound' }) }) },
        principalA,
      ),
    ).toMatchObject({ failure: { kind: 'denied', action: 'tool-request-scope' } })
  })

  it('answers unavailable when the session has no current context scope', async () => {
    const { ports, principalA, snapshot } = await world()
    const ended = {
      ...snapshot,
      contextScopes: [{ generation: '1', scope: SCOPE.ref, operation: 'op-1', ended: {} }],
    } as unknown as WorkSnapshot
    expect(
      await prepared({ ...ports, readWork: async () => succeed(ended) }, principalA),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(
      await prepared(
        { ...ports, readWork: async () => succeed({ ...snapshot, contextScopes: [] }) },
        principalA,
      ),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(await prepared({ ...ports, readWork: () => undefined }, principalA)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'session absent' },
    })
  })

  it('answers unavailable without a trusted release snapshot', async () => {
    const { ports, principalA } = await world()
    expect(
      await prepared(
        { ...ports, release: () => ({ kind: 'unavailable', diagnostic: 'test' }) },
        principalA,
      ),
    ).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'release snapshot unavailable' },
    })
  })

  it('refuses another tenant: a verified principal of tenant B for tenant A, and a scope bound to B', async () => {
    const { ports, principalB, principalA } = await world()
    expect(await prepared(ports, principalB, TENANT_A)).toMatchObject({
      failure: { kind: 'denied' },
    })
    const toB: ScopeBindingSource = { lookup: async () => ({ kind: 'bound', tenant: TENANT_B }) }
    expect(await prepared({ ...ports, scopeBinding: () => toB }, principalA)).toMatchObject({
      failure: { kind: 'denied', action: 'tool-request-scope' },
    })
  })

  it.each([
    [
      'Other',
      'There is no tool named "Other". Nothing ran. Tools search finds the tools there are.',
    ],
    [
      'Files.read',
      'There is no tool named "Files.read". Nothing ran. If you meant the tool Files, call Files and name the command in its arguments. Tools search finds the tools there are.',
    ],
    [
      'shell',
      'There is no tool named "shell". Nothing ran. If you meant the tool Shell, call Shell and name the command in its arguments. Tools search finds the tools there are.',
    ],
  ])('answers at once for a tool there is not, and waits for nothing: %s', async (name, text) => {
    const { ports, principalA } = await world()
    const input = actionInput(principalA, TENANT_A, name)
    expect(await createReleaseToolRequests(ports).describe(input)).toEqual(
      succeed({ kind: 'answered', text }),
    )
  })

  it('answers unavailable when whether the tool is there cannot be read', async () => {
    const { ports, principalA } = await world()
    const whole = ports.catalog()
    if (whole === undefined) throw new Error('fixture: no catalog')
    const inspect = async () =>
      ({ failure: { kind: 'unavailable', dependency: 'tools', diagnostic: 'busy' } }) as const
    const source = createReleaseToolRequests({ ...ports, catalog: () => ({ ...whole, inspect }) })
    expect(await source.describe(actionInput(principalA, TENANT_A, 'Other'))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('answers unavailable when the definition changed since describe', async () => {
    const { ports, principalA, definitions } = await world()
    const source = createReleaseToolRequests(ports)
    const input = actionInput(principalA)
    const other = definitions.get('Files')?.adoption
    if (other === undefined) throw new Error('fixture: Files definition')
    expect(await source.prepare({ ...input, definition: other })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})

function recordingSession(snapshot: WorkSnapshot, callers: unknown[]) {
  class RecordingSession extends SessionService<unknown> {
    get work(): SessionFaces<unknown>['work'] {
      const config: unknown = this[Service.resolveConfig]()
      callers.push(
        typeof config === 'object' && config !== null ? Reflect.get(config, 'caller') : undefined,
      )
      return { readWork: async () => succeed(snapshot) } as unknown as SessionFaces<unknown>['work']
    }
    readonly management = {} as SessionFaces<unknown>['management']
    readonly reconciliation = {} as SessionFaces<unknown>['reconciliation']
    readonly history = {} as SessionFaces<unknown>['history']
  }
  return { name: 'fixture-session', apply: (ctx: Context) => void new RecordingSession(ctx) }
}

const ASK = JSON.stringify({
  command: 'ask',
  params: {
    questions: [{ title: 'Which port?', options: [{ label: '8081' }, { label: '3000' }] }],
  },
})
describe('a call Tools makes while the tool it names cannot be looked up', () => {
  it('is asked again later, never let by: whether the session may make it is not known', async () => {
    const { ports, principalA } = await world()
    const params = { name: 'Ask', command: 'ask', arguments: {} }
    const call = JSON.stringify({ command: 'execute', params })
    const described = (answer: () => Promise<unknown>) => {
      const catalog = ports.catalog()
      if (catalog === undefined) throw new Error('no catalog')
      const inspect: typeof catalog.inspect = async input =>
        input.name === 'Ask' ? ((await answer()) as never) : catalog.inspect(input)
      const source = createReleaseToolRequests({
        ...ports,
        catalog: () => ({ ...catalog, inspect }),
      })
      return source.describe(actionInput(principalA, TENANT_A, 'Tools', call))
    }
    const away = { kind: 'unavailable', dependency: 'catalog', diagnostic: 'down' }
    expect(await described(async () => ({ failure: away }))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    const threw = described(() => Promise.reject(new Error('down')))
    expect(await threw).toMatchObject({ failure: { kind: 'unavailable' } })
    const refused = { kind: 'denied', action: 'inspect' }
    expect(await described(async () => ({ failure: refused }))).toMatchObject({
      failure: { kind: 'denied' },
    })
    const nowhere = { kind: 'invalid', field: 'name', reason: 'unknown-tool' }
    expect(await described(async () => ({ failure: nowhere }))).toMatchObject({
      ok: { kind: 'tool' },
    })
  })
})

describe('a call Tools makes of a tool that works in a directory', () => {
  it('is answered as a direct call is when the session has none to use', async () => {
    const { ports, principalA } = await world()
    const source = createReleaseToolRequests({
      ...ports,
      workingDirectory: async () => succeed(null),
    })
    const described = (name: string, args: string) =>
      source.describe(actionInput(principalA, TENANT_A, name, args))
    const carried = (name: string, command: string, given: object) =>
      JSON.stringify({ command: 'execute', params: { name, command, arguments: given } })
    const direct = await described('Shell', EXECUTE)
    expect(direct).toMatchObject({ ok: { kind: 'answered' } })
    expect(await described('Tools', carried('Shell', 'execute', { script: 'ls' }))).toEqual(direct)
    expect(await described('Tools', carried('TodoItems', 'list', {}))).toMatchObject({
      ok: { kind: 'tool' },
    })
  })
})

describe('the conditions of a command: Ask runs only while the session lets the model ask a person', () => {
  type Interaction = Readonly<{ humanInteraction: boolean }> | null
  const facts = (value: NonNullable<Interaction>) =>
    ({ attendance: 'attended', child: false, deepest: false, ...value }) as const

  async function hosted(interaction: () => Interaction) {
    const { ports, principalA } = await world()
    const reads: unknown[] = []
    const source = createReleaseToolRequests({
      ...ports,
      commands: {
        ...commandReads(async () => fail('not asked')),
        interaction: async access => {
          reads.push(access)
          const value = interaction()
          return value === null ? fail('the publication is not there') : succeed(facts(value))
        },
      },
    })
    const call = (name: string, args: string) => actionInput(principalA, TENANT_A, name, args)
    return { source, call, reads, principalA }
  }

  it('routes ask while the interaction is open, and reads it for the call session', async () => {
    const { source, call, reads, principalA } = await hosted(() => ({ humanInteraction: true }))
    const input = call('Ask', ASK)
    const described = await source.describe(input)
    if ('failure' in described || described.ok.kind !== 'tool') throw new Error('not a tool')
    expect(
      await source.prepare({ ...input, definition: described.ok.definition.adoption }),
    ).toMatchObject({
      ok: { command: 'ask' },
    })
    expect(reads[0]).toEqual({ principal: principalA, tenant: TENANT_A, session: 'ses-a' })
  })

  it('answers ask with its reason while the interaction is closed, and never runs it', async () => {
    const { source, call } = await hosted(() => ({ humanInteraction: false }))
    expect(await source.describe(call('Ask', ASK))).toEqual({
      ok: {
        kind: 'answered',
        text: 'Ask: the command "ask" is not available here: no person can be asked for an answer in this session now. Continue without it, or stop and report what you need.',
      },
    })
  })

  it('asks the same of the call Tools would make, and nothing of a tool it does not find', async () => {
    const carrying = (name: string) => {
      const { command, params } = JSON.parse(ASK) as { command: string; params: object }
      return JSON.stringify({ command: 'execute', params: { name, command, arguments: params } })
    }
    const closed = await hosted(() => ({ humanInteraction: false }))
    const direct = await closed.source.describe(closed.call('Ask', ASK))
    expect(await closed.source.describe(closed.call('Tools', carrying('Ask')))).toEqual(direct)
    expect(await closed.source.describe(closed.call('Tools', carrying('Nowhere')))).toMatchObject({
      ok: { kind: 'tool' },
    })
    const open = await hosted(() => ({ humanInteraction: true }))
    expect(await open.source.describe(open.call('Tools', carrying('Ask')))).toMatchObject({
      ok: { kind: 'tool' },
    })
  })

  it('judges again at prepare: an interaction closed after describe is not run', async () => {
    let open = true
    const { source, call } = await hosted(() => ({ humanInteraction: open }))
    const input = call('Ask', ASK)
    const described = await source.describe(input)
    if ('failure' in described || described.ok.kind !== 'tool') throw new Error('not a tool')
    open = false
    expect(
      await source.prepare({ ...input, definition: described.ok.definition.adoption }),
    ).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('answers unavailable when the interaction cannot be read, and does not read it for other tools', async () => {
    const { source, call, reads } = await hosted(() => null)
    expect(await source.describe(call('Ask', ASK))).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the standing of the session is unreadable: the publication is not there',
      },
    })
    reads.length = 0
    expect(await source.describe(call('Shell', EXECUTE))).toMatchObject({ ok: { kind: 'tool' } })
    expect(await source.describe(call('Ask', '{"command":"nope"}'))).toMatchObject({
      ok: { kind: 'answered' },
    })
    expect(reads).toEqual([])
  })
})

describe('a command whose result carries more than the tool declares is judged by itself before it runs', () => {
  const OPEN = '{"command":"open","params":{"path":"/a.png"}}'
  const READ = '{"command":"read","params":{"path":"/a.txt"}}'
  type Inspect = ToolCatalog<unknown>['inspect']
  type Answer = Awaited<ReturnType<Inspect>> | 'available'

  async function hosted(forCommand: (files: ToolDefinition) => Answer) {
    const { ports, principalA, definitions } = await world()
    const whole = ports.catalog()
    if (whole === undefined) throw new Error('fixture: no catalog')
    const asked: (string | null)[] = []
    const inspect: Inspect = async input => {
      asked.push(input.command)
      const answer = input.command === null ? 'available' : forCommand(definitions.get('Files')!)
      return answer === 'available' ? whole.inspect({ ...input, command: null }) : answer
    }
    const source = createReleaseToolRequests({ ...ports, catalog: () => ({ ...whole, inspect }) })
    const call = (args: string) => actionInput(principalA, TENANT_A, 'Files', args)
    return { source, call, asked }
  }
  const unavailableFor = (reason: string) => (files: ToolDefinition) =>
    succeed({ kind: 'known-unavailable' as const, definition: files, reason })

  it('asks the catalog about the command, and runs it while the catalog says available', async () => {
    const { source, call, asked } = await hosted(() => 'available')
    const input = call(OPEN)
    const described = await source.describe(input)
    if ('failure' in described || described.ok.kind !== 'tool') throw new Error('not a tool')
    expect(asked).toEqual([null, 'open'])
    expect(
      await source.prepare({ ...input, definition: described.ok.definition.adoption }),
    ).toMatchObject({
      ok: { command: 'open' },
    })
  })

  it('does not ask again for a command that adds nothing to what the tool declares', async () => {
    const { source, call, asked } = await hosted(() => {
      throw new Error('asked about a plain command')
    })
    expect(await source.describe(call(READ))).toMatchObject({ ok: { kind: 'tool' } })
    expect(asked).toEqual([null])
  })

  it.each([
    [
      'products-unstorable',
      'Files: the command "open" is not available now (products-unstorable). This deployment has nowhere to store what the command produces. Continue without it.',
    ],
    [
      'output-incompatible',
      'Files: the command "open" is not available now (output-incompatible). The model of this session does not take what the command returns. Continue without it.',
    ],
    [
      'qualification-denied; output-incompatible',
      'Files: the command "open" is not available now (qualification-denied; output-incompatible). Continue without it.',
    ],
  ])('answers with the reason and never runs it: %s', async (reason, text) => {
    const { source, call } = await hosted(unavailableFor(reason))
    expect(await source.describe(call(OPEN))).toEqual({ ok: { kind: 'answered', text } })
  })

  it('a tool the catalog knows but cannot offer now answers any call with the reason, and never runs (TL: a dummy in place)', async () => {
    const { ports, principalA, definitions } = await world()
    const whole = ports.catalog()
    if (whole === undefined) throw new Error('fixture: no catalog')
    const inspect: Inspect = async input =>
      input.name === 'Files'
        ? succeed({
            kind: 'known-unavailable' as const,
            definition: definitions.get('Files')!,
            reason: 'dependency-unavailable:screen.read',
          })
        : whole.inspect(input)
    const source = createReleaseToolRequests({ ...ports, catalog: () => ({ ...whole, inspect }) })
    const text =
      'Files is not available now (dependency-unavailable:screen.read). Continue without it.'
    for (const args of [READ, OPEN, '{"command":"nope"}', '{}'])
      expect(await source.describe(actionInput(principalA, TENANT_A, 'Files', args))).toEqual({
        ok: { kind: 'answered', text },
      })
    expect(await source.describe(actionInput(principalA))).toMatchObject({ ok: { kind: 'tool' } })
    const input = actionInput(principalA, TENANT_A, 'Files', READ)
    expect(
      await source.prepare({ ...input, definition: definitions.get('Files')!.adoption }),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('answers unavailable, not a run, when the catalog cannot say whether the command is available', async () => {
    const { source, call } = await hosted(() =>
      fail({ kind: 'unavailable', dependency: 'tool-availability', diagnostic: 'unreadable' }),
    )
    expect(await source.describe(call(OPEN))).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'tool catalog answered unavailable for open' },
    })
  })

  it('judges again at prepare: a command that became unavailable after describe is not run', async () => {
    let available = true
    const { source, call } = await hosted(files =>
      available ? 'available' : unavailableFor('products-unstorable')(files),
    )
    const input = call(OPEN)
    const described = await source.describe(input)
    if ('failure' in described || described.ok.kind !== 'tool') throw new Error('not a tool')
    available = false
    expect(
      await source.prepare({ ...input, definition: described.ok.definition.adoption }),
    ).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})

describe('the release composition releaseToolRequestsOf on a real Cordis root (N1)', () => {
  it('reads the session as the coordinator caller and the scope binding under executionScopeBinding', async () => {
    const { fixture, ports, principalA, snapshot } = await world()
    const callers: unknown[] = []
    await fixture.root.plugin(recordingSession(snapshot, callers))
    fixture.root.provide(toolCatalogKey, ports.catalog())
    const looked: string[] = []
    const bindings: ScopeBindingSource = {
      lookup: async scope => {
        looked.push(scope.ref)
        return okOf(succeed(ports.scopeBinding()), 'bindings')!.lookup(scope)
      },
    }
    fixture.root.provide(executionScopeBindingKey, bindings)
    new ToolOperatorSettingsImpl(fixture.root, {})
    toolRuntimeHolder(fixture.root).verifier = ports.verifier
    const source = releaseToolRequestsOf(fixture.root)
    // This root has no service to read the working directory from: a call that needs one waits.
    expect(await preparedBy(source, principalA)).toEqual({
      failure: {
        kind: 'unavailable',
        owner: TOOL_REQUESTS_OWNER,
        diagnostic:
          'the working directory of the session is not readable: the Session or Runtime Context services are absent',
      },
    })
    const input = actionInput(principalA, TENANT_A, 'TodoItems', LIST_TODOS)
    const described = okOf(await source.describe(input), 'describe')
    if (described.kind !== 'tool') throw new Error('describe answered')
    const request = okOf(
      await source.prepare({ ...input, definition: described.definition.adoption }),
      'prepare',
    ) as ToolInvokeRequest
    expect(okOf(judgeToolInvokeRequest(request), 'judge')).toBeDefined()
    expect(request.requesterScope).toEqual(SCOPE)
    expect(looked).toEqual([SCOPE.ref])
    expect(callers.length).toBeGreaterThan(0)
    expect(new Set(callers)).toEqual(new Set(['coordinator']))
  })
})

describe('a call of a tool that is one function', () => {
  const definition = { kind: 'function', name: 'ToyFn' } as never

  it('is labelled from its arguments when they are a JSON object', () => {
    expect(callOf(definition, '{"text":"hello"}')).toMatchObject({ command: null })
  })

  it('is answered with the reason, and not labelled from empty arguments, when they are not a JSON object', () => {
    for (const text of ['{"text":', '[1,2]', '"text"', ''])
      expect(callOf(definition, text)).toEqual({
        answer: expect.stringMatching(/^ToyFn: the arguments are not one JSON object/),
      })
  })
})
