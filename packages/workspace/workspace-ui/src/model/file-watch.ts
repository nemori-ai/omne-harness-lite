import { defaultBackoff } from '@omne-harness/client-assembly'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceFileChangeBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { STALE, staleSince } from './words.ts'

export type FileWatchClient = Pick<ClientOf<WorkspaceProtocol>, 'observe'>
export type WatchedInstance = Readonly<{ tenant: TenantId; workspace: string; instance: string }>

export type FileWatchListener = Readonly<{
  /** Files may have changed: read again. What is known of the change comes with it, or null. */
  heard(change: WorkspaceFileChangeBody | null): void
  /** Why what is shown may be old, while nothing can be heard; null once it can. */
  behind(why: string | null): void
}>

export type FileWatchPorts = Readonly<{
  after(delayMs: number, run: () => void): () => void
  /** Calls back when the person comes back to the window. */
  foreground(back: () => void): () => void
}>

/** Coming back to a window tells itself twice: it is seen, and it has the focus. */
const SAME_RETURN_MS = 50

const browserPorts: FileWatchPorts = {
  after(delayMs, run) {
    const timer = setTimeout(run, delayMs)
    return () => clearTimeout(timer)
  },
  foreground(back) {
    const seen = () => {
      if (document.visibilityState === 'visible') back()
    }
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('focus', seen)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      window.removeEventListener('focus', seen)
    }
  },
}

type End = Readonly<{ kind: string; reason?: string; outcome?: string }>

function lastingRefusal({ kind, reason, outcome = '' }: End): string | null {
  if (kind === 'refused') return outcome === 'basis-unavailable' ? null : outcome
  return kind === 'ended' && reason === 'denied' ? reason : null
}

/** Says that the files of one instance may have changed: at each opening of the observation, at each frame, and
 *  when the person comes back. A broken observation is opened again; a refused one when the person comes back. */
export function watchFiles(
  client: FileWatchClient,
  at: WatchedInstance,
  listener: FileWatchListener,
  ports: FileWatchPorts = browserPorts,
): () => void {
  const stop = new AbortController()
  let open = false
  let behind: string | null = null
  let cancelReopen: (() => void) | undefined
  let cancelReturn: (() => void) | undefined

  const say = (next: string | null): void => {
    if (behind === next) return
    behind = next
    listener.behind(next)
  }

  async function frames(onFrame: () => void): Promise<End> {
    try {
      const heard = client.observe['observe-files'](at, { signal: stop.signal })
      for (;;) {
        const next = await heard.next()
        if (next.done === true) return next.value
        if (stop.signal.aborted) return { kind: 'aborted' }
        onFrame()
        say(null)
        listener.heard(next.value.change ?? null)
      }
    } catch {
      return { kind: 'uncertain' }
    }
  }

  async function observe(attempt: number): Promise<void> {
    open = true
    let next = attempt + 1
    const end = await frames(() => (next = 0))
    open = false
    if (stop.signal.aborted) return
    const refusal = lastingRefusal(end)
    say(refusal === null ? STALE : staleSince(refusal))
    if (refusal !== null) return listener.heard(null)
    cancelReopen = ports.after(defaultBackoff.delayMs(next), () => void observe(next))
  }

  const leaveForeground = ports.foreground(() => {
    cancelReturn?.()
    cancelReturn = ports.after(SAME_RETURN_MS, () => {
      listener.heard(null)
      if (open) return
      cancelReopen?.()
      void observe(0)
    })
  })
  void observe(0)

  return () => {
    stop.abort()
    leaveForeground()
    cancelReopen?.()
    cancelReturn?.()
  }
}
