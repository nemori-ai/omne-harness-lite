// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import type { ReactNode } from 'react'
import {
  partsOn,
  type AttachedLayout,
  type ScopeSource,
  type ShellLogin,
} from '@omne-harness/shell-contract'
import { ShellService } from '@omne-harness/shell-contract/cordis'
import { serveProtocol, startShellOf } from '@omne-harness/shell-contract/testing'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { ACCOUNT_ID, GATE_ID, identityUiModule } from '../src/module.tsx'
import { ORGANIZATION, TENANT_TEXT, deferred, loginSource, settle, tenantId } from './support.ts'

/** Until the protocol gives a readable name, the block says the neutral word; the tenant is one step in. */
const SURFACE = '账号'
const HINT = SURFACE

afterEach(() => cleanup())

/** The account's glyph, `contact` of the shared kit's icon set. */
const GLYPH = 'svg[data-icon="contact"]'

/** What a control's hint says: the tooltip that opens when the control takes the keyboard's focus. */
async function hint(control: HTMLElement): Promise<string | null> {
  fireEvent.keyDown(window, { key: 'Tab' })
  await act(async () => {
    control.focus()
  })
  const tooltip = (await screen.findByRole('tooltip')).textContent
  await act(async () => {
    control.blur()
  })
  return tooltip
}

/** Opens a menu as a pointer press does, and returns it. */
async function openMenu(trigger: HTMLElement): Promise<HTMLElement> {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  return screen.findByRole('menu')
}

type Calls = { logins: unknown[]; logouts: number; scopes: (string | undefined)[] }

class TestShell extends ShellService {
  readonly login: ShellLogin
  readonly scope: ScopeSource
  constructor(ctx: Context, config: { login: ShellLogin; scope: ScopeSource }) {
    super(ctx)
    this.login = config.login
    this.scope = config.scope
  }
  navigate(): void {}
  attached(anchor: string, subject: string): ReactNode {
    return this.items('attached')
      .filter(item => item.anchor === anchor)
      .map(item => item.render({ scope: this.scope.get(), subject }))
  }
  arranged(anchor: string, subject: string, layout: AttachedLayout): ReactNode {
    return layout(
      this.items('attached')
        .filter(item => item.anchor === anchor)
        .map(item => ({
          id: item.id,
          label: item.label,
          node: item.render({ scope: this.scope.get(), subject }),
        })),
    )
  }
}

async function setup() {
  const bound: { platform: string; account: string }[] = []
  const calls: Calls = { logins: [], logouts: 0, scopes: [] }
  const state = loginSource('signed-in')
  const login: ShellLogin = {
    state: state.state,
    subscribe: state.subscribe,
    login: async credentials => {
      calls.logins.push(credentials)
      return 'signed-in'
    },
    logout: async () => {
      calls.logouts += 1
      return 'signed-out'
    },
  }
  const scope: ScopeSource = {
    get: () => calls.scopes.at(-1),
    set: value => void calls.scopes.push(value),
    subscribe: () => () => undefined,
  }
  const { root, shell } = await startShellOf(TestShell, { login, scope })
  await root.plugin(identityUiModule)
  const client = {
    'query-current-tenant': async () => ({ outcome: 'succeeded', body: { tenantId: tenantId() } }),
    'register-and-activate': async () => ({ outcome: 'succeeded', body: {} }),
    'list-bound-accounts': async () => ({ outcome: 'succeeded', body: { accounts: bound } }),
    'remove-account-binding': async (body: { platform: string }) => {
      const at = bound.findIndex(({ platform }) => platform === body.platform)
      bound.splice(at, 1)
      return { outcome: 'succeeded', body: {} }
    },
  }
  return { bound, root, shell, calls, client, state }
}

describe('身份的界面模块', () => {
  it('M4 声明六个部位，协议有没有服务都一样', async () => {
    const t = await setup()
    const read = partsOn(t.shell.registry())
    expect(read.kind === 'read' && read.conflicts).toEqual([])
    expect(read.kind === 'read' && read.parts.map(part => [part.name, part.within])).toEqual([
      ['identity.account', 'shell.sidebar.footer'],
      ['identity.account.control', 'identity.account'],
      ['identity.account.rail', 'shell.sidebar.footer'],
      ['identity.login', 'shell.gate'],
      ['identity.login.form', 'identity.login'],
      ['identity.login.submit', 'identity.login.form'],
    ])
  })

  it('登录门不依赖身份协议，一直在；协议的客户端出现时再放侧栏区一项，消失时撤掉', async () => {
    const t = await setup()
    expect(t.shell.items('gate').map(item => item.id)).toEqual([GATE_ID])
    expect(t.shell.items('sidebar')).toEqual([])
    expect(t.shell.adoption('identity-ui')).toMatchObject({ kind: 'unavailable' })
    const served = await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    expect(t.shell.adoption('identity-ui')).toMatchObject({
      kind: 'adopted',
      bindings: { identity: { key: 'identity/v1' } },
    })
    expect(t.shell.items('gate').map(item => item.id)).toEqual([GATE_ID])
    expect(t.shell.items('sidebar').map(item => [item.id, item.order])).toEqual([
      [ACCOUNT_ID, 1000],
    ])
    expect(t.shell.items('pages')).toEqual([])
    await served.dispose()
    await settle()
    expect(t.shell.items('gate').map(item => item.id)).toEqual([GATE_ID])
    expect(t.shell.items('sidebar')).toEqual([])
  })

  it('登录门经外壳的登录交出凭据', async () => {
    const t = await setup()
    await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    render(<>{t.shell.items('gate')[0]!.render({})}</>)
    const field = (name: string) =>
      document.querySelector(`input[name="${name}"]`) as HTMLInputElement
    fireEvent.change(field('loginIdentifier'), { target: { value: 'alice' } })
    fireEvent.change(field('credential'), { target: { value: 'pw' } })
    await act(async () => {
      fireEvent.submit(field('credential').closest('form')!)
    })
    expect(t.calls.logins).toEqual([{ loginIdentifier: 'alice', credential: 'pw' }])
  })

  it('账号块查到当前租户就设给外壳；控件是账号的字形加「账号」，提示也是「账号」，不写组织标识', async () => {
    const t = await setup()
    await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    await act(async () => {
      render(<>{t.shell.items('sidebar')[0]!.render({ scope: undefined })}</>)
    })
    expect(t.calls.scopes).toEqual([TENANT_TEXT])
    const control = screen.getByRole('button', { name: HINT })
    expect(control.querySelector(GLYPH)).toBeTruthy()
    expect(control.textContent).toBe(SURFACE)
    expect(control.querySelector('[data-loading-indicator]')).toBeNull()
    expect(await hint(control)).toBe(HINT)
    expect(document.body.textContent).not.toContain(ORGANIZATION)
  })

  it('账号块一样都没画时（窄窗口的抽屉关着），每一次登录照样查当前租户并设给外壳（UR-0708）', async () => {
    const t = await setup()
    await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    expect(t.calls.scopes).toEqual([TENANT_TEXT])
    t.state.set('signed-out')
    t.state.set('signed-in')
    await settle()
    expect(t.calls.scopes).toEqual([TENANT_TEXT, TENANT_TEXT])
  })

  it('绑着的外部账号列在菜单里，点一下就解绑，再打开就没有了', async () => {
    const t = await setup()
    t.bound.push({ platform: 'slack/T1', account: 'U1' })
    await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    const item = t.shell.items('sidebar')[0]
    render(<>{item?.render({ scope: TENANT_TEXT })}</>)
    await act(settle)
    const opens = () => openMenu(screen.getByRole('button', { name: HINT }))
    const names = (menu: HTMLElement) =>
      within(menu)
        .getAllByRole('menuitem')
        .map(each => each.textContent)
    const menu = await opens()
    await act(settle)
    expect(names(menu)).toEqual(['解绑 slack/T1 上的账号 U1', '退出登录'])
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: /解绑/u }))
      await settle()
    })
    expect(t.bound).toEqual([])
    expect(names(await opens())).toEqual(['退出登录'])
  })

  it('账号块按下是平样式的菜单：只有「退出登录」，经外壳退出，不写租户的标识；按控件本身不退出', async () => {
    const t = await setup()
    await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    await act(async () => {
      render(<>{t.shell.items('sidebar')[0]!.render({ scope: undefined })}</>)
    })
    const control = screen.getByRole('button', { name: HINT })
    fireEvent.click(control)
    expect(t.calls.logouts).toBe(0)
    const menu = await openMenu(control)
    expect(menu.getAttribute('data-slot')).toBe('dropdown-menu-content')
    expect(menu.closest('.omne-ink-bubble')).toBeNull()
    expect(menu.textContent).not.toContain(ORGANIZATION)
    expect(menu.querySelector('dt, dd')).toBeNull()
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map(item => item.textContent),
    ).toEqual(['退出登录'])
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: '退出登录' }))
    })
    expect(t.calls.logouts).toBe(1)
  })

  it('账号块查着时字形在，字的位置上是活动标记，提示写「账号」；查到就换成「账号」', async () => {
    const t = await setup()
    const answer = deferred<unknown>()
    await serveProtocol(t.root, identityProtocol, { 'query-current-tenant': () => answer.promise })
    await settle()
    await act(async () => {
      render(<>{t.shell.items('sidebar')[0]!.render({ scope: undefined })}</>)
    })
    const control = screen.getByRole('button', { name: SURFACE })
    expect(control.getAttribute('data-omne-part')).toBe('identity.account.control')
    expect(
      control
        .closest('[data-omne-part="identity.account"]')
        ?.classList.contains('identity-account'),
    ).toBe(true)
    expect(control.querySelector(GLYPH)).toBeTruthy()
    expect(control.querySelector('[data-loading-indicator]')).toBeTruthy()
    expect(control.textContent).toBe('')
    expect(await hint(control)).toBe(SURFACE)
    await act(async () => {
      answer.resolve({ outcome: 'succeeded', body: { tenantId: tenantId() } })
      await settle()
    })
    expect(control.querySelector('[data-loading-indicator]')).toBeNull()
    expect(control.textContent).toBe(SURFACE)
  })

  it('账号块查不到时控件里只有字形，控件上面一行通知写原因带重试，菜单照样能退出；重试查到就显示', async () => {
    const t = await setup()
    let answers = 0
    await serveProtocol(t.root, identityProtocol, {
      'query-current-tenant': async () =>
        (answers += 1) === 1
          ? { outcome: 'uncertain', body: {} }
          : { outcome: 'succeeded', body: { tenantId: tenantId() } },
    })
    await settle()
    await act(async () => {
      render(<>{t.shell.items('sidebar')[0]!.render({ scope: undefined })}</>)
    })
    const reason = '读不到账号：没有收到可信的答复。'
    const notice = screen.getByText(reason).closest<HTMLElement>('[data-tone]')!
    expect(notice.dataset['tone']).toBe('neutral')
    const control = screen.getByRole('button', { name: reason })
    expect(control.querySelector(GLYPH)).toBeTruthy()
    expect(control.textContent).toBe('')
    expect(control.querySelector('[data-loading-indicator]')).toBeNull()
    expect(notice.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const menu = await openMenu(control)
    expect(within(menu).getByRole('menuitem', { name: '退出登录' })).toBeTruthy()
    fireEvent.keyDown(menu, { key: 'Escape' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
    })
    expect(screen.queryByText(reason)).toBeNull()
    expect(screen.getByRole('button', { name: HINT }).textContent).toBe(SURFACE)
  })

  it('账号块在侧栏底部的 utility 段；窄条里是一个圆：只有字形，提示写「账号」，按下是同一个菜单；只画窄条时照样设租户', async () => {
    const t = await setup()
    await serveProtocol(t.root, identityProtocol, t.client)
    await settle()
    const [item] = t.shell.items('sidebar')
    expect(item?.group).toBe('utility')
    expect(item?.rail).toBeTypeOf('function')
    await act(async () => {
      render(<>{item!.rail!({ scope: undefined })}</>)
    })
    expect(t.calls.scopes).toEqual([TENANT_TEXT])
    const circle = screen.getByRole('button', { name: HINT })
    expect(circle.classList.contains('identity-account-rail')).toBe(true)
    expect(circle.getAttribute('data-omne-part')).toBe('identity.account.rail')
    expect(circle.querySelector(GLYPH)).toBeTruthy()
    expect(circle.textContent).toBe('')
    expect(await hint(circle)).toBe(HINT)
    fireEvent.click(circle)
    expect(t.calls.logouts).toBe(0)
    const menu = await openMenu(circle)
    expect(menu.textContent).not.toContain(ORGANIZATION)
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: '退出登录' }))
    })
    expect(t.calls.logouts).toBe(1)
  })

  it('窄条里查不到：圆上一个记号，提示写原因，菜单里多一项「重试」；重试查到就没有记号（UR-0413）', async () => {
    const t = await setup()
    let answers = 0
    await serveProtocol(t.root, identityProtocol, {
      'query-current-tenant': async () =>
        (answers += 1) === 1
          ? { outcome: 'unavailable', body: {} }
          : { outcome: 'succeeded', body: { tenantId: tenantId() } },
    })
    await settle()
    await act(async () => {
      render(<>{t.shell.items('sidebar')[0]!.rail!({ scope: undefined })}</>)
    })
    const circle = document.querySelector<HTMLElement>('.identity-account-rail')!
    expect(circle.dataset['tone']).toBe('caution')
    expect(circle.getAttribute('aria-label')).not.toBe(HINT)
    const menu = await openMenu(circle)
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: '重试' }))
    })
    await act(async () => {
      await settle()
    })
    expect(circle.hasAttribute('data-tone')).toBe(false)
    expect(circle.getAttribute('aria-label')).toBe(HINT)
  })
})
