import type { Context } from '@deepseek-ai/cordis'
import { anthropicTokenizerResources } from '@omne-harness/pi-ai-anthropic'
import { openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import type { TiktokenExecutor } from '@omne-harness/tokenizer-tiktoken'
import {
  ModelTokenizersService,
  createTiktokenExecutorSync,
  modelTokenizersKey,
  type ModelTokenizers,
} from '@omne-harness/tokenizer-tiktoken/cordis'
import { defineRow, type RowHandle } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import { modelTokenizersConfig } from './config.ts'

const EMPTY_SNAPSHOT: ReturnType<ModelTokenizers['snapshot']> = Object.freeze({
  workers: 0,
  leases: 0,
  queuedJobs: 0,
  queuedBytes: 0,
  runningJobs: 0,
  cacheBytes: 0,
  cacheEntries: 0,
  pieceHits: 0,
  pieceMisses: 0,
  completedJobs: 0,
  failedJobs: 0,
  rejectedJobs: 0,
  replacements: 0,
  queueMs: 0,
  serviceMs: 0,
})

class SharedTokenizers extends ModelTokenizersService {
  readonly acquire: ModelTokenizers['acquire']
  readonly snapshot: ModelTokenizers['snapshot']

  constructor(
    ctx: Context,
    ensure: () => ModelTokenizers,
    current: () => ModelTokenizers | undefined,
  ) {
    super(ctx)
    this.acquire = (definition, signal) => ensure().acquire(definition, signal)
    this.snapshot = () => current()?.snapshot() ?? EMPTY_SNAPSHOT
  }
}

async function body(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { idleMs, ...kept } = modelTokenizersConfig.parse(raw)
  const limits = idleMs === undefined ? kept : { ...kept, idleMs }
  let executor: TiktokenExecutor | undefined
  let closed = false

  const ensure = (): TiktokenExecutor => {
    if (executor !== undefined) return executor
    const created = createTiktokenExecutorSync({
      resources: [openAiTokenizerResources(), anthropicTokenizerResources()],
      limits,
    })
    if ('failure' in created)
      throw new Error(`model-tokenizers: initialization failed (${created.failure.kind})`)
    executor = created.ok
    if (closed) void executor.close()
    return executor
  }

  ctx.effect(() => async () => {
    closed = true
    if (executor === undefined) return
    const result = await executor.close()
    if ('failure' in result) throw new Error('model-tokenizers: worker cleanup failed')
  })

  ctx.fiber.assertActive()
  new SharedTokenizers(ctx, ensure, () => executor)
  return {
    async stop(deadline) {
      closed = true
      if (executor === undefined) return { kind: 'settled' }
      const timer = monotonicClock.after(deadline - monotonicClock.now())
      try {
        return await Promise.race([
          executor
            .close()
            .then(outcome =>
              'failure' in outcome
                ? ({ kind: 'failed', detail: 'tokenizer workers did not close' } as const)
                : ({ kind: 'settled' } as const),
            ),
          timer.promise.then(
            () => ({ kind: 'incomplete', detail: 'tokenizer workers are still closing' }) as const,
          ),
        ])
      } finally {
        timer.cancel()
      }
    },
  }
}

export const modelTokenizersRow = defineRow({
  row: 'model-tokenizers',
  implementation: 'real',
  swap: { way: 'restart', why: 'its tokenizer worker threads are set up once per process' },
  manifest: { provides: [modelTokenizersKey], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: modelTokenizersConfig,
  body,
})
