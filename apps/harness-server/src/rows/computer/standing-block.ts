import type { Context } from '@deepseek-ai/cordis'
import type { Answer, DesktopStanding } from '@omne-harness/computer-contract'
import { sessionContextBlocksKey } from '@omne-harness/session-cordis-contract/cordis'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import type { DesktopHolder } from '@omne-harness/computer-host-local'

/** The model of a session is kept told of it under this key, and the name is in the log. */
export const DESKTOP_BLOCK = 'computer.windows'

/** Of a window only what is ours or the system's to say: its title is what an application chose to write there. */
function told({ stopped, windows }: DesktopStanding) {
  if (windows.length === 0) return null
  return {
    ...(stopped ? { stopped_by_the_person: 'everything' } : {}),
    windows: windows.map(({ window, app, holder, locked }) => ({
      window,
      app,
      with: holder === 'agent' ? 'you' : 'the person',
      ...(locked === null
        ? {}
        : { locked_by_the_person: locked === 'app' ? 'the application' : 'the window' }),
    })),
  }
}

export const standingBlock = (holder: DesktopHolder): SessionContextBlock => ({
  async read({ tenant }, { contextScopes }) {
    const binding = contextScopes?.at(-1)
    if (binding === undefined || binding.ended !== null) return null
    const reply = await holder.ask(tenant, { op: 'standing', scope: binding.scope })
    if (reply.kind !== 'answered') return undefined
    const answer = reply.answer as Answer<DesktopStanding>
    if (answer.kind === 'given') return told(answer.value)
    // The desktop of this machine is for another tenant: nothing here is of this one.
    return answer.refusal.why === 'away' ? null : undefined
  },
})

export function tellStanding(ctx: Context, holder: DesktopHolder): void {
  ctx.inject([sessionContextBlocksKey], child => {
    child[sessionContextBlocksKey].register(DESKTOP_BLOCK, standingBlock(holder))
  })
}
