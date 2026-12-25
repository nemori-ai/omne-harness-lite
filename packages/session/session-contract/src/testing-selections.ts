import assert from 'node:assert/strict'
import {
  conformanceCase,
  expectKind,
  refused,
  succeeded,
  type ConformanceCase,
} from './testing-case.ts'
import type { scene, SessionTransactionsFixture } from './testing-transactions.ts'
import { evidence } from './testing-values.ts'
import type { AttachedWorkspace } from './values.ts'

const SHOP: AttachedWorkspace = {
  workspace: 'wsp_shop',
  instance: 'wsi_shop',
  name: 'shop',
  writable: true,
}

export function selectionCases<P>(
  sceneOf: typeof scene<P>,
): readonly ConformanceCase<SessionTransactionsFixture<P>>[] {
  return [
    conformanceCase(
      'XC-WORKSPACE',
      'a change to where the session stands already answers no receipt and writes no revision; one that moves it writes one',
      async fixture => {
        const s = sceneOf(fixture)
        succeeded(await s.create(), 'create')
        const select = async (operation: string, drb: string) =>
          succeeded(
            await s.commit<'change'>({
              kind: 'change',
              input: {
                ...s.base,
                operation: fixture.operation(operation),
                declaration: {
                  kind: 'workspace',
                  value: null,
                  workspaceAttachment: null,
                  drb: { drb, basis: operation },
                  attached: [],
                  by: { who: 'person', session: 'this' },
                  basis: evidence(operation),
                },
              },
            }),
            operation,
          )
        const moved = await select('first', 'drb_1')
        const after = await s.readWork()
        assert.equal(moved?.revision, after.revision)
        assert.equal(await select('again', 'drb_1'), null)
        assert.deepEqual(await s.readWork(), after, 'the same place writes nothing')
        assert.notEqual(await select('elsewhere', 'drb_2'), null)
      },
    ),

    conformanceCase(
      'SL07',
      'an operation sent again is the committed one however the attached workspaces are read this time, and the log keeps what was read first',
      async fixture => {
        const s = sceneOf(fixture)
        const drb = { drb: 'drb_1', basis: 'in-use@1' }
        const unread = [{ ...SHOP, name: 'main', unread: true as const }]
        const made = succeeded(
          await s.create('create', { ...fixture.creation, drb, attached: unread }),
          'create',
        )
        for (const attached of [{ attached: [SHOP] }, {}]) {
          const again = await s.create('create', { ...fixture.creation, drb, ...attached })
          assert.deepEqual(succeeded(again, 'create again').receipt, {
            ...made.receipt,
            recovered: true,
          })
        }
        assert.deepEqual((await s.readWork()).creation.attached, unread)
        const select = (attached: readonly AttachedWorkspace[], drb = 'drb_2') =>
          s.commit<'change'>({
            kind: 'change',
            input: {
              ...s.base,
              operation: fixture.operation('select'),
              declaration: {
                kind: 'workspace',
                value: null,
                workspaceAttachment: null,
                drb: { drb, basis: 'in-use@1' },
                attached,
                by: { who: 'person', session: 'this' },
                basis: evidence('select'),
              },
            },
          })
        const moved = succeeded(await select(unread), 'select')
        const again = succeeded(await select([SHOP]), 'select again')
        assert.equal(again?.recovered, true)
        assert.equal(again?.revision, moved?.revision)
        expectKind(refused(await select([SHOP], 'drb_3'), 'another DRB'), 'conflict', 'another DRB')
      },
    ),

    conformanceCase(
      'XC-MODELSEL',
      'readModelSelection is not-ready before any selection and then returns the saved one with its original source',
      async fixture => {
        const s = sceneOf(fixture)
        succeeded(await s.create(), 'create')
        expectKind(
          refused(await s.port.readModelSelection(fixture.access), 'before a selection'),
          'not-ready',
          'before a selection',
        )
        const saved = succeeded(
          await s.commit<'change'>({
            kind: 'change',
            input: {
              ...s.base,
              operation: fixture.operation('select'),
              declaration: {
                kind: 'model',
                name: 'route-a',
                reasoningEffort: 'xhigh',
                basis: evidence('route-a'),
              },
            },
          }),
          'change',
        )
        succeeded(await s.accept('later'), 'accept')
        const read = succeeded(await s.port.readModelSelection(fixture.access), 'read')
        assert.deepEqual(read.selection, {
          name: 'route-a',
          reasoningEffort: 'xhigh',
          basis: evidence('route-a'),
        })
        assert.deepEqual(read.source, saved?.source, 'the source is the commit that saved it')
        assert.equal(read.revision, (await s.readWork()).revision)
      },
    ),
  ]
}
