import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'
import { sameReading } from './same-reading.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-permission-mode' | 'change-permission-mode'>
type Answer<K extends keyof Client> = Awaited<ReturnType<Client[K]>>
export type PermissionMode = Extract<
  Answer<'read-permission-mode'>,
  { outcome: 'succeeded' }
>['body']['mode']

/** The permission mode of one session as Session answered it last. */
export type ModeView =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'read'; mode: PermissionMode; revision: string }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

export const MODE_LABELS: Readonly<Record<PermissionMode, string>> = {
  never: '需要时拒绝',
  auto_permission: '替我审',
  'bypass-permissions': '跳过询问',
}

const REVIEW_TOLD_KEY = 'omne.session.review-told'

/** Whether this device was told what the mode does now; a store that cannot be read means not yet. */
export function isReviewTold(device: () => Storage): boolean {
  try {
    return device().getItem(REVIEW_TOLD_KEY) !== null
  } catch {
    return false
  }
}

export function writeReviewTold(device: () => Storage): void {
  try {
    device().setItem(REVIEW_TOLD_KEY, 'told')
  } catch {
    return
  }
}

// A change that took says nothing: the dropdown shows the mode read again. One not known to have landed is said as
// not known (C2).
export function changeText(answer: Answer<'change-permission-mode'>): string | null {
  switch (answer.outcome) {
    case 'succeeded':
    case 'no-change':
      return null
    case 'conflict':
      return '模式刚在别处改过，再选一次'
    case 'unknown':
      return '不知道改没改成，以现在显示的为准'
    default:
      return refused(answer.outcome, '没有改成：').text
  }
}

/** What a person sees of it: the revision moves with every commit of the session, and only a change is asked by it. */
const faceOf = (view: ModeView): object =>
  view.kind === 'read' ? { kind: view.kind, mode: view.mode } : view

type Entry = { view: ModeView; listeners: Set<() => void> }

// Session is the authority: the store reads the mode again after every change it asks.
export class PermissionModeStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): ModeView {
    return this.entries.get(keyOf(tenant, session))?.view ?? { kind: 'unread' }
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    const key = keyOf(tenant, session)
    const entry = this.entries.get(key) ?? { view: { kind: 'unread' }, listeners: new Set() }
    this.entries.set(key, entry)
    entry.listeners.add(listener)
    return () => entry.listeners.delete(listener)
  }

  async load(tenant: string, session: string): Promise<void> {
    const owner = readTenantText(tenant)
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() => this.client['read-permission-mode']({ tenant: owner, session }))
    this.show(
      tenant,
      session,
      answer.outcome === 'succeeded'
        ? { kind: 'read', ...answer.body }
        : { kind: 'unreadable', reason: answer.outcome },
    )
  }

  async change(tenant: string, session: string, mode: PermissionMode): Promise<string | null> {
    const owner = readTenantText(tenant)
    const shown = this.read(tenant, session)
    if (owner === undefined) return `没有送达：${TENANT_UNREAD}`
    if (shown.kind !== 'read') return '当前模式还没读到，没有改'
    const answer = await notSent(() =>
      this.client['change-permission-mode']({
        tenant: owner,
        session,
        mode,
        expectedRevision: shown.revision,
      }),
    )
    await this.load(tenant, session)
    return changeText(answer)
  }

  private show(tenant: string, session: string, view: ModeView): void {
    const entry = this.entries.get(keyOf(tenant, session))
    if (entry === undefined) return
    const shown = entry.view
    entry.view = view
    if (sameReading(faceOf(shown), faceOf(view))) return
    for (const listener of entry.listeners) listener()
  }
}

const keyOf = (tenant: string, session: string): string => JSON.stringify([tenant, session])
