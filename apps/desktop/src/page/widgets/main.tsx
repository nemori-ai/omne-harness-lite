import { StrictMode, useEffect, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { domainProtocols } from '../../shared/protocols.ts'
import { connectPageBridge, httpChannel } from '../bridge.ts'
import { watchConnectivity } from '../connectivity.ts'
import { startClientTree } from '../tree.ts'
import { pluginOf, widgetModules } from './assembly.tsx'
import { deskClient, tokenOf, type DeskClient } from './desk.ts'
import { Frames } from './frames.tsx'
import { trayTitleNow, widgetsNow } from './model.ts'
import { MAX_TRAY_TITLE } from './points.ts'
import { scopeStore, widgetShellPlugin, WidgetShell } from './shell.ts'
import './widgets.css'

/** Tells the main process the tray title and the menu rows each time either may have changed. */
function followTray(
  shell: ShellService,
  desk: DeskClient,
  closed: () => ReadonlySet<string>,
): () => void {
  let title = ''
  let stopWatch: (() => void) | undefined
  let watched: unknown
  const tell = (): void => {
    const rows = widgetsNow(shell.registry(), shell.scope.get(), pluginOf).map(widget => ({
      key: widget.key,
      title: widget.title,
      open: !closed().has(widget.key),
    }))
    void desk.tray(title, rows)
  }
  const follow = (): void => {
    const item = trayTitleNow(shell.registry(), shell.scope.get())
    if (item !== watched) {
      stopWatch?.()
      stopWatch = undefined
      watched = item
      title = ''
      try {
        stopWatch = item?.watch(text => {
          title = typeof text === 'string' ? text.slice(0, MAX_TRAY_TITLE) : ''
          tell()
        })
      } catch {
        title = ''
      }
    }
    tell()
  }
  const stops = [shell.watchChanges(follow), shell.scope.subscribe(follow)]
  follow()
  return () => {
    for (const stop of stops) stop()
    stopWatch?.()
  }
}

function Host({ shell, desk }: Readonly<{ shell: ShellService; desk: DeskClient }>) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const tenant = useSyncExternalStore(
    listener => shell.scope.subscribe(listener),
    () => shell.scope.get(),
  )
  useEffect(() => {
    if (tenant === undefined) return undefined
    let now: ReadonlySet<string> = new Set()
    const set = (next: ReadonlySet<string>) => {
      now = next
      setClosed(next)
    }
    const stopTray = followTray(shell, desk, () => now)
    const stopLease = desk.lease(tenant, line => {
      if (line.kind === 'started') set(new Set(line.closed))
      if (line.kind === 'closed') set(new Set([...now, line.key]))
      if (line.kind === 'toggle') {
        const next = new Set(now)
        if (!next.delete(line.key)) next.add(line.key)
        set(next)
      }
    })
    return () => {
      stopTray()
      stopLease()
    }
  }, [shell, desk, tenant])
  return (
    <Frames
      shell={shell}
      desk={desk}
      closed={closed}
      pluginOf={pluginOf}
      opener={key => window.open('about:blank', key)}
      onClose={key => {
        setClosed(prev => new Set([...prev, key]))
        void desk.close(key, 'person')
      }}
    />
  )
}

async function main(): Promise<void> {
  const element = document.getElementById('root')
  if (element === null) return
  const desk = deskClient(tokenOf(window.location.hash))
  const bridge = await connectPageBridge(httpChannel(window.location.origin))
  const watched = watchConnectivity(bridge.transport)
  const scope = scopeStore()
  const login = {
    state: bridge.loginState.state,
    subscribe: bridge.loginState.subscribe,
    login: bridge.login,
    logout: bridge.logout,
  }
  const tree = await startClientTree({
    transport: watched.transport,
    login: bridge.loginState,
    protocols: domainProtocols,
  })
  await tree.install(widgetShellPlugin({ login, scope }))
  const shell = await new Promise<WidgetShell>(resolve => {
    const stop = tree.watch('shell', value => {
      if (!(value instanceof WidgetShell)) return
      resolve(value)
      queueMicrotask(stop)
    })
  })
  for (const module of widgetModules(() => window.localStorage)) await tree.install(module)
  createRoot(element).render(
    <StrictMode>
      <Host shell={shell} desk={desk} />
    </StrictMode>,
  )
}

void main()
