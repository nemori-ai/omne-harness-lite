import type { Context } from '@deepseek-ai/cordis'
import type { LongRunReconciling, LongRuns, LongRunTelling } from '@omne-harness/long-run-contract'
import {
  LongRunReconcilingService,
  LongRunsService,
  LongRunTellingService,
} from '@omne-harness/long-run-cordis-contract/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import {
  createLongRunLocalApplication,
  type LongRunLocalApplication,
  type LongRunLocalOptions,
} from './application.ts'

/** What the assembly gives: everything but the storage, which is injected. */
export type LongRunLocalConfiguration = Omit<LongRunLocalOptions, 'sql'> &
  Readonly<{
    sql: Omit<LongRunLocalOptions['sql'], 'storage'>
    /** Hands over how the application is told of what other processes wrote. */
    mounted?: (application: Pick<LongRunLocalApplication, 'elsewhere'>) => void
  }>

class LocalLongRuns extends LongRunsService {
  readonly open: LongRuns['open']
  readonly record: LongRuns['record']
  readonly meet: LongRuns['meet']
  readonly wait: LongRuns['wait']
  readonly answered: LongRuns['answered']
  readonly view: LongRuns['view']
  readonly page: LongRuns['page']
  readonly said: LongRuns['said']
  constructor(ctx: Context, face: LongRuns) {
    super(ctx)
    this.open = face.open
    this.record = face.record
    this.meet = face.meet
    this.wait = face.wait
    this.answered = face.answered
    this.view = face.view
    this.page = face.page
    this.said = face.said
  }
}

class LocalTelling extends LongRunTellingService {
  readonly told: LongRunTelling['told']
  readonly ending: LongRunTelling['ending']
  readonly lines: LongRunTelling['lines']
  constructor(ctx: Context, face: LongRunTelling) {
    super(ctx)
    this.told = face.told
    this.ending = face.ending
    this.lines = face.lines
  }
}

class LocalReconciling extends LongRunReconcilingService {
  readonly reconcile: LongRunReconciling['reconcile']
  constructor(ctx: Context, face: LongRunReconciling) {
    super(ctx)
    this.reconcile = face.reconcile
  }
}

export function createLongRunLocalPlugin() {
  return {
    name: 'long-run-local',
    inject: [storageKey],
    async apply(ctx: Context, { mounted, ...config }: LongRunLocalConfiguration) {
      const sql = { ...config.sql, storage: ctx.storage }
      const application = await createLongRunLocalApplication({ ...config, sql })
      ctx.effect(() => () => application.close(), 'long-run-local-drain')
      mounted?.(application)
      const bound = [
        ctx.plugin(LocalLongRuns, application.longRuns),
        ctx.plugin(LocalTelling, application.telling),
        ctx.plugin(LocalReconciling, application.reconciling),
      ]
      await Promise.all(bound.map(fiber => fiber.await()))
    },
  }
}
