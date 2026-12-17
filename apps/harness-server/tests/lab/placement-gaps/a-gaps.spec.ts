// @module-tag slow
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loginStateCodec } from '@omne-harness/legal-identity'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { distributionPath } from '../../r9/support.ts'
import {
  eventually,
  type LabDaemon,
  place,
  type Placed,
  PLACES,
  startLabDaemon,
  underBoth,
  until,
} from '../../support/lab-placement.ts'
import { uploadAsset, uploadPlugin } from '../../support/plugin-packages.ts'
import {
  entriesOf,
  pageLimit,
  readHistoryPage,
  sessionRef,
  tenantOf,
} from '../../support/protocol-clients.ts'
import {
  A_SCRIPT,
  callPluginProtocol,
  childPidOf,
  CUSTOM_AGENT_MD,
  drbClient,
  fastRoundOf,
  holdersOver,
  INPUT_SOURCE_MANIFEST,
  INPUT_SOURCE_PROTOCOL_JS,
  isRunActive,
  lastToolTexts,
  parseDaemonLines,
  plainJson,
  scheduleClient,
  setSessionMode,
  userMessageOf,
  waitForStanding,
  waitPendingCard,
} from './a-support.ts'

describe('group a placement gaps (session and agent)', () => {
  let lab: LabDaemon

  beforeAll(async () => {
    const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
      rows: Array<{ id: string; config?: Record<string, unknown> }>
    }
    const rows = bundled.rows.map(row =>
      row.id === 'work-unit' ? { ...row, config: { ...row.config, tickMs: 1000 } } : row,
    )
    lab = await startLabDaemon({
      prefix: 'lab-gaps-a',
      script: A_SCRIPT,
      distribution: { callPlacement: { enabled: true, queueBound: 0 }, rows },
      serveArgs: [
        '--readiness-timeout-ms',
        '300000',
        '--shutdown-deadline-ms',
        '30000',
        '--no-step-readings',
        '--declare-placement',
        'Schedules=pure',
        '--declare-placement',
        'Shell=pty',
        '--declare-placement',
        'Code=pure',
        '--simulate-queued',
        'worker-2=1',
        '--simulate-queued',
        'worker-3=5',
      ],
    })
    await waitForStanding(lab)
  }, 360_000)

  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it(
    'K1-7: Sessions.search from an agent session returns complete results once commits have settled',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k17', async (world: Placed) => {
        const slots = PLACES[world.placement]
        const accountMark = (JSON.parse(world.tenant) as { account: string }).account
        await world.omne(['asset', 'list'], slots.tenant)
        await until(
          () =>
            (lab.out() + lab.err())
              .split('\n')
              .some(
                line =>
                  line.includes('tenant job started: job=history-index') &&
                  line.includes(accountMark),
              ),
          `history-index job to start for ${world.tenant}`,
        )
        for (let batch = 0; batch < 8; batch += 1) {
          await Promise.all(
            Array.from({ length: 8 }, (_, idx) => {
              const targetSlot = idx % 2 === 0 ? slots.first : slots.second
              return world.clients(targetSlot).session['create-session']({
                createCallId: `k17-extra-${String(batch)}-${String(idx)}`,
                definition: 'coding',
                purpose: 'extra',
              })
            }),
          )
        }
        await fastRoundOf(world, world.first, 'seed-k17-first')
        await fastRoundOf(world, world.second, 'seed-k17-second')
        await new Promise(done => setTimeout(done, 2500))
        await fastRoundOf(world, world.first, 'ask-k17-search')
        const last = (await lastToolTexts(world, world.first)).at(-1) ?? ''
        return {
          ranSearch: last.startsWith('done Sessions search'),
          complete: last.includes('complete=true'),
        }
      })
      expect(seen.together).toEqual({ ranSearch: true, complete: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K1-8: search-history finds a mid-run message committed in an active session on another worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k18', async (world: Placed) => {
        const tenant = tenantOf(world.tenant)
        const client = world.clients().session
        await fastRoundOf(world, world.first, 'warmup-k18-title')

        const target = { tenant, session: sessionRef(world.first) }
        const sent = await client['send-input']({
          ...target,
          acceptId: 'k18-step',
          inputId: 'k18-step-in',
          message: userMessageOf('k18step', 'k18-step-run'),
        })
        expect(sent.outcome).toBe('succeeded')

        await until(async () => {
          const page = await readHistoryPage(world.clients(), world.tenant, world.first)
          return JSON.stringify(entriesOf(page)).includes('needle-k18-midrun-secret')
        }, 'k18 mid-run assistant message to commit')

        const searched = await client['search-history']({
          tenant,
          cursor: null,
          content: { kind: 'literals', all: ['needle-k18-midrun-secret'], caseSensitive: true },
          limit: pageLimit(10),
        })
        await until(async () => !(await isRunActive(world, world.first)), 'k18 session to settle')
        if (searched.outcome !== 'succeeded') return { outcome: searched.outcome, hits: -1 }
        return { outcome: searched.outcome, hits: searched.body.hits.length }
      })
      expect(seen.together).toEqual({ outcome: 'succeeded', hits: 1 })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K2-2: tenant holder sees updated session resource selection instead of serving stale work-cache snapshot',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k22', async (world: Placed) => {
        const tenant = tenantOf(world.tenant)
        const drb = drbClient(world)
        const created = await drb.create({
          tenant,
          title: 'k22-board',
          purpose: 'track work snapshot',
          scope: 'test',
          request: 'k22-create',
          members: [],
        })
        if (created.outcome !== 'succeeded') throw new Error(JSON.stringify(created))
        const drbId = created.body.drb.id

        const before = await drb.show({ tenant, drb: drbId })
        if (before.outcome !== 'succeeded') throw new Error(JSON.stringify(before))

        const selected = await world.clients().session['select-resource']({
          tenant,
          session: sessionRef(world.first),
          controlId: 'k22-select',
          resource: { kind: 'drb', drb: drbId },
        })
        expect(selected.outcome).toBe('succeeded')

        const after = await drb.show({ tenant, drb: drbId })
        if (after.outcome !== 'succeeded') throw new Error(JSON.stringify(after))
        return {
          beforeUsers: before.body.users,
          afterUsers:
            after.body.users.kind === 'read'
              ? after.body.users.value.map(item => item.ref)
              : after.body.users,
        }
      })
      expect(seen.together).toEqual({
        beforeUsers: { kind: 'read', value: [] },
        afterUsers: ['<first>'],
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K2-5: creating a session immediately after publishing a tenant agent definition succeeds on any worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k25', async (world: Placed) => {
        const tenant = tenantOf(world.tenant)
        const published = await uploadAsset(
          world.clients().assets,
          tenant,
          'AgentDefinition',
          'reviewer',
          { 'AGENT.md': CUSTOM_AGENT_MD('reviewer') },
          'up-reviewer',
        )
        expect(published.outcome).toBe('succeeded')

        const slot = PLACES[world.placement].first
        const created = await world.clients(slot).session['create-session']({
          createCallId: 'k25-create-immediately',
          definition: 'reviewer',
          purpose: 'review now',
        })
        return { outcome: created.outcome }
      })
      expect(seen.together).toEqual({ outcome: 'succeeded' })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K2-6 (Ua-3): a placed tool call reads the updated session permission mode after the session commits a mode change',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k26', async (world: Placed) => {
        const tenant = tenantOf(world.tenant)
        await setSessionMode(world, world.second, 'auto_permission')
        await fastRoundOf(world, world.second, 'k26-plan-one')

        await setSessionMode(world, world.second, 'bypass-permissions')
        await fastRoundOf(world, world.second, 'k26-plan-two')

        const sched = scheduleClient(world)
        const listed = await sched['list-schedules']({
          tenant,
          control: null,
          terminal: false,
          cursor: null,
          limit: pageLimit(10),
        })
        if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
        const permissions: Record<string, unknown> = {}
        for (const item of listed.body.items) {
          const id = String((item as Record<string, unknown>)['schedule'] ?? '')
          const shown = await sched['read-schedule']({ tenant, schedule: id })
          if (shown.outcome === 'succeeded') {
            const def = plainJson(shown.body.definition) as Record<string, unknown> | undefined
            const label = String(def?.['label'] ?? (item as Record<string, unknown>)['label'] ?? id)
            const work = (
              def?.['purpose'] as
                | { work?: { session?: { modes?: { permission?: string } } } }
                | undefined
            )?.work
            permissions[label] = work?.session?.modes?.permission ?? null
          }
        }
        return permissions
      })
      expect(seen.together).toEqual({
        'k26-one': 'auto_permission',
        'k26-two': 'bypass-permissions',
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K2-7 (Ua-7): answering a second HITL card with allow-always in the same open execution reads the new material across workers',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k27', async (world: Placed) => {
        await setSessionMode(world, world.first, 'auto_permission')
        const sent = await world.clients().session['send-input']({
          tenant: tenantOf(world.tenant),
          session: sessionRef(world.first),
          acceptId: 'k27-start',
          inputId: 'k27-start-in',
          message: userMessageOf('k27start', 'k27-two-cards'),
        })
        expect(sent.outcome).toBe('succeeded')

        const firstCard = await waitPendingCard(world, world.first)
        const firstReply = await world.omne([
          'submit-reply',
          '--request',
          firstCard.requestId,
          '--card',
          firstCard.cardId,
          '--revision',
          firstCard.revision,
          '--option',
          'allow-always',
          '--reply-id',
          'k27-r1',
        ])
        expect(firstReply.status, firstReply.stdout + firstReply.stderr).toBe(0)

        const secondCard = await waitPendingCard(world, world.first)
        const secondReply = await world.omne([
          'submit-reply',
          '--request',
          secondCard.requestId,
          '--card',
          secondCard.cardId,
          '--revision',
          secondCard.revision,
          '--option',
          'allow-always',
          '--reply-id',
          'k27-r2',
        ])

        if (secondReply.status !== 0) {
          const fallback = await waitPendingCard(world, world.first)
          await world.omne([
            'submit-reply',
            '--request',
            fallback.requestId,
            '--card',
            fallback.cardId,
            '--revision',
            fallback.revision,
            '--option',
            'allow-once',
            '--reply-id',
            'k27-r2-fallback',
          ])
        }

        await until(async () => !(await isRunActive(world, world.first)), 'k27 run to finish')

        const tenant = tenantOf(world.tenant)
        const notifyGate = await world.clients().assets['describe-setting']({
          tenant,
          owner: { kind: 'asset', category: 'tool', name: 'Notifications' },
          item: 'send',
        })
        const own =
          notifyGate.outcome === 'succeeded' && notifyGate.body.item.kind === 'permission'
            ? notifyGate.body.item.own
            : null
        return { secondReplyStatus: secondReply.status, notifySendGate: own }
      })
      expect(seen.together).toEqual({ secondReplyStatus: 0, notifySendGate: 'auto' })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-1: list-background-calls state and stop-call work when a background tool call runs on another execution slot',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k31', async (world: Placed) => {
        const tenant = tenantOf(world.tenant)
        await setSessionMode(world, world.second, 'bypass-permissions')
        await fastRoundOf(world, world.second, 'k31-bg-shell')

        const sessionClient = world.clients().session
        const target = { tenant, session: sessionRef(world.second) }
        let callProducer: { kind: 'tool'; call: string } | undefined
        let callStatus = ''
        await until(async () => {
          const listed = await sessionClient['list-background-calls'](target)
          if (listed.outcome !== 'succeeded' || listed.body.calls.length === 0) return false
          const first = listed.body.calls[0]!
          callProducer = first.producer as { kind: 'tool'; call: string }
          callStatus = first.status
          return true
        }, 'k31 background call to appear')

        const stopped = await sessionClient['stop-call']({
          ...target,
          controlId: 'k31-stop-1',
          producer: callProducer!,
        })
        expect(stopped.outcome).toBe('succeeded')

        let stoppedPromptly = false
        const deadline = Date.now() + 2500
        while (Date.now() < deadline) {
          const listed = await sessionClient['list-background-calls'](target)
          if (listed.outcome === 'succeeded' && listed.body.calls.length === 0) {
            stoppedPromptly = true
            break
          }
          await new Promise(done => setTimeout(done, 150))
        }
        return {
          callStatus,
          stoppedPromptly,
        }
      })
      expect(seen.together).toEqual({ callStatus: 'running', stoppedPromptly: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-2: a plugin protocol on the tenant holder delivers an input through ports.sessions.send to a session on another worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k32', async (world: Placed) => {
        const tenant = tenantOf(world.tenant)
        const published = await uploadPlugin(world.clients().assets, tenant, 'notesrc', {
          'plugin.json': INPUT_SOURCE_MANIFEST,
          'protocol.js': INPUT_SOURCE_PROTOCOL_JS,
        })
        expect(published.outcome).toBe('succeeded')

        await until(
          async () =>
            (
              await callPluginProtocol(world, 'notesrc-send/v1/deliver', {
                to: 'ses_nonexistent',
                request: 'probe',
                words: 'probe',
              })
            ).status === 200,
          'notesrc-send/v1 protocol to mount',
        )

        const deliver = async () => {
          const told = await callPluginProtocol(world, 'notesrc-send/v1/deliver', {
            to: world.first,
            request: 'k32-req-1',
            words: 'k32-plugin-words',
          })
          const said = JSON.parse(JSON.parse(told.text).body) as {
            outcome: string
            reason?: string
          }
          return { told, said }
        }
        const { told: delivered, said: parsed } = await eventually(
          deliver,
          ({ said }) => said.outcome !== 'unavailable',
          20_000,
        )
        if (parsed.outcome === 'done') {
          await until(async () => {
            const page = await readHistoryPage(world.clients(), world.tenant, world.first)
            return JSON.stringify(entriesOf(page)).includes('k32-answered')
          }, 'k32 plugin input run to finish')
        }
        return { status: delivered.status, outcome: parsed.outcome, reason: parsed.reason }
      })
      expect(seen.together).toEqual({ status: 200, outcome: 'done' })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-3: archiving a parent session cascades archive to its child session held on another worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const spawnLoopJson = JSON.stringify({
        start: 'take',
        vars: { out: null },
        nodes: {
          take: { kind: 'take', exits: { taken: { to: 'ask' } } },
          ask: {
            kind: 'agent',
            mode: 'spawn',
            instruction: '"report the word spawned"',
            exits: {
              report: { to: 'end', set: { out: '"spawned-ok"' } },
              failed: { to: 'end', set: { out: '"failed"' } },
              withdrawn: { to: 'end', set: { out: '"withdrawn"' } },
              blocked: { to: 'end', set: { out: '"blocked"' } },
            },
          },
          end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
        },
      })

      const runCascadeCheck = async (separateAcrossWorkers: boolean, tag: string) => {
        const world = await place(lab, 'together', `k33-${tag}`)
        const tenant = tenantOf(world.tenant)
        const sessionClient = world.clients().session
        const createdLoop = await uploadAsset(
          world.clients().assets,
          tenant,
          'LoopDefinition',
          'spawner',
          {
            'LOOP.md': '---\nname: spawner\nsummary: Spawns one child\n---\n',
            'loop.json': spawnLoopJson,
          },
          `up-spawner-${tag}`,
        )
        expect(createdLoop.outcome).toBe('succeeded')

        const parentCreated = await world.clients(3).session['create-session']({
          createCallId: `k33-parent-${tag}`,
          definition: 'coding',
          purpose: 'cascade parent',
        })
        if (parentCreated.outcome !== 'succeeded') throw new Error(JSON.stringify(parentCreated))
        const parentSession = parentCreated.body.session

        let pickSeq = 0
        await until(async () => {
          pickSeq += 1
          const picked = await sessionClient['select-loop']({
            tenant,
            session: sessionRef(parentSession),
            controlId: `pick-spawner-${String(pickSeq)}`,
            loop: 'spawner',
          })
          return picked.outcome === 'succeeded' || picked.outcome === 'no-change'
        }, 'spawner loop to be selectable')

        await fastRoundOf(world, parentSession, 'k33-spawn-now')

        let childSession = ''
        await until(async () => {
          const listed = await sessionClient['list-sessions']({
            tenant,
            cursor: null,
            parent: parentSession,
            limit: pageLimit(20),
          })
          if (listed.outcome !== 'succeeded') return false
          const child = listed.body.sessions[0]
          if (child === undefined) return false
          childSession = child.session
          return true
        }, 'k33 spawned child session to appear')

        if (separateAcrossWorkers) {
          const [firstSorted, secondSorted] = [parentSession, childSession].sort() as [
            string,
            string,
          ]
          expect(firstSorted).not.toBe('')
          const touchSlot3 = async (name: string) => {
            await fetch(`${lab.at(3)}/api/session/v1/send-input`, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'omne-message-id': `m-${name}-${tag}`,
                'omne-acting-tenant': world.tenant,
              },
              body: JSON.stringify({ session: name, text: 'x' }),
            })
          }
          await touchSlot3(parentSession)
          await touchSlot3(childSession)
          if (firstSorted === parentSession) {
            await touchSlot3(`0000-spacer-${tag}`)
          }
          const beforeLines = parseDaemonLines(lab.out())
          const pid3 = childPidOf(beforeLines, 'worker', 3)
          const beforeCount = beforeLines.length
          process.kill(pid3, 'SIGKILL')
          await until(async () => {
            const pOwner = await lab.holderOf(
              world.tenant,
              sessionDomainOf(world.tenant, parentSession),
            )
            const cOwner = await lab.holderOf(
              world.tenant,
              sessionDomainOf(world.tenant, childSession),
            )
            return pOwner !== undefined && cOwner !== undefined && pOwner !== cOwner
          }, 'parentSession and childSession to be held on different workers after slot 3 crash')
          await until(() => {
            const after = parseDaemonLines(lab.out()).slice(beforeCount)
            return after.some(
              line =>
                line['kind'] === 'child-restarted' &&
                Number(line['slot']) === 3 &&
                line['accepting'] === true,
            )
          }, 'worker slot 3 to restart for k33')
          void secondSorted
        }

        const archived = await sessionClient['archive-session']({
          tenant,
          session: sessionRef(parentSession),
          controlId: `k33-archive-${tag}`,
        })
        expect(archived.outcome).toBe('succeeded')

        let childArchived = false
        const deadline = Date.now() + 4000
        while (Date.now() < deadline) {
          const archivedList = await sessionClient['list-archived-sessions']({
            tenant,
            cursor: null,
            parent: parentSession,
            limit: pageLimit(20),
          })
          if (
            archivedList.outcome === 'succeeded' &&
            archivedList.body.sessions.some(item => item.session === childSession)
          ) {
            childArchived = true
            break
          }
          await new Promise(done => setTimeout(done, 200))
        }
        return { childArchived }
      }

      const togetherRes = await runCascadeCheck(false, 'same')
      expect(togetherRes).toEqual({ childArchived: true })
      const apartRes = await runCascadeCheck(true, 'split')
      expect(apartRes).toEqual(togetherRes)
    },
  )

  it(
    'K3-5: a Code program placed on another execution slot admits nested tool actions through the session Agent runtime',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k35', async (world: Placed) => {
        const raced = await Promise.race([
          fastRoundOf(world, world.second, 'k35-code-nested').then(() => 'finished'),
          new Promise<'stalled'>(done => setTimeout(() => done('stalled'), 15_000)),
        ])
        if (raced === 'stalled') {
          await world.omne(['cancel-run', '--session', world.second]).catch(() => undefined)
          await world
            .clients()
            .session['archive-session']({
              tenant: tenantOf(world.tenant),
              session: sessionRef(world.second),
              controlId: `k35-arch-${world.placement}`,
            })
            .catch(() => undefined)
          return { codeResult: 'stalled:unanswerable' }
        }
        const texts = await lastToolTexts(world, world.second)
        return { codeResult: texts.at(-1) ?? '' }
      })
      expect(seen.together).toMatchObject({
        codeResult: expect.stringContaining('"ok":true'),
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-4 (with Ua-6): read-session-diagnostics returns model dispatch facts and tool diagnostics after a session moves to another worker slot',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const world = await place(lab, 'together', 'k34')
      const tenant = tenantOf(world.tenant)
      const slot3Client = world.clients(3).session
      const cA = await slot3Client['create-session']({
        createCallId: 'k34-session-a',
        definition: 'coding',
        purpose: 'diag a',
      })
      const cB = await slot3Client['create-session']({
        createCallId: 'k34-session-b',
        definition: 'coding',
        purpose: 'diag b',
      })
      if (cA.outcome !== 'succeeded' || cB.outcome !== 'succeeded')
        throw new Error('failed to create k34 sessions on slot 3')
      const [staying, moving] = [cA.body.session, cB.body.session].sort() as [string, string]

      await fastRoundOf(world, staying, 'k34-diag-round')
      await fastRoundOf(world, moving, 'k34-diag-round')

      for (const s of [staying, moving]) {
        await fetch(`${lab.at(3)}/api/session/v1/send-input`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'omne-message-id': `m-k34-${s}`,
            'omne-acting-tenant': world.tenant,
          },
          body: JSON.stringify({ session: s, text: 'x' }),
        })
      }

      const beforeLines = parseDaemonLines(lab.out())
      const pid3 = childPidOf(beforeLines, 'worker', 3)
      if (!(pid3 > 0)) throw new Error('missing pid of worker slot 3')
      const beforeCount = beforeLines.length
      const stayingHeld = holdersOver(lab, world.tenant, sessionDomainOf(world.tenant, staying))
      process.kill(pid3, 'SIGKILL')

      await until(async () => {
        const owner = await lab.holderOf(world.tenant, sessionDomainOf(world.tenant, moving))
        return owner !== undefined && owner !== 'worker-3'
      }, 'moving session to be adopted by another worker for k34')

      await until(() => {
        const after = parseDaemonLines(lab.out()).slice(beforeCount)
        return after.some(
          line =>
            line['kind'] === 'child-restarted' &&
            Number(line['slot']) === 3 &&
            line['accepting'] === true,
        )
      }, 'worker slot 3 to restart after fall')
      await waitForStanding(lab)

      const diag = world.clients().sessionDiagnostics
      const readDiag = async (session: string) => {
        const res = await diag['read-session-diagnostics']({
          tenant,
          session: sessionRef(session),
          cursor: null,
          run: null,
          pageBytes: '262144',
        })
        if (res.outcome !== 'succeeded') throw new Error(JSON.stringify(res))
        return res.body
      }

      const stayingDiag = await readDiag(staying)
      const movingDiag = await readDiag(moving)
      expect(
        await lab.holderOf(world.tenant, sessionDomainOf(world.tenant, staying)),
        `staying held since the fall: ${(await stayingHeld()).join(', ')}`,
      ).toBe('worker-3')
      expect(await lab.holderOf(world.tenant, sessionDomainOf(world.tenant, moving))).not.toBe(
        'worker-3',
      )

      const stayingDispatches = stayingDiag.runs[0]?.modelCalls[0]?.dispatches.length ?? 0
      const movingDispatches = movingDiag.runs[0]?.modelCalls[0]?.dispatches.length ?? 0
      const stayingModelGaps = stayingDiag.gaps.filter(gap => gap.source === 'model')
      const movingModelGaps = movingDiag.gaps.filter(gap => gap.source === 'model')
      expect(stayingModelGaps).toEqual([])
      expect(stayingDispatches).toBeGreaterThan(0)
      expect(movingModelGaps).toEqual(stayingModelGaps)
      expect(movingDispatches).toBe(stayingDispatches)
    },
  )

  it(
    'K6-1: query-send-input does not report not-committed for a request queued in the old slot journal after the session moves slots',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const world = await place(lab, 'together', 'k61')
      const tenant = tenantOf(world.tenant)
      const slot3Client = world.clients(3).session
      let sessionA = ''
      let sessionB = ''
      await until(async () => {
        if (sessionA === '') {
          const cA = await slot3Client['create-session']({
            createCallId: 'k61-session-a',
            definition: 'coding',
            purpose: 'queue a',
          })
          if (cA.outcome === 'succeeded') sessionA = cA.body.session
        }
        if (sessionB === '') {
          const cB = await slot3Client['create-session']({
            createCallId: 'k61-session-b',
            definition: 'coding',
            purpose: 'queue b',
          })
          if (cB.outcome === 'succeeded') sessionB = cB.body.session
        }
        return sessionA !== '' && sessionB !== ''
      }, 'create k61 sessions on slot 3')
      const [staying, moving] = [sessionA, sessionB].sort() as [string, string]
      for (const s of [staying, moving]) {
        await fetch(`${lab.at(3)}/api/session/v1/send-input`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'omne-message-id': `m-k61-${s}`,
            'omne-acting-tenant': world.tenant,
          },
          body: JSON.stringify({ session: s, text: 'x' }),
        })
      }
      const logins = await world.clients(3).identity['query-own-valid-logins']({})
      expect(logins.outcome).toBe('succeeded')
      if (logins.outcome !== 'succeeded') throw new Error('query-own-valid-logins failed')
      const encodedLogin = loginStateCodec.encode(logins.body.logins[0]!.loginId)
      if (!encodedLogin.ok) throw new Error('loginStateCodec.encode failed')
      const loginText = encodedLogin.value

      const lines = parseDaemonLines(lab.out())
      const pid3 = childPidOf(lines, 'worker', 3)
      if (!(pid3 > 0)) throw new Error('missing worker-3 pid')

      const journal3 = join(lab.stateRoot, 'storage', 'request-queue-3.jsonl')
      const beforeCount = lines.length
      process.kill(pid3, 'SIGKILL')

      const makeRecord = (session: string, inputId: string, msgText: string) =>
        JSON.stringify({
          kind: 'enqueued',
          tenant: world.tenant,
          session,
          acceptId: 'k61-queued',
          inputId,
          message: JSON.stringify({
            id: `01930000-0000-7000-8000-${Buffer.from(inputId).toString('hex').padEnd(12, '0').slice(0, 12)}`,
            role: 'user',
            blocks: [
              {
                kind: 'text',
                id: 'b1',
                visibility: { toHuman: true, toModel: true },
                text: msgText,
              },
            ],
          }),
          login: loginText,
          seq: 0,
        })
      appendFileSync(
        journal3,
        `${makeRecord(staying, 'k61-in-stay', 'k61-queued-msg')}\n${makeRecord(moving, 'k61-in-move', 'k61-queued-msg')}\n`,
      )

      await until(async () => {
        const owner = await lab.holderOf(world.tenant, sessionDomainOf(world.tenant, moving))
        return owner !== undefined && owner !== 'worker-3'
      }, 'moving session to be adopted by another worker for k61')

      const frontSession = world.clients().session
      const movingAns = await frontSession['query-send-input']({
        tenant,
        session: sessionRef(moving),
        acceptId: 'k61-queued',
      })
      expect(await lab.holderOf(world.tenant, sessionDomainOf(world.tenant, moving))).not.toBe(
        'worker-3',
      )

      await until(() => {
        const after = parseDaemonLines(lab.out()).slice(beforeCount)
        return after.some(
          line =>
            line['kind'] === 'child-restarted' &&
            Number(line['slot']) === 3 &&
            line['accepting'] === true,
        )
      }, 'worker slot 3 to restart for k61')

      let stayingQuery = ''
      await until(async () => {
        const ans = await frontSession['query-send-input']({
          tenant,
          session: sessionRef(staying),
          acceptId: 'k61-queued',
        })
        stayingQuery = ans.outcome
        return stayingQuery === 'succeeded' || stayingQuery === 'unknown'
      }, 'staying session queued input on slot 3 to answer unknown or succeeded (never not-committed)')

      expect(['unknown', 'succeeded']).toContain(stayingQuery)
      expect(['unknown', 'succeeded']).toContain(movingAns.outcome)
      await until(async () => !(await isRunActive(world, staying)), 'k61 staying session to settle')
      await until(async () => !(await isRunActive(world, moving)), 'k61 moving session to settle')
    },
  )
})
