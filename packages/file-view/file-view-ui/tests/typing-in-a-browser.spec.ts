/** @module-tag slow */
// Slow: builds a page and types in it with a real browser, as carets, scrolling, composition and IndexedDB are its own.
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { browserStand, missingBrowser, type Stand } from './in-browser/browser.ts'

const CART = `import { priceOf } from './price.ts'

export function total(lines, coupon) {
  const sum = lines.reduce(
    (all, l) => all + priceOf(l) * l.count,
    0,
  )
  const off = coupon ? coupon.off : 0
  return sum - off
}
`
const IMPORTS = `import { expired } from './coupon.ts'\n`
const EXPIRES = `  if (expired(coupon)) coupon = null\n`
const LONG = Array.from({ length: 400 }, (_, at) => `line ${String(at + 1)}\n`).join('')

const missing = missingBrowser()
beforeEach(({ skip }) => skip(missing !== null, missing ?? ''))
let stand: Stand
beforeAll(async () => {
  if (missing === null) stand = await browserStand()
}, 180_000)
afterAll(() => stand?.close())

const opened = async (text = CART, asked: Record<string, string> = {}, width = 560) => {
  const page = await stand.page(asked, width)
  await page.evaluate(given => window.lab.open('src/cart.ts', given), text)
  await page.locator('.cm-content').waitFor()
  return page
}
const lineAt = (page: Page, text: string) => page.locator('.cm-line', { hasText: text }).first()
/** Where a line stood in every picture the browser drew from now until it is asked. */
const watchTop = async (page: Page, text: string) => {
  await page.evaluate(wanted => {
    const seen = new Set<number>()
    Object.assign(window, { seenTops: seen })
    const look = () => {
      const lines = [...document.querySelectorAll('.cm-line')]
      const line = lines.find(each => each.textContent.includes(wanted))
      if (line !== undefined) seen.add(Math.round(line.getBoundingClientRect().top))
      requestAnimationFrame(() => setTimeout(look))
    }
    look()
  }, text)
  return () => page.evaluate(() => [...(Reflect.get(window, 'seenTops') as Set<number>)])
}
const write = (page: Page, text: string, by = 'agent') =>
  page.evaluate(([given, who]) => window.lab.write(given, who), [text, by] as const)
const disk = (page: Page) => page.evaluate(() => window.lab.disk())
const said = (page: Page) => page.locator('[data-inline-notice] p').innerText()
const caretLine = (page: Page) =>
  page.evaluate(() => {
    const at = document.getSelection()?.focusNode
    const line = at instanceof Element ? at : at?.parentElement
    return line?.closest('.cm-line')?.textContent ?? null
  })
/** The caret stands where the browser draws the text: at the end of the line with it. */
const clickEnd = async (page: Page, text: string) => {
  await lineAt(page, text).click()
  await page.keyboard.press('End')
}
/** The code of the editor comes when it is let. */
const heldEditor = async (page: Page) => {
  let letCome: () => void = () => undefined
  const come = new Promise<void>(resolve => (letCome = resolve))
  await page.route(/code-editor.*\.js/u, async route => {
    await come
    await route.continue()
  })
  return letCome
}
const composing = async (page: Page) => {
  const input = await page.context().newCDPSession(page)
  return {
    compose: (text: string) =>
      input.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      }),
    settle: (text: string) => input.send('Input.insertText', { text }),
  }
}
const SCROLLBAR = 12
/** How much of two pictures differs by more than the smoothing of a letter's edge. */
const partApart = (page: Page, one: Buffer, other: Buffer) =>
  page.evaluate(
    async sources => {
      const [a, b] = await Promise.all(
        sources.map(async source => {
          const picture = await createImageBitmap(await (await fetch(source)).blob())
          const canvas = new OffscreenCanvas(picture.width, picture.height)
          const context = canvas.getContext('2d')!
          context.drawImage(picture, 0, 0)
          return context.getImageData(0, 0, picture.width, picture.height).data
        }),
      )
      let apart = 0
      for (let at = 0; at < a!.length; at += 4) if (Math.abs(a![at]! - b![at]!) > 96) apart += 1
      return apart / (a!.length / 4)
    },
    [one, other].map(each => `data:image/png;base64,${each.toString('base64')}`),
  )
const shots = process.env['OMNE_FILE_VIEW_SHOTS']

describe('typing in a file while others change it', () => {
  it('takes what is typed before the editor has come, and goes on where the person was', async () => {
    const page = await stand.page()
    const letCome = await heldEditor(page)
    await page.evaluate(given => window.lab.open('src/cart.ts', given), CART)
    const field = page.locator('.omne-code-plain textarea')
    await field.click({ position: { x: 60, y: 8 * 18 + 10 } })
    await page.keyboard.press('End')
    await page.keyboard.type(' // first')
    letCome()
    await page.locator('.cm-content').waitFor()
    await page.keyboard.type(', then')
    await expect
      .poll(() => lineAt(page, 'return sum').innerText())
      .toContain('return sum - off // first, then')
    await page.getByRole('button', { name: '保存' }).click()
    await expect.poll(() => disk(page)).toBe(CART.replace('- off', '- off // first, then'))
  })

  it('has what is merged in at the very moment the editor takes over, and types on where the person sees it', async () => {
    const page = await stand.page()
    const letCome = await heldEditor(page)
    await page.evaluate(given => window.lab.open('src/cart.ts', given), CART)
    await page.locator('.omne-code-plain textarea').click({ position: { x: 60, y: 8 * 18 + 10 } })
    await page.keyboard.press('End')
    await page.keyboard.type('!')
    await page.evaluate(async given => {
      const file = window.lab.file()
      file.held = []
      await file.write(given, 'agent')
      while (file.held.length === 0) await new Promise(resolve => setTimeout(resolve))
      file.release()
      file.held = []
      while (file.merges === 0) await new Promise(resolve => setTimeout(resolve))
      new MutationObserver((_records, observer) => {
        if (document.querySelector('.cm-content') === null) return
        observer.disconnect()
        file.release()
      }).observe(document.body, { childList: true, subtree: true })
    }, IMPORTS + CART)
    letCome()
    await lineAt(page, 'expired').waitFor()
    await page.keyboard.type('?')
    expect(await lineAt(page, 'return sum').innerText()).toContain('return sum - off!?')
    await page.keyboard.press('Control+s')
    await expect.poll(() => disk(page)).toBe(IMPORTS + CART.replace('- off', '- off!?'))
  })

  it.each([320, 560])(
    'has every line stand and break in the editor where it stood before it came, %i wide',
    async width => {
      const words = Array.from(
        { length: 300 },
        (_, at) => `${'  '.repeat(at % 4)}${String(at)} ${'some words '.repeat(at % 9)}\n`,
      ).join('')
      const page = await stand.page({}, width)
      const letCome = await heldEditor(page)
      await page.evaluate(given => window.lab.open('notes/long.txt', given), words)
      const field = page.locator('.omne-code-plain textarea')
      await field.evaluate(box => box.scrollTo(0, 2005))
      const { x, y, width: wide, height } = (await field.boundingBox())!
      const clip = { x, y: y + 8, width: wide - SCROLLBAR, height: height - 16 }
      const before = await page.screenshot({ clip })
      letCome()
      await page.locator('.cm-content').waitFor()
      const movedOff = await page.screenshot({ clip: { ...clip, y: clip.y + 1 } })
      const apart = async () => partApart(page, before, await page.screenshot({ clip }))
      await expect.poll(apart).toBeLessThan((await partApart(page, before, movedOff)) / 10)
    },
  )

  it('shows no caret in a file that is only read', async () => {
    const page = await stand.page()
    await page.evaluate(
      given =>
        window.lab.open('src/cart.ts', given, {
          access: { kind: 'read-only', reason: '这是交付时的那一版' },
        }),
      CART,
    )
    await lineAt(page, 'return sum').click()
    expect(await page.locator('.cm-focused').count()).toBe(1)
    expect(await page.locator('.cm-cursor').first().isVisible()).toBe(false)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CART)
  })

  it('saves no character half composed, and all of it once it is there', async () => {
    const page = await opened()
    await clickEnd(page, 'return sum')
    const { compose, settle } = await composing(page)
    await compose('nihao')
    await page.keyboard.press('Control+s')
    await page.evaluate(() => document.querySelector<HTMLElement>('.cm-content')?.focus())
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => window.lab.file().saves.length)).toBe(0)
    await settle('你好')
    await expect.poll(() => disk(page)).toBe(CART.replace('- off', '- off你好'))
    expect(await page.evaluate(() => window.lab.file().saves.length)).toBe(1)
  })

  it('has the two versions to choose from though the editor cannot be had', async () => {
    const page = await stand.page({}, 320)
    await page.route(/code-editor.*\.js/u, route => route.abort())
    await page.evaluate(given => window.lab.open('src/cart.ts', given), CART)
    await page.locator('textarea').fill(CART.replace('sum - off', 'mine'))
    await write(page, IMPORTS + CART.replace('sum - off', 'theirs'))
    await page.getByRole('button', { name: '去选' }).click()
    await page.getByRole('button', { name: '用我的' }).click()
    await page.keyboard.press('Control+s')
    await expect.poll(() => disk(page)).toBe(IMPORTS + CART.replace('sum - off', 'mine'))
  })

  it('leaves room for a ring over the note, and no version is cut off on the right', async () => {
    const page = await opened(CART, {}, 320)
    await clickEnd(page, 'return sum')
    await page.keyboard.type(' // 不能小于 0')
    await write(page, CART.replace('sum - off', 'Math.max(0, sum - off) // 不能小于 0'))
    await page.getByRole('button', { name: 'agent 也改了这里' }).click()
    const card = page.getByRole('group', { name: '两份' })
    for (const version of await card.locator('pre').all())
      expect(await version.evaluate(box => box.scrollWidth - box.clientWidth)).toBe(0)
    const note = (await page.locator('[data-inline-notice]').boundingBox())!
    const keep = (await page.getByRole('button', { name: '保存' }).boundingBox())!
    expect(note.y - keep.y - keep.height).toBeGreaterThanOrEqual(4)
  })

  it('puts in three changes by others while a line is typed: caret, line and eye stay, and undoing takes back one’s own', async () => {
    const page = await opened()
    await clickEnd(page, 'return sum')
    await page.keyboard.type(' // half')
    const tops = await watchTop(page, 'return sum')
    await write(page, IMPORTS + CART)
    await lineAt(page, 'expired').waitFor()
    await page.keyboard.type(' a')
    const second = (IMPORTS + CART).replace('coupon) {\n', `coupon) {\n${EXPIRES}`)
    await write(page, second)
    await lineAt(page, 'if (expired').waitFor()
    await page.keyboard.type(' line')
    await write(page, second.replace('0,\n', '0, // none\n'))
    await lineAt(page, '// none').waitFor()
    await page.waitForTimeout(300)
    expect(await tops()).toHaveLength(1)
    expect(await caretLine(page)).toBe('  return sum - off // half a line')
    expect(await said(page)).toBe('agent 刚改了第 1、5、8 行，不碰你这一处')
    for (let at = 0; at < 6; at += 1) await page.keyboard.press('ControlOrMeta+z')
    expect(await lineAt(page, 'return sum').innerText()).toBe('  return sum - off')
    expect(await lineAt(page, 'expired').count()).toBe(1)
    await expect.poll(() => page.getByRole('button', { name: '保存' }).isDisabled()).toBe(true)
  })

  it('keeps the caret with its text at the very beginning of a line others put lines before', async () => {
    const page = await opened()
    await lineAt(page, 'return sum').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Home')
    await page.keyboard.press('Home')
    await write(page, CART.replace('  return sum', '  check()\n  return sum'))
    await lineAt(page, 'check()').waitFor()
    await page.keyboard.type('/**/')
    expect(await lineAt(page, 'return sum').innerText()).toBe('/**/  return sum - off')
  })

  it('leaves whoever only reads where they were, however much is put in above', async () => {
    const page = await opened(LONG)
    await page.locator('.cm-scroller').evaluate(box => box.scrollTo(0, 3000))
    await expect.poll(() => lineAt(page, 'line 180').count()).toBe(1)
    const tops = await watchTop(page, 'line 180')
    await write(page, 'new\n'.repeat(50) + LONG)
    await expect.poll(() => page.locator('.cm-lineNumbers').innerText()).toContain('230')
    await expect.poll(() => said(page)).toBe('agent 刚改了第 1–50 行')
    await page.waitForTimeout(300)
    expect(await tops()).toHaveLength(1)
  })

  it.each(['typing', 'reading'])(
    'keeps every line where it is when what stands under the head goes and comes back, %s at the beginning',
    async how => {
      const page = await opened()
      const topNow = async () => {
        await page.waitForTimeout(200)
        return (await lineAt(page, 'return sum').boundingBox())!.y
      }
      const doubt = async (words: string | undefined) => {
        await page.evaluate(now => window.lab.file().become({ doubt: now as string }), words)
        const state = words === undefined ? 'detached' : 'attached'
        await page.getByText('现在读不到').waitFor({ state })
      }
      const before = await topNow()
      await doubt('现在读不到')
      const top = await topNow()
      expect(top).toBeGreaterThan(before)
      if (how === 'typing') {
        await clickEnd(page, 'return sum')
        await page.keyboard.type(' //')
      }
      await doubt(undefined)
      expect(await topNow()).toBe(top)
      await doubt('现在读不到')
      expect(await topNow()).toBe(top)
      expect(await page.locator('.cm-scroller').evaluate(box => box.scrollTop)).toBe(0)
    },
  )

  it('is where it was when the tab it is in was put away and comes back', async () => {
    const page = await opened()
    await clickEnd(page, 'export function')
    await page.keyboard.type(' ')
    const topOf = () => lineAt(page, 'return sum').boundingBox()
    const before = await topOf()
    const put = (display: string) =>
      page.evaluate(now => {
        document.querySelector<HTMLElement>('.pane')!.style.display = now
      }, display)
    await put('none')
    await page.evaluate(() => window.lab.file().tell())
    await page.waitForTimeout(300)
    await put('')
    await page.evaluate(() => window.lab.file().tell())
    await page.waitForTimeout(300)
    expect(await topOf()).toEqual(before)
    await clickEnd(page, 'return sum')
    expect(await caretLine(page)).toBe('  return sum - off')
  })

  it('moves nothing under a character that is being composed, and takes the others in once it is there', async () => {
    const page = await opened()
    await clickEnd(page, 'return sum')
    const { compose, settle } = await composing(page)
    await compose('n')
    await compose('ni')
    await write(page, IMPORTS + CART)
    await compose('nih')
    await page.waitForTimeout(300)
    expect(await lineAt(page, 'return sum').innerText()).toBe('  return sum - offnih')
    expect(await lineAt(page, 'expired').count()).toBe(0)
    await compose('nihao')
    await settle('你好')
    await lineAt(page, 'expired').waitFor()
    await page.keyboard.type('!')
    expect(await lineAt(page, 'return sum').innerText()).toBe('  return sum - off你好!')
    await compose('zai')
    await settle('在')
    await page.keyboard.press('Control+s')
    await expect.poll(() => disk(page)).toBe(IMPORTS + CART.replace('- off', '- off你好!在'))
  })

  it('saves both sides without a question, and writes nothing of the file but what was typed', async () => {
    const before = `\uFEFF${CART.replaceAll('\n', '\r\n')}no end`
    const page = await opened(before)
    await clickEnd(page, 'return sum')
    await page.keyboard.type('!')
    await page.keyboard.press('Enter')
    await page.keyboard.type('x')
    const theirs = before.replace('0,\r\n', '0, // none\r\n')
    await write(page, theirs)
    await lineAt(page, '// none').waitFor()
    await page.keyboard.press('Control+s')
    await page.getByText('存上了，两边的改动都在').waitFor()
    expect(await disk(page)).toBe(theirs.replace('- off\r\n', '- off!\r\n  x\r\n'))
    await page.keyboard.type('y')
    expect(await page.getByText('存上了').count()).toBe(0)
  })

  it('gives two versions only where both changed, and keeps everything else others did', async () => {
    for (const [side, line] of [
      ['用我的', '  return mine'],
      ['用现在的', '  return theirs'],
    ] as const) {
      const page = await opened()
      await clickEnd(page, 'return sum')
      for (let at = 0; at < 'sum - off'.length; at += 1) await page.keyboard.press('Backspace')
      await page.keyboard.type('mine')
      const theirs = IMPORTS + CART.replace('return sum - off', 'return theirs')
      await write(page, theirs)
      const tag = page.getByRole('button', { name: 'agent 也改了这里' })
      await tag.waitFor()
      expect(await page.getByRole('group', { name: '两份' }).count()).toBe(0)
      await page.keyboard.press('Control+s')
      const card = page.getByRole('group', { name: '两份' })
      await card.waitFor()
      expect(await card.locator('pre').allInnerTexts()).toEqual([
        '  return mine',
        '  return theirs',
      ])
      await card.getByRole('button', { name: side }).click()
      await tag.waitFor({ state: 'detached' })
      await expect.poll(() => disk(page)).toBe(theirs.replace('  return theirs', line))
      await expect.poll(() => lineAt(page, 'return').innerText()).toBe(line)
      await expect.poll(() => page.getByRole('button', { name: '保存' }).isDisabled()).toBe(true)
      await page.close()
    }
  })

  it('keeps the lines read where they are when a file only looked at grows at both ends', async () => {
    const page = await stand.page()
    const lines = Array.from({ length: 400 }, (_, at) => `  "${String(at)} of them": ${String(at)}`)
    const json = (...all: readonly string[]) => `{\n${all.join(',\n')}\n}\n`
    await page.evaluate(
      ([given, mediaType]) => window.lab.open('data.json', given, { mediaType }),
      [json(...lines), 'application/json'] as const,
    )
    await page.locator('.cm-content').waitFor()
    await page.locator('.cm-scroller').evaluate(box => box.scrollTo(0, 3000))
    await lineAt(page, '"170 of them"').waitFor()
    const tops = await watchTop(page, '"170 of them"')
    await write(page, json('  "first": 0', ...lines, '  "last": 1'))
    await expect
      .poll(() => page.evaluate(() => document.querySelector('.cm-lineNumbers')!.textContent))
      .toContain('173')
    await page.waitForTimeout(300)
    expect(await tops()).toHaveLength(1)
  })

  it('keeps the head of a long document in sight, and what is read under it where it is', async () => {
    const page = await stand.page()
    const parts = Array.from({ length: 60 }, (_, at) => `第 ${String(at)} 段，写了一句话。`)
    const text = (...all: readonly string[]) => all.join('\n\n')
    await page.evaluate(
      given => window.lab.open('docs/规则.md', given, { mediaType: 'text/markdown' }),
      text(...parts),
    )
    const pane = page.locator('.pane')
    const part = (at: number) => page.getByText(`第 ${String(at)} 段，`)
    await part(59).waitFor()
    // The passage right under the head is the first one seen; the one behind the head is not.
    const seen = await pane.evaluate(box => {
      box.scrollTo(0, 900)
      const head = box.querySelector('.omne-preview-bar')!.getBoundingClientRect()
      const all = [...box.querySelectorAll('p:not(.omne-preview-name)')]
      const at = all.findIndex(each => each.getBoundingClientRect().bottom > head.bottom)
      const hidden = all[at - 1]!.getBoundingClientRect()
      const top =
        box.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(box).paddingTop)
      return { at, isStuck: head.top === top, isHidden: hidden.bottom > top }
    })
    expect(seen).toMatchObject({ isStuck: true, isHidden: true })
    const name = page.locator('.omne-preview-name strong')
    expect(
      await name.evaluate(own => {
        const { left, top, width, height } = own.getBoundingClientRect()
        return own.contains(document.elementFromPoint(left + width / 2, top + height / 2))
      }),
    ).toBe(true)
    if (shots !== undefined) await page.screenshot({ path: join(shots, 'stuck-head.png') })
    const before = (await part(seen.at).boundingBox())!.y
    await write(page, text(...parts.toSpliced(seen.at, 0, '刚加的一段。')))
    await page.getByText('刚加的一段。').waitFor()
    await page.waitForTimeout(200)
    expect((await part(seen.at).boundingBox())!.y).toBeCloseTo(before, 0)
  })

  it('copies the text and not who changed it', async () => {
    const page = await opened()
    await write(page, IMPORTS + CART)
    await page.locator('.cm-line[data-by="agent"]').waitFor()
    await lineAt(page, 'return sum').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(IMPORTS + CART)
  })

  it('can be left as soon as it lets go, and has the last of what was typed however fast that came', async () => {
    const page = await opened(LONG)
    await clickEnd(page, 'line 3')
    await page.keyboard.type('typed at once', { delay: 0 })
    await page.waitForFunction(() =>
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    )
    await page.reload()
    await page.waitForFunction(() => 'lab' in window)
    await page.evaluate(given => window.lab.open('src/cart.ts', given), LONG)
    await expect.poll(() => lineAt(page, 'line 3').innerText()).toContain('line 3typed at once')
  })

  it('ends a line put in after a lone carriage return as that one, and shows what is typed there', async () => {
    const page = await opened('one\rtwo\nthree\n')
    await lineAt(page, 'two').click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.type('new')
    await page.keyboard.press('Control+s')
    await expect.poll(() => disk(page)).toBe('one\rnew\rtwo\nthree\n')
    expect(await lineAt(page, 'new').innerText()).toBe('new')
  })

  it('has the draft again after the page was closed, merged with what the file became', async () => {
    const page = await opened()
    await clickEnd(page, 'return sum')
    await page.keyboard.type('!')
    await page.waitForTimeout(200)
    await page.reload()
    await page.waitForFunction(() => 'lab' in window)
    await page.evaluate(given => window.lab.open('src/cart.ts', given), IMPORTS + CART)
    await expect.poll(() => lineAt(page, 'return sum').innerText()).toBe('  return sum - off!')
    await lineAt(page, 'expired').waitFor()
    await page.keyboard.press('Control+s')
    await expect.poll(() => disk(page)).toBe(IMPORTS + CART.replace('- off', '- off!'))
    await page.getByText('存上了').waitFor()
    await page.waitForTimeout(200)
    await page.reload()
    await page.waitForFunction(() => 'lab' in window)
    await page.evaluate(given => window.lab.open('src/cart.ts', given), CART)
    await page.locator('.cm-content').waitFor()
    expect(await page.getByRole('button', { name: '保存' }).isDisabled()).toBe(true)
  })

  it.runIf(shots !== undefined)('is looked at, in both themes and at both widths', async () => {
    mkdirSync(shots!, { recursive: true })
    for (const theme of ['light', 'dark'])
      for (const width of [320, 560]) {
        const shot = (page: Page, name: string) =>
          page.screenshot({ path: join(shots!, `${name}-${theme}-${String(width)}.png`) })
        const early = await stand.page({ theme }, width)
        await early.route(/code-editor.*\.js/u, route => route.abort())
        await early.evaluate(given => window.lab.open('src/cart.ts', given), CART)
        await early.locator('textarea').waitFor()
        await shot(early, '0-before-the-editor')
        await early.close()
        const page = await opened(CART, { theme }, width)
        await shot(page, '1-opened')
        await clickEnd(page, 'return sum')
        await page.keyboard.type(' // 不能小于 0')
        await write(page, (IMPORTS + CART).replace('coupon) {\n', `coupon) {\n${EXPIRES}`))
        await lineAt(page, 'if (expired').waitFor()
        await page.waitForTimeout(300)
        await shot(page, '2-lit')
        await page.waitForTimeout(1500)
        await shot(page, '3-both-typing')
        await page.keyboard.press('Control+s')
        await page.getByText('存上了').waitFor()
        await page.waitForTimeout(300)
        await shot(page, '4-saved')
        await page.evaluate(() => window.lab.file().become({ remark: 'agent 下一步会知道' }))
        await shot(page, '4-saved-and-told')
        await page.evaluate(() => window.lab.file().become({ remark: '' }))
        await clickEnd(page, 'return sum')
        await page.keyboard.type('!')
        await write(
          page,
          (await disk(page)).replace('return sum - off', 'return Math.max(0, sum - off)'),
        )
        await page.getByRole('button', { name: 'agent 也改了这里' }).click()
        await page.waitForTimeout(1500)
        await shot(page, '5-overlap')
        await page.getByRole('button', { name: '用我的' }).click()
        await page.keyboard.press('Control+s')
        await page.getByText('存上了').waitFor()
        await write(page, CART)
        await page.getByText('你存的').waitFor()
        await page.waitForTimeout(1500)
        await shot(page, '6-written-over')
        await clickEnd(page, 'return sum')
        await page.keyboard.type('!')
        await page.evaluate(() => window.lab.file().shut())
        await page.waitForTimeout(300)
        await shot(page, '7-shut')
        await page.close()
        const kept = await opened(CART, { theme, kept: 'no' }, width)
        await kept.keyboard.press('Tab')
        await clickEnd(kept, 'return sum')
        await kept.keyboard.type('!')
        await kept.waitForTimeout(300)
        await shot(kept, '8-only-here')
        await kept.evaluate(() => window.lab.file().vanish())
        await kept.getByText('这个文件不在了').waitFor()
        await kept.waitForTimeout(300)
        await shot(kept, '9-gone')
        await kept.close()
        const less = await opened(CART, { theme }, width)
        await write(less, CART.replace('    0,\n', '').replace('sum - off', 'sum'))
        await less.waitForTimeout(1500)
        await shot(less, '10-taken-out')
        await less.close()
        const twice = await stand.page({ theme, places: '2' }, width)
        await twice.evaluate(given => window.lab.open('src/cart.ts', given), CART)
        await clickEnd(twice, 'return sum')
        await twice.keyboard.type('!')
        await twice.waitForTimeout(300)
        await shot(twice, '11-typed-elsewhere')
        await twice.close()
      }
  })
})

describe('what is chosen in a file, for an agent to be pointed at (FV-11)', () => {
  const pointed = (page: Page) => page.evaluate(() => window.lab.pointed())
  const beside = (page: Page) => page.locator('.omne-beside-chosen button')

  it('a press on the number of a line takes it, and a drag the lines it passes; the button stands beside them', async () => {
    const page = await opened()
    expect(await beside(page).count()).toBe(0)
    const number = (line: number) =>
      page.locator('.cm-lineNumbers .cm-gutterElement', {
        hasText: new RegExp(`^${String(line)}$`, 'u'),
      })
    await number(8).hover()
    await page.mouse.down()
    await number(9).hover()
    await page.mouse.up()
    await beside(page).waitFor()
    if (shots !== undefined) await page.screenshot({ path: `${shots}/chosen-lines.png` })
    await beside(page).click()
    expect(await pointed(page)).toEqual([
      {
        text: '  const off = coupon ? coupon.off : 0\n  return sum - off\n',
        lines: { from: 8, to: 9 },
        isDrafted: false,
      },
    ])
    await page.getByRole('button', { name: '指给 agent' }).first().click()
    expect((await pointed(page)).at(-1)).toBe('all')
  })

  it('lines under something typed are told by where they stand in what is saved, and typed ones as typed', async () => {
    const page = await opened()
    await page.locator('.cm-line').first().click()
    await page.keyboard.press('Home')
    await page.keyboard.type('// one')
    await page.keyboard.press('Enter')
    await page.keyboard.type('// two')
    await page.keyboard.press('Enter')
    await lineAt(page, 'return sum').click({ clickCount: 3 })
    await beside(page).click()
    await page.locator('.cm-line').first().click({ clickCount: 3 })
    await beside(page).click()
    const told = await pointed(page)
    expect(told.map(each => each !== 'all' && [each?.lines, each?.isDrafted])).toEqual([
      [{ from: 9, to: 9 }, false],
      [{ from: 1, to: 1 }, true],
    ])
  })

  it('what is read in a drawn document is told by its lines, or by the heading over it', async () => {
    const page = await stand.page()
    await page.evaluate(
      text => window.lab.open('docs/讨论.md', text),
      '# 折扣\n\n满 **100** 减 20。\n\n## 运费\n\n每单一次。\n\n每单一次。\n',
    )
    await page.locator('p', { hasText: '满' }).click({ clickCount: 3 })
    await beside(page).click()
    await page.locator('p', { hasText: '每单' }).last().click({ clickCount: 3 })
    await beside(page).click()
    const told = await pointed(page)
    expect(told.map(each => each !== 'all' && [each?.lines, each?.place])).toEqual([
      [{ from: 3, to: 3 }, undefined],
      [undefined, '「运费」'],
    ])
  })
})

it('stops at the lines it is taken to, lit up for a moment, and again when asked again; past the end at the last', async () => {
  const page = await opened(LONG)
  const lit = page.locator('.omne-code-lit')
  await page.evaluate(() => window.lab.goTo(200, 202))
  await expect.poll(() => lit.allInnerTexts()).toEqual(['line 200', 'line 201', 'line 202'])
  const middle = async (text: string) => {
    const [line, pane] = [
      await lineAt(page, text).boundingBox(),
      await page.locator('.cm-scroller').boundingBox(),
    ]
    return ((line?.y ?? 0) - (pane?.y ?? 0)) / (pane?.height ?? 1)
  }
  expect(await middle('line 200')).toBeGreaterThan(0.3)
  expect(await middle('line 200')).toBeLessThan(0.7)
  await page.locator('.cm-scroller').evaluate(pane => (pane.scrollTop = 0))
  await page.evaluate(() => window.lab.goTo(200, 202))
  await expect.poll(() => lineAt(page, 'line 200').isVisible()).toBe(true)
  await page.evaluate(() => window.lab.goTo(900, 950))
  await expect.poll(() => lineAt(page, 'line 400').isVisible()).toBe(true)
})

it('lit lines look alike though the caret is in one; what is chosen can be read, also once the person writes elsewhere', async () => {
  const page = await opened(LONG)
  const backOf = (selector: string) =>
    page
      .locator(selector)
      .evaluateAll(all => all.map(each => getComputedStyle(each).backgroundColor))
  await lineAt(page, 'line 4').click()
  await page.evaluate(() => window.lab.goTo(3, 4))
  const [first, second] = await backOf('.omne-code-lit')
  expect([first, first]).not.toEqual([undefined, 'rgba(0, 0, 0, 0)'])
  expect(second).toBe(first)
  await expect.poll(() => page.locator('.omne-code-lit').count()).toBe(0)
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+End')
  expect(await backOf('.cm-activeLine')).toEqual(['rgba(0, 0, 0, 0)'])
  const here = await backOf('.cm-selectionBackground')
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await expect.poll(() => backOf('.cm-selectionBackground')).not.toEqual(here)
})
