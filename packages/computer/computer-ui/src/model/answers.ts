import type { KeepOutAnswer } from '@omne-harness/computer-protocol'
import type { BlockRead } from '@omne-harness/ui-kit'

const WHY: Readonly<Record<string, string>> = {
  locked: '这台机器锁着屏，解锁之后才列得出应用。',
  'another-user': '这台机器现在是另一个登录用户在用，列不出应用。',
  'another-server': '这台机器的桌面正被另一个 omne 用着，列不出应用。',
  'another-tenant': '这台机器的桌面归另一个账户，这里的名单用不上。',
  'list-unread': '你选过的「始终禁止」现在读不出来。',
  helper: '看桌面的助手没有应答。',
  unsupported: '这台机器的系统还不支持。',
}

/** The answer of the read as a block tells it. A call that threw was not answered. */
export async function keepOutRead(
  call: () => Promise<Readonly<{ outcome: string; body?: unknown }>>,
): Promise<BlockRead<KeepOutAnswer>> {
  const answer = await call().catch(() => ({ outcome: 'unsent', body: undefined }))
  if (answer.outcome === 'succeeded') return { kind: 'read', value: answer.body as KeepOutAnswer }
  if (answer.outcome === 'denied') return { kind: 'refused', text: '你看不了这台机器上的应用。' }
  const reason = (answer.body as { reason?: string } | undefined)?.reason ?? ''
  const text = WHY[reason] ?? '应用的清单现在读不出来。'
  return { kind: 'unreadable', tone: 'caution', text }
}
