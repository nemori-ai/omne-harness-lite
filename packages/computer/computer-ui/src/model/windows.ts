import type { ComputerWindows, ComputerWindowView } from '@omne-harness/computer-protocol'
import type { BlockRead, LookAt, NoticeFact } from '@omne-harness/ui-kit'

export type Answer = Readonly<{ outcome: string; body?: unknown }>

/** A call that threw was not answered: what the server did is not known. */
export const sent = (call: () => Promise<Answer>): Promise<Answer> =>
  Promise.resolve()
    .then(call)
    .catch(() => ({ outcome: 'unsent' }))

/** Which window is to be seen: one that waits for the person comes before one the agent is at work in. */
export const WINDOWS: LookAt<ComputerWindowView> = {
  name: ({ window }) => window,
  waits: ({ hold }) => hold.holder === 'person' && hold.asked && !hold.operating,
  works: ({ busy, hold }) => busy && hold.holder === 'agent',
}

export const nameOf = ({ title, app }: Pick<ComputerWindowView, 'title' | 'app'>): string =>
  title || app.name || '没有标题的窗口'

/** What an agent that was sent out goes by; null for the one of the session looked at. */
export const agentOf = (
  { agent, session }: Pick<ComputerWindowView, 'agent' | 'session'>,
  looking: string,
): string | null => (session === looking ? null : (agent ?? '派出的 agent'))

const UNREADABLE = {
  kind: 'unreadable',
  tone: 'caution',
  text: '这台机器的桌面现在读不到',
} as const
function unread(answer: Answer): BlockRead<never> {
  if (answer.outcome === 'denied') return { kind: 'refused', text: '你现在看不了这里的窗口。' }
  if (answer.outcome === 'not-found') return { kind: 'refused', text: '这扇窗已经不在了。' }
  return UNREADABLE
}
export const windowsRead = (answer: Answer): BlockRead<ComputerWindows> =>
  answer.outcome === 'succeeded'
    ? { kind: 'read', value: answer.body as ComputerWindows }
    : unread(answer)
export const windowRead = (answer: Answer): BlockRead<ComputerWindowView> =>
  answer.outcome === 'succeeded'
    ? { kind: 'read', value: answer.body as ComputerWindowView }
    : unread(answer)

const SAID: Readonly<Record<string, NoticeFact>> = {
  'card-waits': { kind: 'refused', text: '答复没有交成，窗口已经还给 agent，再答一次那张卡。' },
  'another-tenant': { kind: 'refused', text: '这台机器的桌面归另一个账户。' },
  denied: { kind: 'refused', text: '你现在不能这样做。' },
  'basis-unavailable': { kind: 'unavailable', text: '这台机器的桌面现在够不着，什么也没变。' },
}
const NOT_KNOWN: NoticeFact = {
  kind: 'unknown',
  text: '不知道成没成，已重新读取，以现在显示的为准。',
}
/** What the person hears after a button; nothing when it was done, which the window itself shows. */
export function turnNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'succeeded' || answer.outcome === 'not-found') return null
  const reason = (answer.body as { reason?: string } | undefined)?.reason
  return SAID[reason ?? answer.outcome] ?? NOT_KNOWN
}

const LOST: NoticeFact = {
  kind: 'unknown',
  text: '刚才的操作不知道到没到，请看画面再接着做。',
}
const USED: Readonly<Record<string, NoticeFact>> = {
  ...SAID,
  'not-taken': { kind: 'refused', text: '刚才的操作窗口没收下，请看画面再试一次。' },
}
/** What the person hears of what they did in the picture; nothing where the window itself shows why not. */
export function usedNotice(answer: Answer): NoticeFact | null {
  if (answer.outcome === 'not-found') return null
  const reason = (answer.body as { reason?: string } | undefined)?.reason
  return reason === 'not-operating' ? null : (USED[reason ?? answer.outcome] ?? LOST)
}
