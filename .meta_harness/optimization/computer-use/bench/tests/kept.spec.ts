import { expect, it } from 'vitest'
// @ts-expect-error The scripts of a guest are plain JavaScript.
import { markOf, withKept } from '../rig/in-guest/kept.mjs'

const ID = 'a'.repeat(24)
const kept = (name: string): string =>
  name === 'words.json'
    ? JSON.stringify({
        instructions: 'Start so.',
        tools: [{ name: 'repl', description: 'All of it.' }],
      })
    : `data:image/jpeg;base64,${name}`
const output = (text: string) => ({ type: 'function_call_output', call_id: 'c', output: text })

it('puts a picture right after the result that showed it, as omne puts its own', () => {
  const body = { input: [output(`seen ${markOf(ID)}`), output('nothing to see')], tools: [] }
  expect(withKept(body, 'mcp__x', kept).input).toEqual([
    body.input[0],
    {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_image', image_url: `data:image/jpeg;base64,${ID}` }],
    },
    body.input[1],
  ])
})

it('gives the tool all that its maker says of it, and no other tool anything', () => {
  const tools = [
    { name: 'mcp__x', description: 'Short.' },
    { name: 'other', description: 'Other.' },
  ]
  const { tools: told } = withKept({ input: [], tools }, 'mcp__x', kept)
  expect(told[0].description).toBe('Short.\n\nIn its own words:\n\nStart so.\n\nrepl: All of it.')
  expect(told[1]).toEqual(tools[1])
})

it('refuses a request of a shape it does not know', () => {
  expect(() => withKept({ messages: [], tools: [] }, 'mcp__x', kept)).toThrow('pictures')
})
