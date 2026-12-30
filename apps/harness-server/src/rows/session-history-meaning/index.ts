import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  SessionHistoryMeaningService,
  sessionHistoryIndexKey,
  sessionHistoryMeaningKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  createSqliteHistoryMeaning,
  removeHistoryMeaning,
} from '@omne-harness/session-search-sqlite'
import { z } from 'zod'
import { LOCAL_HISTORY_MEANING } from '../../local/history-meaning-defaults.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { independentValuesOf } from '../governance/independent-values.ts'
import { createMeaningLane, type MeaningLane } from './lane.ts'
import { modelAt } from './model-files.ts'
import { BY_MEANING, historyMeaningSettings, historyMeaningSettingsPlugin } from './settings.ts'

const whole = z.int().positive()
const directory = z.string().refine(isAbsolute, 'it must be an absolute path')
const shipped = LOCAL_HISTORY_MEANING

export const sessionHistoryMeaningRowConfig = z.strictObject({
  /** Where the history index has its files: the vectors of each lie beside it. */
  root: directory,
  models: directory,
  /** A model with one table of small whole numbers and a WordPiece tokenizer; a deployment may name a nearer place to have it from. */
  model: z
    .strictObject({
      name: z.string().regex(/^[\w.-]+$/u),
      from: z.array(z.url().endsWith('/')).min(1),
      files: z
        .array(
          z.strictObject({
            name: z.enum(['model.safetensors', 'tokenizer.json']),
            bytes: whole,
            sha256: z.string().regex(/^[0-9a-f]{64}$/u),
          }),
        )
        .length(2),
    })
    .default(shipped.model as never),
  pieces: z.strictObject({ characters: whole, most: whole }).default(shipped.pieces),
  /** It works for a stretch, then rests so many times as long: with 3, a quarter of one core at most. */
  pace: z
    .strictObject({ stretchMs: whole, restTimes: z.number().nonnegative() })
    .default(shipped.pace),
  answerWithinMs: whole.default(shipped.answerWithinMs),
  idleMs: whole.default(shipped.idleMs),
  settleMs: whole.default(shipped.settleMs),
  retryMs: whole.default(shipped.retryMs),
  quietMs: whole.default(shipped.quietMs),
})

const fetchAfter = (url: string, after: number, signal: AbortSignal) =>
  fetch(url, { signal, headers: after === 0 ? {} : { range: `bytes=${String(after)}-` } })

class HistoryMeaningImpl extends SessionHistoryMeaningService {
  private readonly lane: MeaningLane
  constructor(ctx: Context, lane: MeaningLane) {
    super(ctx)
    this.lane = lane
  }
  standing(tenant: TenantId) {
    return this.lane.standing(tenant)
  }
}

async function body(ctx: Context, raw: unknown): Promise<RowHandle> {
  const config = sessionHistoryMeaningRowConfig.parse(raw)
  const { root, models, model, pieces, pace, answerWithinMs, idleMs, settleMs, retryMs, quietMs } =
    config
  ctx.plugin(historyMeaningSettingsPlugin)
  const logger = ctx.logger('session-history-meaning')
  const lane = createMeaningLane({
    async isOn(tenant) {
      const settings = ctx.get(tenantIndependentSettingsKey, false)
      const values = await independentValuesOf(settings, tenant, historyMeaningSettings)
      return values.get(BY_MEANING) === true
    },
    isHere: async tenant =>
      (await ctx.get(sessionHistoryIndexKey, false)?.index.writer?.here(tenant)) ?? true,
    async open(signal) {
      const at = await modelAt(models, model, { fetching: fetchAfter, quietMs }, signal)
      return createSqliteHistoryMeaning({
        root,
        model: { directory: at, name: model.name },
        pieces,
        pace,
        answerWithinMs,
        idleMs,
      })
    },
    giveUp: tenant => removeHistoryMeaning(root, tenant),
    settleMs,
    retryMs,
    now: () =>
      /* wall-clock: operation-timing -- How long ago the model could not be had; compared with itself only. */ performance.now(),
    report: (what, cause) => logger.warn('%s: %s', what, String(cause)),
  })
  ctx.on('session-cordis-contract/committed', (tenant: TenantId) => lane.nudge(tenant))
  new HistoryMeaningImpl(ctx, lane)
  return {
    async stop() {
      await lane.close()
      return { kind: 'settled' as const }
    },
  }
}

/** Finding in the history by meaning, turned on by a person. Taken out, the history is found by its words, as before. */
export const sessionHistoryMeaningRow = defineRow({
  row: 'session-history-meaning',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionHistoryMeaningKey],
    injects: [tenantIndependentSettingsKey, sessionHistoryIndexKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: sessionHistoryMeaningRowConfig,
  body,
})
