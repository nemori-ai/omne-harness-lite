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

const FILES = [
  ['src/cart.ts', 'file', 'open'],
  ['src/coupon.ts', 'file', 'changed'],
  ['docs', 'folder', null],
  ['docs/coupons.md', 'file', null],
  ['src/shipping.ts', 'file', null],
] as const
type Asked = Parameters<SessionDriver['findMentions']>[1]

function thingsFor({ words, within }: Asked) {
  const inside = within === undefined ? '' : `${within.identity}/`
  const sought = words.toLowerCase()
  return FILES.flatMap(([path, icon, why]) => {
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (!path.startsWith(inside) || !path.slice(inside.length).toLowerCase().includes(sought))
      return []
    return [
      {
        source: 'workspace',
        identity: path,
        version: null,
        shown: `@${name}`,
        name,
        kind: icon === 'folder' ? 'directory' : 'file',
        icon,
        directory: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
        workspace: 'shop',
        match: sought === '' ? null : name.startsWith(sought) ? 'name-start' : 'path',
        why: sought === '' ? why : null,
        opens: icon === 'folder',
        ignored: false,
        link: false,
      } as const,
    ]
  })
}
const OUTSIDE = {
  thing: { ...thingsFor({ words: 'docs' } as Asked)[0]!, identity: 'site', name: 'docs-site' },
  attach: { workspace: 'ws_2', instance: 'in_2' },
  holds: null,
}

const sent: string[] = []
const pointedAt: (readonly string[])[] = []
let answersAfter: Promise<void> = Promise.resolve()
class Recorded extends SessionDriver {
  override async send({ words, mentions = [] }: Outgoing): Promise<void> {
    sent.push(words.text)
    pointedAt.push(mentions.map(({ identity, version }) => `${identity} ${String(version)}`))
  }
  override async findMentions(_session: string, asked: Asked) {
    await answersAfter
    const answer = {
      kind: 'found',
      things: thingsFor(asked),
      unattached: asked.words === 'docs' ? [OUTSIDE] : [],
      missing: [],
      end: { kind: 'all' },
    } as const
    const sources = [{ source: 'workspace', title: '工作区', icon: 'folder', answer }]
    return { outcome: 'succeeded', body: { sources } } as const
  }
  override async locateMention(
    _session: string,
    at: Parameters<SessionDriver['locateMention']>[1],
  ) {
    const thing = thingsFor({ words: '' } as Asked).find(
      ({ identity }) => 'identity' in at && identity === at.identity,
    )
    const found = thing === undefined ? null : { ...thing, version: 'sha256:9' }
    return { outcome: 'succeeded', body: { thing: found } } as const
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
  pointedAt: () => pointedAt,
  /** Nothing is found until the returned function is called. */
  holdFinding: () => {
    let release: () => void = () => undefined
    answersAfter = new Promise(resolve => (release = resolve))
    Object.assign(window, { release })
  },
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
