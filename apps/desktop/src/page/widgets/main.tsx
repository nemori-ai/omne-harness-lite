import { StrictMode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { keymapOf } from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { domainProtocols } from '../../shared/protocols.ts'
import { connectPageBridge, httpChannel } from '../bridge.ts'
import { watchConnectivity } from '../connectivity.ts'
import { startClientTree } from '../tree.ts'
import { pluginOf, widgetModules } from './assembly.tsx'
import { deskClient, tokenOf, type DeskClient } from './desk.ts'
import { Frames } from './frames.tsx'
import { followAppLook } from './look.ts'
import { trayTitleNow, widgetsNow } from './model.ts'
import { MAX_TRAY_TITLE, SUMMON } from './points.ts'
import { scopeStore, widgetShellPlugin, WidgetShell } from './shell.ts'
import './widgets.css'

/** Tells the main process the tray title and the menu rows each time either may have changed; `tell` tells it now. */
function followTray(
  shell: ShellService,
  desk: DeskClient,
  closed: () => ReadonlySet<string>,
): Readonly<{ tell(): void; stop(): void }> {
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
  return {
    tell,
    stop() {
      for (const stop of stops) stop()
      stopWatch?.()
    },
  }
}

const MAC = /Mac/u.test(navigator.platform)

/** Tells the main process the keys of the system layer each time the actions or their keys change. */
function followKeys(shell: ShellService, desk: DeskClient): () => void {
  let told: string | undefined
  const tell = (): void => {
    const bindings = keymapOf(shell.items('actions'), shell.keyChanges(), MAC)
      .filter(row => row.layer === 'system')
      .map(({ action, chord }) => ({ action, chord }))
    const text = JSON.stringify(bindings)
    if (text === told) return
    told = text
    void desk.keys(bindings)
  }
  const stops = [shell.subscribe('actions', tell), shell.watchChanges(tell)]
  tell()
  return () => {
    for (const stop of stops) stop()
  }
}

/** Runs an action the main process says was pressed, when it is there and may run now. */
function pressed(shell: ShellService, id: string): void {
  const action = shell.items('actions').find(each => each.id === id)
  if (action !== undefined && action.available() === true) void action.run()
}

function Host({ shell, desk }: Readonly<{ shell: ShellService; desk: DeskClient }>) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const close = useRef<(key: string) => void>(() => undefined)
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
      tray.tell()
    }
    const tray = followTray(shell, desk, () => now)
    close.current = key => set(new Set([...now, key]))
    let stopKeys: (() => void) | undefined
    const stopLease = desk.lease(tenant, line => {
      if (line.kind === 'started') {
        set(new Set(line.closed))
        stopKeys ??= followKeys(shell, desk)
      }
      if (line.kind === 'pressed') pressed(shell, line.action)
      if (line.kind === 'closed') set(new Set([...now, line.key]))
      if (line.kind === 'toggle') {
        const next = new Set(now)
        if (!next.delete(line.key)) {
          next.add(line.key)
          void desk.close(line.key, 'person')
        }
        set(next)
      }
    })
    return () => {
      close.current = () => undefined
      tray.stop()
      stopKeys?.()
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
        close.current(key)
        void desk.close(key, 'person')
      }}
    />
  )
}

async function main(): Promise<void> {
  const element = document.getElementById('root')
  if (element === null) return
  followAppLook(window, document.documentElement)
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
  await tree.install(
    defineUiModule({
      name: 'desk-summon',
      needs: {},
      apply(host) {
        host.contribute('actions', { ...SUMMON, run: () => void desk.summon() }, { lock: true })
      },
    }),
  )
  for (const module of widgetModules(() => window.localStorage)) await tree.install(module)
  createRoot(element).render(
    <StrictMode>
      <Host shell={shell} desk={desk} />
    </StrictMode>,
  )
}

void main()
