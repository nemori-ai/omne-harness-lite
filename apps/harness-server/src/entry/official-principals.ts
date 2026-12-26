import { Service, type Context } from '@deepseek-ai/cordis'
import type { SystemPrincipal } from '@omne-harness/identity'
import { officialGrants } from '../official-declared.ts'
import type { EntryObjectModule } from '../types.ts'
import { issueEntrySystemPrincipal } from './agent-host-principal.ts'

export const officialPrincipalsKey = 'officialPrincipals'

/** The system principals the listed official Plugins act as. What each may do is what the deployment granted its component. */
export class OfficialPrincipalsService extends Service {
  private readonly issued: ReadonlyMap<string, SystemPrincipal>
  constructor(ctx: Context, issued: ReadonlyMap<string, SystemPrincipal>) {
    super(ctx, officialPrincipalsKey)
    this.issued = issued
  }
  of(component: string): SystemPrincipal {
    const principal = this.issued.get(component)
    if (principal === undefined) throw new Error(`no official plugin acts as ${component}`)
    return principal
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    officialPrincipals: OfficialPrincipalsService
  }
}

export const officialPrincipals: EntryObjectModule = {
  name: officialPrincipalsKey,
  implementation: 'real',
  install(scope, env) {
    const issued = Object.keys(officialGrants()).map(
      component => [component, issueEntrySystemPrincipal(env, component)] as const,
    )
    new OfficialPrincipalsService(scope, new Map(issued))
  },
}
