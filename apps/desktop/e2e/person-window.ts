import type { Page } from '@playwright/test'
import { expect } from './desktop.ts'

/** What the person has in front of them, and everything the page keeps on this device. */
// A string, not a function: this file is checked without the DOM's types.
export const seen = (page: Page): Promise<unknown> =>
  page.evaluate(`(() => {
    const shown = document.querySelector('section.shell-page:not([hidden])')
    const active = document.activeElement
    const box = document.querySelector('[role=combobox][aria-label="输入消息"]')
    const kept = Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])
    return {
      page: shown?.getAttribute('data-page') ?? null,
      scroll: shown?.scrollTop ?? null,
      focus: active === null ? null : (active.getAttribute('aria-label') ?? active.tagName),
      text: box?.innerText ?? null,
      selection: [document.getSelection().anchorOffset, document.getSelection().focusOffset],
      theme: document.documentElement.dataset.theme ?? null,
      kept,
    }
  })()`)

/** What is seen once the page settled what it loads: for as long as it is loading, it keeps a mark of its own on this device. */
export async function seenSettled(page: Page): Promise<unknown> {
  await expect
    .poll(async () => JSON.stringify(await seen(page)), { timeout: 30_000 })
    .not.toContain('omne.floor:')
  return seen(page)
}
