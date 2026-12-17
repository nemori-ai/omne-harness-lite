import { describe, expect, it } from 'vitest'
import type { ModelNeed, ModelProfile } from '@omne-harness/model-contract'
import { ModelProfilesService } from '@omne-harness/model-cordis-contract/cordis'
import { rowDeclarationOf } from '../../../src/row.ts'
import { modelProfilesRow } from '../../../src/rows/model-profiles/index.ts'
import { everyModelOnRow } from '../../support/model-preferences.ts'
import { serveOnce } from '../../fixtures/serve/harness.ts'
import { TENANT, withLiveRows } from './support.ts'

const plugins = { modelProfilesRow, everyModelOnRow }
const config = {
  retryPolicy: {
    owner: 'harness-server-release',
    name: 'retry',
    revision: '1',
    digest: '0'.repeat(64),
  },
  compactionTriggerPercent: '80',
  updatedAt: '2026-11-02T00:00:00Z',
}
const rows = [
  { id: 'every-model-on', plugin: 'everyModelOnRow' },
  { id: 'model-profiles', plugin: 'modelProfilesRow', config },
]
const REQUIRED: ModelNeed<'llm'> = {
  kind: 'llm',
  modalities: { input: ['text'] },
  source: { owner: 'test', record: 'required', revision: '1', digest: '1'.repeat(64) },
}
const ACCESS = { principal: Object.freeze({ subject: 'test' }), tenant: TENANT }

describe('the model-profiles row', () => {
  it('declares the formal key, injects the preferences of a tenant and has no shutdown phase', () => {
    expect(rowDeclarationOf(modelProfilesRow)).toEqual({
      row: 'model-profiles',
      implementation: 'real',
      swap: 'rerun',
      manifest: {
        provides: ['modelProfiles'],
        injects: ['modelPreferences'],
        phase: null,
        sameProviderGroup: null,
      },
      lifecycle: { kind: 'none' },
    })
  })

  it('is ACTIVE and lists the official profiles, each with the configured retry policy and time', async () => {
    const { value, run } = await withLiveRows(
      { rows, plugins, probe: ['modelProfiles'] },
      async ctx => {
        const service = ctx.get('modelProfiles') as ModelProfilesService<unknown>
        const listed = await service.list({
          ...ACCESS,
          selected: null,
          required: REQUIRED,
        })
        return { isService: service instanceof ModelProfilesService, listed }
      },
    )
    expect(value.isService).toBe(true)
    if (!('ok' in value.listed)) throw new Error(`list failed: ${JSON.stringify(value.listed)}`)
    const profiles: ModelProfile<'llm'>[] = []
    for (const choice of value.listed.ok.choices) {
      if (choice.kind === 'resolved') profiles.push(choice.profile)
    }
    expect(profiles.length).toBeGreaterThan(0)
    for (const profile of profiles) {
      expect(profile.identity.scope).toEqual({ kind: 'factory' })
      expect(profile.updatedAt).toBe(config.updatedAt)
      expect(profile.definition.retryPolicy).toEqual(config.retryPolicy)
    }
    expect(run.state('model-profiles')).toMatchObject({ state: 'ACTIVE', missing: [] })
    expect(run.result.exitCode).toBe(0)
  })

  it('resolves each route of the snapshot to its profile', async () => {
    const { value } = await withLiveRows({ rows, plugins, probe: ['modelProfiles'] }, async ctx => {
      const service = ctx.get('modelProfiles') as ModelProfilesService<unknown>
      const listed = await service.list({ ...ACCESS, selected: null, required: REQUIRED })
      if (!('ok' in listed)) throw new Error(`list failed: ${JSON.stringify(listed)}`)
      const listedProfiles = listed.ok.choices.flatMap(choice =>
        choice.kind === 'resolved' ? [choice.profile] : [],
      )
      const resolved = []
      for (const profile of listedProfiles)
        resolved.push({
          adoption: profile.adoption,
          answer: await service.resolve({
            ...ACCESS,
            route: profile.identity.route,
            required: REQUIRED,
          }),
        })
      return resolved
    })
    expect(value.length).toBeGreaterThan(0)
    for (const { adoption, answer } of value)
      expect(answer).toMatchObject({ ok: { kind: 'resolved', profile: { adoption } } })
  }, 30_000)

  it('does not start with a compaction percent outside 1 to 100', async () => {
    const run = await serveOnce({
      distribution: {
        rows: [
          {
            id: 'model-profiles',
            plugin: 'modelProfilesRow',
            config: { ...config, compactionTriggerPercent: '101' },
          },
        ],
      },
      plugins,
    })
    expect(run.result.exitCode).not.toBe(0)
    expect(run.state('model-profiles')?.['state']).not.toBe('ACTIVE')
  })
})
