import { describe, expect, it } from 'vitest'
import { isSignInSubmit, signInFieldOf } from '../src/index.ts'

describe('what a sign-in form is made of', () => {
  it.each([
    [{ password: true, name: 'Anything' }, 'password'],
    [{ password: false, name: 'Username' }, 'username'],
    [{ password: false, name: 'E-mail' }, 'username'],
    [{ password: false, name: 'Email address' }, 'username'],
    [{ password: false, name: 'Login' }, 'username'],
    [{ password: false, name: 'Account' }, 'username'],
    [{ password: false, name: 'Phone' }, 'username'],
    [{ password: false, name: '用户名' }, 'username'],
    [{ password: false, name: '手机号' }, 'username'],
    [{ password: false, name: 'Name' }, undefined],
    [{ password: false, name: 'Search' }, undefined],
  ] as const)('reads %o as %s', (input, field) => {
    expect(signInFieldOf(input)).toBe(field)
  })

  it.each([
    ['Sign in', true],
    ['Signin', true],
    ['Log in', true],
    ['Login', true],
    ['Continue', true],
    ['Next', true],
    ['Submit', true],
    ['登录', true],
    ['下一步', true],
    ['Save', false],
    ['Archive', false],
  ] as const)('takes a button named %s for the one that submits: %s', (name, submits) => {
    expect(isSignInSubmit(name)).toBe(submits)
  })
})
