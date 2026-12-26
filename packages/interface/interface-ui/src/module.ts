import { defaultBackoff, type Backoff } from '@omne-harness/client-assembly'
import {
  interfaceProtocol,
  type InspectionAsked,
  type InterfaceProtocol,
} from '@omne-harness/interface-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { needProtocol } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { answerNow, answerRequests, type DrawPage, type SeeNow } from './answer.ts'

export type InterfaceClient = ClientOf<InterfaceProtocol>
/** How the host application draws a page for the tenant whose request it is. */
export type DrawTenantPage = (
  asked: InspectionAsked,
  signal: AbortSignal,
  tenant: string,
) => ReturnType<DrawPage>
export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>

export type InterfaceUiOptions = Readonly<{
  /** How the host application draws a page; without one every request is answered unsupported. */
  draw?: DrawTenantPage
  see?: SeeNow
  /** The name this client goes by on the server; one of its own making when none is given. */
  clientId?: () => string
  backoff?: Backoff
  sleep?: Sleep
}>

const pause: Sleep = (ms, signal) =>
  new Promise(resolve => {
    const end = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve(undefined)
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end, { once: true })
  })

const deniedEnd = (end: unknown): boolean => {
  const { kind, reason, outcome } = (end ?? {}) as Record<string, unknown>
  return (kind === 'ended' && reason === 'denied') || (kind === 'refused' && outcome === 'denied')
}

async function keepOpen<F>(
  open: () => AsyncGenerator<F, unknown>,
  answer: (frames: AsyncIterator<F, unknown>) => Promise<void>,
  options: InterfaceUiOptions,
  signal: AbortSignal,
): Promise<void> {
  const { backoff = defaultBackoff, sleep = pause } = options
  for (let attempt = 0; !signal.aborted; attempt += 1) {
    const frames = open()
    let end: unknown
    const observed: AsyncIterator<F, unknown> = {
      next: async () => {
        const next = await frames.next()
        if (next.done === true) end = next.value
        return next
      },
    }
    try {
      await answer(observed)
    } catch {}
    if (signal.aborted || deniedEnd(end)) return
    await sleep(backoff.delayMs(attempt), signal)
  }
}

function serveTenant(
  client: InterfaceClient,
  text: string,
  id: string,
  options: InterfaceUiOptions,
  signal: AbortSignal,
): void {
  const tenant = readTenantText(text)
  if (tenant === undefined) return
  const { draw, see } = options
  const drawn: DrawPage | undefined = draw && ((asked, signal) => draw(asked, signal, text))
  const opened = { tenant, client: id }
  void keepOpen(
    () => client.observe['observe-requests'](opened, { signal }),
    frames =>
      answerRequests(
        frames,
        drawn,
        (request, result) => client.deliver({ ...opened, request, result }),
        signal,
      ),
    options,
    signal,
  )
  void keepOpen(
    () => client.observe['observe-now'](opened, { signal }),
    frames =>
      answerNow(
        frames,
        see,
        (request, result, met) => client['deliver-seen']({ ...opened, request, result, met }),
        signal,
      ),
    options,
    signal,
  )
}

/** Takes the requests of the tenant signed in while `interface/v1` is served, and answers each by asking the host to draw. */
export function createInterfaceUiModule(options: InterfaceUiOptions = {}) {
  return defineUiModule({
    name: 'interface-ui',
    needs: { inspections: needProtocol<InterfaceClient>(interfaceProtocol) },
    apply(shell, { inspections: client }) {
      const id = (options.clientId ?? (() => crypto.randomUUID()))()
      let serving: Readonly<{ tenant: string; stop: AbortController }> | undefined
      const follow = (): void => {
        const tenant = shell.login.state() === 'signed-in' ? shell.scope.get() : undefined
        if (tenant === serving?.tenant) return
        serving?.stop.abort()
        serving = undefined
        if (tenant === undefined) return
        const stop = new AbortController()
        serving = { tenant, stop }
        serveTenant(client, tenant, id, options, stop.signal)
      }
      const unsubscribe = [shell.scope.subscribe(follow), shell.login.subscribe(follow)]
      follow()
      return () => {
        for (const each of unsubscribe) each()
        serving?.stop.abort()
      }
    },
  })
}
