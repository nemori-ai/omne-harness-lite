import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentMark } from '../src/index.ts'

it.each([
  [0.2, 'style="left:20%;top:50%"', 'data-before="false"'],
  [0.9, 'style="right:10%;top:50%"', 'data-before="true"'],
])('keeps its words inside the picture at %s of its width', (left, where, side) => {
  const drawn = renderToStaticMarkup(<AgentMark left={left} top={0.5} />)
  expect(drawn).toContain(where)
  expect(drawn).toContain(side)
})
