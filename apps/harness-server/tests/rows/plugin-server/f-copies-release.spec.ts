// @module-tag slow
// Six open points take their member to copy as a tenant's plugin, and their readers use it for that tenant alone (C14).
import { list, standingOf, type Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { BuiltinExtensionsService } from '@omne-harness/loop-extension-cordis-contract/cordis'
import type { MediaEnginesService } from '@omne-harness/media-cordis-contract/cordis'
import type {
  ChannelName,
  NotificationCatalog,
  NotificationSending,
  SourceName,
  TenantId as NotificationTenant,
} from '@omne-harness/notification-contract'
import type {
  NotificationChannelsService,
  NotificationSourcesService,
} from '@omne-harness/notification-cordis-contract/cordis'
import { GUEST_FORMS_POINT } from '@omne-harness/plugin-host-local'
import type { ScheduleProgramsService } from '@omne-harness/schedule-cordis-contract/cordis'
import type { WorkspaceTypesService } from '@omne-harness/workspace-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { tenantText } from '../../../src/entry/tenant-scope.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { onReleaseTree, pollUntil, toolCallsByRequest } from '../../support/release-tree.ts'

const POINTS = [
  'media.engines',
  'schedule.programs',
  'notification.sources',
  'notification.channels',
  'workspace.types',
  'loop-extension.builtins',
] as const

/** The member to copy a tenant reads for a point: the form's when its owner wrote one, else the point's own. */
function exampleOf(registry: Registry, point: string): readonly string[] {
  const forms = list<{ example: string }>(registry, GUEST_FORMS_POINT, point, [])
  const form = forms.kind === 'read' ? forms.items[0]?.entry.item.example : undefined
  const standing = standingOf(registry, point, [])
  const own = standing.kind === 'declared' ? standing.contract.example : undefined
  return (form ?? own ?? '').split('\n')
}

/** One member of a plugin and its files: the member's line, then each file under a line naming it. */
function copied(example: readonly string[]): { member: object; files: Record<string, string> } {
  const [first = '{}', ...rest] = example
  const files: Record<string, string> = {}
  let at: string | undefined
  for (const line of rest) {
    const named = /^(\S+\.js):$/u.exec(line)
    if (named !== null) at = named[1] ?? ''
    else if (at !== undefined) files[at] = `${files[at] ?? ''}${line}\n`
  }
  return { member: JSON.parse(first) as object, files }
}

const manifest = (name: string, member: object) =>
  JSON.stringify({ schema: 1, name, summary: 'One member to copy.', server: { members: [member] } })
const copyOf = (point: string) => `f-copy-${point.replaceAll('.', '-')}`

const other = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'b'.repeat(26)}`, account: `acc_${'2'.repeat(26)}` }),
)
if (!other.ok) throw new Error('the other tenant has no text')
const OTHER = other.value
const bytes = new TextEncoder().encode('buy milk')
const medium = {
  reference: null as never,
  mediaType: 'text/plain',
  bytes: bytes.byteLength,
  async *open() {
    yield bytes
  },
}

describe('the members to copy of six open points, on the release tree', () => {
  it(
    "each, published as one tenant's plugin, is read by its point for that tenant and works there; another tenant does not read it",
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const { tenant, principal } = tree.registrar()
        const text = tenantText(tenant) as NotificationTenant
        const elsewhere = tenantText(OTHER) as NotificationTenant
        const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
        for (const point of POINTS) {
          const { member, files } = copied(exampleOf(registry, point))
          const made = await uploadPlugin(tree.clients.assets, tenant, copyOf(point), {
            'plugin.json': manifest(copyOf(point), member),
            ...files,
          })
          expect(made.outcome, `${point}: ${JSON.stringify(made)}`).toBe('succeeded')
        }
        const service = <S>(key: string) => tree.scope.get(key) as S

        const engines = service<MediaEnginesService>('mediaEngines')
        const lease = await pollUntil(
          'the engine of the plugin to be lent to a conversion of its tenant',
          () => engines.borrow('notes-text', tenant),
          lent => lent !== null,
        )
        const signal = new AbortController().signal
        const access = { tenant, principal }
        expect(
          await lease?.engine.convert({ access, media: medium, parameters: {}, signal }),
        ).toEqual({ kind: 'converted', text: 'buy milk', derived: [] })
        lease?.release()
        expect(engines.borrow('notes-text', OTHER)).toBeNull()

        const programs = service<ScheduleProgramsService>('schedulePrograms')
        const program = await pollUntil(
          'the program of the plugin to be read for a Job of its tenant',
          () => programs.get('notes-tidy', text),
          found => found !== undefined,
        )
        const jobOwner = { kind: 'tenant', tenantId: text, ownerId: 'owner-1' } as const
        expect(await program?.run(null, { signal, jobId: 'job-1', principal: jobOwner })).toEqual({
          result: true,
        })
        expect(programs.get('notes-tidy', elsewhere)).toBeUndefined()

        const sources = service<NotificationSourcesService>('notificationSources')
        const source = 'notes.reminders' as SourceName
        await pollUntil(
          'the source of the plugin to be known to its tenant',
          () => sources.lookup(source, text).kind,
          kind => kind === 'registered',
        )
        expect(sources.lookup(source, elsewhere)).toEqual({ kind: 'absent' })
        const sent = await service<NotificationSending>('notificationSending').send(
          { tenant: text, subject: null, actor: { kind: 'system', source } },
          {
            identity: { tenant: text, source, eventId: 'note-1' },
            event: {
              type: 'due',
              subject: null,
              at: new Date().toISOString(),
              content: { title: 'Buy milk', body: '', locator: null },
              replaceKey: null,
              renotify: false,
              named: [],
              origin: null,
            },
          },
        )
        expect(sent).toMatchObject({ kind: 'done', recalled: false })

        const channels = service<NotificationChannelsService>('notificationChannels')
        const channel = 'notes-log' as ChannelName
        const found = await pollUntil(
          'the channel of the plugin to be there for its tenant',
          () => channels.lookup(channel, text),
          lookup => lookup.kind === 'registered',
        )
        expect(channels.lookup(channel, elsewhere)).toEqual({ kind: 'absent' })
        const owner = { tenant: text, subject: null, actor: { kind: 'owner' } } as const
        const listed = await service<NotificationCatalog>('notificationCatalog').channels(owner)
        expect(listed.kind === 'done' && listed.value.map(each => each.name)).toContain(channel)
        if (found.kind !== 'registered') throw new Error('the channel went away')
        expect(await found.channel.address.accepts('the log')).toBe(true)
        expect(await found.channel.deliver({} as never)).toEqual({ kind: 'delivered' })

        const types = service<WorkspaceTypesService>('workspaceTypes')
        const [notes] = await pollUntil(
          'the management type of the plugin to be there for its tenant',
          () => types.current(tenant).filter(type => type.name === 'notes'),
          named => named.length === 1,
        )
        expect(await notes?.recognise('notes://today')).toEqual({ refused: 'not-notes' })
        expect(types.current(OTHER).map(type => type.name)).not.toContain('notes')

        const builtins = service<BuiltinExtensionsService>('loopExtensionBuiltins')
        const builtin = await pollUntil(
          'the builtin implementation of the plugin to be there for its tenant',
          () => builtins.lookup('notes-watch', tenant),
          lookup => lookup.kind === 'registered',
        )
        if (builtin.kind !== 'registered') throw new Error('the builtin went away')
        expect(await builtin.invoke({} as never, signal, 'fresh' as never)).toEqual({
          kind: 'output',
          value: { kind: 'observed' },
        })
        expect(builtins.lookup('notes-watch', OTHER)).toEqual({ kind: 'absent' })
      })
      expect(exitCode).toBe(0)
    },
  )
})
