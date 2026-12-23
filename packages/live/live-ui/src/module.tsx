import { liveProtocol, type LiveProtocol } from '@omne-harness/live-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needProtocol, PORTS_POINT } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { liveCallFaceKey, type LiveCallFace, type LivePlace } from './face.ts'
import {
  CALL_GRACE_MS,
  CallDevice,
  type CallBrowser,
  type DeviceClock,
} from './model/connection.ts'
import { CALL_METHODS, callPort, SPEECH_EVERY_MS } from './model/call-port.ts'
import { SourceBoard } from './model/sources.ts'
import { liveParts } from './parts.ts'
import { browserCall, systemClock } from './view/browser.ts'
import { callCells, type RunControl } from './view/call-cells.tsx'

/** The session module's own action that stops the round: the call waits for it, or the person stops it to talk. */
const STOP_ROUND = 'session.stop'

/** What the assembly hands in: how long the grace is, the browser and the clock. */
export type LiveUiOptions = Readonly<{
  graceMs?: number
  browser?: CallBrowser
  clock?: DeviceClock
  /** How often the port `call` reads the levels, at most 50 ms; and the timer it reads on, this page's own by default. */
  speechEveryMs?: number
  every?: (ms: number, tick: () => void) => () => void
}>

/** Whether a round runs in the open session, and stopping it, as the session module's action says: read through the shell. */
function roundOf(shell: ShellService): RunControl {
  const action = () => shell.items('actions').find(item => item.id === STOP_ROUND)
  return {
    running: () => action()?.available() === true,
    stop: () => void action()?.run(),
  }
}

/** One device and one board of sources per session and tenant, made the first time a cell asks. */
function heldPer<T>(make: (place: LivePlace) => T | undefined) {
  const held = new Map<string, T>()
  return {
    of(place: LivePlace): T | undefined {
      const key = JSON.stringify([place.tenant, place.session])
      if (held.has(key)) return held.get(key)
      const made = make(place)
      if (made !== undefined) held.set(key, made)
      return made
    },
    all: () => [...held.values()],
  }
}

/** The call's cells for every conversation while `live/v1` is served; going away, every device hangs up. */
export function createLiveUiModule(options: LiveUiOptions = {}) {
  const graceMs = options.graceMs ?? CALL_GRACE_MS
  const browser = options.browser ?? browserCall
  const clock = options.clock ?? systemClock
  const every =
    options.every ??
    ((ms: number, tick: () => void) => {
      const timer = setInterval(tick, ms)
      return () => clearInterval(timer)
    })
  return defineUiModule({
    name: 'live-ui',
    needs: { live: needProtocol<ClientOf<LiveProtocol>>(liveProtocol) },
    apply(shell, { live: client }, provide) {
      for (const part of liveParts) part.declare(shell)
      const round = roundOf(shell)
      const devices = heldPer(({ tenant: text, session }) => {
        const tenant = readTenantText(text)
        if (tenant === undefined) return undefined
        const request = () => crypto.randomUUID()
        return new CallDevice({
          client,
          browser,
          clock,
          tenant,
          session,
          graceMs,
          request,
          busy: round.running,
        })
      })
      const boards = heldPer(({ tenant: text, session }) => {
        const tenant = readTenantText(text)
        return tenant === undefined ? undefined : new SourceBoard(client, tenant, session)
      })
      const cells = callCells({
        device: devices.of,
        board: place => boards.of(place) ?? null,
        run: round,
        graceMs,
        now: clock.now,
      })
      const face: LiveCallFace = {
        subscribe: (place, listener) => devices.of(place)?.subscribe(listener) ?? (() => {}),
        standing: place => {
          const view = devices.of(place)?.read()
          if (view === undefined) return 'none'
          if (view.state.phase === 'in-call') return 'call'
          if (view.state.phase !== 'idle') return 'pending'
          return view.notice === null ? 'none' : 'notice'
        },
        ...cells,
      }
      provide(liveCallFaceKey, face)
      const lent = callPort({
        watched: () => {
          const call = devices.all().find(device => device.read().state.phase === 'in-call')
          if (call === undefined) return undefined
          return {
            session: call.session(),
            inCallSince: () => {
              const { state } = call.read()
              return state.phase === 'in-call' ? state.since : null
            },
            levels: () => call.levels(),
          }
        },
        now: clock.now,
        everyMs: options.speechEveryMs ?? SPEECH_EVERY_MS,
        every,
      })
      const dropPort = shell.putItem(
        { point: PORTS_POINT, key: 'call' },
        {
          make: lent.hand,
          methods: CALL_METHODS,
          example: '{"port": "call", "method": "read", "input": {}}',
        },
      )
      return () => {
        dropPort()
        lent.shut()
        for (const device of devices.all()) device.dispose()
      }
    },
  })
}
