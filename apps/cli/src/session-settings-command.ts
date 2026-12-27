import { encodeTenantText } from '@omne-harness/public-contract'
import type { BodyOf } from '@omne-harness/sdk/core'
import { sessionProtocol, type SessionProtocol } from '@omne-harness/session-protocol'
import { serverOption, type Option } from './command-support.ts'
import { treeOf } from './json-tree.ts'
import type { ExistingCommand } from './session-command.ts'
import { modeTarget, targeted, type ModeTarget, type Targeted } from './session-target.ts'

type SettingChange = BodyOf<SessionProtocol['operations']['set-session-setting']>
type SettingTarget = Targeted & Pick<SettingChange, 'setting' | 'value'>

function settingChange(values: Option): SettingTarget | undefined {
  const target = targeted(values)
  const [providerId, definitionId, item, ...more] = (values.get('--setting') ?? '').split('/')
  const given = values.get('--value')
  if (target === undefined || !providerId || !definitionId || !item || more.length > 0)
    return undefined
  if ((given === undefined) !== values.has('--clear')) return undefined
  const setting = { providerId, definitionId, item }
  if (given === undefined) return { ...target, setting, value: { kind: 'unset' } }
  try {
    return { ...target, setting, value: { kind: 'set', value: treeOf(JSON.parse(given)) } }
  } catch {
    return undefined
  }
}

export const listSessionSettings: ExistingCommand<ModeTarget> = {
  kind: 'existing',
  name: 'list-session-settings',
  accepted: ['--session', '--tenant', serverOption],
  required: ['--session'],
  parse: modeTarget,
  target: ({ session, tenant }) => ({ session, tenant }),
  build: ({ session }, { owner: tenant, newId }) => {
    const messageId = newId()
    const body = { tenant, session }
    return {
      send: link => link.call(sessionProtocol, 'list-session-settings', body, messageId),
      echo: { messageId, tenant: encodeTenantText(tenant) },
    }
  },
}

export const setSessionSetting: ExistingCommand<SettingTarget> = {
  kind: 'existing',
  name: 'set-session-setting',
  accepted: ['--session', '--tenant', '--setting', '--value', '--control-id', serverOption],
  required: ['--session', '--setting'],
  switches: ['--clear'],
  parse: settingChange,
  target: ({ session, tenant }) => ({ session, tenant }),
  build: ({ session, setting, value, ...parsed }, { owner: tenant, newId }) => {
    const messageId = newId()
    const controlId = parsed.controlId ?? newId()
    const body = { tenant, session, controlId, setting, value }
    return {
      send: link => link.call(sessionProtocol, 'set-session-setting', body, messageId),
      echo: { messageId, controlId, tenant: encodeTenantText(tenant) },
    }
  },
}
