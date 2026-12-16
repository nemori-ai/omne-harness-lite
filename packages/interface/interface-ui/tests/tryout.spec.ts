// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { tryout } from '../src/tryout.ts'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('tryout: acting only inside parts drawn by this tenant’s own plugins (IV-8)', () => {
  it('types into inputs, textareas and plain containers, presses keys (Enter, Escape, Tab, Space, letters, arrows) and clicks nested or direct controls', async () => {
    document.body.innerHTML = `
      <button data-omne-part="shell.sidebar.new">新建会话</button>
      <div data-omne-drawn-by="reading-list">
        <form data-omne-part="reading.form">
          <div data-omne-part="reading.wrap">
            <input data-omne-part="reading.input" value="" />
          </div>
          <textarea data-omne-part="reading.notes"></textarea>
          <span data-omne-part="reading.plain"></span>
          <div data-omne-part="reading.box-btn"><button type="button">嵌套按</button></div>
          <button data-omne-part="reading.add" type="button">加入</button>
          <button data-omne-part="reading.add" type="button">加入置顶</button>
          <ul data-omne-part="reading.items"></ul>
        </form>
      </div>
    `
    const form = document.querySelector<HTMLFormElement>('[data-omne-part="reading.form"]')!
    const input = document.querySelector<HTMLInputElement>('[data-omne-part="reading.input"]')!
    const notes = document.querySelector<HTMLTextAreaElement>('[data-omne-part="reading.notes"]')!
    const plain = document.querySelector<HTMLElement>('[data-omne-part="reading.plain"]')!
    const nestedBtn = document.querySelector<HTMLButtonElement>(
      '[data-omne-part="reading.box-btn"] button',
    )!
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-omne-part="reading.add"]')
    const list = document.querySelector<HTMLUListElement>('[data-omne-part="reading.items"]')!
    const keys: string[] = []
    const changes: string[] = []
    let submitted = 0
    let nestedClicks = 0

    form.addEventListener('submit', event => {
      event.preventDefault()
      submitted += 1
    })
    input.addEventListener('change', () => {
      changes.push(`in:${input.value}`)
    })
    notes.addEventListener('change', () => {
      changes.push(`ta:${notes.value}`)
    })
    input.addEventListener('keydown', event => {
      keys.push(`${event.key}:${event.code}:${String(event.keyCode)}`)
    })
    nestedBtn.addEventListener('click', () => {
      nestedClicks += 1
    })
    buttons[1]!.addEventListener('click', () => {
      const li = document.createElement('li')
      li.textContent = `${input.value}|${notes.value}|${plain.textContent ?? ''}`
      list.append(li)
    })

    let tracked = ''
    ;(input as unknown as { _valueTracker?: { setValue(v: string): void } })._valueTracker = {
      setValue(v: string) {
        tracked = v
      },
    }
    let settled = 0
    const outcome = await tryout(
      document,
      [
        { do: 'type', part: 'reading.wrap', text: '' },
        { do: 'type', part: 'reading.wrap', text: '沙丘' },
        { do: 'type', part: 'reading.notes', text: '第一卷' },
        { do: 'type', part: 'reading.plain', text: '批注' },
        { do: 'key', part: 'reading.input', key: 'Enter' },
        { do: 'key', part: 'reading.input', key: 'Escape' },
        { do: 'key', part: 'reading.input', key: 'Tab' },
        { do: 'key', part: 'reading.input', key: ' ' },
        { do: 'key', part: 'reading.input', key: 'a' },
        { do: 'key', part: 'reading.input', key: 'ArrowDown' },
        { do: 'click', part: 'reading.box-btn' },
        { do: 'click', part: 'reading.add', nth: 2 },
      ],
      {
        signal: new AbortController().signal,
        settle: async () => {
          settled += 1
          return true
        },
      },
    )
    expect(outcome).toEqual({ kind: 'done' })
    expect(tracked).toBe('')
    expect(settled).toBe(12)
    expect(submitted).toBe(1)
    expect(nestedClicks).toBe(1)
    expect(changes).toEqual(['in:', 'in:沙丘', 'ta:第一卷'])
    expect(list.textContent).toBe('沙丘|第一卷|批注')
    expect(keys).toEqual([
      'Enter:Enter:13',
      'Escape:Escape:27',
      'Tab:Tab:9',
      ' :Space:32',
      'a:KeyA:97',
      'ArrowDown:ArrowDown:0',
    ])
  })

  it('refuses the whole batch with not-yours and runs zero steps if any step targets a built-in or restyled part', async () => {
    document.body.innerHTML = `
      <button data-omne-part="shell.sidebar.new">新建会话</button>
      <div data-omne-drawn-by="reading-list">
        <button data-omne-part="reading.add" type="button">加入</button>
      </div>
    `
    let pluginClicks = 0
    let shellClicks = 0
    document
      .querySelector('[data-omne-part="reading.add"]')!
      .addEventListener('click', () => (pluginClicks += 1))
    document
      .querySelector('[data-omne-part="shell.sidebar.new"]')!
      .addEventListener('click', () => (shellClicks += 1))

    const outcome = await tryout(
      document,
      [
        { do: 'click', part: 'reading.add' },
        { do: 'click', part: 'shell.sidebar.new' },
      ],
      { signal: new AbortController().signal },
    )
    expect(outcome).toEqual({ kind: 'refused', reason: 'not-yours' })
    expect(pluginClicks).toBe(0)
    expect(shellClicks).toBe(0)
  })

  it('refuses with not-drawn and lists the parts drawn now when a named part or nth copy is absent, hidden, or disappears mid-batch', async () => {
    document.body.innerHTML = `
      <button data-omne-part="shell.sidebar.new">新建会话</button>
      <div data-omne-drawn-by="reading-list">
        <section data-omne-part="reading.page">
          <button data-omne-part="reading.add">加入</button>
          <button data-omne-part="reading.vanish">消失</button>
        </section>
      </div>
      <section hidden><div data-omne-part="reading.secret">隐藏</div></section>
    `
    let clicks = 0
    const addBtn = document.querySelector('[data-omne-part="reading.add"]')!
    const vanishBtn = document.querySelector('[data-omne-part="reading.vanish"]')!
    addBtn.addEventListener('click', () => {
      clicks += 1
      vanishBtn.remove()
    })

    const missing = await tryout(
      document,
      [
        { do: 'click', part: 'reading.add' },
        { do: 'click', part: 'reading.missing' },
      ],
      { signal: new AbortController().signal },
    )
    expect(missing).toEqual({
      kind: 'refused',
      reason: 'not-drawn',
      parts: ['shell.sidebar.new', 'reading.page', 'reading.add', 'reading.vanish'],
    })
    expect(clicks).toBe(0)

    const midBatchGone = await tryout(
      document,
      [
        { do: 'click', part: 'reading.add' },
        { do: 'click', part: 'reading.vanish' },
      ],
      { signal: new AbortController().signal },
    )
    expect(midBatchGone).toEqual({
      kind: 'refused',
      reason: 'not-drawn',
      parts: ['shell.sidebar.new', 'reading.page', 'reading.add'],
    })
  })

  it('captures errors (Error with message, empty Error, string, long message) and returns not-settled when aborted or settle times out', async () => {
    document.body.innerHTML = `
      <div data-omne-drawn-by="reading-list">
        <button data-omne-part="reading.boom" type="button">坏按钮</button>
        <button data-omne-part="reading.empty" type="button">空错</button>
        <button data-omne-part="reading.long" type="button">长错</button>
      </div>
    `
    document.querySelector('[data-omne-part="reading.boom"]')!.addEventListener('click', () => {
      throw new Error('save blew up')
    })
    document.querySelector('[data-omne-part="reading.empty"]')!.addEventListener('click', () => {
      throw new Error('')
    })
    document.querySelector('[data-omne-part="reading.long"]')!.addEventListener('click', () => {
      throw 'x'.repeat(300)
    })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.boom' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'Error: save blew up' })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.empty' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'Error' })

    const longOutcome = await tryout(document, [{ do: 'click', part: 'reading.long' }], {
      signal: new AbortController().signal,
    })
    expect(longOutcome.kind).toBe('done')
    expect((longOutcome as { threw?: string }).threw?.length).toBe(240)

    const aborted = new AbortController()
    aborted.abort()
    expect(
      await tryout(document, [{ do: 'click', part: 'reading.boom' }], { signal: aborted.signal }),
    ).toEqual({ kind: 'not-settled' })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.boom' }], {
        signal: new AbortController().signal,
        settle: async () => false,
      }),
    ).toEqual({ kind: 'not-settled' })
  })
})
