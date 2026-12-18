// What a point's own example really gives must fit that point's shape: a shape that omits a field
// the example returns refuses a member written exactly as the point says to write it.
import { misfit, misfitText, type Shape } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { shellContracts } from '@omne-harness/shell-contract'

/** Enough of React for an example to call: it only needs createElement to give something back. */
const REACT = Object.freeze({ createElement: (...args: unknown[]) => ({ args }) })

type Member = Readonly<{
  point: string
  key?: string
  module?: string
  export?: string
  data?: unknown
}>

/** An example is one member, then `<file>:`, then that file. Undefined when it names no file. */
function moduleOf(example: string): Readonly<{ member: Member; code: string }> | undefined {
  const lines = example.split('\n')
  let member: Member
  try {
    member = JSON.parse(lines[0] ?? '') as Member
  } catch {
    return undefined
  }
  const at = lines.findIndex(
    line => line.endsWith(':') && line.startsWith(member.module ?? '\u0000'),
  )
  if (member.module === undefined || at < 0) return undefined
  return { member, code: lines.slice(at + 1).join('\n') }
}

async function gaveOf(code: string, name: string): Promise<unknown> {
  const url = `data:text/javascript,${encodeURIComponent(code)}`
  const loaded = (await import(/* @vite-ignore */ url)) as Readonly<Record<string, unknown>>
  const made = loaded[name]
  if (typeof made !== 'function') throw new Error(`the example exports no ${name}`)
  return (made as (given: object) => unknown)(
    Object.freeze({ React: REACT, shell: Object.freeze({}) }),
  )
}

it('every shell place whose example is code: what that code gives fits the shape of its point', async () => {
  const wrong: string[] = []
  let checked = 0
  for (const contract of shellContracts) {
    const read = moduleOf(contract.example)
    const shape = contract.item.shape as Shape | undefined
    if (read === undefined || shape === undefined) continue
    checked += 1
    const gave = await gaveOf(read.code, read.member.export ?? '')
    const unfit = misfit(shape, gave)
    if (unfit !== null) wrong.push(`${contract.name}: ${misfitText(unfit)}`)
  }
  expect(wrong, 'a point whose own example does not fit its own shape').toEqual([])
  expect(checked, 'the places whose example is code are really checked').toBeGreaterThan(3)
})
