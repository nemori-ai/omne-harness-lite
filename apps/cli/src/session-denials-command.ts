import { encodeTenantText } from '@omne-harness/public-contract'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { serverOption, type Option } from './command-support.ts'
import type { ExistingCommand } from './session-command.ts'
import { modeTarget, targeted, type ModeTarget, type Targeted } from './session-target.ts'

type Lifting = Targeted &
  Readonly<{ capabilityId: string; enforcementKey: string; target?: string }>

function lifting(values: Option): Lifting | undefined {
  const at = targeted(values)
  const capabilityId = values.get('--capability')
  const enforcementKey = values.get('--gate')
  const target = values.get('--target')
  if (at === undefined || !capabilityId || !enforcementKey) return undefined
  return { ...at, capabilityId, enforcementKey, ...(target === undefined ? {} : { target }) }
}

export const listSessionDenials: ExistingCommand<ModeTarget> = {
  kind: 'existing',
  name: 'list-session-denials',
  accepted: ['--session', '--tenant', serverOption],
  required: ['--session'],
  parse: modeTarget,
  target: ({ session, tenant }) => ({ session, tenant }),
  build: ({ session }, { owner: tenant, newId }) => {
    const messageId = newId()
    const body = { tenant, session }
    return {
      send: link => link.call(sessionProtocol, 'list-session-denials', body, messageId),
      echo: { messageId, tenant: encodeTenantText(tenant) },
    }
  },
}

export const liftSessionDenial: ExistingCommand<Lifting> = {
  kind: 'existing',
  name: 'lift-session-denial',
  accepted: [
    '--session',
    '--tenant',
    '--capability',
    '--gate',
    '--target',
    '--control-id',
    serverOption,
  ],
  required: ['--session', '--capability', '--gate'],
  parse: lifting,
  target: ({ session, tenant }) => ({ session, tenant }),
  build: (parsed, { owner: tenant, newId }) => {
    const messageId = newId()
    const controlId = parsed.controlId ?? newId()
    const { session, capabilityId, enforcementKey, target } = parsed
    const gate = { capabilityId, enforcementKey, ...(target === undefined ? {} : { target }) }
    const body = { tenant, session, controlId, ...gate }
    return {
      send: link => link.call(sessionProtocol, 'lift-session-denial', body, messageId),
      echo: { messageId, controlId, tenant: encodeTenantText(tenant) },
    }
  },
}
