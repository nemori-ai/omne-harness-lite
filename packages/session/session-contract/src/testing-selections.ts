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
