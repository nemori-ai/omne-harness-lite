// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FramedPage, FramedStep } from '../src/framed.ts'
import { measureFramed } from '../src/framed.ts'
import { tryout } from '../src/tryout.ts'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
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
          <span data-omne-part="reading.plain" tabindex="0"></span>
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
    const keyups: string[] = []
    const bubbled: string[] = []
    const focusAtInput: (Element | null)[] = []
    const focusAtKey: (Element | null)[] = []
    const submittedAt: number[] = []
    let submitCancelable = false
    let nestedClicks = 0
    let settled = 0

    document.body.addEventListener('submit', event => {
      submitCancelable = event.cancelable
      event.preventDefault()
      submittedAt.push(settled)
    })
    form.addEventListener('input', event => {
      focusAtInput.push(document.activeElement)
      const el = event.target as HTMLInputElement | HTMLTextAreaElement
      bubbled.push(`input:${el.tagName}:${el.value}:${String(event.bubbles)}`)
    })
    form.addEventListener('change', event => {
      const el = event.target as HTMLInputElement | HTMLTextAreaElement
      bubbled.push(`change:${el.tagName}:${el.value}:${String(event.bubbles)}`)
    })
    form.addEventListener('keydown', event => {
      focusAtKey.push(document.activeElement)
      keys.push(
        `${event.key}:${event.code}:${String(event.keyCode)}:${String(event.bubbles)}:${String(event.cancelable)}`,
      )
      if (event.key === 'Escape') event.preventDefault()
    })
    form.addEventListener('keyup', event => {
      keyups.push(`${event.key}:${String(event.bubbles)}:${String(event.cancelable)}`)
    })
    nestedBtn.addEventListener('click', () => {
      nestedClicks += 1
    })
    buttons[1]!.addEventListener('click', () => {
      const li = document.createElement('li')
      li.textContent = `${input.value}|${notes.value}|${plain.textContent ?? ''}`
      list.append(li)
    })

    const trackedCalls: string[] = []
    ;(input as unknown as { _valueTracker?: { setValue(v: string): void } })._valueTracker = {
      setValue(v: string) {
        trackedCalls.push(v)
      },
    }
    const outcome = await tryout(
      document,
      [
        { do: 'type', part: 'reading.wrap', text: '' },
        { do: 'type', part: 'reading.input', text: '草稿' },
        { do: 'type', part: 'reading.input', text: '草稿' },
        { do: 'type', part: 'reading.wrap', text: '沙丘' },
        { do: 'type', part: 'reading.notes', text: '第一卷' },
        { do: 'type', part: 'reading.plain', text: '批注' },
        { do: 'key', part: 'reading.wrap', key: 'Enter' },
        { do: 'key', part: 'reading.notes', key: 'Enter' },
        { do: 'key', part: 'reading.plain', key: 'Escape' },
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
    expect(outcome).toStrictEqual({ kind: 'done' })
    expect(trackedCalls).toEqual([' ', '', '', '草稿'])
    expect(settled).toBe(15)
    expect(submittedAt).toEqual([6])
    expect(submitCancelable).toBe(true)
    expect(nestedClicks).toBe(1)
    expect(focusAtInput).toEqual([input, input, input, input, notes])
    expect(focusAtKey).toEqual([input, notes, plain, input, input, input, input])
    expect(bubbled).toEqual([
      'input:INPUT::true',
      'change:INPUT::true',
      'input:INPUT:草稿:true',
      'change:INPUT:草稿:true',
      'input:INPUT:草稿:true',
      'change:INPUT:草稿:true',
      'input:INPUT:沙丘:true',
      'change:INPUT:沙丘:true',
      'input:TEXTAREA:第一卷:true',
      'change:TEXTAREA:第一卷:true',
    ])
    expect(list.textContent).toBe('沙丘|第一卷|批注')
    expect(keys).toEqual([
      'Enter:Enter:13:true:true',
      'Enter:Enter:13:true:true',
      'Escape:Escape:27:true:true',
      'Tab:Tab:9:true:true',
      ' :Space:32:true:true',
      'a:KeyA:97:true:true',
      'ArrowDown:ArrowDown:0:true:true',
    ])
    expect(keyups).toEqual([
      'Enter:true:true',
      'Enter:true:true',
      'Escape:true:true',
      'Tab:true:true',
      ' :true:true',
      'a:true:true',
      'ArrowDown:true:true',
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
      <span data-omne-part=""></span>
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

  it('captures errors (Error, empty Error, string, window error/rejection, 240/241 limit), unregisters listeners, and returns not-settled when view is null, aborted, or settle times out', async () => {
    document.body.innerHTML = `
      <div data-omne-drawn-by="reading-list">
        <button data-omne-part="reading.boom" type="button">坏按钮</button>
        <button data-omne-part="reading.empty" type="button">空错</button>
        <button data-omne-part="reading.exact" type="button">满长</button>
        <button data-omne-part="reading.long" type="button">长错</button>
        <button data-omne-part="reading.spaced" type="button">多行错</button>
        <button data-omne-part="reading.win-err" type="button">窗错</button>
        <button data-omne-part="reading.win-msg" type="button">窗文</button>
        <button data-omne-part="reading.win-rej" type="button">拒绝</button>
      </div>
    `
    let stepThrows = false
    const origDispatch = HTMLElement.prototype.click
    vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (this: HTMLElement) {
      if (stepThrows) throw '  two   lines\t\nhere  '
      origDispatch.call(this)
    })

    document.querySelector('[data-omne-part="reading.boom"]')!.addEventListener('click', () => {
      throw new Error('save blew up')
    })
    document.querySelector('[data-omne-part="reading.empty"]')!.addEventListener('click', () => {
      throw new Error('')
    })
    document.querySelector('[data-omne-part="reading.exact"]')!.addEventListener('click', () => {
      window.dispatchEvent(new ErrorEvent('error', { error: 'a'.repeat(240) }))
    })
    document.querySelector('[data-omne-part="reading.long"]')!.addEventListener('click', () => {
      window.dispatchEvent(new ErrorEvent('error', { error: 'x'.repeat(241) }))
    })
    document.querySelector('[data-omne-part="reading.win-err"]')!.addEventListener('click', () => {
      window.dispatchEvent(new ErrorEvent('error', { error: new Error('window fault') }))
    })
    document.querySelector('[data-omne-part="reading.win-msg"]')!.addEventListener('click', () => {
      window.dispatchEvent(new ErrorEvent('error', { message: '  message   only  ' }))
    })
    document.querySelector('[data-omne-part="reading.win-rej"]')!.addEventListener('click', () => {
      const rej = new Event('unhandledrejection') as PromiseRejectionEvent
      Object.assign(rej, { reason: new Error('unhandled promise') })
      window.dispatchEvent(rej)
    })

    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.boom' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'Error: save blew up' })

    const addedError = addSpy.mock.calls.find(c => c[0] === 'error')?.[1]
    const addedRej = addSpy.mock.calls.find(c => c[0] === 'unhandledrejection')?.[1]
    expect(addedError).toBeTypeOf('function')
    expect(addedRej).toBeTypeOf('function')
    expect(removeSpy).toHaveBeenCalledWith('error', addedError)
    expect(removeSpy).toHaveBeenCalledWith('unhandledrejection', addedRej)

    stepThrows = true
    expect(
      await tryout(document, [{ do: 'click', part: 'reading.spaced' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'two lines here' })
    stepThrows = false

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.empty' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'Error' })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.exact' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'a'.repeat(240) })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.long' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: `${'x'.repeat(239)}…` })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.win-err' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'Error: window fault' })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.win-msg' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'message only' })

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.win-rej' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'done', threw: 'Error: unhandled promise' })

    const detached = document.implementation.createHTMLDocument('detached')
    expect(
      await tryout(detached, [{ do: 'click', part: 'reading.boom' }], {
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'not-settled' })

    const aborted = new AbortController()
    aborted.abort()
    addSpy.mockClear()
    removeSpy.mockClear()
    expect(
      await tryout(document, [{ do: 'click', part: 'reading.boom' }], { signal: aborted.signal }),
    ).toEqual({ kind: 'not-settled' })
    expect(removeSpy).toHaveBeenCalledWith(
      'error',
      addSpy.mock.calls.find(c => c[0] === 'error')?.[1],
    )
    expect(removeSpy).toHaveBeenCalledWith(
      'unhandledrejection',
      addSpy.mock.calls.find(c => c[0] === 'unhandledrejection')?.[1],
    )

    expect(
      await tryout(document, [{ do: 'click', part: 'reading.boom' }], {
        signal: new AbortController().signal,
        settle: async () => false,
      }),
    ).toEqual({ kind: 'not-settled' })
  })
})

describe('a page drawn inside a part, which nothing outside can read into', () => {
  const TOOL_CARD = `
    <div data-omne-part="session.turn"><p>先说了一句</p></div>
    <div data-omne-part="session.turn">
      <div data-omne-drawn-by="pay-plan"><iframe title="月供"></iframe></div>
    </div>
  `
  const holding = (names: readonly string[], answers = true) => {
    const steps: FramedStep[] = []
    const held = {
      text: '每月 500',
      controls: names.map(name => ({
        name,
        role: 'button',
        value: '',
        box: { x: 0, y: 0, w: 1, h: 1 },
      })),
      more: 0,
    }
    const page: FramedPage = {
      read: async () => (answers ? held : undefined),
      step: async step => {
        steps.push(step)
        if (!answers) return undefined
        return { ...held, did: names.includes(step.control) ? 'done' : 'missing' }
      },
      faults: () => ['Error: no series'],
    }
    const frame = document.querySelector('iframe')
    return { steps, at: (asked: Element) => (asked === frame ? page : undefined) }
  }
  const { signal } = new AbortController()
  const step = { do: 'type', part: 'session.turn', control: '月份', text: '24' } as const

  it('a step works a control of it in whichever part of that name holds it, though the part around it is the application’s own; whose it is is asked of the frame', async () => {
    document.body.innerHTML = TOOL_CARD
    const { steps, at } = holding(['月份'])
    expect(await tryout(document, [step], { signal, framed: at })).toEqual({ kind: 'done' })
    expect(steps).toEqual([{ do: 'type', control: '月份', text: '24' }])

    document.querySelector('[data-omne-drawn-by]')!.setAttribute('data-omne-drawn-by', '')
    expect(await tryout(document, [step], { signal, framed: at })).toEqual({
      kind: 'refused',
      reason: 'not-yours',
    })
    expect(steps).toHaveLength(1)
  })

  it('a control that is not there ends the steps and names those that are, at most 20, along with an error seen before', async () => {
    document.body.innerHTML = TOOL_CARD
    const names = Array.from({ length: 22 }, (_, index) => `控件${String(index)}`)
    const { steps, at } = holding(names)
    const settle = async (): Promise<boolean> => {
      window.dispatchEvent(new ErrorEvent('error', { error: new Error('drew badly') }))
      return true
    }
    const steppedTo = [{ ...step, control: '控件3' }, step, step]
    const outcome = await tryout(document, steppedTo, { signal, framed: at, settle })
    expect(outcome).toMatchObject({ kind: 'done' })
    const { threw = '' } = outcome as Extract<typeof outcome, { kind: 'done' }>
    expect(threw).toContain('Error: drew badly; step 2 was not done')
    expect(threw).toContain('控件19, and 2 more; the steps after it were not run')
    expect(steps).toHaveLength(2)
  })

  it('a page that does not answer leaves whether it was done not known, and one that is not there is not drawn', async () => {
    document.body.innerHTML = TOOL_CARD
    const outcome = await tryout(document, [step], { signal, framed: holding([], false).at })
    expect(outcome).toMatchObject({ threw: expect.stringContaining('is not known') as string })
    expect(await tryout(document, [step], { signal })).toEqual({
      kind: 'refused',
      reason: 'not-drawn',
      parts: [],
    })
    const { at } = holding(['月份'])
    expect(await tryout(document, [{ ...step, nth: 1 }], { signal, framed: at })).toEqual({
      kind: 'refused',
      reason: 'not-drawn',
      parts: ['session.turn'],
    })
  })

  it('what is drawn now tells what it holds under the part around it; nothing is added where there is none', async () => {
    document.body.innerHTML = TOOL_CARD
    const read = (at?: ReturnType<typeof holding>['at']) => measureFramed(document, {}, at, signal)
    expect((await read(holding(['月份']).at)).framed).toMatchObject([
      { within: 1, label: '月供', answered: true, text: '每月 500', faults: ['Error: no series'] },
    ])
    expect((await read(holding([], false).at)).framed).toMatchObject([
      { answered: false, controls: [] },
    ])
    expect(await read()).not.toHaveProperty('framed')
  })
})
