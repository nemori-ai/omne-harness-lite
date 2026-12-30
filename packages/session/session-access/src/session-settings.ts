import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import {
  readJsonText,
  writeJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  settingItem,
  type SessionAccess,
  type SessionFailure,
  type SettingName,
} from '@omne-harness/session-contract'
import {
  commitCall,
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import { controlOperation, loginEntryOrigin } from './derivation.ts'
import type {
  OpenedWork,
  PrincipalFact,
  SessionSetting,
  SessionSettings,
  SettingPresence,
} from './ports.ts'

export type SessionSettingPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  factOf(principal: Principal): PrincipalFact | undefined
  openedWork: () => OpenedWork | undefined
  sessionSettings: () => SessionSettings | undefined
}>

type WireSetting = Extract<
  Answer<'list-session-settings'>,
  { outcome: 'succeeded' }
>['body']['settings'][number]

/** Wider than the budget a declaration of settings is held to. */
const LIMITS: JsonLimits = {
  maxBytes: 1_048_576,
  maxDepth: 64,
  maxItems: 65_536,
  maxMembers: 65_536,
  maxStringLength: 1_048_576,
  maxNumberLength: 64,
}
function treeOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new TypeError(`a setting is no JSON: ${read.kind}`)
  return read.value
}

const presenceOf = (presence: SettingPresence) =>
  presence.kind === 'unset' ? presence : { kind: 'set' as const, value: treeOf(presence.value) }

function wireOf(setting: SessionSetting): WireSetting {
  const { providerId, definitionId, itemId } = setting.name
  const { title, purpose, appliesAt, consequence, locked, opening } = setting
  return {
    setting: { providerId, definitionId, item: itemId },
    title,
    purpose,
    appliesAt,
    consequence,
    locked,
    valueSchema: treeOf(setting.valueSchema),
    own: presenceOf(setting.own),
    outer: presenceOf(setting.outer),
    effective: {
      value: presenceOf(setting.effective.value),
      source: setting.effective.source,
    },
    ...(opening === undefined ? {} : { opening }),
  }
}

type Settings = Readonly<{ settings: readonly SessionSetting[] }>

/** What a session may set of its own, as it stands now. */
async function settingsNow(
  ports: SessionSettingPorts,
  access: SessionAccess<Principal>,
): Promise<Settings | Readonly<{ failure: SessionFailure }> | Refusal> {
  const read = ports.openedWork()
  const settings = ports.sessionSettings()
  if (read === undefined || settings === undefined) return UNAVAILABLE
  const work = await readCall(() => read(access))
  if (work === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in work) return work
  const now = await readCall(() => settings.read(access.tenant, work.ok))
  return now === 'basis-unavailable' || now === undefined ? UNAVAILABLE : { settings: now }
}

export async function listSessionSettings(
  ports: SessionSettingPorts,
  login: LoginIdentity,
  body: Body<'list-session-settings'>,
): Promise<Answer<'list-session-settings'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const now = await settingsNow(ports, admitted.access)
  if ('outcome' in now) return now
  if ('failure' in now) return refused('list-session-settings', now.failure)
  return { outcome: 'succeeded', body: { settings: now.settings.map(wireOf) } }
}

type Value = Body<'set-session-setting'>['value']

/** Why this value cannot be set for the session; null when it can. Clearing is never held back by a lock. */
function barOf(
  settings: readonly SessionSetting[],
  name: SettingName,
  value: Value,
): Answer<'set-session-setting'> | null {
  const setting = settings.find(each => settingItem(each.name) === settingItem(name))
  if (setting === undefined) return { outcome: 'not-found', body: {} }
  if (value.kind === 'unset') return null
  if (setting.locked) return { outcome: 'not-writable', body: { reason: 'locked' } }
  return setting.takes(JSON.parse(writeJsonText(value.value)))
    ? null
    : { outcome: 'invalid', body: {} }
}

/** A person sets one setting for this session alone, or clears it: a declaration in its log, as a pin is. */
export async function setSessionSetting(
  ports: SessionSettingPorts,
  login: LoginIdentity,
  body: Body<'set-session-setting'>,
): Promise<Answer<'set-session-setting'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const now = await settingsNow(ports, access)
  if ('outcome' in now) return now
  if ('failure' in now) return refused('set-session-setting', now.failure)
  const { controlId, setting, value } = body
  const { providerId, definitionId, item } = setting
  const name = { providerId, definitionId, itemId: item }
  const bar = barOf(now.settings, name, value)
  if (bar !== null) return bar
  const result = await commitCall(() =>
    faces.management.change({
      ...access,
      operation: controlOperation(caller.login, tenantText, access.session, controlId),
      declaration: {
        kind: 'declaration',
        item: settingItem(name),
        value: value.kind === 'set' ? value.value : null,
        basis: loginEntryOrigin(caller.account, caller.login),
      },
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('set-session-setting', result.failure)
  return { outcome: 'succeeded', body: { controlId } }
}
