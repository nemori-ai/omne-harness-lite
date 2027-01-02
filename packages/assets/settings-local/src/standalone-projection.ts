import {
  settingsStandalonePublicationFact,
  StandalonePublicationProjectionSchema,
} from './standalone-publication.ts'
import { z } from 'zod'
import type { ParticipantModule, ParticipantPort } from '@omne-harness/sql-contract/worker'
import {
  readStandaloneSettingsRecord as row,
  projectStandaloneSettingsRecord as projection,
} from './standalone-records.ts'
import { canonical, digest, json, stateKey, withinBudget } from './encoding.ts'
import { SettingsTargetSchema, independentPageKey } from '@omne-harness/settings'
import type { SettingsPage, SettingsPageKey } from '@omne-harness/settings'
import {
  SettingsProjectionBindingSchema,
  settingsStandaloneProjectionFact,
  SETTINGS_PAGE_BYTES,
} from './projection.ts'
import {
  StandaloneRecordSchema,
  STANDALONE_PROJECTION,
  STANDALONE_PROTOCOL,
} from './standalone-schema.ts'
const fail = (reason: string) => ({
  kind: 'conflict' as const,
  basis: { kind: 'rejected', reason },
})
const WithinSchema = z.array(SettingsTargetSchema).max(128).optional()
type Within = z.infer<typeof WithinSchema>
type Binding = ReturnType<typeof SettingsProjectionBindingSchema.parse>
type Kept = ReturnType<typeof StandaloneRecordSchema.parse>
const isOut = (r: Kept | null) => r === null || r.retired || r.withdrawn === true
const keyOf = ({ projection: { target } }: Kept): SettingsPageKey =>
  target.kind === 'independent' ? independentPageKey(target) : ['', '']
const MAX_KEPT = 4096

/** One page in the order of provider and definition; it ends early where the targets on it would take too much. */
function capturePage(port: ParticipantPort, binding: Binding) {
  const { page, mode } = binding.request
  if (page === undefined || mode !== 'management' || page.kind !== 'independent') return undefined
  const keyText = (key: SettingsPageKey) => JSON.stringify(key)
  const all = port
    .execute(
      'SELECT record FROM st_targets WHERE scope_ref = ? AND retired = 0 ORDER BY target_key LIMIT ?',
      [binding.domain.scope.kind === 'tenant' ? binding.domain.scope.tenant : '', MAX_KEPT + 1],
    )
    .rows.map(r => StandaloneRecordSchema.parse(JSON.parse(z.string().parse(r[0]))))
  if (all.length > MAX_KEPT) return fail('limit_exceeded')
  const kept = all
    .filter(record => !isOut(record))
    .map(record => ({ record, key: keyText(keyOf(record)) }))
    .toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const after = page.after === null ? '' : keyText(page.after)
  const left = kept.filter(({ key }) => key > after || (page.inclusive && key === after))
  let bytes = 0
  const fits = left.slice(0, page.limit).findIndex(({ record }, at) => {
    bytes += Buffer.byteLength(canonical(record))
    return at > 0 && bytes > SETTINGS_PAGE_BYTES
  })
  const records = left.slice(0, fits < 0 ? page.limit : fits).map(({ record }) => record)
  const last = records.at(-1)
  const described: SettingsPage = {
    next: last !== undefined && records.length < left.length ? keyOf(last) : null,
    extent: digest(kept.map(({ key }) => key)),
  }
  return { kind: 'views' as const, records, page: described }
}

function captureRecords(port: ParticipantPort, binding: Binding, within: Within) {
  const enumerate = binding.request.targets.length === 0 && binding.request.mode === 'management'
  const named = within ?? binding.request.targets
  const records =
    enumerate && within === undefined
      ? port
          .execute(
            'SELECT record FROM st_targets WHERE scope_ref = ? AND retired = 0 ORDER BY target_key LIMIT 129',
            [binding.domain.scope.kind === 'tenant' ? binding.domain.scope.tenant : ''],
          )
          .rows.map(r => StandaloneRecordSchema.parse(JSON.parse(z.string().parse(r[0]))))
      : named
          .filter(t => t.kind === 'independent')
          .map(t => row(port, stateKey(binding.domain.scope, t)))
  if (!enumerate && records.some(isOut)) return undefined
  return records.filter(r => r !== null).filter(r => !isOut(r))
}
function captureViews(port: ParticipantPort, binding: Binding, within: Within) {
  if (binding.request.page !== undefined)
    return capturePage(port, binding) ?? { kind: 'views' as const, records: [] }
  const records = captureRecords(port, binding, within)
  if (!records) return fail('forbidden')
  if (records.length > 128) return fail('limit_exceeded')
  return { kind: 'views' as const, records }
}
function capture(facts: Readonly<Record<string, unknown>>, port: ParticipantPort) {
  const binding = SettingsProjectionBindingSchema.parse(facts['binding'])
  if (binding.domain.scope.kind !== 'tenant') return fail('forbidden')
  const scopeRef = binding.domain.scope.tenant
  if (binding.request.targets.some(t => t.scopeRef !== scopeRef)) return fail('forbidden')
  if (
    facts['kind'] === 'capturePublication' &&
    new Set(binding.request.targets.map(canonical)).size !== binding.request.targets.length
  )
    return fail('invalid_input')
  const within = WithinSchema.safeParse(facts['within'])
  if (!within.success || within.data?.some(t => t.scopeRef !== scopeRef) === true)
    return fail('invalid_input')
  const captured = captureViews(port, binding, within.data)
  if (captured.kind !== 'views') return captured
  const page = 'page' in captured ? { page: captured.page } : {}
  const views = captured.records.map(projection)
  if (!withinBudget({ binding, views })) return fail('limit_exceeded')
  port.provideFact(settingsStandaloneProjectionFact, json({ binding, views, ...page }))
  if (facts['kind'] !== 'capturePublication')
    return { kind: 'participated' as const, response: null }
  const publications = StandalonePublicationProjectionSchema.parse({
    binding,
    views: captured.records.map(({ projection: stored }) => ({
      target: stored.target,
      ownerRevision: stored.ownerRevision,
      definitionRef: stored.definitionRef,
      publicationRef: stored.publicationRef,
    })),
  })
  if (!withinBudget(publications)) return fail('limit_exceeded')
  port.provideFact(settingsStandalonePublicationFact, json(publications))
  return { kind: 'participated' as const, response: json(publications) }
}
export default {
  participant: STANDALONE_PROJECTION,
  protocol: STANDALONE_PROTOCOL,
  execute(facts, port) {
    if (!withinBudget(facts)) return fail('limit_exceeded')
    try {
      if (facts['kind'] === 'capture' || facts['kind'] === 'capturePublication')
        return capture(facts, port)
      return fail('invalid_input')
    } catch {
      return { kind: 'failed', diagnostic: 'settings_target_projection_invalid_data' }
    }
  },
} satisfies ParticipantModule
