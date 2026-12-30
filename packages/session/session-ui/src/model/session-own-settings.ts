import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'list-session-settings' | 'set-session-setting'>
type Answer<K extends keyof Client> = Awaited<ReturnType<Client[K]>>
export type OwnSetting = Extract<
  Answer<'list-session-settings'>,
  { outcome: 'succeeded' }
>['body']['settings'][number]
type Presence = OwnSetting['own']

/** Sets one of them for every session of the tenant; null when it holds, else the outcome. Offered by the module that owns the settings of a tenant. */
export type GeneralSettings = Readonly<{
  set(
    tenant: string,
    setting: OwnSetting['setting'],
    value: Readonly<{ kind: 'boolean'; value: boolean }>,
  ): Promise<string | null>
}>

export type SwitchPick = 'outer' | 'on' | 'off'
/** A setting that is on or off, as the menu of a session offers it. */
export type SwitchChoice = Readonly<{
  setting: OwnSetting
  pick: SwitchPick
  now: string
  outer: string
}>

const KEYED = ({ providerId, definitionId, item }: OwnSetting['setting']): string =>
  JSON.stringify([providerId, definitionId, item])
export const settingKey = (setting: OwnSetting): string => KEYED(setting.setting)

function flipOf(presence: Presence): boolean | undefined {
  return presence.kind === 'set' && presence.value.kind === 'boolean'
    ? presence.value.value
    : undefined
}
const wordOf = (presence: Presence): string => (flipOf(presence) === true ? '开' : '关')

function isSwitch({ valueSchema }: OwnSetting): boolean {
  if (valueSchema.kind !== 'object') return false
  const type = valueSchema.entries.find(({ key }) => key === 'type')?.value
  return type?.kind === 'string' && type.value === 'boolean'
}

export const switchesOf = (settings: readonly OwnSetting[]): readonly SwitchChoice[] =>
  settings.filter(isSwitch).map(setting => {
    const own = flipOf(setting.own)
    return {
      setting,
      pick: own === undefined ? 'outer' : own ? 'on' : 'off',
      now: wordOf(setting.effective.value),
      outer: wordOf(setting.outer),
    }
  })

const VALUE: Readonly<Record<SwitchPick, Presence>> = {
  outer: { kind: 'unset' },
  on: { kind: 'set', value: { kind: 'boolean', value: true } },
  off: { kind: 'set', value: { kind: 'boolean', value: false } },
}

const NOT_SET = '没有改成：'
function changeText(answer: Answer<'set-session-setting'>): string | null {
  switch (answer.outcome) {
    case 'succeeded':
      return null
    case 'not-writable':
      return '没有改成：上层锁住了这一项'
    case 'not-found':
      return '没有改成：这一项不再能只对一段对话设'
    case 'unknown':
      return '不知道改没改成，以现在显示的为准'
    default:
      return refused(answer.outcome, NOT_SET).text
  }
}

/** What a session has set of its own. Session is the authority: the menu reads it each time it opens. */
export class SessionOwnSettings {
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  /** The settings that are on or off; an outcome code where they cannot be read. */
  async read(tenant: string, session: string): Promise<readonly SwitchChoice[] | string> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return 'invalid'
    const answer = await notSent(() =>
      this.client['list-session-settings']({ tenant: owner, session }),
    )
    return answer.outcome === 'succeeded' ? switchesOf(answer.body.settings) : answer.outcome
  }

  /** Null: done; a text: why it was not, in the words a person reads. */
  async set(
    tenant: string,
    session: string,
    { setting }: OwnSetting,
    pick: SwitchPick,
  ): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `${NOT_SET}${TENANT_UNREAD}`
    const controlId = crypto.randomUUID()
    const body = { tenant: owner, session, controlId, setting, value: VALUE[pick] }
    return changeText(await notSent(() => this.client['set-session-setting'](body)))
  }
}
