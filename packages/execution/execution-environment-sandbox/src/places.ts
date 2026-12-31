import { join } from 'node:path'
import type { HiddenPlace } from './rules.ts'

/** The keys and sign-ins of a person, by where programs of macOS keep them. A tool asks for its own file and does without
 *  when it is `absent`; told `refused` it gives up. */
const SECRETS: Readonly<Record<'refused' | 'absent', readonly string[]>> = {
  refused: [
    '.ssh',
    '.gnupg',
    '.password-store',
    '.bash_history',
    '.zsh_history',
    '.zsh_sessions',
    '.node_repl_history',
    '.python_history',
    'Library/Keychains',
    'Library/Cookies',
    'Library/Safari',
    'Library/Messages',
    'Library/Mail',
    'Library/Containers/com.apple.Safari',
    'Library/Application Support/Google',
    'Library/Application Support/Chromium',
    'Library/Application Support/BraveSoftware',
    'Library/Application Support/Microsoft Edge',
    'Library/Application Support/Firefox',
    'Library/Application Support/Arc',
    'Library/Application Support/Vivaldi',
    'Library/Application Support/com.operasoftware.Opera',
    'Library/Application Support/1Password',
    'Library/Application Support/Bitwarden',
    'Library/Group Containers/2BUA8C4S2C.com.1password',
  ],
  absent: [
    '.aws',
    '.azure',
    '.config/gcloud',
    '.config/doctl',
    '.kube',
    '.docker/config.json',
    '.config/gh',
    '.config/hub',
    '.config/glab-cli',
    '.config/git/credentials',
    '.git-credentials',
    '.netrc',
    '.npmrc',
    '.config/pnpm/rc',
    '.yarnrc.yml',
    '.pypirc',
    '.gem/credentials',
    '.bundle/config',
    '.cargo/credentials',
    '.cargo/credentials.toml',
    '.m2/settings.xml',
    '.gradle/gradle.properties',
    '.terraform.d/credentials.tfrc.json',
    '.vault-token',
    '.config/op',
    '.claude/.credentials.json',
    '.codex/auth.json',
    '.gemini/oauth_creds.json',
  ],
}

export const secretPlaces = (home: string): readonly HiddenPlace[] => [
  { root: '/Library/Keychains', as: 'refused' },
  ...(['refused', 'absent'] as const).flatMap(as =>
    SECRETS[as].map(place => ({ root: join(home, place), as })),
  ),
]

/** What a program needs of the machine to start at all, and where tools are installed. */
export const installedPlaces = (home: string): readonly string[] => [
  '/bin',
  '/sbin',
  '/usr',
  '/opt',
  '/System',
  '/Library',
  '/Applications',
  '/dev',
  '/private/etc',
  '/private/var/db',
  '/private/var/select',
  ...['bin', 'go', 'Library/pnpm', 'Library/Python', 'Library/Android', 'Applications'].map(place =>
    join(home, place),
  ),
]

/** Below a git directory: run by git itself, whoever calls it next. */
export const KEPT_IN_GIT: readonly string[] = ['hooks', 'config', 'config.worktree']
