import { Service, type Context } from '@deepseek-ai/cordis'
import type { Failure, Kept, Member } from '@omne-harness/plugin-protocol'

/**
 * How the server stands with the plugins of each tenant, for the rows that show it to an agent.
 * @owner apps/harness-server/src/rows/plugin-server
 */
export abstract class PluginServerService extends Service {
  static readonly provide = 'pluginServer'
  constructor(ctx: Context) {
    super(ctx, PluginServerService.provide)
  }
  /** By the name of each plugin; undefined for a tenant the server has not taken up. */
  abstract readonly states: (tenant: string) => ReadonlyMap<string, Kept> | undefined
  /** How every worker stands with the plugins of a tenant, put together; undefined when a worker cannot be asked now. */
  abstract readonly standing: (tenant: string) => Promise<ReadonlyMap<string, Kept> | undefined>
  /** The members of the version of a tenant's plugin that a fiber put, as its manifest wrote them; undefined for a fiber of no plugin. */
  abstract readonly members: (tenant: string, fiber: string) => readonly Member[] | undefined
  /** Whether what a tenant is to load now has a member at that place, loaded or not; undefined while that is not known. */
  abstract readonly wants: (tenant: string, point: string, key: string) => boolean | undefined
  /** What the code of one plugin of one tenant left lately, newest first. */
  abstract readonly failures: (tenant: string, name: string) => readonly Failure[]
}
export const pluginServerKey = PluginServerService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    pluginServer: PluginServerService
  }
}

class PluginServerImpl extends PluginServerService {
  readonly states: PluginServerService['states']
  readonly standing: PluginServerService['standing']
  readonly members: PluginServerService['members']
  readonly wants: PluginServerService['wants']
  readonly failures: PluginServerService['failures']
  constructor(
    ctx: Context,
    states: PluginServerService['states'],
    standing: PluginServerService['standing'],
    members: PluginServerService['members'],
    wants: PluginServerService['wants'],
    failures: PluginServerService['failures'],
  ) {
    super(ctx)
    this.states = states
    this.standing = standing
    this.members = members
    this.wants = wants
    this.failures = failures
  }
}

export function providePluginServer(
  ctx: Context,
  states: PluginServerService['states'],
  standing: PluginServerService['standing'],
  members: PluginServerService['members'],
  wants: PluginServerService['wants'],
  failures: PluginServerService['failures'],
) {
  return new PluginServerImpl(ctx, states, standing, members, wants, failures)
}
