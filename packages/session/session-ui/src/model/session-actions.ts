import { PART_ATTRIBUTE, type ActionItem, type ActionKey } from '@omne-harness/shell-contract'
import { reachable } from '@omne-harness/ui-kit'
import {
  sessionHeaderModel,
  sessionHeaderMore,
  sessionHeaderPermission,
  sessionListNew,
  sessionTranscript,
} from '../parts.ts'
import type { CallControls } from './call-controls.ts'
import type { ComposerHandles, SendWay } from './composer-handles.ts'
import { callStanding, conversationItems } from './conversation.ts'
import { NOTHING_TO_POINT_AT, type PointingDesk } from './pointing-desk.ts'
import type { SessionDriver } from './session-driver.ts'
import { underWay, type Open, type Run } from './session-machine.ts'
import { canRetry } from './waiting.ts'
import type { ResourceChoice } from './session-resources.ts'

export type SessionActionDeps = Readonly<{
  scope: () => string | undefined
  driver: () => SessionDriver | undefined
  composer: ComposerHandles
  pointing: PointingDesk
  calls: CallControls
  show: (page: string) => void
  pages: Readonly<{ conversation: string; search: string }>
  permission: Readonly<{ open(session: string): void }>
  places: ResourceChoice
}>

const CONTROL = '这一轮'
const SENDING = '发送'
const MOVING = '会话'
const VIEW = '对话页'
const NO_SESSION = '没有打开的会话'
const NO_CONTROL = '对话页上现在没有这个控件'
const NO_COMPOSER = '没有打开的输入框'
const NO_DRIVER = '还没有读到会话'

const SIDE_PANEL = 'button.omne-session-figure[aria-controls]'

const partAt = (part: Readonly<{ name: string }>): string => `[${PART_ATTRIBUTE}="${part.name}"]`
const at = (layer: ActionKey['layer'], chord: string): readonly ActionKey[] => [{ chord, layer }]

const nothingToStop = (run: Run | undefined): string =>
  run?.kind === 'unseen' ? '还不知道有没有在做的一轮' : '没有在做的一轮'

/** The tool call the run waits on now: the last one with no result yet. */
export function workingCall(open: Open): string | undefined {
  const items = conversationItems(open.content, underWay(open.run))
  const calls = items.flatMap(item =>
    item.kind === 'message' || item.kind === 'note'
      ? item.parts.flatMap(part =>
          part.kind === 'tool-call' && callStanding(part) === 'working'
            ? (part.reference ?? [])
            : [],
        )
      : [],
  )
  return calls.at(-1)
}

const PRESSABLE = 'button,[role="combobox"]'

/** The control a person could press now: one under a folded face or a folded heading is not there. */
function controlAt(selector: string): HTMLElement | undefined {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find(reachable)
  if (found === undefined || found.matches(PRESSABLE)) return found
  return found.querySelector<HTMLElement>(PRESSABLE) ?? undefined
}

const there = (selector: string) => (): true | string =>
  controlAt(selector) === undefined ? NO_CONTROL : true

/** Opens the control a person would press: a menu opens on Enter, a plain button on a click. */
function press(selector: string): true | string {
  const control = controlAt(selector)
  if (control === undefined) return NO_CONTROL
  if (control.getAttribute('aria-haspopup') === null) {
    control.click()
    return true
  }
  control.focus()
  control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  return true
}

const pressed = (selector: string) => (): void => {
  const done = press(selector)
  if (done !== true) throw new Error(done)
}

function permissionChoice(deps: SessionActionDeps) {
  const part = sessionHeaderPermission
  const folded = (): boolean =>
    document.querySelector(`[data-folded] ${partAt(part)}`) !== null &&
    controlAt(partAt(sessionHeaderMore)) !== undefined
  const session = (): string | undefined => {
    const state = deps.driver()?.getState().session
    return state?.kind === 'open' ? state.session : undefined
  }
  return {
    available: (): true | string =>
      controlAt(partAt(part)) !== undefined || (folded() && session() !== undefined)
        ? true
        : NO_CONTROL,
    run: (): void => {
      const open = session()
      if (controlAt(partAt(part)) === undefined && folded() && open !== undefined)
        return deps.permission.open(open)
      pressed(partAt(part))()
    },
  }
}

function workspaceChoice(deps: SessionActionDeps) {
  const at = () => {
    const state = deps.driver()?.getState().session
    return { scope: deps.scope(), session: state?.kind === 'open' ? state.session : null }
  }
  return {
    available: (): true | string => {
      const { scope, session } = at()
      return scope === undefined ? NO_DRIVER : deps.places.can(scope, session)
    },
    run: (words = ''): void => {
      const { scope, session } = at()
      if (scope === undefined) throw new Error(NO_DRIVER)
      deps.show(deps.pages.conversation)
      const can = deps.places.can(scope, session)
      if (can !== true) throw new Error(can)
      deps.places.ask(scope, session, words)
    },
  }
}

function runControls(deps: SessionActionDeps): readonly ActionItem[] {
  const open = (): Open | undefined => {
    const state = deps.driver()?.getState().session
    return state?.kind === 'open' ? state : undefined
  }
  const running = (): true | string => {
    const state = open()
    if (state === undefined) return NO_SESSION
    if (!underWay(state.run)) return nothingToStop(state.run)
    return state.run.kind === 'cancelling' && !state.run.unknown ? '这一轮正在停止' : true
  }
  const call = (act: 'background' | 'stop') => async (): Promise<void> => {
    const state = open()
    const scope = deps.scope()
    const target = state === undefined ? undefined : workingCall(state)
    if (state === undefined || scope === undefined || target === undefined) return
    const said = await deps.calls[act](scope, state.session, target)
    if (said?.failed === true) throw new Error(said.text)
  }
  const calling = (): true | string => {
    const state = open()
    if (state === undefined) return NO_SESSION
    return workingCall(state) === undefined ? '没有在等的调用' : true
  }
  const control = (id: string, title: string, order: number, rest: Partial<ActionItem>) =>
    ({ id, title, group: CONTROL, kind: 'control', order, ...rest }) as ActionItem
  return [
    control('session.stop', '停止这一轮', 0, {
      keys: at('global', 'Mod+.'),
      available: running,
      run: () => deps.driver()?.cancel(),
    }),
    control('session.force-stop', '强制停止这一轮', 1, {
      available: () => {
        const run = open()?.run
        return run !== undefined && underWay(run) ? true : nothingToStop(run)
      },
      run: () => deps.driver()?.cancel('force'),
    }),
    control('session.background', '把在等的调用转到后台', 2, {
      keys: at('global', 'Mod+Shift+B'),
      available: calling,
      run: call('background'),
    }),
    control('session.stop-call', '停掉在等的调用', 3, { available: calling, run: call('stop') }),
    control('session.retry', '重试失败的那一轮', 4, {
      available: () => {
        const state = open()
        return state !== undefined && canRetry(state.waiting, state.content.entries)
          ? true
          : '没有可以重试的一轮'
      },
      run: () => deps.driver()?.retry(),
    }),
  ]
}

function sendWays(deps: SessionActionDeps): readonly ActionItem[] {
  const way = (id: string, title: string, order: number, how: SendWay, chord: string) =>
    ({
      id,
      title,
      group: SENDING,
      kind: 'control',
      order,
      keys: at('composer', chord),
      available: () => (deps.composer.current()?.reachable() === true ? true : NO_COMPOSER),
      run: () => {
        const handle = deps.composer.current()
        const done = handle?.reachable() === true ? handle.send(how) : NO_COMPOSER
        if (done !== true) throw new Error(done)
      },
    }) as const satisfies ActionItem
  return [
    way('session.send', '发送', 10, 'send', 'Enter'),
    way('session.send-first', '插队：排到别的待处理之前', 11, 'first', 'Mod+Enter'),
    way('session.send-after', '等这一轮结束再发', 12, 'after', 'Alt+Enter'),
  ]
}

function moves(deps: SessionActionDeps): readonly ActionItem[] {
  const listed = (): readonly string[] => {
    const list = deps.driver()?.getState().list
    const page = list?.kind === 'read' ? list.page : list?.kind === 'reading' ? list.shown : null
    return page?.sessions.map(item => item.session) ?? []
  }
  const step = (by: 1 | -1) => (): void => {
    const driver = deps.driver()
    const sessions = listed()
    if (driver === undefined || sessions.length === 0) return
    const state = driver.getState().session
    const here = state.kind === 'open' ? sessions.indexOf(state.session) : -1
    const next = sessions[(here + by + sessions.length) % sessions.length]
    if (next === undefined) return
    driver.openSession(next)
    deps.show(deps.pages.conversation)
  }
  const some = (): true | string => (listed().length === 0 ? '会话列表是空的' : true)
  const toComposer =
    (then: (handle: NonNullable<ReturnType<ComposerHandles['current']>>) => void) => (): void => {
      deps.show(deps.pages.conversation)
      const handle = deps.composer.current()
      if (handle !== undefined) then(handle)
    }
  const ui = (id: string, title: string, group: string, order: number, rest: Partial<ActionItem>) =>
    ({ id, title, group, kind: 'ui', order, available: () => true, ...rest }) as ActionItem
  const composing = (): true | string =>
    deps.composer.current() === undefined ? NO_COMPOSER : true
  return [
    ui('session.new', '新建一段会话', MOVING, 20, {
      keys: at('global', 'Mod+N'),
      run: () => {
        deps.show(deps.pages.conversation)
        // The new composer takes the focus only where nobody has moved it since: where it stood until now is no such place.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        const button = partAt(sessionListNew)
        if (controlAt(button) !== undefined) return pressed(button)()
        const driver = deps.driver()
        if (driver === undefined) throw new Error(NO_DRIVER)
        driver.createSession()
      },
    }),
    ui('session.next', '下一段会话', MOVING, 21, {
      keys: at('global', 'Ctrl+Tab'),
      available: some,
      run: step(1),
    }),
    ui('session.previous', '上一段会话', MOVING, 22, {
      keys: at('global', 'Ctrl+Shift+Tab'),
      available: some,
      run: step(-1),
    }),
    ui('session.search', '搜索历史', MOVING, 23, {
      keys: at('global', 'Mod+Shift+F'),
      run: () => deps.show(deps.pages.search),
    }),
    ui('session.workspaces', '换或挂工作区', MOVING, 24, {
      keys: at('global', 'Mod+O'),
      slash: '/workspace',
      ...workspaceChoice(deps),
    }),
    ui('session.focus-composer', '回到输入框', VIEW, 30, {
      keys: at('global', 'Mod+L'),
      available: composing,
      run: toComposer(handle => handle.focus()),
    }),
    ui('session.point', '指给 agent', VIEW, 36, {
      keys: at('global', 'Mod+Shift+L'),
      available: () => {
        const can = deps.pointing.can()
        return can === true && deps.pointing.atHand().length === 0 ? NOTHING_TO_POINT_AT : can
      },
      run: () => {
        const things = deps.pointing.atHand()
        deps.show(deps.pages.conversation)
        const done = deps.pointing.point(things)
        if (done !== true) throw new Error(done)
      },
    }),
    ui('session.start-command', '回到输入框敲一条命令', VIEW, 31, {
      keys: at('page', '/'),
      available: composing,
      run: toComposer(handle => {
        handle.focus()
        handle.insert('/')
      }),
    }),
    ui('session.details', '展开或收起过程细节', VIEW, 32, {
      keys: at('global', 'Mod+Shift+D'),
      available: () => (processLines().length === 0 ? NO_CONTROL : true),
      run: toggleDetails,
    }),
    ui('session.pick-model', '选模型', VIEW, 33, {
      keys: at('global', 'Mod+Alt+/'),
      available: there(partAt(sessionHeaderModel)),
      run: pressed(partAt(sessionHeaderModel)),
    }),
    ui('session.pick-permission', '选权限处理模式', VIEW, 34, {
      keys: at('global', 'Mod+Shift+P'),
      ...permissionChoice(deps),
    }),
    ui('session.side-panel', '展开或收起侧边区', VIEW, 35, {
      keys: at('global', 'Mod+Alt+B'),
      available: there(SIDE_PANEL),
      run: pressed(SIDE_PANEL),
    }),
  ]
}

/** Every process line in the transcript, whichever domain draws it: their unfolding controls. */
const PROCESS = `${partAt(sessionTranscript)} .omne-process-head > [aria-expanded]`

/** Opens every process line when one is shut, and shuts them all when all are open; a folded line is left alone. */
const processLines = (): readonly HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(PROCESS)].filter(reachable)

function toggleDetails(): void {
  const lines = processLines()
  const open = lines.some(line => line.getAttribute('aria-expanded') !== 'true')
  for (const line of lines)
    if ((line.getAttribute('aria-expanded') === 'true') !== open) line.click()
}

/** What the session module puts in the shell's action table. */
export function sessionActions(deps: SessionActionDeps): readonly ActionItem[] {
  return [...runControls(deps), ...sendWays(deps), ...moves(deps)]
}
