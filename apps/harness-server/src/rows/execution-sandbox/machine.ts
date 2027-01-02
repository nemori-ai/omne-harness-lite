import { mkdir } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  createListeningReader,
  installedPlaces,
  isOwnProcess,
  secretPlaces,
  type SandboxMachine,
} from '@omne-harness/execution-environment-sandbox'
import { tenantCodec } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool/digest'
import { workspaceToolsIn } from '../tool-host/script-host.ts'
import type { SandboxConfig } from './config.ts'

/** What a command meets here. A server started with another HOME still hides what the person keeps in their own. */
export function machineOf(ctx: Context, config: SandboxConfig): SandboxMachine {
  const home = homedir()
  return {
    home,
    get hidden() {
      // What lies out of sight comes before what is installed: a copy of a tool a workspace brings is kept in there and is read all the same.
      const shown = [...config.own.shown, workspaceToolsIn(ctx)]
      const mayHold = [...config.own.worked, config.cacheDirectory]
      return [
        ...[...new Set([home, userInfo().homedir])].flatMap(secretPlaces),
        ...config.secrets.map(root => ({ root, as: 'refused' }) as const),
        ...config.own.roots.map(root => ({ root, as: 'absent', shown, mayHold }) as const),
      ]
    },
    get installed() {
      return [...installedPlaces(home), workspaceToolsIn(ctx), ...config.installed]
    },
    async cacheOf(tenant) {
      const whose = tenantCodec.encode(tenant)
      if (!whose.ok) return null
      const at = join(config.cacheDirectory, canonicalDigest(whose.value).slice(7, 23))
      // From inside a sandbox the directory it lies in is out of sight, so no program there can make it.
      return mkdir(at, { recursive: true, mode: 0o700 }).then(
        () => at,
        () => null,
      )
    },
    listening: createListeningReader(),
    isOwn: isOwnProcess,
  }
}
