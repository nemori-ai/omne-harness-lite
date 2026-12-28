import { expect, it } from 'vitest'
import { readShellText } from '../src/shell-output.ts'

const HEAD = [
  'done process={"id":"a"} output_mode=separate stop=not-requested',
  'completed exit={"kind":"code","code":2} duration_ms=5',
  'stdout observed_bytes=9 facility_discarded_bytes=0',
].join('\n')
const section = (stream: string, text: string) =>
  `${stream} facility_gaps=none discarded_observed_bytes=0\n${text}\n`

it('gives what the program printed, and none of the words around it', () => {
  const text = `${HEAD}\n${section('stdout', 'one\ntwo\n')}${section('stderr', '')}${section('terminal', 'x')}`
  expect(readShellText(text)).toEqual({ exitCode: 2, printed: 'one\ntwo\nx' })
})

it('does not take the words around it for what was printed', () => {
  expect(readShellText(HEAD)).toEqual({ exitCode: 2, printed: null })
  expect(readShellText('unknown process={}\noutcome=unknown\n')).toEqual({
    exitCode: null,
    printed: null,
  })
})
