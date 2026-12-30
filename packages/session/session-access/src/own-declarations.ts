import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { Body } from './answers.ts'
import type { BackgroundCallPorts } from './background-calls.ts'
import { pinSession } from './pin-session.ts'
import { renameSession } from './rename-session.ts'
import {
  liftSessionDenial,
  listSessionDenials,
  type SessionDenialPorts,
} from './session-denials.ts'
import {
  listSessionSettings,
  setSessionSetting,
  type SessionSettingPorts,
} from './session-settings.ts'

type Call = Readonly<{ principal: LoginIdentity }>

/** What a person declares of the session itself: its name, its place in the list, its own settings, and what of it they prohibited here and take back. */
export function ownDeclarationOperations(
  ports: BackgroundCallPorts & SessionSettingPorts & SessionDenialPorts,
) {
  return {
    'rename-session': (call: Call, body: Body<'rename-session'>) =>
      renameSession(ports, call.principal, body),
    'pin-session': (call: Call, body: Body<'pin-session'>) =>
      pinSession(ports, call.principal, body),
    'list-session-settings': (call: Call, body: Body<'list-session-settings'>) =>
      listSessionSettings(ports, call.principal, body),
    'set-session-setting': (call: Call, body: Body<'set-session-setting'>) =>
      setSessionSetting(ports, call.principal, body),
    'list-session-denials': (call: Call, body: Body<'list-session-denials'>) =>
      listSessionDenials(ports, call.principal, body),
    'lift-session-denial': (call: Call, body: Body<'lift-session-denial'>) =>
      liftSessionDenial(ports, call.principal, body),
  }
}
