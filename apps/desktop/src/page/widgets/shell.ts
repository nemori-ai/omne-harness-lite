import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  KEYMAP_POINT,
  type AttachedLayout,
  type ScopeSource,
  type ShellLogin,
} from '@omne-harness/shell-contract'
import { ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import { isDeskPoint } from '../../shared/desk-points.ts'
import { trayTitlePoint, widgetPoint } from './points.ts'

export const WIDGET_FORM = 'desk-widgets'

/** The tenant of this page: set once the account is read after login, cleared on logout. */
export function scopeStore(): ScopeSource {
  let now: string | undefined
  const listeners = new Set<(scope: string | undefined) => void>()
  return {
    get: () => now,
    set(scope) {
      if (scope === now) return
      now = scope
      for (const listener of Array.from(listeners)) listener(scope)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export type WidgetShellState = Readonly<{ login: ShellLogin; scope: ScopeSource }>

/** The shell of the widget host page: it carries the desk points and the keymap, which can change its global key. */
export class WidgetShell extends ShellService {
  readonly login: ShellLogin
  readonly scope: ScopeSource

  constructor(ctx: Context, state: WidgetShellState) {
    super(ctx)
    this.login = state.login
    this.scope = state.scope
    widgetPoint.declare(this)
    trayTitlePoint.declare(this)
    ctx.effect(() => state.scope.subscribe(() => this.rescope()), 'widget-shell.scope')
  }

  override carries(point: string): boolean {
    return isDeskPoint(point) || point === KEYMAP_POINT
  }

  override form(): string {
    return WIDGET_FORM
  }

  navigate(): void {}

  attached(): ReactNode {
    return null
  }

  arranged(_anchor: string, _subject: string, layout: AttachedLayout): ReactNode {
    return layout([])
  }
}

export function widgetShellPlugin(state: WidgetShellState): Plugin.Object {
  return {
    name: 'widget-shell',
    apply(ctx: Context) {
      ctx.plugin(WidgetShell, state)
    },
  }
}
