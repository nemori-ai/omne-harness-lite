// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ClientRequestError } from '@omne-harness/sdk/core'
import type { LoginCredentials, LoginResult } from '@omne-harness/shell-contract'
import { LOGIN_TEXT, createLoginModel, registerText, type Register } from '../src/model/login.ts'
import { LoginCard } from '../src/view/login-card.tsx'

afterEach(() => cleanup())

function setup(options: { login?: LoginResult; register?: () => Promise<unknown> } = {}) {
  const handedOver: LoginCredentials[] = []
  const registered: LoginCredentials[] = []
  const register = {
    'register-and-activate': async (credentials: LoginCredentials) => {
      registered.push(credentials)
      return options.register === undefined
        ? { outcome: 'succeeded', body: {} }
        : options.register()
    },
  } as unknown as Register
  const model = createLoginModel({
    register,
    login: async credentials => {
      handedOver.push(credentials)
      return options.login ?? 'signed-in'
    },
  })
  render(<LoginCard model={model} />)
  return { handedOver, registered, model }
}

const input = (name: string) => document.querySelector(`input[name="${name}"]`) as HTMLInputElement

async function fillAndSubmit(identifier: string, secret: string): Promise<void> {
  fireEvent.change(input('loginIdentifier'), { target: { value: identifier } })
  fireEvent.change(input('credential'), { target: { value: secret } })
  await act(async () => {
    fireEvent.submit(input('credential').closest('form')!)
  })
}

const alert = () => screen.queryByRole('alert')?.textContent ?? null

describe('登录门', () => {
  it('P0 每个部位都在自己的元素上', () => {
    setup()
    const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
    expect(on('identity.login')).toHaveLength(1)
    expect(on('identity.login')[0]?.classList.contains('identity-login')).toBe(true)
    expect(on('identity.login.form')[0]?.tagName).toBe('FORM')
    expect(on('identity.login.submit')[0]?.getAttribute('type')).toBe('submit')
    expect(
      on('identity.login.submit')[0]?.closest('[data-omne-part="identity.login.form"]'),
    ).not.toBeNull()
  })

  it('登录：凭据经外壳交出，交出之后表单立刻清空', async () => {
    const t = setup()
    fireEvent.change(input('loginIdentifier'), { target: { value: ' alice ' } })
    fireEvent.change(input('credential'), { target: { value: 'secret-pw' } })
    fireEvent.submit(input('credential').closest('form')!)
    expect(input('loginIdentifier').value).toBe('')
    expect(input('credential').value).toBe('')
    await act(async () => {})
    expect(t.handedOver).toEqual([{ loginIdentifier: 'alice', credential: 'secret-pw' }])
    expect(t.registered).toEqual([])
    expect(alert()).toBeNull()
  })

  it('门一出现光标就在登录名里；没有登录成功时回到登录名', async () => {
    setup({ login: 'auth-failed' })
    expect(document.activeElement).toBe(input('loginIdentifier'))
    input('credential').focus()
    await fillAndSubmit('alice', 'pw')
    expect(alert()).toBe(LOGIN_TEXT['auth-failed'])
    expect(document.activeElement).toBe(input('loginIdentifier'))
  })

  it.each(['auth-failed', 'unknown', 'unavailable'] as const)(
    '登录的结果 %s 如实显示',
    async result => {
      setup({ login: result })
      await fillAndSubmit('alice', 'pw')
      expect(alert()).toBe(LOGIN_TEXT[result])
    },
  )

  it('第一次使用：注册成功后接着登录', async () => {
    const t = setup()
    fireEvent.click(screen.getByRole('button', { name: '第一次使用' }))
    expect(screen.getByRole('heading', { name: '注册并登录' })).toBeTruthy()
    await fillAndSubmit('bob', 'pw')
    expect(t.registered).toEqual([{ loginIdentifier: 'bob', credential: 'pw' }])
    expect(t.handedOver).toEqual([{ loginIdentifier: 'bob', credential: 'pw' }])
  })

  it.each([
    'not-loginable',
    'stage-not-provided',
    'unknown',
    'uncertain',
    'unavailable',
    'not-sent',
  ])('注册的结果 %s 如实显示，不接着登录，表单同样清空', async outcome => {
    const t = setup({ register: async () => ({ outcome, body: {} }) })
    fireEvent.click(screen.getByRole('button', { name: '第一次使用' }))
    await fillAndSubmit('bob', 'pw')
    expect(alert()).toBe(registerText(outcome))
    expect(t.handedOver).toEqual([])
    expect(input('credential').value).toBe('')
  })

  it('注册的请求被协议拒绝时说填写的内容不合规则', async () => {
    setup({
      register: () =>
        Promise.reject(
          new ClientRequestError('register-and-activate', {
            at: ['loginIdentifier'],
            given: '""',
            allows: 'a text that is not empty',
          }),
        ),
    })
    fireEvent.click(screen.getByRole('button', { name: '第一次使用' }))
    await fillAndSubmit('bob', 'pw')
    expect(alert()).toBe('填写的内容不合规则。')
  })

  it('没有依据判定能不能注册时说服务暂时不可用，不说登录名不能注册', async () => {
    setup({ register: async () => ({ outcome: 'basis-unavailable', body: {} }) })
    fireEvent.click(screen.getByRole('button', { name: '第一次使用' }))
    await fillAndSubmit('bob', 'pw')
    expect(alert()).toBe('现在注册不了：服务暂时不可用。请稍后再试。')
  })

  it('五种注册文案各不相同，成功没有文案', () => {
    const texts = [
      'not-loginable',
      'stage-not-provided',
      'protocol-rejected',
      'uncertain',
      'x',
    ].map(registerText)
    expect(new Set(texts).size).toBe(5)
    expect(registerText('succeeded')).toBeUndefined()
    expect(registerText('unknown')).toBe(registerText('uncertain'))
  })

  it('语气照各条：登录名或密码不对、服务不可用与别的注册结果是失败；不知道、不能注册、不开放注册是中性（UR-0405）', async () => {
    const tone = () => screen.queryByRole('alert')?.getAttribute('data-tone') ?? null
    for (const [login, expected] of [
      ['auth-failed', 'danger'],
      ['unavailable', 'danger'],
      ['unknown', 'neutral'],
    ] as const) {
      setup({ login })
      await fillAndSubmit('alice', 'pw')
      expect(tone(), login).toBe(expected)
      cleanup()
    }
    for (const [outcome, expected] of [
      ['not-loginable', 'neutral'],
      ['stage-not-provided', 'neutral'],
      ['uncertain', 'neutral'],
      ['unknown', 'neutral'],
      ['x', 'danger'],
    ] as const) {
      setup({ register: async () => ({ outcome, body: {} }) })
      fireEvent.click(screen.getByRole('button', { name: '第一次使用' }))
      await fillAndSubmit('bob', 'pw')
      expect(tone(), outcome).toBe(expected)
      cleanup()
    }
  })

  it('提交中字段不变灰、照样能写；只有主钮写在等的那件事「正在登录……」并报忙（UR-0404）', async () => {
    let release: (result: LoginResult) => void = () => {}
    const model = createLoginModel({
      register: {} as Register,
      login: () =>
        new Promise(resolve => {
          release = resolve
        }),
    })
    render(<LoginCard model={model} />)
    await fillAndSubmit('alice', 'pw')
    expect(input('loginIdentifier').disabled).toBe(false)
    expect(input('credential').disabled).toBe(false)
    const submit = screen.getByRole('button', { name: '正在登录……' })
    expect(submit.getAttribute('aria-busy')).toBe('true')
    expect((submit as HTMLButtonElement).disabled).toBe(false)
    await act(async () => release('signed-in'))
    expect(submit.textContent).toBe('登录')
    expect(submit.getAttribute('aria-busy')).toBeNull()
  })

  it('等着答复时不再交第二次', async () => {
    let release: (result: LoginResult) => void = () => {}
    const handedOver: LoginCredentials[] = []
    const model = createLoginModel({
      register: {} as Register,
      login: credentials => {
        handedOver.push(credentials)
        return new Promise(resolve => {
          release = resolve
        })
      },
    })
    const first = model.submit({ loginIdentifier: 'a', credential: 'b' })
    expect(model.current().pending).toBe(true)
    await model.submit({ loginIdentifier: 'a', credential: 'b' })
    expect(handedOver).toHaveLength(1)
    release('signed-in')
    await first
    expect(model.current()).toEqual({ mode: 'sign-in', pending: false, error: undefined })
  })
})
