import type { Answer, DesktopScreen, ScreenPicture } from '@omne-harness/computer-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { ScreenRefused, type ScreenBackend } from '@omne-harness/screen'
import type { DesktopCall, DesktopHolder } from './host-device.ts'

/** The screens as whoever holds the desktop pictures them for this tenant: without the windows it must not see. */
export function desktopScreen(holder: DesktopHolder, tenant: TenantId): ScreenBackend {
  const ask = async <T>(call: DesktopCall): Promise<Answer<T>> => {
    const reply = await holder.ask(tenant, call)
    if (reply.kind !== 'answered') throw new ScreenRefused(`the desktop is ${reply.kind}`)
    return reply.answer as Answer<T>
  }
  const valueOf = <T>(answer: Answer<T>): T => {
    if (answer.kind === 'given') return answer.value
    throw new ScreenRefused(answer.refusal.why)
  }
  const screens = () => ask<readonly DesktopScreen[]>({ op: 'screens' })
  return {
    name: 'desktop-helper',
    verification: 'device',
    async permission() {
      const answer = await screens()
      if (answer.kind === 'given') return 'satisfied'
      return answer.refusal.why === 'needs-permission' ? 'unsatisfied' : 'unknown'
    },
    list: async () => valueOf(await screens()),
    async capture({ screen, region }) {
      const call = { op: 'screen-picture', input: { screen, part: region } } as const
      const answer = await ask<ScreenPicture>(call)
      return answer.kind === 'refused' && answer.refusal.why === 'closed'
        ? 'not-found'
        : valueOf(answer)
    },
  }
}
