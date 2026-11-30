/** What a person did with one question: picked an option, wrote words of their own, or left it. */
export type AskAnswer =
  | Readonly<{ kind: 'picked'; label: string }>
  | Readonly<{ kind: 'wrote'; text: string }>
  | Readonly<{ kind: 'none' }>

export type AskQuestion = Readonly<{ title: string; answer: AskAnswer | null }>

/** A call of Ask as a person reads it; `answered` is false while there is no result, or none that reads. */
export type AskRecord = Readonly<{ questions: readonly AskQuestion[]; answered: boolean }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function titlesOf(given: unknown): readonly string[] | null {
  if (!isRecord(given)) return null
  const params = isRecord(given['params']) ? given['params'] : given
  const questions = params['questions']
  if (!Array.isArray(questions) || questions.length === 0) return null
  const titles = questions.map(question =>
    isRecord(question) && typeof question['title'] === 'string' ? question['title'] : null,
  )
  return titles.every(title => title !== null) ? (titles as string[]) : null
}

// The result Ask hands the model (tool-definitions `ask-result.ts`): one line per question, or one line for all.
const NONE_FOR_ALL = new Set([
  'The person declined to reply.',
  'The person did not answer any question.',
  'No selection was made: the question was closed before the person answered.',
])
const SKIPPED = 'no answer (the person skipped this question)'

function quoted(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

function answerOf(line: string, at: number, title: string): AskAnswer | null {
  const head = `Q${at + 1} ${title}: `
  if (!line.startsWith(head)) return null
  const rest = line.slice(head.length)
  if (rest === SKIPPED) return { kind: 'none' }
  if (rest.startsWith('selected ')) {
    const label = quoted(rest.slice('selected '.length))
    return label === null ? null : { kind: 'picked', label }
  }
  if (rest.startsWith('the person wrote: ')) {
    const text = quoted(rest.slice('the person wrote: '.length))
    return text === null ? null : { kind: 'wrote', text }
  }
  return null
}

function answersOf(result: string, titles: readonly string[]): readonly AskAnswer[] | null {
  if (NONE_FOR_ALL.has(result.trim())) return titles.map(() => ({ kind: 'none' }))
  const lines = result.split('\n')
  if (lines.length !== titles.length) return null
  const answers = lines.map((line, at) => answerOf(line, at, titles[at]!))
  return answers.every(answer => answer !== null) ? (answers as AskAnswer[]) : null
}

/** The questions of a call of Ask and, once it has a result, the answers; null when the call does not read as one. */
export function askRecord(given: unknown, result: string | null): AskRecord | null {
  const titles = titlesOf(given)
  if (titles === null) return null
  if (result === null)
    return { questions: titles.map(title => ({ title, answer: null })), answered: false }
  const answers = answersOf(result, titles)
  if (answers === null) return null
  return {
    questions: titles.map((title, at) => ({ title, answer: answers[at]! })),
    answered: true,
  }
}

/** The first question, and how many there are when more than one. */
export function askSummary(record: AskRecord): string {
  const first = record.questions[0]!.title
  const count = record.questions.length
  return count > 1 ? `${first}等 ${count} 题` : first
}

export function answerWords(answer: AskAnswer): string {
  switch (answer.kind) {
    case 'picked':
      return answer.label
    case 'wrote':
      return answer.text
    case 'none':
      return '没有回答'
  }
}
