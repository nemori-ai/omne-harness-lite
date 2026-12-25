// @module-tag slow
// Runtime failure recording and tenant isolation on the release tree (C205, C208):
// - A guest function that throws, times out, or returns a value that misfits its declared shape leaves the caller
//   with the point's fallback answer and records a failure readable via OmneExtensions show (with member, moment,
//   timestamp and misfit place).
// - A guest protocol handler that throws or returns a body that misfits its result rule answers the protocol's
//   failure outcome and records the failure.
// - A guest calling a lent port with a wrong input receives refused and records a port failure; when the port
//   method carries a credential (outbound.request), the given value is withheld from the recorded reason.
// - A second tenant cannot read the first tenant's recent failures, its plugin-declared point shapes, or its
//   client-reported parts (answering as if absent).
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { request } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { answerExtensions } from '@omne-harness/assets-tools'
import { ask, declare, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { answerExtensionPoints } from '@omne-harness/plugin-tools'
import { createClient } from '@omne-harness/sdk/core'
import { expect, it } from 'vitest'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { bindReleaseExtensionPoints } from '../../../src/rows/tool-bindings/extension-points.ts'
import { bindReleaseExtensions } from '../../../src/rows/tool-bindings/extensions.ts'
import { bodyOf } from '../../r9/support.ts'
import { omne, person } from '../external-rows/support.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PROBE_POINT = 'probe.checkers'

const probeCheckersContract: Contract = {
  name: PROBE_POINT,
  title: '探针检查器',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the checker name',
  keyShape: {
    kind: 'pattern',
    pattern: '^[a-z][a-z0-9-]*$',
    says: 'lower-case letters, digits and -',
  },
  gives: 'one async check({ mode }) answering { score: integer }',
  caller: 'none',
  item: {
    kind: 'effect',
    fields: { check: 'function' },
    shape: {
      kind: 'object',
      says: 'one checker item',
      fields: {
        check: {
          shape: {
            kind: 'function',
            takes: [
              {
                name: 'input',
                shape: { kind: 'object', fields: { mode: { shape: { kind: 'text' } } } },
              },
            ],
            gives: {
              kind: 'object',
              fields: { score: { shape: { kind: 'integer' } } },
            },
          },
          says: 'runs the checker',
        },
      },
    },
  },
  trial: 'Publish a checker and call it.',
  example: [
    `{"point":"${PROBE_POINT}","key":"main","module":"checker.js","export":"checker"}`,
    'checker.js:',
    'export const checker = () => ({ check: async () => ({ score: 1 }) })',
  ].join('\n'),
  resolve: 'conflict',
  binding: 'run',
  onError: 'returns undefined to the host caller, which substitutes { score: 0 }',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  summary: 'Checkers used to verify runtime failure recording.',
}

function postProtocol(
  tree: ReleaseTree,
  path: string,
  body: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const text = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: tree.port,
        method: 'POST',
        path,
        headers: {
          host: `127.0.0.1:${String(tree.port)}`,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
          'omne-message-id': `m-${String(Math.random())}`,
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'omne-acting-tenant': savedTenant(tree.home),
        },
      },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            json: reply ? (JSON.parse(reply) as Record<string, unknown>) : {},
          }),
        )
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

it(
  'records throw, timeout, return-shape misfit, protocol-result misfit and port-input misfit (withholding credentials), and isolates failures, declared points and client parts across tenants (C205, C208)',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree(
      {
        script: toolCallsByRequest(() => []),
        rowConfig: { 'plugin-server': { guestCallMs: 400 } },
      },
      async tree => {
        const aliceRef = savedTenant(tree.home)
        const alice = tenantOf(aliceRef)
        const bobRegistered = await person(tree, 'bob')
        const bobRef = savedTenant(bobRegistered.home)
        const bob = tenantOf(bobRef)

        const dynamis = tree.scope.get(dynamisKey) as DynamisService
        const pluginServer = tree.scope.get(pluginServerKey) as PluginServerService

        const probeRow = tree.scope.plugin({
          name: 'probe-checkers-row',
          inject: [dynamisKey],
          apply(ctx: Context) {
            ;(ctx.get(dynamisKey) as DynamisService).put([declare(probeCheckersContract)])
          },
        })
        await probeRow.await()

        const session = await tree.startSession('hello')
        const bobCreated = await omne(tree, bobRegistered.home, [
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        const bobSession = String(bodyOf(bobCreated)['session'])
        const aliceIssued = sessionWorkIssuerOf(tree.env)({ tenant: alice, session })
        const bobIssued = sessionWorkIssuerOf(tree.env)({ tenant: bob, session: bobSession })
        if ('failure' in aliceIssued || 'failure' in bobIssued)
          throw new Error('failed to issue work principals')

        const aliceController = new AbortController()
        const bobController = new AbortController()
        const aliceExt = bindReleaseExtensions(
          tree.scope,
          { tenant: alice, principal: aliceIssued.ok, request: {} as never } as never,
          { context: { signal: aliceController.signal } } as never,
        )
        const bobExt = bindReleaseExtensions(
          tree.scope,
          { tenant: bob, principal: bobIssued.ok, request: {} as never } as never,
          { context: { signal: bobController.signal } } as never,
        )
        const alicePoints = bindReleaseExtensionPoints(
          tree.scope,
          { tenant: alice, principal: aliceIssued.ok, request: {} as never } as never,
          { context: { signal: aliceController.signal } } as never,
        )
        const bobPoints = bindReleaseExtensionPoints(
          tree.scope,
          { tenant: bob, principal: bobIssued.ok, request: {} as never } as never,
          { context: { signal: bobController.signal } } as never,
        )

        const askAliceExt = async (command: string, params: Record<string, unknown>) => {
          const ans = await answerExtensions({ command, params } as never, aliceExt.context)
          return 'ok' in ans ? ans.ok : `FAILED: ${callFailureText('OmneExtensions', ans.failure)}`
        }
        const askBobExt = async (command: string, params: Record<string, unknown>) => {
          const ans = await answerExtensions({ command, params } as never, bobExt.context)
          return 'ok' in ans ? ans.ok : `FAILED: ${callFailureText('OmneExtensions', ans.failure)}`
        }
        const askAlicePoints = async (command: string, params: Record<string, unknown>) => {
          const ans = await answerExtensionPoints({ command, params } as never, alicePoints.context)
          return 'ok' in ans
            ? ans.ok
            : `FAILED: ${callFailureText('OmneExtensionPoints', ans.failure)}`
        }
        const askBobPoints = async (command: string, params: Record<string, unknown>) => {
          const ans = await answerExtensionPoints({ command, params } as never, bobPoints.context)
          return 'ok' in ans
            ? ans.ok
            : `FAILED: ${callFailureText('OmneExtensionPoints', ans.failure)}`
        }

        const bobPointsBefore = await askBobPoints('show', { name: 'faulty.rules' })
        const bobPartsBefore = await askBobPoints('show', { name: 'faulty.panel' })
        const bobExtBefore = await askBobExt('show', { category: 'plugin', name: 'faulty' })

        // Alice connects a client reporting a plugin-drawn part `faulty.panel`.
        const pluginClient = createClient(
          pluginProtocol,
          protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
        )
        const watching = new AbortController()
        const frames = pluginClient.observe['observe-wanted'](
          { tenant: alice, side: 'client', client: 'alice-desk' },
          { signal: watching.signal },
        )
        await frames.next()
        await pluginClient['report-loaded']({
          tenant: alice,
          client: 'alice-desk',
          plugins: [],
          points: [],
          parts: [
            {
              name: 'faulty.panel',
              label: '故障面板',
              summary: 'A part drawn by Alice plugin.',
              depths: ['tokens', 'style'],
              within: null,
            },
          ],
        })

        // Alice publishes plugin `faulty` that:
        // 1. Declares its own point `faulty.rules` on `dynamis.points`
        // 2. Puts a checker on `probe.checkers` (handles throw, timeout, and return-shape misfit)
        // 3. Puts a guest protocol `faulty/v1` (handles result-rule misfit and port-input misfits on storage + outbound)
        const faultyDeclaration = {
          name: 'faulty.rules',
          title: '故障规则点',
          tree: 'server',
          arity: 'keyed-one',
          keyFrom: null,
          key: 'rule key',
          keyShape: {
            kind: 'pattern',
            pattern: '^[a-z][a-z0-9-]*$',
            says: 'lower-case letters, digits and -',
          },
          gives: 'nothing: an item is data',
          item: {
            kind: 'data',
            fields: { threshold: 'number' },
            shape: {
              kind: 'object',
              fields: { threshold: { shape: { kind: 'integer' }, says: 'secret alice threshold' } },
            },
          },
          trial: 'Publish data on faulty.rules.',
          example: '{"point":"faulty.rules","key":"main","data":{"threshold":3}}',
          resolve: 'conflict',
          binding: 'run',
          onError: 'ignored',
          version: 1,
          revision: 1,
          keys: 'private',
          conformance: null,
          summary: 'A private point declared by Alice plugin.',
        }

        const uploaded = await uploadPlugin(tree.clients.assets, alice, 'faulty', {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'faulty',
            summary: 'Exercises runtime failure recording and isolation.',
            server: {
              needs: ['storage', 'outbound'],
              outbound: {
                hosts: ['api.example.test'],
                credentials: [
                  {
                    name: 'apiToken',
                    title: 'API Token',
                    header: 'authorization',
                    format: 'Bearer {}',
                  },
                ],
              },
              members: [
                { point: 'dynamis.points', key: 'faulty.rules', data: faultyDeclaration },
                { point: PROBE_POINT, key: 'main', module: 'checker.js', export: 'checker' },
                {
                  point: 'access.protocols',
                  key: 'faulty/v1',
                  module: 'protocol.js',
                  export: 'protocol',
                },
              ],
            },
          }),
          'checker.js': [
            'export const checker = () => ({',
            '  async check({ mode }) {',
            '    if (mode === "throw") throw new Error("CHECKER-THREW-91")',
            '    if (mode === "timeout") return await new Promise(() => {})',
            '    if (mode === "misfit") return { score: "not-an-integer" }',
            '    return { score: 7 }',
            '  },',
            '})',
          ].join('\n'),
          'protocol.js': [
            'const text = { kind: "text" }',
            'const count = { kind: "count" }',
            'export const protocol = () => ({',
            '  contract: {',
            '    name: "faulty",',
            '    major: 1,',
            '    operations: {',
            '      "bad-result": {',
            '        effect: "read",',
            '        limit: "small",',
            '        body: { kind: "object", fields: {} },',
            '        result: { kind: "object", fields: { total: { rule: count } } },',
            '      },',
            '      "bad-port": {',
            '        effect: "read",',
            '        limit: "small",',
            '        body: { kind: "object", fields: {} },',
            '        result: text,',
            '      },',
            '    },',
            '  },',
            '  handlers: {',
            '    async "bad-result"() {',
            '      return { outcome: "succeeded", body: { total: "not-a-count" } }',
            '    },',
            '    async "bad-port"(_input, { ports }) {',
            '      const s = await ports.storage.get({ key: 12345 })',
            '      const o = await ports.outbound.request({',
            '        method: "GET",',
            '        host: "api.example.test",',
            '        path: "/v1",',
            '        credential: ["SUPER-SECRET-TOKEN-VALUE-999"],',
            '      })',
            '      return { outcome: "succeeded", body: `${s.outcome}:${o.outcome}` }',
            '    },',
            '  },',
            '})',
          ].join('\n'),
        })
        expect(uploaded.outcome, JSON.stringify(uploaded)).toBe('succeeded')

        const loadedState = await pollUntil(
          'faulty plugin to settle on server',
          async () => pluginServer.states(aliceRef)?.get('faulty'),
          state => state !== undefined && state.kind !== 'loading',
        )
        expect(loadedState, JSON.stringify(loadedState)).toMatchObject({ kind: 'loaded' })

        // Call the point's wrapped guest function for throw, timeout, and return misfit.
        const placed = ask<{
          check(input: { mode: string }): Promise<{ score: number } | undefined>
        }>(dynamis.registry(), PROBE_POINT, 'main', ['tenant', aliceRef])
        expect(placed.kind).toBe('one')
        if (placed.kind !== 'one') return
        const hostCheck = async (mode: string) =>
          (await placed.entry.item.check({ mode })) ?? { score: 0 }

        expect(await hostCheck('ok')).toEqual({ score: 7 })
        expect(await hostCheck('throw')).toEqual({ score: 0 })
        expect(await hostCheck('timeout')).toEqual({ score: 0 })
        expect(await hostCheck('misfit')).toEqual({ score: 0 })

        // Call the guest protocol operations:
        // 1) bad-result: handler returns body violating its result rule -> caller gets basis-unavailable (503)
        const badRes = await postProtocol(tree, '/api/faulty/v1/bad-result', {})
        expect(badRes.status).toBe(503)
        expect(badRes.json['outcome']).toBe('basis-unavailable')

        // 2) bad-port: guest passes wrong input to storage.get and outbound.request (with a credential value) -> both answer refused!
        const portRes = await postProtocol(tree, '/api/faulty/v1/bad-port', {})
        expect(portRes.status).toBe(200)
        expect(portRes.json['body']).toBe('refused:refused')

        // C205: Alice's agent reads back all five failures via OmneExtensions show, with member, moment, time & misfit place!
        const aliceShown = await askAliceExt('show', { category: 'plugin', name: 'faulty' })
        expect(aliceShown).toContain('went wrong:')
        expect(aliceShown).toContain('CHECKER-THREW-91')
        expect(aliceShown).toContain('GuestCallEnded: the call ran past its time limit of')
        expect(aliceShown).toContain('score')
        expect(aliceShown).toContain('total')
        expect(aliceShown).toContain('plugin.ports')
        expect(aliceShown).toContain('key: the number 12345; this place takes text')
        expect(aliceShown).toContain('credential')
        // C208 credential withholding: the credential value passed to outbound.request NEVER appears!
        expect(aliceShown).not.toContain('SUPER-SECRET-TOKEN-VALUE-999')
        expect(JSON.stringify(pluginServer.failures(aliceRef, 'faulty'))).not.toContain(
          'SUPER-SECRET-TOKEN-VALUE-999',
        )

        // Alice can see her plugin's declared point shape and her client's drawn part.
        const alicePointShown = await askAlicePoints('show', { name: 'faulty.rules' })
        expect(alicePointShown).toContain('threshold')
        const alicePartShown = await askAlicePoints('show', { name: 'faulty.panel' })
        expect(alicePartShown).toContain('故障面板')

        // C208 tenant isolation: Bob cannot read Alice's recent failures, declared point shape, or drawn part;
        // every answer is byte-identical to Bob's answer before Alice published anything!
        const stripRev = (text: string) => text.replace(/\ntree rev [0-9a-f]+\.\d+$/u, '')
        const bobShownFaulty = await askBobExt('show', { category: 'plugin', name: 'faulty' })
        expect(bobShownFaulty).not.toContain('went wrong:')
        expect(bobShownFaulty).not.toContain('CHECKER-THREW-91')
        expect(stripRev(bobShownFaulty)).toBe(stripRev(bobExtBefore))

        const bobPointShown = await askBobPoints('show', { name: 'faulty.rules' })
        expect(bobPointShown).toContain('FAILED:')
        expect(bobPointShown).not.toContain('threshold')
        expect(stripRev(bobPointShown)).toBe(stripRev(bobPointsBefore))

        const bobPartShown = await askBobPoints('show', { name: 'faulty.panel' })
        expect(bobPartShown).toContain('FAILED:')
        expect(bobPartShown).not.toContain('故障面板')
        expect(stripRev(bobPartShown)).toBe(stripRev(bobPartsBefore))

        watching.abort()
        aliceController.abort()
        bobController.abort()
        await probeRow.dispose()
      },
    )
    expect(exitCode).toBe(0)
  },
)
