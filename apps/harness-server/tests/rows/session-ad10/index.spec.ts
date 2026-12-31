// @module-tag slow
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionEvidenceBridge } from '@omne-harness/session-contract'
import { sessionEvidenceKey } from '@omne-harness/session-cordis-contract/cordis'
import { rowDeclarationOf, defineRow } from '../../../src/row.ts'
import { agentAdoptionsRow } from '../../../src/rows/agent-adoptions/index.ts'
import { adoptionSourcesRow } from '../../../src/rows/adoption-sources/index.ts'
import { sessionAd10Row } from '../../../src/rows/session-ad10/index.ts'
import { assetCategoriesRow } from '../../../src/rows/asset-categories/index.ts'
import { dynamisRow } from '../../../src/rows/dynamis/index.ts'
import { adoptionsConfig, officialLayer } from '../adoptions/definitions.ts'
import { createCommand, definitionsRow, deployed, factsOf } from '../adoptions/support.ts'
import { declared, loadTree, makeBase, type LoadedTree } from '../session-fixtures/tree.ts'
import { READINESS_TIMEOUT_MS } from '../../support/readiness.ts'

const PROBE = 'ad10-probe'

function probeRow(capture: (bridge: SessionEvidenceBridge) => void) {
  return declared(
    defineRow({
      row: PROBE,
      implementation: 'real',
      manifest: { provides: [], injects: [sessionEvidenceKey], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        name: PROBE,
        inject: [sessionEvidenceKey],
        apply(ctx: Context) {
          capture(ctx[sessionEvidenceKey] as SessionEvidenceBridge)
        },
      },
    }),
  )
}

const release: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const close of release.splice(0).reverse()) await close()
})

async function start(): Promise<{
  tree: LoadedTree
  bridge: SessionEvidenceBridge
}> {
  const base = makeBase()
  release.push(() => base.release())
  let bridge: SessionEvidenceBridge | undefined
  const tree = await loadTree({
    base,
    rows: [
      declared(dynamisRow),
      declared(assetCategoriesRow),
      declared(definitionsRow(officialLayer(deployed()))),
      declared(agentAdoptionsRow, adoptionsConfig()),
      declared(adoptionSourcesRow),
      declared(sessionAd10Row),
      probeRow(captured => (bridge = captured)),
    ],
    readinessTimeoutMs: READINESS_TIMEOUT_MS,
  })
  release.push(() => tree.dispose())
  if (bridge === undefined) throw new Error('the probe row did not run')
  return { tree, bridge }
}

describe('the session-ad10 row: declaration', () => {
  it('is the real row: provides `sessionEvidence`, injects the adoption source, no shutdown phase', () => {
    expect(rowDeclarationOf(sessionAd10Row)).toEqual({
      row: 'session-ad10',
      implementation: 'real',
      swap: 'rerun',
      manifest: {
        provides: ['sessionEvidence'],
        injects: ['sessionAdoptionSource'],
        phase: null,
        sameProviderGroup: null,
      },
      lifecycle: { kind: 'none' },
    })
  })
})

describe('the session-ad10 row: on the adoption source row', () => {
  it('is ACTIVE and provides `sessionEvidence`', { timeout: 60_000 }, async () => {
    const { tree } = await start()
    expect(tree.allActive).toBe(true)
    expect(tree.state('session-ad10')).toMatchObject({ state: 'ACTIVE', missing: [] })
    expect(tree.service<SessionEvidenceBridge>(sessionEvidenceKey)).toBeDefined()
  })

  it(
    'a `create` gets the material of the real adoption source over the deployment mapping',
    { timeout: 60_000 },
    async () => {
      const { bridge } = await start()
      const prepared = await bridge.prepare(createCommand('alpha'))
      if (!('ok' in prepared)) throw new Error('expected material')
      expect(prepared.ok).toHaveLength(1)
      expect(factsOf(prepared.ok[0]!)).toMatchObject({ version: 1 })
    },
  )

  it(
    'without the adoption source stays PENDING and names its key',
    { timeout: 60_000 },
    async () => {
      const base = makeBase()
      release.push(() => base.release())
      const tree = await loadTree({
        base,
        rows: [declared(agentAdoptionsRow, adoptionsConfig()), declared(sessionAd10Row)],
        readinessTimeoutMs: 2000,
      })
      release.push(() => tree.dispose())
      expect(tree.state('session-ad10')).toMatchObject({
        state: 'PENDING',
        missing: ['sessionAdoptionSource'],
      })
    },
  )
})
