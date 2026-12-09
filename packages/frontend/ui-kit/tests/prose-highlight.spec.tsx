// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { Prose } from '../src/index.ts'

afterEach(cleanup)

beforeAll(() => {
  const refused = (): never => {
    throw new EvalError("WebAssembly is refused by the page policy (script-src 'self')")
  }
  for (const name of [
    'compile',
    'compileStreaming',
    'instantiate',
    'instantiateStreaming',
  ] as const)
    Object.defineProperty(WebAssembly, name, { value: refused, configurable: true })
})

it('highlights code where the page policy refuses WebAssembly', async () => {
  const { container } = render(<Prose text={'```ts\nconst answer = 42\n```'} />)
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  const code = () => container.querySelector<HTMLElement>('.omne-code code')
  await waitFor(() => expect(code()?.dataset['highlight']).toBe('ready'), { timeout: 5000 })
  const keyword = [...(code()?.querySelectorAll('span') ?? [])].find(
    span => span.textContent === 'const',
  )
  expect(keyword?.style.color).toBe('var(--omne-code-keyword)')
})
