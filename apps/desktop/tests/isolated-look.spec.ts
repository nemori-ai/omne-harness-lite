// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { appLook } from '../src/page/isolated/look.ts'

afterEach(() => {
  document.head.replaceChildren()
  document.documentElement.removeAttribute('style')
  document.documentElement.removeAttribute('lang')
})

const dressed = (css: string): void => {
  const sheet = document.createElement('style')
  sheet.textContent = css
  document.head.append(sheet)
}

const settled = () => new Promise(resolve => setTimeout(resolve, 20))

function watched() {
  let ink: (() => void) | undefined
  const look = appLook(document, changed => {
    ink = changed
    return () => {
      ink = undefined
    }
  })
  let told = 0
  const stop = look.subscribe(() => void told++)
  return { look, stop, ink: () => ink, told: () => told }
}

describe('隔离页穿的是应用当下的观感', () => {
  it('带上界面的令牌、语言与字体声明，不带界面别的样式', () => {
    dressed(':root{--omne-accent:#123456;--other:1} .desk{color:red}')
    dressed('@font-face{font-family:Inter;src:url("/assets/inter.woff2")}')
    document.documentElement.lang = 'zh'
    const { look, stop } = watched()
    const { css, lang } = look.now()
    expect(lang).toBe('zh')
    expect(css).toContain('--omne-accent:#123456')
    expect(css).toContain('@font-face')
    expect(css).toContain('/assets/inter.woff2')
    expect(css).not.toMatch(/--other|\.desk/)
    stop()
  })

  it('没变就是同一份；变了几次只算一遍，告诉一次', async () => {
    dressed(':root{--omne-accent:#111111}')
    const { look, stop, told, ink } = watched()
    const before = look.now()
    expect(look.now()).toBe(before)
    document.documentElement.style.setProperty('--omne-accent', '#222222')
    ink()!()
    ink()!()
    await settled()
    expect(told()).toBe(1)
    expect(look.now().css).toContain('--omne-accent:#222222')
    stop()
  })

  it('最后一个不看了就不再盯', () => {
    const { look, stop, ink } = watched()
    const other = look.subscribe(() => {})
    stop()
    expect(ink()).toBeDefined()
    other()
    expect(ink()).toBeUndefined()
  })
})
