import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { createHostFiles, hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { originRef } from '@omne-harness/execution-environment-contract'
import {
  guardianPlugin,
  type GuardianHost,
  type RunsWhat,
  type SessionAt,
} from '@omne-harness/guardian-plugin/cordis'
import {
  storageKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { pinnedFiles, type ToolCallDirectory } from '@omne-harness/tool-contract'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../entry/tenant-domain-scanner.ts'
import { runTimeOf } from '../entry/time.ts'
import { pinnedDirectory, sessionWorkReaderOf } from '../entry/tool-requests.ts'
import { filesInNews } from '@omne-harness/session-adapters'
import { WORKSPACE_CHANGES_SOURCE } from '@omne-harness/session-adapters/cordis'
import { localityKey } from '../locality/index.ts'
import { FROM_HERE } from '../rows/workspace/contents-reach.ts'
import { sessionWorkingDirectoryKey } from '../rows/session-ad03/working-directory.ts'
import { cameFrom } from './guardian/came-from.ts'
import { runsWhat, type ReadText } from './guardian/runs-what.ts'
import { pluginHost } from './host.ts'

const shared = pluginHost('guardian')
const NOTHING: RunsWhat = { scripts: [], addresses: [] }

/** Where a command of this session works now, and what it may read there. */
async function placeOf(ctx: Context, at: SessionAt): Promise<ToolCallDirectory | null> {
  const issued = await shared.workPrincipals(ctx)?.forSession({ actor: 'coordinator', ...at })
  if (issued === undefined || 'failure' in issued) return null
  const access = { principal: issued.ok, ...at }
  const work = await sessionWorkReaderOf(ctx)(access)
  if (work === undefined || 'failure' in work) return null
  const directories = ctx.get(sessionWorkingDirectoryKey, false)
  const held = await directories?.inForce({ ...access, snapshot: work.ok })
  if (held === undefined || 'unavailable' in held) return null
  const placed = pinnedDirectory(held)
  return 'ok' in placed && placed.ok.kind === 'pinned' ? (placed.ok.directory ?? null) : null
}

/** Text as this place lets a command read it. */
function readerOf(place: ToolCallDirectory): ReadText {
  const files = createHostFiles(pinnedFiles(place))
  const decoder = new TextDecoder('utf-8', { fatal: true })
  return async (path, mostBytes) => {
    try {
      const named = await hostObjectToken(path)
      const request = { ...FROM_HERE, origin: originRef('guardian'), path, named }
      const read = await files.read({ ...request, limitBytes: mostBytes })
      if (read.kind !== 'done' || !read.value.eof) return null
      const text = decoder.decode(read.value.bytes)
      return text.includes('\0') ? null : text
    } catch {
      return null
    }
  }
}

const two = (value: number) => String(value).padStart(2, '0')
/** As a clock on the wall of this computer reads. */
const wallClock = (ms: number) => {
  const at = new Date(ms)
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-')
  return `${day}T${two(at.getHours())}:${two(at.getMinutes())}`
}

/** What reviews ask of the application, answered by what the rows of the release provide. */
export const guardianHost: GuardianHost = {
  needs: [
    localityKey,
    storageKey,
    tenantDomainLookupKey,
    tenantDomainsKey,
    TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
  ],
  workPrincipals: shared.workPrincipals,
  storage: shared.storage,
  settingBasis: shared.settingBasis,
  clock(ctx) {
    const time = runTimeOf(ctx)
    return {
      now: () => Math.floor(time.now()),
      after: (ms, then) => time.after(ms, then),
      local: () => wallClock(time.now()),
      wait: ms => new Promise(done => void time.after(ms, done)),
    }
  },
  cameFrom: (ctx, at) => cameFrom(ctx, shared.workPrincipals(ctx), at),
  // By who sent it: an agent can hand on words that read the same.
  changedIn: (source, reminder) =>
    source === WORKSPACE_CHANGES_SOURCE.name ? filesInNews(reminder) : null,
  async runsWhat(ctx, at, script, cwd) {
    const place = await placeOf(ctx, at)
    // Nowhere to read from: what it runs is still told by its name, as not read.
    if (place === null)
      return script === '' ? NOTHING : runsWhat(script, '/', undefined, async () => null)
    const from = resolve(place.path ?? '/', cwd ?? '.')
    return runsWhat(script, from, homedir(), readerOf(place))
  },
}

export const guardian = guardianPlugin(guardianHost)
