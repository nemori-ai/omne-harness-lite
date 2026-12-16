import { Service, type Context } from '@deepseek-ai/cordis'
import type { PluginReports, ReportedClient } from '@omne-harness/plugin-access'
import { reportsOnHolder, type HeldReports } from './held-reports.ts'

/**
 * What the connected clients of each tenant last told of themselves, for the rows that show it to an agent.
 * @owner apps/harness-server/src/rows/plugin-access
 */
export abstract class PluginReportsService extends Service {
  static readonly provide = 'pluginReports'
  constructor(ctx: Context) {
    super(ctx, PluginReportsService.provide)
  }
  abstract readonly reportsOf: (tenant: string) => readonly ReportedClient[]
  /** What the clients of a tenant told the process that holds the tenant, wherever this one is. */
  abstract readonly heldReportsOf: (tenant: string) => Promise<HeldReports>
  /** Told with the tenant whenever a client of it reported or left; what it returns ends the telling. */
  abstract readonly watch: (listener: (tenant: string) => void) => () => void
}
export const pluginReportsKey = PluginReportsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    pluginReports: PluginReportsService
  }
}

type Telling = Readonly<{ reports: PluginReports; watch: PluginReportsService['watch'] }>

/** The reports with every change of what a tenant's clients told handed to the watchers. */
export function tellingReports(reports: PluginReports): Telling {
  const listeners = new Set<(tenant: string) => void>()
  const tell = (tenant: string): void => listeners.forEach(listener => listener(tenant))
  return {
    reports: {
      ...reports,
      record(tenant, client, report) {
        const answer = reports.record(tenant, client, report)
        if (answer === 'kept') tell(tenant)
        return answer
      },
      present(tenant, client) {
        const leave = reports.present(tenant, client)
        return () => {
          const before = reports.reportsOf(tenant).length
          leave()
          if (reports.reportsOf(tenant).length !== before) tell(tenant)
        }
      },
    },
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

class PluginReportsImpl extends PluginReportsService {
  readonly reportsOf: PluginReportsService['reportsOf']
  readonly heldReportsOf: PluginReportsService['heldReportsOf']
  readonly watch: PluginReportsService['watch']
  constructor(ctx: Context, { reports, watch }: Telling) {
    super(ctx)
    this.reportsOf = tenant => reports.reportsOf(tenant)
    this.heldReportsOf = reportsOnHolder(ctx, this.reportsOf)
    this.watch = watch
  }
}

export function providePluginReports(ctx: Context, telling: Telling) {
  return new PluginReportsImpl(ctx, telling)
}
