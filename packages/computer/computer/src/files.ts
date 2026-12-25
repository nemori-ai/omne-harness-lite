import type { AppFacts, FileFacts } from './eyes.ts'

const SOURCE = ['public.script', 'public.source-code']
const PROGRAM = ['com.apple.application', 'public.executable']
/** They run, install, set up or lead elsewhere, and the system does not count them among its programs. */
const NAMED_TYPES = [
  'com.apple.terminal.settings',
  'com.apple.terminal.session',
  'com.apple.shortcut',
  'com.apple.installer-package-archive',
  'com.apple.installer-package',
  'com.apple.installer-meta-package',
  'public.disk-image',
  'com.apple.mobileconfig',
  'com.apple.mobileprovision',
  'com.apple.web-internet-location',
  'com.apple.internet-location',
  'com.apple.file-internet-location',
  'com.microsoft.internet-shortcut',
]
const NAMED_ENDINGS =
  /\.(?:app|action|appex|bundle|component|dmg|fileloc|inetloc|iso|kext|mobileconfig|mpkg|pkg|plugin|prefpane|provisionprofile|qlgenerator|saver|scptd|service|shortcut|term|terminal|url|webloc|workflow|xip)$/iu

/** Whether opening this file in this application does more than show it. Scripts are shown by an editor, and run by what
 * runs them; no one of those is used here but the parts of the system that are. */
export function runsWhenOpened({ path, types, opener }: FileFacts, app: AppFacts): boolean {
  const isOne = (of: readonly string[]) => types.some(type => of.includes(type))
  if (NAMED_ENDINGS.test(path) || isOne(NAMED_TYPES)) return true
  if (isOne(SOURCE)) return app.part !== null || app.runsScripts
  // Whatever kind the system adds one day, whoever opens it tells what it is.
  return isOne(PROGRAM) || opener?.runsScripts === true || (opener?.part ?? null) !== null
}
