// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SecretText, SettingsHolding } from '@omne-harness/settings'
import {
  UNPROTECTED,
  openSecretVault,
  type SecretVault,
} from '@omne-harness/settings-local/secrets'
import { describe, expect, it } from 'vitest'
import { releasePlugins as cordis } from '../../support/release-plugins.ts'
import { providerCredentialKey, releaseProvider } from '../../../src/assets/model-providers.ts'
import { holdingKey } from '../../../src/assets/official-holdings.ts'
import { releaseSearchConfigurations } from '../../../src/rows/web-search/category.ts'
import { searchCredentialKey } from '../../../src/rows/web-search/credentials.ts'
import { runServe, type S0Record } from '../../../src/run.ts'
import {
  exaResult,
  exaResults,
  startExaStub,
  type ExaAnswer,
  type ExaStub,
} from '../../fixtures/exa-stub.ts'
import { startModelGateway, type GatewayScript } from '../../fixtures/model-gateway.ts'
import { PAGE_BODY_MARKER, startWebPages, type WebPages } from '../../fixtures/web-pages.ts'
import {
  bodyOf,
  freePort,
  leaked,
  newScratch,
  operatorLayer,
  runOmne,
  savedTenant,
  testVaultPath,
  TEST_DEPLOYMENT_KEY,
  type CliRun,
} from '../../r9/support.ts'
import { entriesOf, readHistoryPage, savedClients } from '../../support/protocol-clients.ts'
import { connectable, until } from '../../support/listening.ts'
import { EVERY_TOOL, withToolsAttempt } from '../../support/release-tree.ts'
import { createToolsRecovery, UNHURRIED_MS } from '../../support/tools-flow.ts'
import { READINESS_TIMEOUT_MS } from '../../support/readiness.ts'

const release: unknown = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
)

const FINAL = 'MARKER-web-settings-final'
const WEB_ASSET = 'Exa'
const EXA_KEY_ITEM = 'apiKey'
const RESULT_URL = 'https://results.example.test/MARKER-exa-hit'

const sentinel = (label: string): string => `exa-${label}-${randomBytes(12).toString('hex')}`

const sse = (events: readonly unknown[]): string =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

type Call = Readonly<{ id: string; arguments: string; name?: string }>
const searchCall = (id: string, query: string): Call => ({
  id,
  arguments: JSON.stringify({ command: 'search', params: { query } }),
})
const fetchCall = (id: string, url: string): Call => ({
  id,
  arguments: JSON.stringify({ command: 'fetch', params: { url } }),
})

function queuedCalls(queue: Call[], requests: Asked[]): GatewayScript {
  const recover = createToolsRecovery(40)
  return ({ asked }) => {
    requests.push(asked)
    const recovery = recover(asked.last)
    const call: Call | undefined =
      recovery === undefined
        ? queue.shift()
        : {
            id: `read_web_${String(requests.length)}`,
            name: 'Tools',
            arguments: JSON.stringify(recovery),
          }
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse(
        call !== undefined
          ? [
              {
                model: asked.model,
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: call.id,
                          type: 'function',
                          function: { name: call.name ?? 'Web', arguments: call.arguments },
                        },
                      ],
                    },
                  },
                ],
              },
              { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
            ]
          : [
              { model: asked.model, choices: [{ delta: { content: FINAL } }] },
              { choices: [{ delta: {}, finish_reason: 'stop' }] },
            ],
      ),
    }
  }
}

function withHistoryKinds(layer: unknown): unknown {
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'session-access'
        ? {
            ...op,
            config: {
              ...op.config,
              historyKinds: [
                'message.user',
                'message.assistant',
                'message.tool',
                'run.started',
                'run.terminal',
              ],
            },
          }
        : op,
    ),
  }
}

type Entry = Readonly<{ kind: string; payload: Record<string, unknown> }>
const blocksOf = (entry: Entry | undefined): readonly Record<string, unknown>[] =>
  ((entry?.payload['message'] as { blocks?: Record<string, unknown>[] } | undefined)?.blocks ??
    []) as readonly Record<string, unknown>[]
const resultText = (entry: Entry | undefined): string =>
  blocksOf(entry)
    .slice(1)
    .map(block => String(block['text'] ?? ''))
    .join('')

type Who = 'alice' | 'bob'

type Turn = Readonly<{
  entries: readonly Entry[]
  results: readonly string[]
}>

type Tools = Readonly<{
  cli(who: Who, args: readonly string[], secret?: string): Promise<CliRun>
  login(who: Who): Promise<void>
  session(who: Who, agent?: readonly string[]): Promise<string>
  turn(who: Who, session: string, calls: readonly Call[]): Promise<Turn>
  exa: ExaStub
  pages: WebPages
  outputs(): string
  modelRequests(): readonly Asked[]
  vault(): SecretVault
  vaultPath: string
  base: string
  tenant(who: Who): string
  modelAuthorizations(): readonly (string | null)[]
}>

type Run = Readonly<{
  exitCode: number
  records: readonly S0Record[]
  stderr: readonly string[]
}>

async function webHolding(): Promise<SettingsHolding> {
  const configuration = releaseSearchConfigurations().find(item => item.name === 'Exa')
  if (!configuration) throw new Error('release has no Exa search configuration')
  return configuration.holding.ref.holding
}

async function withTree<T>(
  scenario: (tools: Tools) => Promise<T>,
): Promise<{ value: T; run: Run }> {
  const dir = newScratch('web-settings-')
  const port = await freePort()
  const homes: Record<Who, string> = {
    alice: join(dir.base, 'home-alice'),
    bob: join(dir.base, 'home-bob'),
  }
  const controller = new AbortController()
  const records: S0Record[] = []
  const stderr: string[] = []
  const requests: Asked[] = []
  const queue: Call[] = []
  const outputs: string[] = []
  const gateway = await startModelGateway(queuedCalls(queue, requests))
  gateway.trustInProcess()
  const exa = await startExaStub()
  exa.trustInProcess()
  const pages = await startWebPages()
  const vaultPath = testVaultPath(dir.storageRoot)
  const finished = runServe({
    distribution: release,
    operator: withHistoryKinds(
      withToolsAttempt(
        operatorLayer({
          storageRoot: dir.storageRoot,
          port,
          modelRoute: gateway.url,
          exaEndpoint: exa.url,
        }),
        UNHURRIED_MS,
      ),
    ),
    plugins: { ...cordis },
    stateRoot: dir.stateRoot,
    stop: controller.signal,
    readinessTimeoutMs: READINESS_TIMEOUT_MS,
    shutdownDeadlineMs: 5000,
    write: record => records.push(record),
    stderr: line => stderr.push(line),
  })
  let stopped = false
  try {
    await Promise.race([
      until(() => connectable('127.0.0.1', port), 'the server to listen', 120_000),
      finished.then(result => {
        throw new Error(
          `release stopped before listening: ${JSON.stringify({ result, stderr, startup: records.filter(record => record.kind === 'startup-result'), records: records.slice(-12) })}`,
        )
      }),
    ])
    const cli: Tools['cli'] = async (who, args, secret) => {
      const run = await runOmne({
        args: [...args],
        home: homes[who],
        server: `http://127.0.0.1:${String(port)}`,
        cwd: dir.base,
        ...(secret === undefined ? {} : { credential: secret }),
      })
      outputs.push(run.stdout, run.stderr)
      return run
    }
    const credentialOf = (who: Who) => `${who}-pw-web04-${randomBytes(4).toString('hex')}`
    const login: Tools['login'] = async who => {
      const credential = credentialOf(who)
      const registered = await cli(who, ['register', '--login-identifier', who], credential)
      expect(registered.status, registered.stderr).toBe(0)
      const loggedIn = await cli(who, ['login', '--login-identifier', who], credential)
      expect(loggedIn.status, loggedIn.stderr).toBe(0)
      const target = await cli(who, [
        'setting',
        'set',
        WEB_ASSET,
        'target',
        '--value',
        JSON.stringify(exa.url),
      ])
      expect(target.status, target.stderr).toBe(0)
    }
    const session: Tools['session'] = async (who, agent = EVERY_TOOL) => {
      const created = await cli(who, ['create-session', ...agent])
      expect(created.status, created.stderr).toBe(0)
      return String(bodyOf(created)['session'])
    }
    const history = async (who: Who, id: string) => {
      const answer = await readHistoryPage(
        savedClients(port, homes[who]),
        savedTenant(homes[who]),
        id,
      )
      expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
      return entriesOf(answer)
    }
    const turn: Tools['turn'] = async (who, id, calls) => {
      const before = (await history(who, id)).length
      queue.splice(0, queue.length, ...calls)
      const sent = await cli(who, [
        'send-input',
        '--session',
        id,
        '--text',
        `turn ${String(before)}`,
      ])
      expect(sent.status, sent.stderr).toBe(0)
      let entries = await history(who, id)
      for (
        const end = Date.now() + 120_000;
        Date.now() < end && !entries.slice(before).some(e => e.kind === 'run.terminal');
        await sleep(500)
      )
        entries = await history(who, id)
      const appended = entries.slice(before)
      expect(appended.at(-1)?.payload['terminal'], JSON.stringify(appended)).toMatchObject({
        outcome: 'completed',
      })
      const results = appended
        .filter(entry => entry.kind === 'message.tool')
        .map(entry => resultText(entry))
      expect(queue, 'every scripted call was answered').toEqual([])
      return { entries: appended, results }
    }
    const vault = (): SecretVault => {
      const opened = openSecretVault({ keys: UNPROTECTED, path: vaultPath, lockWaitMs: 2000 })
      if (opened.kind !== 'open') throw new Error(`vault ${opened.cause}`)
      return opened.vault
    }
    const value = await scenario({
      cli,
      login,
      session,
      turn,
      exa,
      pages,
      outputs: () => outputs.join('\n'),
      modelRequests: () => requests,
      vault,
      vaultPath,
      base: dir.base,
      tenant: who => savedTenant(homes[who]),
      modelAuthorizations: () => gateway.authorizations(),
    })
    controller.abort('test: stop')
    stopped = true
    const result = await finished
    return { value, run: { exitCode: result.exitCode, records, stderr } }
  } finally {
    if (!stopped) controller.abort('test: stop')
    await finished.catch(() => undefined)
    await pages.close()
    await exa.close()
    await gateway.close()
    dir.remove()
  }
}

function filesBelow(root: string, skip: (path: string) => boolean): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile() && !skip(path)) found.push(path)
    }
  }
  walk(root)
  return found
}

const text = (value: string) => value as SecretText
const unconfiguredLine = 'Web search did not run: searching needs a key'

const exaView = (own: string, official: string) => ({
  owner: { kind: 'asset', category: 'web-search', name: WEB_ASSET },
  item: EXA_KEY_ITEM,
  revision: expect.any(String),
  declaration: {
    title: 'API 密钥',
    purpose: expect.any(String),
    appliesAt: expect.any(String),
    clearEffect: expect.any(String),
    group: { id: 'search', title: '搜索配置', description: expect.any(String) },
  },
  kind: 'secret',
  own,
  official,
  editable: { kind: 'yes' },
})
const itemsOf = (run: CliRun): readonly Record<string, unknown>[] =>
  bodyOf(run)['items'] as Record<string, unknown>[]
const exaOf = (run: CliRun) => itemsOf(run).find(item => item['item'] === EXA_KEY_ITEM)

async function searchSelection(tools: Tools, who: Who, name: string) {
  const listed = await tools.cli(who, ['asset', 'list', 'web-search', '--json'])
  expect(listed.status, listed.stderr).toBe(0)
  const rows = bodyOf(listed)['items'] as readonly {
    name: string
    holding: string
    settingsHolding?: SettingsHolding
  }[]
  const row = rows.find(item => item.name === name)
  if (!row?.settingsHolding)
    throw new Error(`search configuration ${name} is not listed with settings`)
  return {
    tenant: tools.tenant(who),
    asset: { category: 'web-search', name },
    holding: row.settingsHolding,
    holdingRef: row.holding,
  }
}

describe('the Web search key through `omne setting` on the release tree (web-meta-tool slice 04)', () => {
  it(
    'set, show, list and unset the key; search uses it; the custody is the one fact; no sentinel leaves the vault',
    { timeout: 300_000 },
    async () => {
      const holding = await webHolding()
      const key = sentinel('alice')
      const legacyKey = sentinel('legacy-web-setting')
      const { value, run } = await withTree(async tools => {
        await tools.login('alice')
        const tenant = tools.tenant('alice')
        const legacyTenant = tenantCodec.parse(tenant)
        if (!legacyTenant.ok) throw new Error('legacy fixture tenant')
        expect(
          tools
            .vault()
            .bind(
              holdingKey(
                { layer: 'tenant', tenant: legacyTenant.value },
                { providerId: 'official/tool/Web', definitionId: 'Web' },
                'exa.apiKey',
              ),
              text(legacyKey),
              null,
            ),
        ).toBe('written')
        const shown0 = await tools.cli('alice', [
          'setting',
          'show',
          WEB_ASSET,
          EXA_KEY_ITEM,
          '--json',
        ])
        expect(shown0.status, shown0.stderr).toBe(0)
        expect(bodyOf(shown0)).toEqual({ item: exaView('unset', 'unset') })
        const listed0 = await tools.cli('alice', ['setting', 'list', WEB_ASSET])
        expect(listed0.status, listed0.stderr).toBe(0)
        expect(bodyOf(listed0)).toMatchObject({ completeness: 'complete' })
        expect(exaOf(listed0)).toEqual(exaView('unset', 'unset'))

        const session = await tools.session('alice')
        const listedAfterSession = await tools.cli('alice', ['setting', 'list', WEB_ASSET])
        expect(listedAfterSession.status, listedAfterSession.stderr).toBe(0)
        expect(bodyOf(listedAfterSession)).toMatchObject({ completeness: 'complete' })
        expect(exaOf(listedAfterSession)).toEqual(exaView('unset', 'unset'))
        expect(itemsOf(listedAfterSession)).toContainEqual(exaView('unset', 'unset'))
        const first = await tools.turn('alice', session, [
          searchCall('call_search_0', 'omne harness'),
          fetchCall('call_fetch_0', tools.pages.pageUrl),
        ])
        expect(first.results[0]?.startsWith(unconfiguredLine), first.results[0]).toBe(true)
        expect(first.results[0]).toContain('Exa')
        expect(first.results[1]).toContain(PAGE_BODY_MARKER)
        expect(tools.exa.requests()).toEqual([])

        const set = await tools.cli('alice', ['setting', 'set', WEB_ASSET, EXA_KEY_ITEM], key)
        expect(set.status, set.stderr).toBe(0)
        expect(bodyOf(set)).toEqual({ revision: expect.any(String) })
        const shown1 = await tools.cli('alice', [
          'setting',
          'show',
          WEB_ASSET,
          EXA_KEY_ITEM,
          '--json',
        ])
        expect(bodyOf(shown1)).toEqual({ item: exaView('available', 'unset') })
        const listed1 = await tools.cli('alice', ['setting', 'list', WEB_ASSET])
        expect(exaOf(listed1)).toEqual(exaView('available', 'unset'))

        tools.exa.answer(() => exaResults([exaResult('Hit title', RESULT_URL, 'Hit excerpt')]))
        const second = await tools.turn('alice', session, [
          searchCall('call_search_1', 'omne harness'),
          fetchCall('call_fetch_1', tools.pages.pageUrl),
        ])
        expect(tools.exa.requests().map(request => request.apiKey)).toEqual([key])
        expect(tools.exa.requests()[0]?.body).toMatchObject({ query: 'omne harness', type: 'auto' })
        expect(
          second.results[0]?.startsWith('done Web search query="omne harness" results=1\n'),
        ).toBe(true)
        expect(second.results[0]).toContain(`url=${RESULT_URL}`)
        expect(second.results[0]).toContain('Hit excerpt')
        expect(second.results[1]).toContain(PAGE_BODY_MARKER)
        expect(blocksOf(second.entries.find(e => e.kind === 'message.tool'))[0]).toMatchObject({
          kind: 'tool_result',
          callId: 'call_search_1',
        })

        const parsed = tenantCodec.parse(tenant)
        if (!parsed.ok) throw new Error('tenant text')
        const tenantKey = searchCredentialKey(
          holdingKey({ layer: 'tenant', tenant: parsed.value }, holding, EXA_KEY_ITEM),
          { target: tools.exa.url },
          (await searchSelection(tools, 'alice', 'Exa')).holdingRef,
        )
        expect(tools.vault().unbind(tenantKey)).toBe('removed')
        expect(
          bodyOf(await tools.cli('alice', ['setting', 'show', WEB_ASSET, EXA_KEY_ITEM, '--json'])),
        ).toMatchObject({ item: { own: 'unset' } })
        expect(exaOf(await tools.cli('alice', ['setting', 'list', WEB_ASSET]))).toMatchObject({
          own: 'unset',
        })

        expect(
          (await tools.cli('alice', ['setting', 'set', WEB_ASSET, EXA_KEY_ITEM], key)).status,
        ).toBe(0)
        expect(tools.vault().describe(tenantKey)).toMatchObject({ kind: 'bound', life: 'active' })
        const vaultText = readFileSync(tools.vaultPath, 'utf8')
        const unset = await tools.cli('alice', ['setting', 'unset', WEB_ASSET, EXA_KEY_ITEM])
        expect(unset.status, unset.stderr).toBe(0)
        expect(unset.result?.['outcome']).toBe('succeeded')
        expect(
          bodyOf(await tools.cli('alice', ['setting', 'show', WEB_ASSET, EXA_KEY_ITEM, '--json'])),
        ).toMatchObject({ item: { own: 'unset' } })
        const again = await tools.cli('alice', ['setting', 'unset', WEB_ASSET, EXA_KEY_ITEM])
        expect(again.result?.['outcome']).toBe('no-change')

        const files = filesBelow(tools.base, path => path === tools.vaultPath)
        const fileTexts = files.map(path => readFileSync(path, 'latin1')).join('\n')
        return {
          outputs: tools.outputs(),
          history: JSON.stringify([...first.entries, ...second.entries]),
          files: files.length,
          fileTexts,
          vaultText,
        }
      })
      expect(run.exitCode).toBe(0)
      const secrets = { key: [key, legacyKey] }
      expect(value.files).toBeGreaterThan(0)
      expect(leaked(value.fileTexts, secrets)).toEqual([])
      expect(leaked(JSON.stringify({ records: run.records, stderr: run.stderr }), secrets)).toEqual(
        [],
      )
      expect(leaked(value.outputs, secrets)).toEqual([])
      expect(leaked(value.history, secrets)).toEqual([])
      expect(leaked(value.vaultText, secrets)).toEqual(['key'])
    },
  )

  it(
    'zero results, 401, 402, 429 and 500 of the search provider each give their own result',
    { timeout: 300_000 },
    async () => {
      const key = sentinel('alice')
      const answers: ExaAnswer[] = [
        exaResults([]),
        { status: 401, body: { error: 'bad key' } },
        { status: 402, body: { error: 'no credits' } },
        { status: 429, body: { error: 'slow down' } },
        { status: 500, body: { error: 'boom' } },
      ]
      const { value, run } = await withTree(async tools => {
        await tools.login('alice')
        expect(
          (await tools.cli('alice', ['setting', 'set', WEB_ASSET, EXA_KEY_ITEM], key)).status,
        ).toBe(0)
        const unset = await tools.cli('alice', ['setting', 'unset', WEB_ASSET, EXA_KEY_ITEM])
        expect(unset.result?.['outcome'], unset.stderr).toBe('succeeded')
        expect(
          (await tools.cli('alice', ['setting', 'set', WEB_ASSET, EXA_KEY_ITEM], key)).status,
        ).toBe(0)
        tools.exa.answer(({ index }) => answers[index] ?? { status: 500, body: {} })
        const session = await tools.session('alice')
        const results: string[] = []
        for (const [index] of answers.entries()) {
          const turn = await tools.turn('alice', session, [
            searchCall(`call_c4_${String(index)}`, `q${String(index)}`),
          ])
          results.push(...turn.results)
        }
        return { results, requests: tools.exa.requests() }
      })
      expect(run.exitCode).toBe(0)
      expect(
        value.requests.map(request => request.apiKey),
        JSON.stringify(value.results),
      ).toEqual(answers.map(() => key))
      expect(value.results[0]).toBe('done Web search query="q0" results=0\nno results')
      const said = [
        'Web search did not run: the search provider did not accept the key set for it.',
        'Web search did not run: the search provider has no credits left for this key.',
        'Web search did not run: the search provider limits how often it is asked.',
        'Web search: the remote server refused it. Its words: HTTP 500. That may pass',
      ]
      for (const [index, words] of said.entries())
        expect(value.results[index + 1]?.startsWith(words), value.results[index + 1]).toBe(true)
      for (const request of value.requests)
        expect((request.body as { numResults: number }).numResults).toBeLessThanOrEqual(10)
    },
  )

  it(
    "two tenants send only their own key; a cleared key is not replaced by another tenant's or a cached one; Model and Web keys do not see each other",
    { timeout: 300_000 },
    async () => {
      const holding = await webHolding()
      const keys = {
        alice: sentinel('alice'),
        bob: sentinel('bob'),
        official: sentinel('official'),
      }
      const modelSecret = `sk-or-v1-${randomBytes(12).toString('hex')}`
      const { value, run } = await withTree(async tools => {
        await tools.login('alice')
        await tools.login('bob')
        expect(
          (await tools.cli('alice', ['setting', 'set', WEB_ASSET, EXA_KEY_ITEM], keys.alice))
            .status,
        ).toBe(0)
        expect(
          (await tools.cli('bob', ['setting', 'set', WEB_ASSET, EXA_KEY_ITEM], keys.bob)).status,
        ).toBe(0)
        expect(
          (await tools.cli('alice', ['setting', 'set', 'openrouter', 'apiKey'], modelSecret))
            .status,
        ).toBe(0)
        expect(
          bodyOf(await tools.cli('bob', ['setting', 'show', WEB_ASSET, EXA_KEY_ITEM, '--json'])),
        ).toMatchObject({ item: { own: 'available' } })
        expect(
          bodyOf(await tools.cli('alice', ['setting', 'show', 'openrouter', 'apiKey', '--json'])),
        ).toMatchObject({ item: { own: 'available' } })
        tools.exa.answer(() => exaResults([exaResult('T', RESULT_URL, 'E')]))
        const alice = await tools.session('alice')
        const bob = await tools.session('bob')
        const aliceFirst = await tools.turn('alice', alice, [searchCall('call_a1', 'alice query')])
        const bobFirst = await tools.turn('bob', bob, [searchCall('call_b1', 'bob query')])
        expect(aliceFirst.results[0]).toContain('results=1')
        expect(bobFirst.results[0]).toContain('results=1')

        const aliceTenant = tenantCodec.parse(tools.tenant('alice'))
        if (!aliceTenant.ok) throw new Error('tenant text')
        const webKey = searchCredentialKey(
          holdingKey({ layer: 'tenant', tenant: aliceTenant.value }, holding, EXA_KEY_ITEM),
          { target: tools.exa.url },
          (await searchSelection(tools, 'alice', 'Exa')).holdingRef,
        )
        const openrouter = releaseProvider('openrouter')
        if (openrouter === undefined) throw new Error('the release holds no openrouter provider')
        const modelKey = providerCredentialKey(
          openrouter,
          { layer: 'tenant', tenant: aliceTenant.value },
          'apiKey',
        )
        const vault = tools.vault()
        expect(vault.use(webKey)).toEqual({ kind: 'secret', value: keys.alice })
        expect(vault.use(modelKey)).toEqual({ kind: 'secret', value: modelSecret })
        expect(modelKey).toEqual({ ...webKey, target: modelKey.target })
        expect(webKey.target).not.toEqual(modelKey.target)

        expect(
          (await tools.cli('alice', ['setting', 'unset', WEB_ASSET, EXA_KEY_ITEM])).status,
        ).toBe(0)
        const aliceSecond = await tools.turn('alice', alice, [searchCall('call_a2', 'alice again')])
        expect(aliceSecond.results[0]?.startsWith(unconfiguredLine)).toBe(true)
        const bobSecond = await tools.turn('bob', bob, [searchCall('call_b2', 'bob again')])
        expect(bobSecond.results[0]).toContain('results=1')

        expect(
          vault.bind(
            holdingKey({ layer: 'official' }, holding, EXA_KEY_ITEM),
            text(keys.official),
            null,
          ),
        ).toBe('written')
        const aliceThird = await tools.turn('alice', alice, [
          searchCall('call_a3', 'alice official'),
        ])
        expect(aliceThird.results[0]?.startsWith(unconfiguredLine)).toBe(true)
        const bobThird = await tools.turn('bob', bob, [searchCall('call_b3', 'bob own')])
        expect(bobThird.results[0]).toContain('results=1')
        return { requests: tools.exa.requests().map(request => request.apiKey) }
      })
      expect(run.exitCode).toBe(0)
      expect(value.requests).toEqual([keys.alice, keys.bob, keys.bob, keys.bob])
      expect(value.requests).not.toContain(modelSecret)
    },
  )

  it(
    'the Model sends with the official OpenRouter key, with the tenant key once it is set, and with the official key again once it is cleared',
    { timeout: 300_000 },
    async () => {
      const own = `sk-or-v1-${randomBytes(12).toString('hex')}`
      const { value, run } = await withTree(async tools => {
        await tools.login('alice')
        const session = await tools.session('alice')
        const sent = () => tools.modelAuthorizations().length
        await tools.turn('alice', session, [])
        const official = tools.modelAuthorizations().slice(0)
        expect(
          (await tools.cli('alice', ['setting', 'set', 'openrouter', 'apiKey'], own)).status,
        ).toBe(0)
        const shown = bodyOf(
          await tools.cli('alice', ['setting', 'show', 'openrouter', 'apiKey', '--json']),
        )
        const before = sent()
        await tools.turn('alice', session, [])
        const withOwn = tools.modelAuthorizations().slice(before)
        expect(
          (await tools.cli('alice', ['setting', 'unset', 'openrouter', 'apiKey'])).status,
        ).toBe(0)
        const cleared = sent()
        await tools.turn('alice', session, [])
        const afterClear = tools.modelAuthorizations().slice(cleared)
        return { official, shown, withOwn, afterClear, outputs: tools.outputs() }
      })
      expect(run.exitCode).toBe(0)
      const deployment = `Bearer ${TEST_DEPLOYMENT_KEY}`
      expect(value.official.length).toBeGreaterThan(0)
      expect(new Set(value.official)).toEqual(new Set([deployment]))
      expect(value.shown).toMatchObject({ item: { kind: 'secret', own: 'available' } })
      expect(value.withOwn.length).toBeGreaterThan(0)
      expect(new Set(value.withOwn)).toEqual(new Set([`Bearer ${own}`]))
      expect(value.afterClear.length).toBeGreaterThan(0)
      expect(new Set(value.afterClear)).toEqual(new Set([deployment]))
      expect(value.outputs).not.toContain(own)
      expect(JSON.stringify(run.records)).not.toContain(own)
    },
  )
})

it(
  'selects SearXNG through the Web setting and sends native filters only to that instance',
  { timeout: 300_000 },
  async () => {
    const receiver = await startExaStub(() => ({
      status: 200,
      body: {
        results: [
          {
            title: 'SearXNG result',
            url: 'https://results.example.test/searxng',
            content: 'native excerpt',
          },
        ],
      },
    }))
    receiver.trustInProcess()
    try {
      const { value, run } = await withTree(async tools => {
        await tools.login('alice')
        const selected = await searchSelection(tools, 'alice', 'SearXNG')
        const set = async (asset: string, item: string, value: unknown) => {
          const reply = await tools.cli('alice', [
            'setting',
            'set',
            asset,
            item,
            '--value',
            JSON.stringify(value),
          ])
          expect(reply.status, reply.stderr).toBe(0)
        }
        await set('SearXNG', 'target', receiver.url)
        await set('SearXNG', 'options', {
          engines: ['google', 'bing'],
          categories: ['general'],
          language: 'zh-CN',
          timeRange: 'month',
          safeSearch: 2,
        })
        await set('Web', 'searchConfiguration', selected)
        const session = await tools.session('alice')
        const result = await tools.turn('alice', session, [
          searchCall('searxng_call', 'site:example.test/docs research'),
        ])
        expect(tools.exa.requests()).toHaveLength(0)
        expect(result.results[0]).toContain('SearXNG result')
        expect(result.results[0]).toContain('native excerpt')
        expect(receiver.requests()).toHaveLength(1)
        expect(receiver.requests()[0]).toMatchObject({
          method: 'POST',
          path: '/search',
          apiKey: undefined,
          body: {
            q: 'site:example.test/docs research',
            format: 'json',
            engines: 'google,bing',
            categories: 'general',
            language: 'zh-CN',
            time_range: 'month',
            safesearch: '2',
          },
        })
        return result
      })
      expect(run.exitCode).toBe(0)
      expect(value.results).toHaveLength(1)
    } finally {
      await receiver.close()
    }
  },
)

it(
  'forwards nonresident Web through Tools and calls Web.search from Code with one native request each',
  { timeout: 300_000 },
  async () => {
    const receiver = await startExaStub(() => ({
      status: 200,
      body: {
        results: [
          {
            title: 'native-entry-hit',
            url: 'https://results.example.test/entries',
            content: 'entry-excerpt',
          },
        ],
      },
    }))
    receiver.trustInProcess()
    try {
      const { run } = await withTree(async tools => {
        await tools.login('alice')
        const selected = await searchSelection(tools, 'alice', 'SearXNG')
        for (const [asset, item, value] of [
          ['SearXNG', 'target', receiver.url],
          ['Web', 'searchConfiguration', selected],
        ] as const) {
          const set = await tools.cli('alice', [
            'setting',
            'set',
            asset,
            item,
            '--value',
            JSON.stringify(value),
          ])
          expect(set.status, set.stderr).toBe(0)
        }
        const directory = realpathSync(mkdtempSync(join(tmpdir(), 'without-web-')))
        writeFileSync(
          join(directory, 'AGENT.md'),
          '---\nname: without-web\ntype: master\nsummary: Has to look for Web.\nreferences:\n  - { category: tool, name: Tools, resident: true }\n  - { category: tool, name: Code, resident: true }\n---\nAnswer.\n',
        )
        const published = await tools.cli('alice', [
          'asset',
          'create',
          'AgentDefinition:without-web',
          '--dir',
          directory,
        ])
        expect(published.status, published.stderr).toBe(0)
        const session = await tools.session('alice', ['--definition', 'without-web'])
        const forwarded = await tools.turn('alice', session, [
          {
            id: 'forward_web',
            name: 'Tools',
            arguments: JSON.stringify({
              command: 'execute',
              params: {
                name: 'Web',
                command: 'search',
                arguments: { query: 'via-tools', limit: 1 },
              },
            }),
          },
        ])
        expect(forwarded.results.join('\n')).toContain('native-entry-hit')
        expect(receiver.requests()).toHaveLength(1)
        expect(receiver.requests()[0]?.body).toMatchObject({ q: 'via-tools', format: 'json' })
        const programmed = await tools.turn('alice', session, [
          {
            id: 'program_web',
            name: 'Code',
            arguments: JSON.stringify({
              command: 'execute',
              intent: 'test call',
              code: 'const result = await Web.search({query:"via-code",limit:1}); return result',
            }),
          },
        ])
        expect(programmed.results.join('\n')).toContain('done Code execute')
        expect(programmed.results.join('\n')).toContain('native-entry-hit')
        expect(programmed.results.join('\n')).toContain('entry-excerpt')
        expect(receiver.requests()).toHaveLength(2)
        expect(receiver.requests()[1]?.body).toMatchObject({ q: 'via-code', format: 'json' })
        expect(tools.exa.requests()).toHaveLength(0)
        const [asked] = tools.modelRequests()
        expect(asked?.tool('Tools')).toBeDefined()
        expect(asked?.tool('Web')).toBeUndefined()
      })
      expect(run.exitCode).toBe(0)
    } finally {
      await receiver.close()
    }
  },
)
