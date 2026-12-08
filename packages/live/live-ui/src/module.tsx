import { liveProtocol, type LiveProtocol } from '@omne-harness/live-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needProtocol, type PointSink } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import {
  CALL_GRACE_MS,
  CallDevice,
  type CallBrowser,
  type DeviceClock,
} from './model/connection.ts'
import { liveParts } from './parts.ts'
import { browserCall, systemClock } from './view/browser.ts'
import { CallControl, type RunControl } from './view/call-control.tsx'

/** The session module's own action that stops the round: the call waits for it, or the person stops it to talk. */
const STOP_ROUND = 'session.stop'

/** What the assembly hands in: where the call stands in a conversation, how long the grace is, and the browser. */
export type LiveUiOptions = Readonly<{
  sessionDock?: PointSink<{ readonly session: string; readonly waiting?: number }>
  graceMs?: number
  browser?: CallBrowser
  clock?: DeviceClock
}>

/** Whether a round runs in the open session, and stopping it, as the session module's action says: read through the shell. */
function roundOf(shell: ShellService): RunControl {
  const action = () => shell.items('actions').find(item => item.id === STOP_ROUND)
  return {
    running: () => action()?.available() === true,
    stop: () => void action()?.run(),
  }
}

/** The call control in every conversation while `live/v1` is served; going away, every device hangs up. */
export function createLiveUiModule(options: LiveUiOptions = {}) {
  const graceMs = options.graceMs ?? CALL_GRACE_MS
  const browser = options.browser ?? browserCall
  const clock = options.clock ?? systemClock
  return defineUiModule({
    name: 'live-ui',
    needs: { live: needProtocol<ClientOf<LiveProtocol>>(liveProtocol) },
    apply(shell, { live: client }) {
      for (const part of liveParts) part.declare(shell)
      const devices = new Map<string, CallDevice>()
      const deviceOf = (scope: string, session: string): CallDevice | undefined => {
        const key = JSON.stringify([scope, session])
        const known = devices.get(key)
        if (known !== undefined) return known
        const tenant = readTenantText(scope)
        if (tenant === undefined) return undefined
        const made = new CallDevice({
          client,
          browser,
          clock,
          tenant,
          session,
          graceMs,
          request: () => crypto.randomUUID(),
        })
        devices.set(key, made)
        return made
      }
      const run = roundOf(shell)
      options.sessionDock?.contribute(shell, {
        id: 'live-call',
        order: 20,
        render: ({ scope, subject }) => {
          const device = scope === undefined ? undefined : deviceOf(scope, subject.session)
          return device === undefined ? null : (
            <CallControl
              device={device}
              graceMs={graceMs}
              now={clock.now}
              run={run}
              waiting={subject.waiting ?? 0}
            />
          )
        },
      })
      return () => {
        for (const device of devices.values()) device.dispose()
        devices.clear()
      }
    },
  })
}
