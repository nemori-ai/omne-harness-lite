// @module-tag slow
// The journey of one person on their own machine who adds the trusted part a plugin brings: they see what it
// is, agree, and it runs at once and after a restart; what it did not say it needs is refused; they take it away.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { afterAll, describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'operator-rows-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const marks = join(scratch, 'marks')
const settingsFile = join(scratch, 'server.json')
const directory = join(scratch, 'operator-rows')

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** A version directory of an external row, as files of the package under `operator/<id>`. */
function rowFiles(id: string, requires: Readonly<Record<string, string>>): Record<string, string> {
  const entry = `export function row() {
  return {
    declaration: { row: ${JSON.stringify(id)}, provides: [], requires: ${JSON.stringify(requires)} },
    plugin: {
      name: ${JSON.stringify(id)},
      inject: ${JSON.stringify(Object.keys(requires))},
      async apply(ctx, config) {
        const { appendFileSync } = await import('node:fs')
        appendFileSync(${JSON.stringify(marks)}, ${JSON.stringify(id)} + ' ' + config.stateDirectory + '\\n')
      },
    },
  }
}
`
  // A package carries .js and .json: the entry is ESM by the package.json beside it.
  const module = JSON.stringify({ type: 'module' })
  const manifest = JSON.stringify({
    format: 1,
    entry: 'row.js',
    files: { 'row.js': sha256(entry), 'package.json': sha256(module) },
  })
  return {
    [`operator/${id}/row.js`]: entry,
    [`operator/${id}/package.json`]: module,
    [`operator/${id}/manifest.json`]: manifest,
  }
}

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'studio',
  summary: 'Brings a host part of its own.',
  operator: {
    rows: [
      { id: 'mark-row', title: 'Marks that it ran', directory: 'operator/mark-row', requires: [] },
      {
        id: 'needy-row',
        title: 'Needs more than it says',
        directory: 'operator/needy-row',
        requires: [],
      },
    ],
  },
})

const settingsRows = () =>
  (
    (JSON.parse(readFileSync(settingsFile, 'utf8')) as { externalRows?: { id: string }[] })
      .externalRows ?? []
  ).map(row => row.id)

describe('the operator rows of a plugin, on a machine of one person', () => {
  it(
    'are seen, agreed to, run at once, refuse what they did not say they need, and are taken away',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      writeFileSync(
        settingsFile,
        JSON.stringify({
          version: 1,
          port: 1,
          workspace: scratch,
          shell: '/bin/sh',
          shellEnvironment: {},
        }),
      )
      const exitCode = await onReleaseTree(
        {
          script: toolCallsByRequest(() => []),
          rowConfigAt: stateRoot => ({
            'plugin-access': { operatorRows: { stateRoot, settingsFile, directory } },
          }),
        },
        async tree => {
          const tenant = tenantOf(savedTenant(tree.home))
          const made = await uploadPlugin(tree.clients.assets, tenant, 'studio', {
            'plugin.json': MANIFEST,
            ...rowFiles('mark-row', {}),
            ...rowFiles('needy-row', { protocolCalls: 'protocolCalls/2' }),
          })
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          const plugins = createClient(
            pluginProtocol,
            protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
          )

          const seen = await plugins['describe-operator-rows']({ tenant, name: 'studio' })
          expect(seen).toMatchObject({
            outcome: 'succeeded',
            body: {
              here: 'consent',
              rows: [
                {
                  id: 'mark-row',
                  title: 'Marks that it ran',
                  requires: [],
                  files: 3,
                  state: 'absent',
                },
                { id: 'needy-row', state: 'absent' },
              ],
            },
          })
          const pin = seen.outcome === 'succeeded' ? seen.body.rows[0]!.pin : ''
          expect(pin.replace(/^sha256:/u, '')).toBe(
            sha256(rowFiles('mark-row', {})['operator/mark-row/manifest.json']!),
          )

          const added = await plugins['add-operator-row']({
            tenant,
            name: 'studio',
            row: 'mark-row',
          })
          expect(added).toMatchObject({
            outcome: 'succeeded',
            body: { row: { id: 'mark-row', state: 'added', running: 'yes' } },
          })
          expect(readFileSync(marks, 'utf8')).toBe(
            `mark-row ${join(directory, 'mark-row-state')}\n`,
          )
          expect(settingsRows()).toEqual(['mark-row'])
          expect(
            existsSync(
              join(
                directory,
                `mark-row-${sha256(rowFiles('mark-row', {})['operator/mark-row/manifest.json']!).slice(0, 12)}`,
                'row.js',
              ),
            ),
          ).toBe(true)

          const again = await plugins['add-operator-row']({
            tenant,
            name: 'studio',
            row: 'mark-row',
          })
          expect(again).toMatchObject({ outcome: 'succeeded', body: { row: { state: 'added' } } })
          expect(readFileSync(marks, 'utf8').split('\n').filter(Boolean)).toHaveLength(1)

          const needy = await plugins['add-operator-row']({
            tenant,
            name: 'studio',
            row: 'needy-row',
          })
          expect(needy).toMatchObject({
            outcome: 'not-committed',
            body: { reason: 'undeclared-requires' },
          })
          expect(settingsRows()).toEqual(['mark-row'])

          const removed = await plugins['remove-operator-row']({
            tenant,
            name: 'studio',
            row: 'mark-row',
          })
          expect(removed).toMatchObject({
            outcome: 'succeeded',
            body: { row: { state: 'absent' } },
          })
          expect(settingsRows()).toEqual([])
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'are only described where the deployment takes no consent',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        await uploadPlugin(tree.clients.assets, tenant, 'studio', {
          'plugin.json': MANIFEST,
          ...rowFiles('mark-row', {}),
          ...rowFiles('needy-row', {}),
        })
        const plugins = createClient(
          pluginProtocol,
          protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
        )
        expect(await plugins['describe-operator-rows']({ tenant, name: 'studio' })).toMatchObject({
          outcome: 'succeeded',
          body: { here: 'operator', rows: [{ state: 'absent' }, { state: 'absent' }] },
        })
        expect(
          await plugins['add-operator-row']({ tenant, name: 'studio', row: 'mark-row' }),
        ).toMatchObject({
          outcome: 'unsupported',
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
