// @module-tag slow
// Starts the release tree; the archive carrier of DRB stores each period of a schedule's result in a member.
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bindDirectoryPath, type DrbServices, type ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleAuthorSchema,
  ScheduleInstantSchema,
  ScheduleOwnerSchema,
  type ScheduleArchiveRequest,
} from '@omne-harness/schedule-contract'
import { scheduleCarriersKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest, type ReleaseTree } from '../../support/release-tree.ts'

type Reply = Readonly<{ outcome: string; body: Record<string, unknown> }>
/** One operation of drbs/v2 as the person logged in on this machine asks it. */
function asPerson(tree: ReleaseTree, operation: string, body: unknown): Promise<Reply> {
  const text = JSON.stringify(body)
  return new Promise<Reply>((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: tree.port,
        method: 'POST',
        path: `/api/drbs/v2/${operation}`,
        headers: {
          host: `127.0.0.1:${tree.port}`,
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
          'omne-message-id': `m-${String(Math.random())}`,
        },
      },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () => resolve(JSON.parse(reply) as Reply))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

const KIND = 'test.directory'
/** A kind for this test only: a member is a directory on this machine, with one operation that writes a new file. */
const directoryKind: ResourceKind = {
  title: 'Test directory',
  reference: 'a directory on this machine by its absolute path',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
  availability: async () => ({ state: 'ready' }),
  operations: async ref => ({
    state: 'supported',
    value: [
      {
        name: 'write',
        summary: 'write a new file in this directory',
        parameters: { type: 'object' },
        target: { tool: 'Files', command: 'write' },
        effect: 'internal',
        bind(input) {
          const { path, text } = input as { path: string; text: string }
          const bound = bindDirectoryPath(ref.identity, path)
          return bound.ok
            ? { ok: true, arguments: { path: bound.path, text, mode: 'create' } }
            : { ok: false, reason: bound.reason }
        },
      },
    ],
  }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ref => ({
    roots: [{ directory: ref.identity, scope: { read: [ref.identity], write: [ref.identity] } }],
    layer: [],
  }),
  settle: async () => ({ state: 'done' }),
}

const D1 = '2026-12-01T09:00:00.000Z'
const D2 = '2026-12-02T09:00:00.000Z'
const D3 = '2026-12-03T09:00:00.000Z'

describe('S-DRB16: a schedule archives its result into the products member of a DRB', () => {
  it(
    'stores each period in its own file, recalls a period done again, and is blocked once the DRB is released',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-archive-')))
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        putResourceKind(tree.scope, KIND, directoryKind)
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const person = { kind: 'person', principal: 'erin' } as const
        const made = await services.manage.create(asker, person, {
          title: '回信',
          purpose: '每天早上整理回信',
          scope: '',
          members: [
            { ref: { kind: KIND, identity: directory }, role: { name: '成品库', purpose: '成品' } },
          ],
          request: 'make-replies',
        })
        if (made.kind !== 'done') throw new Error(JSON.stringify(made))
        const drb = made.value.drb.id
        const carrier = tree.scope.get(scheduleCarriersKey)?.archive('drb')
        if (carrier === undefined) throw new Error('the archive carrier of DRB is not there')
        const tenantText = tenantCodec.encode(tenant)
        if (!tenantText.ok) throw new Error('fixture tenant')
        const request = (due: string, text: string): ScheduleArchiveRequest => ({
          owner: ScheduleOwnerSchema.parse({
            kind: 'tenant',
            tenantId: tenantText.value,
            ownerId: 'erin',
          }),
          author: ScheduleAuthorSchema.parse({ kind: 'human', actorRef: 'erin' }),
          target: { providerRef: 'drb', targetRef: `${drb}:成品库.write:daily.md` },
          result: {
            identity: `series-1@${due}`,
            dueAt: ScheduleInstantSchema.parse(due),
            reportRef: `report-${due}`,
            text,
          },
        })

        const first = await carrier.archive(request(D1, 'the replies of the first morning'))
        const second = await carrier.archive(request(D2, 'the replies of the second morning'))
        const again = await carrier.archive(request(D1, 'the replies of the first morning'))
        const files = readdirSync(directory).sort()
        const contents = files.map(file => readFileSync(join(directory, file), 'utf8'))
        if (first.kind !== 'archived' || second.kind !== 'archived')
          throw new Error(JSON.stringify([first, second]))
        expect([first.recalled, second.recalled, again, files, contents]).toEqual([
          false,
          false,
          { kind: 'archived', ref: first.ref, recalled: true },
          ['daily-20261201T090000Z.md', 'daily-20261202T090000Z.md'],
          ['the replies of the first morning', 'the replies of the second morning'],
        ])
        const history = await services.manage.history(asker, drb, 0, 50)
        if (history.kind !== 'done') throw new Error(JSON.stringify(history))
        const stored = history.value.flatMap(entry =>
          entry.what.kind === 'call' ? [[entry.by, entry.what.call]] : [],
        )
        expect(stored).toEqual([
          [{ kind: 'person', principal: 'erin' }, first.ref],
          [{ kind: 'person', principal: 'erin' }, second.ref],
        ])

        const ofDrb = { tenant: savedTenant(tree.home), drb }
        const impact = await asPerson(tree, 'impact', { ...ofDrb, action: 'release' })
        const basis = impact.body['basis']
        const closed = await asPerson(tree, 'release', { ...ofDrb, basis })
        expect([impact.outcome, closed.outcome], JSON.stringify([impact, closed])).toEqual([
          'succeeded',
          'succeeded',
        ])
        const third = await carrier.archive(request(D3, 'the replies of the third morning'))
        expect([third, readdirSync(directory).length]).toEqual([
          {
            kind: 'blocked',
            reason: 'released: this DRB was released: nothing is done through it any more',
          },
          2,
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
