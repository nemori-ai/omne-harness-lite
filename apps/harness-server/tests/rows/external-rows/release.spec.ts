// @module-tag slow
// Slow: each case loads the whole release tree and serves it.
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { officialPluginRows } from '../../../src/official-plugins.ts'
import { serveOnce } from '../../fixtures/serve/harness.ts'
import { freePort, operatorLayer } from '../../r9/support.ts'
import { externalRowDirectory, externalRowSource } from '../../support/external-row.ts'

const release = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
) as { rows: { id: string }[] }
const lastRelease = release.rows.at(-1)!.id
const rowCount = release.rows.length + officialPluginRows.length

const scratches: string[] = []
afterEach(() => {
  for (const base of scratches.splice(0)) rmSync(base, { recursive: true, force: true })
})

function scratch(): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'external-release-')))
  scratches.push(base)
  return base
}

const directory = (files: Record<string, string>): string => externalRowDirectory(scratch(), files)

/** The operator layer of the release tests, with the external rows inserted after the last release row. */
async function layerWith(external: readonly { id: string; directory: string; config?: unknown }[]) {
  const base = scratch()
  const { ops } = operatorLayer({ storageRoot: join(base, 'storage'), port: await freePort() }) as {
    ops: unknown[]
  }
  return {
    ops: [
      ...ops,
      ...external.map((row, index) => ({
        kind: 'insert',
        after: external[index - 1]?.id ?? lastRelease,
        row: { config: {}, ...row },
      })),
    ],
  }
}

const good = (id: string) =>
  directory({
    'row.mjs': externalRowSource({ row: id, requires: { protocolCalls: 'protocolCalls/2' } }),
  })

describe('external rows on the release tree', () => {
  it('two refused rows and one that throws leave the host ready; the report names each and why', async () => {
    const missing = good('ext-missing')
    rmSync(join(missing, 'row.mjs'))
    const run = await serveOnce({
      distribution: release,
      operator: await layerWith([
        {
          id: 'ext-mismatch',
          directory: directory({
            'row.mjs': externalRowSource({
              row: 'ext-mismatch',
              requires: { protocolCalls: 'protocolCalls/1' },
            }),
          }),
        },
        { id: 'ext-missing', directory: missing },
        {
          id: 'ext-throws',
          directory: directory({
            'row.mjs': externalRowSource({
              row: 'ext-throws',
              requires: { deploymentContributions: 'deploymentContributions/1' },
              apply: 'throw new Error("the external row broke")',
            }),
          }),
        },
        { id: 'ext-good', directory: good('ext-good') },
      ]),
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    expect(run.startup).toMatchObject({
      outcome: 'ready',
      accepting: true,
      enabledRows: rowCount,
    })
    const states = run.of('row-state')
    expect(states).toHaveLength(rowCount)
    expect(states.filter(state => state['state'] !== 'ACTIVE')).toEqual([])
    expect(
      run.of('external-row').map(record => [record['id'], record['admission'], record['reason']]),
    ).toEqual([
      ['ext-mismatch', 'refused', 'contract-mismatch'],
      ['ext-missing', 'refused', 'file-missing'],
      ['ext-throws', 'admitted', undefined],
      ['ext-good', 'admitted', undefined],
    ])
    expect(run.startup['external']).toEqual([
      {
        id: 'ext-mismatch',
        admission: 'refused',
        reason: 'contract-mismatch',
        detail: 'protocolCalls: the row wants protocolCalls/1, this tree gives protocolCalls/2',
      },
      expect.objectContaining({ id: 'ext-missing', admission: 'refused', reason: 'file-missing' }),
      expect.objectContaining({
        id: 'ext-throws',
        admission: 'admitted',
        state: 'FAILED',
        error: expect.objectContaining({ message: 'the external row broke' }),
      }),
      expect.objectContaining({ id: 'ext-good', admission: 'admitted', state: 'ACTIVE' }),
    ])
    expect(run.stderr.join('\n')).toContain('external row ext-mismatch: contract-mismatch')
    expect(run.stderr.join('\n')).toContain('external row ext-missing: file-missing')
    expect(
      run
        .of('tree')
        .filter(record => record['external'] === true)
        .map(record => record['id']),
    ).toEqual(['ext-mismatch', 'ext-missing', 'ext-throws', 'ext-good'])
  })

  it('a deployment contribution written for another major of a declared point fails that external row alone', async () => {
    const contributing = (id: string, major: number) => ({
      id,
      directory: directory({
        'row.mjs': externalRowSource({
          row: id,
          requires: { deploymentContributions: 'deploymentContributions/1' },
          apply: `ctx.deploymentContributions.put([{ point: 'canvas.kinds', major: ${major}, key: '${id}.card', digest: '${id}', item: { name: '${id}.card', label: 'card', summary: 'a card', reference: 'string' } }])`,
        }),
      }),
    })
    const run = await serveOnce({
      distribution: release,
      operator: await layerWith([contributing('ext-old', 2), contributing('ext-now', 1)]),
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    expect(run.startup).toMatchObject({ outcome: 'ready', accepting: true })
    expect(run.startup['external']).toEqual([
      expect.objectContaining({
        id: 'ext-old',
        state: 'FAILED',
        error: expect.objectContaining({
          message: expect.stringMatching(/canvas\.kinds.*major 2.*major 1/u),
        }),
      }),
      expect.objectContaining({ id: 'ext-now', state: 'ACTIVE' }),
    ])
  })

  it('the provider of an offered service disabled, the external row that wants it is refused as missing its contract', async () => {
    const layer = await layerWith([{ id: 'ext', directory: good('ext') }])
    const run = await serveOnce({
      distribution: release,
      operator: { ops: [...layer.ops, { kind: 'disable', id: 'server-entry' }] },
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.of('external-row')).toEqual([
      expect.objectContaining({ id: 'ext', admission: 'refused', reason: 'contract-missing' }),
    ])
  })

  it('a row the release does not offer to external rows is refused, and so is a trusted name', async () => {
    const asking = (id: string, requires: Record<string, string>) => ({
      id,
      directory: directory({ 'row.mjs': externalRowSource({ row: id, requires }) }),
    })
    const run = await serveOnce({
      distribution: release,
      operator: await layerWith([
        asking('ext-dynamis', { dynamis: 'dynamis/1' }),
        asking('ext-issuer', { principalIssuer: 'principalIssuer/1' }),
      ]),
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    expect(run.of('external-row').map(record => record['reason'])).toEqual([
      'not-for-external-rows',
      'not-for-external-rows',
    ])
  })

  it('the identity row offers the standing of a principal; the trusted standing of a tenant stays closed', async () => {
    const asking = (id: string, requires: Record<string, string>) => ({
      id,
      directory: directory({ 'row.mjs': externalRowSource({ row: id, requires }) }),
    })
    const run = await serveOnce({
      distribution: release,
      operator: await layerWith([
        asking('ext-standing', { principalStanding: 'principalStanding/1' }),
        asking('ext-tenant-standing', { tenantStanding: 'tenantStanding/1' }),
      ]),
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    expect(
      run.of('external-row').map(record => [record['id'], record['admission'], record['reason']]),
    ).toEqual([
      ['ext-standing', 'admitted', undefined],
      ['ext-tenant-standing', 'refused', 'not-for-external-rows'],
    ])
  })

  it('the asset rows offer the read port of held assets and the contribution of a category; the management service stays closed (I-1)', async () => {
    const asking = (id: string, requires: Record<string, string>) => ({
      id,
      directory: directory({ 'row.mjs': externalRowSource({ row: id, requires }) }),
    })
    const run = await serveOnce({
      distribution: release,
      operator: await layerWith([
        asking('ext-reads', { heldAssetReads: 'heldAssetReads/1' }),
        asking('ext-categories', { assetCategoryContributions: 'assetCategoryContributions/1' }),
        asking('ext-management', { assetManagement: 'assetManagement/1' }),
      ]),
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    expect(
      run.of('external-row').map(record => [record['id'], record['admission'], record['reason']]),
    ).toEqual([
      ['ext-reads', 'admitted', undefined],
      ['ext-categories', 'admitted', undefined],
      ['ext-management', 'refused', 'not-for-external-rows'],
    ])
  })

  it('the session provider offers the continuity read; the session service itself stays closed (#2438)', async () => {
    const asking = (id: string, requires: Record<string, string>) => ({
      id,
      directory: directory({ 'row.mjs': externalRowSource({ row: id, requires }) }),
    })
    const run = await serveOnce({
      distribution: release,
      operator: await layerWith([
        asking('ext-continuity', { sessionContinuity: 'sessionContinuity/1' }),
        asking('ext-session', { session: 'session/1' }),
      ]),
      readinessTimeoutMs: 15_000,
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    expect(
      run.of('external-row').map(record => [record['id'], record['admission'], record['reason']]),
    ).toEqual([
      ['ext-continuity', 'admitted', undefined],
      ['ext-session', 'refused', 'not-for-external-rows'],
    ])
  })
})
