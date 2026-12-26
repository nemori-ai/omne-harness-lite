import { computerProtocol, KEEP_OUT_SETTING } from '@omne-harness/computer-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { readTenantText } from '@omne-harness/public-contract'
import {
  needPoint,
  needProtocol,
  type PointSink,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { Looks, type Heard } from '@omne-harness/ui-kit'
import { windowsHeard, type ComputerClient } from './model/client.ts'
import { computerParts } from './parts.ts'
import { KeepOutControl, type KeepOutSubject } from './view/keep-out-control.tsx'
import { SessionDesktop } from './view/session-desktop.tsx'
import { WindowCard } from './view/window-card.tsx'

export const COMPUTER_WINDOW_KIND = 'computer-window'
export const COMPUTER_IN_SESSION = 'computer'
export const COMPUTER_ORDER = 22

/** Opens a session with its side area at one tab of it. */
export type SideOpener = Readonly<{ open: (session: string, side: string) => void }>

export type ComputerUiOptions = Readonly<{
  /** Where a setting is drawn by the kind of its value. */
  settingControl: RenderPointSink<KeepOutSubject & Readonly<{ schema: JsonValue }>>
  /** Where a card draws the typed value of its detail, by its kind. */
  releaseDetail?: RenderPointSink<string>
  sessionSide?: PointSink<{ readonly session: string }>
  sideOpener?: ServiceKey<SideOpener>
}>

const isKeepOut = (schema: JsonValue): boolean =>
  schema.kind === 'object' &&
  schema.entries.some(
    ({ key, value }) =>
      key === 'title' && value.kind === 'string' && value.value === KEEP_OUT_SETTING.title,
  )

function windowOf(subject: string): string | undefined {
  try {
    const { window } = JSON.parse(subject) as { window?: unknown }
    return typeof window === 'string' && window !== '' ? window : undefined
  } catch {
    return undefined
  }
}

/** The windows a session is at beside it, the one a hand-off card is about, and the list of applications an agent keeps out of. */
export function createComputerUiModule(options: ComputerUiOptions) {
  const { settingControl, releaseDetail, sessionSide, sideOpener } = options
  return defineUiModule({
    name: 'computer-ui',
    needs: {
      computer: needProtocol<ComputerClient>(computerProtocol),
      side: needPoint(sideOpener, { optional: true }),
    },
    apply(shell, { computer: client, side }) {
      for (const part of computerParts) part.declare(shell)
      const looks = new Looks()
      const all = new Map<string, Heard>()
      const reachOf = (scope: string | undefined) => {
        const tenant = scope === undefined ? undefined : readTenantText(scope)
        if (scope === undefined || tenant === undefined) return undefined
        const heard = all.get(scope) ?? windowsHeard(client, tenant)
        all.set(scope, heard)
        return { client, tenant, heard }
      }
      releaseDetail?.put(shell, COMPUTER_WINDOW_KIND, ({ scope, subject, generic }) => {
        const [reach, window] = [reachOf(scope), windowOf(subject)]
        if (reach === undefined || window === undefined) return generic()
        return (
          <WindowCard
            {...reach}
            window={window}
            onSee={({ session }) => {
              looks.pick(session, window)
              side.get()?.open(session, COMPUTER_IN_SESSION)
            }}
          />
        )
      })
      sessionSide?.contribute(shell, {
        id: COMPUTER_IN_SESSION,
        order: COMPUTER_ORDER,
        label: '电脑',
        fills: true,
        render: ({ scope, subject }) => {
          const reach = reachOf(scope)
          return reach === undefined ? null : (
            <SessionDesktop {...reach} session={subject.session} looks={looks} />
          )
        },
      })
      settingControl.put(shell, 'array', ({ scope, subject, generic }) => {
        const tenant = scope === undefined ? undefined : readTenantText(scope)
        if (tenant === undefined || !isKeepOut(subject.schema)) return generic()
        return (
          <KeepOutControl
            client={client}
            tenant={tenant}
            subject={subject}
            openDenied={() => shell.navigate('assets', 'tool:Computer')}
          />
        )
      })
      return () => all.clear()
    },
  })
}
