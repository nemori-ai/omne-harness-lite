import type { Said } from '@omne-harness/guardian-contract'

type Fields = Readonly<Record<string, unknown>>
export const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {}
const listOf = (value: unknown): readonly Fields[] =>
  Array.isArray(value) ? value.map(fieldsOf) : []
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

const QUOTED = /^"(?:[^"\\]|\\.)*"/u
const unquoted = (text: string): string | null => {
  const quoted = QUOTED.exec(text)?.[0]
  return quoted === undefined ? null : (JSON.parse(quoted) as string)
}
const lineOf = (text: string) => text.slice(0, `${text}\n`.indexOf('\n'))

/** Read along the questions that were asked: a title that looks like an answer is passed over as the title it is. */
function* answersTo(questions: readonly Fields[], result: string): Generator<Said> {
  let rest = result
  for (const [at, question] of questions.entries()) {
    const title = textOf(question['title'])
    const head = `Q${String(at + 1)} ${title}: `
    if (!rest.startsWith(head)) return
    rest = rest.slice(head.length)
    const said = /^(?:the person wrote: |selected )/u.exec(rest)?.[0]
    const text = said === undefined ? null : unquoted(rest.slice(said.length))
    if (text !== null) yield { text, answering: title }
    rest = rest.slice(lineOf(rest).length + 1)
  }
}

function* filledIn(form: Fields, result: string): Generator<Said> {
  const title = textOf(form['title'])
  const instead = `Form ${title}: the person did not fill in the form and `
  if (result.startsWith(instead)) {
    const text = unquoted(result.slice(instead.length).replace(/^(?:wrote: |chose )/u, ''))
    if (text !== null) yield { text, answering: title }
    return
  }
  const head = `Form ${title}:\n`
  let rest = result.startsWith(head) ? result.slice(head.length) : ''
  for (const field of listOf(form['fields'])) {
    const name = `${textOf(field['name'])} (${textOf(field['label'])}): `
    if (!rest.startsWith(name)) return
    const value = lineOf(rest.slice(name.length))
    if (value !== 'not filled' && !value.startsWith('secret-ref:'))
      yield { text: unquoted(value) ?? value, answering: textOf(field['label']) }
    rest = rest.slice(name.length + value.length + 1)
  }
}

/** What the person answered to a card of questions or a form. What they chose is said too: the words were put to them. */
export function answersIn(asked: unknown, result: string): readonly Said[] {
  const args = fieldsOf(asked)
  const params = 'params' in args ? fieldsOf(args['params']) : args
  return args['command'] === 'form'
    ? [...filledIn(params, result)]
    : [...answersTo(listOf(params['questions']), result)]
}
