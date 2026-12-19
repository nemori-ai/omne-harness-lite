/** What a jump to the conversation page names: a session, and a run of it to stand at the start of. */
export type ConversationSubject = Readonly<{ session: string; run?: string }>

export function writeConversationSubject({ session, run }: ConversationSubject): string {
  return JSON.stringify(run === undefined ? { session } : { session, run })
}

const named = (value: unknown): value is string => typeof value === 'string' && value !== ''
const PLAIN_SESSION_ID = /^[A-Za-z0-9_-]{3,128}$/u

function readPlainSessionId(text: string): ConversationSubject | null {
  const trimmed = text.trim()
  return PLAIN_SESSION_ID.test(trimmed) ? { session: trimmed } : null
}

function readSubjectRecord(value: unknown): ConversationSubject | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { session, run } = value as Readonly<Record<string, unknown>>
  if (!named(session)) return null
  if (run === undefined) return { session }
  return named(run) ? { session, run } : null
}

// Accepts JSON '{"session":"<id>","run"?: "<id>"}' or a plain session id text; other text reads as no subject.
export function readConversationSubject(text: string): ConversationSubject | null {
  try {
    return readSubjectRecord(JSON.parse(text))
  } catch {
    return readPlainSessionId(text)
  }
}
