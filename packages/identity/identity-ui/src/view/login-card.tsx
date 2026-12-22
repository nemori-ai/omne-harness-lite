import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Button, Field, InlineNotice, Input, PageHeader, Segmented } from '@omne-harness/ui-kit'
import { identityLogin, identityLoginForm, identityLoginSubmit } from '../parts.ts'
import type { LoginMode, LoginModel } from '../model/login.ts'

const MODES = [
  { value: 'sign-in', label: '登录' },
  { value: 'register', label: '第一次使用' },
] as const

const TITLE: Readonly<Record<LoginMode, string>> = {
  'sign-in': '登录',
  register: '注册并登录',
}

const PENDING: Readonly<Record<LoginMode, string>> = {
  'sign-in': '正在登录……',
  register: '正在注册……',
}

export function LoginCard(props: { model: LoginModel }) {
  const { model } = props
  const form = useSyncExternalStore(model.subscribe, model.current)
  const [loginIdentifier, setLoginIdentifier] = useState('')
  const [credential, setCredential] = useState('')
  const identifier = useRef<HTMLInputElement>(null)
  const { error } = form
  // The gate opens ready to type in, and so it is again when a login did not go through.
  useEffect(() => identifier.current?.focus(), [])
  useEffect(() => {
    if (error !== undefined) identifier.current?.focus()
  }, [error])

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (form.pending) return
    const credentials = { loginIdentifier: loginIdentifier.trim(), credential }
    setLoginIdentifier('')
    setCredential('')
    void model.submit(credentials)
  }

  const ready = loginIdentifier.trim() !== '' && credential !== '' && !form.pending
  return (
    <section
      className="identity-login"
      {...identityLogin.props}
      aria-labelledby="identity-login-title"
    >
      <PageHeader title={TITLE[form.mode]} titleId="identity-login-title" />
      <Segmented
        label="登录方式"
        value={form.mode}
        onValueChange={mode => model.choose(mode)}
        options={MODES}
      />
      <form
        className="identity-login-form"
        {...identityLoginForm.props}
        onSubmit={submit}
        autoComplete="off"
      >
        <Field id="identity-login-identifier" label="登录名">
          <Input
            ref={identifier}
            id="identity-login-identifier"
            name="loginIdentifier"
            value={loginIdentifier}
            onChange={event => setLoginIdentifier(event.target.value)}
            autoComplete="username"
          />
        </Field>
        <Field id="identity-login-credential" label="密码">
          <Input
            id="identity-login-credential"
            name="credential"
            type="password"
            value={credential}
            onChange={event => setCredential(event.target.value)}
            autoComplete={form.mode === 'register' ? 'new-password' : 'current-password'}
          />
        </Field>
        {form.error !== undefined ? (
          <InlineNotice tone={form.error.tone} role="alert" still>
            {form.error.text}
          </InlineNotice>
        ) : null}
        <Button
          type="submit"
          size="large"
          {...identityLoginSubmit.props}
          disabled={!ready && !form.pending}
          aria-busy={form.pending || undefined}
        >
          {form.pending ? PENDING[form.mode] : TITLE[form.mode]}
        </Button>
      </form>
    </section>
  )
}
