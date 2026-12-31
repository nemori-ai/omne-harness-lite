// @module-tag slow
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, toolResults } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import { endedRuns, setGate } from '../authorization/release-flow-support.ts'

async function directEndpoint() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'omne-official-search-')))
  const key = join(directory, 'key.pem')
  const cert = join(directory, 'cert.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '1',
      '-subj',
      '/CN=official-search-test',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  )
  const certificate = readFileSync(cert, 'utf8')
  setDefaultCACertificates([...getCACertificates('default'), certificate])
  const requests: {
    path: string
    method: string
    authorization: string | undefined
    body: unknown
  }[] = []
  const server = createServer(
    { key: readFileSync(key), cert: certificate },
    (request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const path = request.url ?? ''
        const bodyText = Buffer.concat(chunks).toString('utf8')
        requests.push({
          path,
          method: request.method ?? '',
          authorization: request.headers.authorization,
          body: JSON.parse(bodyText),
        })
        const common = { url: 'https://source.example/result', title: 'Native result ' + path }
        const body =
          path === '/'
            ? { code: 200, data: [{ ...common, description: 'Jina native excerpt' }] }
            : bodyText.includes('"query"')
              ? { results: [{ ...common, snippet: 'DeepSeek native excerpt' }] }
              : {
                  search_results: [
                    {
                      ...common,
                      snippet: 'Kimi native excerpt',
                      ...(path.endsWith('search_pro')
                        ? { chunks: [{ text: 'Pro native chunk', score: 0.9 }] }
                        : {}),
                    },
                  ],
                }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(body))
      })
    },
  )
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('TLS fixture did not listen')
  return {
    origin: 'https://127.0.0.1:' + address.port,
    requests,
    async close() {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) =>
        server.close(error => (error ? reject(error) : resolve())),
      )
      setDefaultCACertificates(getCACertificates('default').filter(value => value !== certificate))
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

it(
  'routes official Jina, DeepSeek and both Kimi holdings through TLS with target-bound raw secrets',
  { timeout: 600_000 },
  async () => {
    const endpoint = await directEndpoint()
    const cases = [
      {
        name: 'Jina',
        path: '/',
        body: { provider: 'google', q: 'native-search', num: 1 },
        excerpt: 'Jina native excerpt',
      },
      {
        name: 'DeepSeek',
        path: '/v1/tools/search',
        body: { query: 'native-search', count: 1 },
        excerpt: 'DeepSeek native excerpt',
      },
      {
        name: 'Kimi-Basic',
        path: '/v1/tools/search',
        body: { text_query: 'native-search', limit: 1, include_content: false },
        excerpt: 'Kimi native excerpt',
      },
      {
        name: 'Kimi-Pro',
        path: '/v1/tools/search_pro',
        body: { text_query: 'native-search', limit: 1 },
        excerpt: 'Pro native chunk',
      },
    ]
    try {
      const status = await onReleaseTree(
        {
          permission: 'auto_permission',
          script: toolCallsThenText(asked =>
            asked.mentions('native-search')
              ? [
                  {
                    id: 'official-search',
                    tool: 'Web',
                    arguments: JSON.stringify({
                      command: 'search',
                      params: { query: 'native-search', limit: 1 },
                    }),
                  },
                ]
              : [],
          ),
        },
        async tree => {
          await settledSession(tree, 'initialize the workspace')
          await setGate(
            tree,
            { kind: 'asset', category: 'tool', name: 'Web' },
            'fetch',
            'auto',
            'allow-fixture-search',
          )
          const tenant = savedTenant(tree.home)
          for (const [index, scenario] of cases.entries()) {
            const request = {
              tenant: tenantOf(tenant),
              category: 'web-search',
              name: scenario.name,
            }
            const described = await settled(
              tree,
              'official search holding',
              () => tree.clients.assets['describe-asset'](request),
              reply => reply.outcome !== 'basis-unavailable',
            )
            if (described.outcome !== 'succeeded' || !described.body.item.settingsHolding)
              throw new Error('official holding absent: ' + scenario.name)
            const set = async (asset: string, item: string, value: unknown) => {
              const reply = await tree.cli([
                'setting',
                'set',
                asset,
                item,
                '--value',
                JSON.stringify(value),
              ])
              expect(reply.status, reply.stderr).toBe(0)
            }
            await set(scenario.name, 'target', endpoint.origin + scenario.path)
            const owner = { kind: 'asset' as const, category: 'web-search', name: scenario.name }
            const keySetting = await tree.clients.assets['describe-setting']({
              tenant: tenantOf(tenant),
              owner,
              item: 'apiKey',
            })
            if (keySetting.outcome !== 'succeeded') throw new Error('apiKey setting missing')
            const secret = 'fixture-raw-key-' + index
            const written = await tree.clients.assets['set-setting']({
              tenant: tenantOf(tenant),
              owner,
              item: 'apiKey',
              expectedRevision: keySetting.body.item.revision,
              operation: 'configure-official-secret-' + index,
              value: { kind: 'secret', secret },
            })
            expect(written.outcome).toBe('succeeded')
            await set('Web', 'searchConfiguration', {
              tenant,
              asset: { category: 'web-search', name: scenario.name },
              holding: described.body.item.settingsHolding,
              holdingRef: described.body.item.holding,
            })
            const session = await tree.startSession('native-search')
            const output = toolResults(await endedRuns(tree, session, 1)).join('\n')
            expect(output).toContain('Native result ' + scenario.path)
            expect(output).toContain(scenario.excerpt)
            expect(output).not.toContain(secret)
            expect(endpoint.requests).toHaveLength(index + 1)
            expect(endpoint.requests[index]).toMatchObject({
              method: 'POST',
              path: scenario.path,
              authorization: 'Bearer ' + secret,
              body: scenario.body,
            })
          }
        },
      )
      expect(status).toBe(0)
    } finally {
      await endpoint.close()
    }
  },
)
