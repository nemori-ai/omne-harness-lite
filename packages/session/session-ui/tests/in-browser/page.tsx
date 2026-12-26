import { AppTooltipProvider } from '@omne-harness/ui-kit'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { NO_ASSIST, type Assist, type ComposerHelper } from '../../src/model/composer-assistant.ts'
import { ComposerDraftStore } from '../../src/model/composer-drafts.ts'
import { ComposerHandles } from '../../src/model/composer-handles.ts'
import { SessionDriver, type Outgoing } from '../../src/model/session-driver.ts'
import { INITIAL, step } from '../../src/model/session-machine.ts'
import type { Pointed } from '../../src/model/words.ts'
import { Composer, ComposerKeysContext } from '../../src/view/composer.tsx'

const asked = new URLSearchParams(location.search)
document.documentElement.dataset['theme'] = asked.get('theme') ?? 'light'

const { state } = step(INITIAL, { kind: 'open-session', session: 'ses_a' })
if (state.kind !== 'open') throw new Error('no session is open')

const sent: string[] = []
class Recorded extends SessionDriver {
  override async send({ words }: Outgoing): Promise<void> {
    sent.push(words.text)
  }
}
const driver = new Recorded({ client: {} as never, tenant: 'tenant' as never })
const handles = new ComposerHandles()
const drafts = new ComposerDraftStore()

/** Marks the command at the head as it is typed, and has the rest of its name ready. */
function helper(): ComposerHelper {
  const listeners = new Set<() => void>()
  let shown: Assist = NO_ASSIST
  let isComposing = false
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: () => shown,
    input(text) {
      const to = /^\/[a-z]*/u.exec(text)?.[0].length ?? 0
      shown = {
        ...NO_ASSIST,
        marks: to === 0 ? [] : [{ from: 0, to, tone: 'command', label: '命令' }],
        ghost: text === '/pl' && !isComposing ? 'an <目标>' : '',
      }
      for (const listener of listeners) listener()
    },
    composing: on => void (isComposing = on),
    key: key => (key === 'tab' ? { kind: 'edit', text: '/plan ', caret: 6 } : { kind: 'pass' }),
    take: () => ({ kind: 'held' }),
    literal: text => text,
    refused: () => undefined,
    close: () => undefined,
  }
}
const assistant = { open: helper }
const attachments = () => null

const lab = {
  sent: () => sent,
  point: (...pointed: Pointed[]) => handles.current()?.point(pointed),
  /** A message sent before is not taken after all. */
  giveBack: (text: string) => {
    const ids = { acceptId: crypto.randomUUID(), inputId: 'input' }
    drafts.desk.sent('tenant', 'ses_a', { ...ids, words: { text, chips: [] }, attachments: [] })
    drafts.desk.putBack('tenant', 'ses_a', ids.acceptId, { why: null })
  },
  write: (text: string) => handles.current()?.write(text),
}
export type Lab = typeof lab
Object.assign(window, { lab })

function Page() {
  const [keys] = useState(() => ({
    handles,
    wayOf: (press: { key: string; shiftKey: boolean }) =>
      press.key === 'Enter' && !press.shiftKey ? ('send' as const) : null,
    keyOf: () => null,
  }))
  return (
    <ComposerKeysContext.Provider value={keys}>
      <Composer
        state={state as typeof state & { kind: 'open' }}
        claim
        driver={driver}
        scope="tenant"
        status={null}
        waiting={0}
        drafts={drafts}
        attachments={attachments}
        assistant={{ get: () => assistant, subscribe: () => () => undefined }}
      />
    </ComposerKeysContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppTooltipProvider>
      <Page />
    </AppTooltipProvider>
  </StrictMode>,
)
