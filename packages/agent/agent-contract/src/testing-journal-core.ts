import assert from 'node:assert/strict'
import type { OriginalInputAcceptance } from './journal.ts'
import type { LoopOutcome } from './loop-outcome.ts'
import { NO_STANDING } from './testing-graphs.ts'
import { uncoveredCase, type ConformanceCase } from './testing-case.ts'
import {
  advances,
  asked,
  cancelControl,
  commitAt,
  controlEvents,
  end,
  endCancelled,
  events,
  evidence,
  finishWrite,
  input,
  newSubmit,
  nextCall,
  notSuccessful,
  ok,
  operation,
  outcomeOf,
  pendingHandoff,
  prepared,
  prepareWrite,
  PROVIDER,
  query,
  read,
  recognizingSubmit,
  refused,
  resolveWrite,
  stage,
  submitAcceptance,
  take,
  takeWrite,
  type AgentJournalCoreFixture,
} from './testing-journal-helpers.ts'
import { loopRecordCases } from './testing-journal-loop.ts'

export type {
  AgentJournalCoreFixture,
  AgentJournalCoreJournal,
  AgentJournalCoreOpened,
} from './testing-journal-helpers.ts'

export function agentJournalCoreConformance<P>(
  fixture: AgentJournalCoreFixture<P>,
): readonly ConformanceCase[] {
  return [
    {
      name: 'Q3: each atomic mutation that establishes a new fact allocates exactly one revision; the same operation recognizes without another and answers the same result',
      run: async () => {
        const opened = await fixture.open('q3-one-revision')
        const { journal } = opened
        const appended = await takeWrite(opened, 'append')
        assert.deepEqual(
          await advances(opened, () => journal.appendLoop(appended)),
          [1, 0],
          'appendLoop',
        )
        const submit = newSubmit(opened, 'submit', await opened.acceptInput('2'))
        assert.deepEqual(await advances(opened, () => journal.submit(submit)), [1, 0], 'submit')
        const control = cancelControl(opened)
        assert.deepEqual(await advances(opened, () => journal.control(control)), [1, 0], 'control')
        const acknowledge = {
          ...opened.access,
          execution: opened.execution,
          operation: operation('ack'),
          through: '1',
          receipt: null,
        }
        assert.deepEqual(
          await advances(opened, () => journal.acknowledge(acknowledge)),
          [1, 0],
          'acknowledge',
        )
        const intent = stage(opened, 'intent', control.operation, 'intent-established')
        assert.deepEqual(
          await advances(opened, () => journal.recordControl(intent)),
          [1, 0],
          'recordControl',
        )
      },
    },
    {
      name: 'Q3: the same append again answers its receipt without a revision or an event and stays queryable; an append that adds nothing is invalid and writes nothing; another write under its operation conflicts',
      run: async () => {
        const opened = await fixture.open('q3-unchanged-commit')
        const { journal } = opened
        const first = await takeWrite(opened, 'first')
        const receipt = await ok(journal.appendLoop(first), 'the first append')
        const before = await read(opened)
        const emitted = (await events(opened)).length
        assert.deepEqual(await ok(journal.appendLoop(first), 'the retry'), receipt)
        assert.deepEqual(await read(opened), before, 'the retry wrote nothing')
        assert.equal((await events(opened)).length, emitted, 'no event was written')
        assert.deepEqual(await query(opened, first.operation), { kind: 'committed', receipt })
        await refused(
          journal.appendLoop(commitAt(opened, before, 'unchanged')),
          'invalid',
          'an append that adds nothing',
        )
        assert.deepEqual(await read(opened), before, 'nothing of the execution changed')
        assert.equal((await events(opened)).length, emitted, 'no event was written')
        await refused(
          journal.appendLoop({ ...first, append: first.append.slice(0, 1) }),
          'conflict',
          'another write under the operation of the first',
        )
      },
    },
    {
      name: 'Q13: a recognize-input submit of the same input with the same content recognizes the original acceptance: receipt of the new operation at the revision of the input, no new revision, query committed; other content conflicts',
      run: async () => {
        const opened = await fixture.open('q13-submit')
        const { journal } = opened
        const value = await opened.acceptInput('7')
        const original = newSubmit(opened, 'submit-a', value)
        const first = await ok(journal.submit(original), 'the first submit')
        const before = await read(opened)
        const second = await ok(
          journal.submit(recognizingSubmit(opened, 'submit-b', value, original.lineage.original)),
          'the recognizing submit',
        )
        assert.equal(second.operation, operation('submit-b'), 'the receipt names B')
        assert.equal(second.revision, first.revision, 'at the revision of the recognized fact')
        assert.deepEqual(await read(opened), before, 'the record did not change')
        assert.deepEqual(await query(opened, operation('submit-b')), {
          kind: 'committed',
          receipt: second,
        })
        await refused(
          journal.submit(
            recognizingSubmit(
              opened,
              'submit-c',
              { ...value, content: input('7', 'other text').content },
              original.lineage.original,
            ),
          ),
          'conflict',
          'the same input with other content',
        )
        assert.deepEqual(await read(opened), before)
      },
    },
    {
      name: 'new-input submit: the operation must be the original entry, the origin must be a submit, the H must be prepared; the acceptance commits at one new revision and answers by the input identity, and an input never accepted answers null',
      run: async () => {
        const opened = await fixture.open('submit-new-input')
        const { journal } = opened
        const value = await opened.acceptInput('4')
        const submit = newSubmit(opened, 'submit-4', value)
        const before = await read(opened)
        await refused(
          journal.submit({ ...submit, operation: operation('another') }),
          'invalid',
          'a new-input submit under another operation than the entry',
        )
        const invokeOrigin: OriginalInputAcceptance = {
          ...submit.lineage.original,
          outcome: {
            ...submit.lineage.original.outcome,
            origin: {
              kind: 'invoke',
              instance: opened.authority.instance,
              scope: evidence('scope'),
              definition: PROVIDER,
              grant: null,
            },
          },
        }
        await refused(
          journal.submit({ ...submit, lineage: { kind: 'new-input', original: invokeOrigin } }),
          'invalid',
          'a new-input submit whose origin is an invoke',
        )
        const rejected = submitAcceptance(opened, 'submit-4', value, {
          kind: 'rejected',
          reason: 'no',
          evidence: evidence('rejected'),
        })
        await refused(
          journal.submit({ ...submit, lineage: { kind: 'new-input', original: rejected } }),
          'invalid',
          'a new-input submit whose H is not prepared',
        )
        assert.deepEqual(await read(opened), before, 'the refusals wrote nothing')
        const receipt = await ok(journal.submit(submit), 'the new input')
        const after = await read(opened)
        assert.equal(Number(after.revision), Number(before.revision) + 1)
        assert.equal(receipt.revision, after.revision)
        assert.deepEqual(await query(opened, submit.operation), { kind: 'committed', receipt })
        const at = { ...opened.access, execution: opened.execution, input: value.id }
        assert.deepEqual(
          await ok(journal.inputAcceptance(at), 'inputAcceptance'),
          submit.lineage.original,
          'the acceptance answers by the input identity',
        )
        assert.equal(
          await ok(journal.inputAcceptance({ ...at, input: input('never').id }), 'never accepted'),
          null,
          'an input the execution never accepted answers null, not a guess',
        )
      },
    },
    {
      name: 'Q1 and Q13: control and recordControl establish each stage fact with its control event and the original result at once; the same fact under a new operation is recognized at its revision without a second event',
      run: async () => {
        const opened = await fixture.open('q1-stages')
        const { journal } = opened
        const control = cancelControl(opened)
        const accepted = await ok(journal.control(control), 'control')
        assert.deepEqual(await query(opened, control.operation), {
          kind: 'committed',
          receipt: accepted,
        })
        assert.deepEqual(controlEvents(await events(opened)), [
          [control.operation, 'accepted', 'reached'],
        ])
        const unresolved = stage(
          opened,
          'intent-unresolved',
          control.operation,
          'intent-established',
          'unresolved',
          evidence('intent/unknown'),
        )
        const first = await ok(journal.recordControl(unresolved), 'the unresolved stage')
        assert.equal(Number(first.revision), Number(accepted.revision) + 1)
        const reached = stage(
          opened,
          'intent-reached',
          control.operation,
          'intent-established',
          'reached',
          evidence('intent/reached'),
        )
        const second = await ok(
          journal.recordControl(reached),
          'unresolved to reached is a new fact',
        )
        assert.equal(Number(second.revision), Number(first.revision) + 1)
        assert.deepEqual(controlEvents(await events(opened)), [
          [control.operation, 'accepted', 'reached'],
          [control.operation, 'intent-established', 'unresolved'],
          [control.operation, 'intent-established', 'reached'],
        ])
        const before = await read(opened)
        const emitted = (await events(opened)).length
        const recognized = await ok(
          journal.recordControl({ ...reached, operation: operation('intent-again') }),
          'the same fact under a new operation',
        )
        assert.equal(recognized.operation, operation('intent-again'))
        assert.equal(recognized.revision, second.revision, 'at the revision of the fact')
        assert.deepEqual(await read(opened), before, 'no new revision')
        assert.equal((await events(opened)).length, emitted, 'no second event')
        assert.deepEqual(await query(opened, operation('intent-again')), {
          kind: 'committed',
          receipt: recognized,
        })
        assert.deepEqual(
          await query(opened, reached.operation),
          { kind: 'committed', receipt: second },
          'the original result stays',
        )
      },
    },
    {
      name: 'R2: evidence that contradicts an established stage returns conflict, saves an audit that advances one revision without an event, and query answers rejected; the same retry recognizes the conflict without another revision',
      run: async () => {
        const opened = await fixture.open('r2-audit')
        const { journal } = opened
        const control = cancelControl(opened)
        await ok(journal.control(control), 'control')
        const reached = stage(opened, 'intent', control.operation, 'intent-established')
        await ok(journal.recordControl(reached), 'the established stage')
        const before = await read(opened)
        const emitted = (await events(opened)).length
        const contradicting = {
          ...reached,
          operation: operation('contradict'),
          source: evidence('stage/other'),
        }
        const failure = await refused(
          journal.recordControl(contradicting),
          'conflict',
          'contradicting evidence',
        )
        assert.deepEqual(failure, { kind: 'conflict', operation: contradicting.operation })
        const after = await read(opened)
        assert.equal(
          Number(after.revision),
          Number(before.revision) + 1,
          'the audit advances one revision',
        )
        assert.deepEqual(after.controls, before.controls, 'the stage facts did not change')
        assert.equal((await events(opened)).length, emitted, 'no event')
        const conclusion = await query(opened, contradicting.operation)
        assert.equal(conclusion.kind, 'rejected')
        if (conclusion.kind !== 'rejected') return
        assert.deepEqual(conclusion.failure, failure)
        assert.equal(conclusion.revision, after.revision)
        assert.equal(typeof conclusion.audit.record, 'string')
        assert.deepEqual(
          await refused(journal.recordControl(contradicting), 'conflict', 'the same retry'),
          failure,
        )
        assert.deepEqual(await read(opened), after, 'the retry wrote nothing')
        await refused(
          journal.recordControl({ ...contradicting, source: evidence('stage/third') }),
          'conflict',
          'another input under the rejected operation',
        )
        assert.deepEqual(await read(opened), after, 'no second audit')
        assert.deepEqual(await query(opened, contradicting.operation), conclusion)
        assert.equal((await query(opened, reached.operation)).kind, 'committed')
      },
    },
    {
      name: 'R2: a rejection whose receipt is lost is found as rejected, not as committed, excluded or unknown',
      run: async () => {
        const opened = await fixture.open('r2-lost-receipt')
        if (opened.faultNext === undefined) {
          await uncoveredCase('', 'faultNext control').run()
          return
        }
        const { journal } = opened
        const control = cancelControl(opened)
        await ok(journal.control(control), 'control')
        const reached = stage(opened, 'intent', control.operation, 'intent-established')
        await ok(journal.recordControl(reached), 'the established stage')
        const contradicting = {
          ...reached,
          operation: operation('contradict'),
          source: evidence('stage/other'),
        }
        opened.faultNext('recordControl', 'applied')
        await refused(journal.recordControl(contradicting), 'commit-unknown', 'the lost receipt')
        const conclusion = await query(opened, contradicting.operation)
        assert.equal(conclusion.kind, 'rejected')
        assert.deepEqual(
          await refused(journal.recordControl(contradicting), 'conflict', 'the retry'),
          { kind: 'conflict', operation: contradicting.operation },
        )
      },
    },
    {
      name: 'R2 and Q1b: after a cancelled end, evidence that contradicts a reached intent or a reached late stage is persistently rejected, not answered terminal',
      run: async () => {
        const opened = await fixture.open('r2-after-ended')
        const { journal } = opened
        const control = cancelControl(opened)
        await ok(journal.control(control), 'control')
        const intent = stage(
          opened,
          'intent',
          control.operation,
          'intent-established',
          'reached',
          evidence('intent/first'),
        )
        await ok(journal.recordControl(intent), 'the intent')
        const confirmed = stage(
          opened,
          'confirmed',
          control.operation,
          'producer-confirmed',
          'reached',
          evidence('confirmed/first'),
        )
        await ok(journal.recordControl(confirmed), 'the confirmation')
        await endCancelled(opened, control.operation)
        assert.equal((await read(opened)).state.kind, 'ended')
        for (const [name, original] of [
          ['intent-other', intent],
          ['confirmed-other', confirmed],
        ] as const) {
          const before = await read(opened)
          const contradicting = {
            ...original,
            operation: operation(name),
            source: evidence(`${name}/source`),
          }
          const failure = await refused(
            journal.recordControl(contradicting),
            'conflict',
            `${name} after ended`,
          )
          const after = await read(opened)
          assert.equal(Number(after.revision), Number(before.revision) + 1, 'the audit revision')
          assert.deepEqual(after.controls, before.controls, 'the stage facts did not change')
          const conclusion = await query(opened, contradicting.operation)
          assert.equal(conclusion.kind, 'rejected', `query(${name}) is rejected`)
          if (conclusion.kind === 'rejected') assert.deepEqual(conclusion.failure, failure)
        }
      },
    },
    {
      name: 'query: committed carries the original receipt, an operation never seen is unknown, a dropped write is excluded with evidence',
      run: async () => {
        const opened = await fixture.open('query-conclusions')
        if (opened.faultNext === undefined) {
          await uncoveredCase('', 'faultNext control').run()
          return
        }
        assert.deepEqual(await query(opened, opened.receipt.operation), {
          kind: 'committed',
          receipt: opened.receipt,
        })
        assert.deepEqual(await query(opened, operation('never')), { kind: 'unknown' })
        opened.faultNext('submit', 'dropped')
        await refused(
          opened.journal.submit(newSubmit(opened, 'dropped', await opened.acceptInput('3'))),
          'commit-unknown',
          'the dropped write',
        )
        const excludedWrite = await query(opened, operation('dropped'))
        assert.equal(excludedWrite.kind, 'excluded')
        if (excludedWrite.kind === 'excluded')
          assert.equal(typeof excludedWrite.evidence.record, 'string')
      },
    },
    {
      name: 'Q1b: after a lawful end, the three late stages are saved with a new revision and no event; a new intent or revocation returns terminal',
      run: async () => {
        const opened = await fixture.open('q1b-late-stages')
        const { journal } = opened
        const control = cancelControl(opened)
        await ok(journal.control(control), 'control')
        const ended = await end(opened)
        const before = await read(opened)
        const emitted = await events(opened)
        assert.equal(emitted.at(-1)?.body.kind, 'ended')
        for (const which of [
          'producer-confirmed',
          'physically-stopped',
          'duty-released',
        ] as const) {
          const late = await ok(
            journal.recordControl(stage(opened, `late-${which}`, control.operation, which)),
            `the late stage ${which}`,
          )
          assert.ok(Number(late.revision) > Number(before.revision), 'a new revision')
          assert.deepEqual(await events(opened), emitted, 'no event after ended')
        }
        const after = await read(opened)
        assert.deepEqual(after.state, before.state, 'the ended conclusion did not change')
        assert.equal(after.controls[0]?.stages['duty-released']?.state, 'reached')
        for (const which of ['intent-established', 'qualification-revoked'] as const) {
          await refused(
            journal.recordControl(stage(opened, `new-${which}`, control.operation, which)),
            'terminal',
            `${which} after ended`,
          )
        }
        assert.deepEqual(await read(opened), after, 'terminal wrote nothing')
        assert.equal(ended.execution, opened.execution)
      },
    },
    {
      name: 'Q11: after the end, a new append, a second end, detach, submit, a recognizing submit of an accepted input and attach return terminal; the original end is recognized',
      run: async () => {
        const opened = await fixture.open('q11-terminal')
        const { journal } = opened
        const value = await opened.acceptInput('8')
        const accepted = newSubmit(opened, 'submit-8', value)
        await ok(journal.submit(accepted), 'an input accepted before the end')
        await take(opened)
        const finish = finishWrite(opened, await read(opened), 'end')
        const first = await ok(journal.appendLoop(finish), 'the end')
        const before = await read(opened)
        assert.equal(before.state.kind, 'ended')
        assert.deepEqual(await ok(journal.appendLoop(finish), 'the same end again'), first)
        await refused(
          journal.appendLoop(
            commitAt(opened, before, 'after-end', opened.authority, {
              append: [asked(nextCall(before), 'after-end')],
            }),
          ),
          'terminal',
          'an append',
        )
        await refused(
          journal.appendLoop(finishWrite(opened, before, 'second-end')),
          'terminal',
          'a second end',
        )
        await refused(
          journal.detach({
            ...opened.access,
            execution: opened.execution,
            operation: operation('detach-after-end'),
            authority: opened.authority,
            reason: evidence('reason'),
          }),
          'terminal',
          'detach',
        )
        await refused(
          journal.submit(newSubmit(opened, 'submit-after-end', await opened.acceptInput('9'))),
          'terminal',
          'submit',
        )
        await refused(
          journal.submit(
            recognizingSubmit(opened, 'recognize-after-end', value, accepted.lineage.original),
          ),
          'terminal',
          'a recognizing submit of an accepted input after ended',
        )
        assert.deepEqual(
          await ok(journal.submit(accepted), 'the original O after ended'),
          await ok(journal.submit(accepted), 'the original O again'),
        )
        await refused(
          journal.attach({
            ...opened.access,
            execution: opened.execution,
            operation: operation('attach-after-end'),
            instance: opened.authority.instance,
            grant: null,
            recovery: evidence('recovery'),
            takeover: evidence('takeover'),
          }),
          'terminal',
          'attach',
        )
        assert.deepEqual(await read(opened), before, 'nothing was written after ended')
      },
    },
    {
      name: 'Q11: after the end, an append with a stale expected revision returns terminal, not changed',
      run: async () => {
        const opened = await fixture.open('q11-terminal-before-changed')
        const { journal } = opened
        const stale = await read(opened)
        await end(opened)
        const before = await read(opened)
        assert.notEqual(stale.revision, before.revision)
        await refused(
          journal.appendLoop(
            commitAt(opened, stale, 'stale-after-end', opened.authority, {
              append: [asked(nextCall(stale), 'stale-after-end')],
            }),
          ),
          'terminal',
          'a stale append after ended',
        )
        assert.deepEqual(await read(opened), before)
      },
    },
    {
      name: 'Q11: a superseded attachment gets stale-advance before terminal for an append, an end and detach, and before changed for an append with a stale expected revision',
      run: async () => {
        const opened = await fixture.open('q11-stale-advance')
        if (opened.takeover === undefined) {
          await uncoveredCase('', 'takeover control').run()
          return
        }
        const { journal } = opened
        await take(opened)
        const stale = await read(opened)
        const successor = await opened.takeover('successor')
        const current = await read(opened)
        assert.notEqual(stale.revision, current.revision, 'the takeover advanced the revision')
        const oldAppend = (name: string, at = stale) =>
          commitAt(opened, at, name, opened.authority, { append: [asked(nextCall(at), name)] })
        await refused(
          journal.appendLoop(oldAppend('stale-old-append')),
          'stale-advance',
          'the old attachment appends with a stale expected revision',
        )
        await refused(
          journal.appendLoop(finishWrite(opened, current, 'old-end-before')),
          'stale-advance',
          'the old attachment ends before the successor',
        )
        const finished = await ok(
          journal.appendLoop(finishWrite(opened, current, 'end', successor)),
          'the successor ends',
        )
        const before = await read(opened)
        assert.equal(finished.revision, before.revision)
        await refused(
          journal.appendLoop(oldAppend('old-append', before)),
          'stale-advance',
          'the old attachment appends',
        )
        await refused(
          journal.appendLoop(finishWrite(opened, current, 'old-end')),
          'stale-advance',
          'the old attachment ends',
        )
        await refused(
          journal.detach({
            ...opened.access,
            execution: opened.execution,
            operation: operation('old-detach'),
            authority: opened.authority,
            reason: evidence('reason'),
          }),
          'stale-advance',
          'the old attachment detaches',
        )
        assert.deepEqual(await read(opened), before)
      },
    },
    {
      name: 'Q13: a second detach of a detached attachment recognizes the original handoff at its revision; an observation of the end is taken at any expected revision, its retry recognizes the original receipt, and it is not recorded twice',
      run: async () => {
        const opened = await fixture.open('q13-detach-observation')
        const { journal } = opened
        const detach = (name: string) =>
          journal.detach({
            ...opened.access,
            execution: opened.execution,
            operation: operation(name),
            authority: opened.authority,
            reason: evidence('reason'),
          })
        const handoff = await ok(detach('detach-a'), 'detach')
        const detached = await read(opened)
        assert.equal(detached.state.kind, 'suspended')
        const again = await ok(detach('detach-b'), 'the second detach')
        assert.deepEqual(again, handoff, 'the original handoff evidence')
        assert.deepEqual(await read(opened), detached, 'no new revision')
        const recognized = await query(opened, operation('detach-b'))
        assert.equal(recognized.kind, 'committed')
        if (recognized.kind === 'committed')
          assert.equal(
            recognized.receipt.revision,
            detached.revision,
            'at the revision of the handoff',
          )
        const reopened = await fixture.open('q13-observation')
        await take(reopened)
        const open = await read(reopened)
        const call = nextCall(open)
        const outcome: LoopOutcome = { kind: 'complete' }
        const at = { call, point: 'after_terminal', action: null } as const
        await ok(
          reopened.journal.appendLoop(
            commitAt(reopened, open, 'end', reopened.authority, {
              append: [
                { kind: 'issued', call, target: { kind: 'finish', outcome } },
                { kind: 'agent-pass', ...at, chain: ['observer'] },
                { kind: 'finished', outcome, standing: NO_STANDING },
              ],
            }),
          ),
          'the end that its observer owes',
        )
        const ended = await read(reopened)
        const observe = commitAt(reopened, open, 'observe-a', reopened.authority, {
          append: [
            { kind: 'agent-member', ...at, index: 0, conclusion: { observed: true } },
            { kind: 'agent-passed', ...at, outcome: 'go', effect: null },
          ],
        })
        const first = await ok(reopened.journal.appendLoop(observe), 'the observation')
        assert.equal(Number(first.revision), Number(ended.revision) + 1)
        const after = await read(reopened)
        assert.deepEqual(await ok(reopened.journal.appendLoop(observe), 'its retry'), first)
        assert.deepEqual(await read(reopened), after, 'no new revision')
        await notSuccessful(
          reopened.journal.appendLoop({ ...observe, operation: operation('observe-b') }),
          'the same observation under a new operation',
        )
        assert.deepEqual(await read(reopened), after, 'the observation is recorded once')
      },
    },
    {
      name: 'Q13: acknowledge of a through within the acknowledged prefix recognizes the prefix without a new revision',
      run: async () => {
        const opened = await fixture.open('q13-ack-result')
        const { journal } = opened
        await take(opened, 'take-1')
        const second = await opened.acceptInput('2')
        await ok(journal.submit(newSubmit(opened, 'submit-2', second)), 'a second input')
        await take(opened, 'take-2')
        const ack = (name: string, through: string) =>
          journal.acknowledge({
            ...opened.access,
            execution: opened.execution,
            operation: operation(name),
            through,
            receipt: null,
          })
        const covering = await ok(ack('ack-2', '2'), 'acknowledge 2')
        const before = await read(opened)
        const lower = await ok(ack('ack-1', '1'), 'a lower through')
        assert.equal(lower.operation, operation('ack-1'))
        assert.equal(lower.revision, covering.revision, 'at the revision of the covering prefix')
        assert.deepEqual(await read(opened), before, 'the prefix did not move back')
        const same = await ok(ack('ack-2-again', '2'), 'the same prefix again')
        assert.equal(same.revision, covering.revision)
        assert.deepEqual(await read(opened), before)
        assert.deepEqual(await query(opened, operation('ack-1')), {
          kind: 'committed',
          receipt: lower,
        })
      },
    },
    {
      name: 'Q3 and Q13: recordResult advances one revision for a new responsibility fact; the same operation, and a new operation without a new fact, recognize it without another',
      run: async () => {
        const opened = await fixture.open('q13-result')
        if (opened.produceResult === undefined) {
          await uncoveredCase('', 'produceResult control').run()
          return
        }
        const { journal } = opened
        const produced = await opened.produceResult('r1')
        const record = (name: string) =>
          journal.recordResult({
            ...opened.access,
            execution: opened.execution,
            operation: operation(name),
            result: produced.result,
            consumption: produced.consumption,
            transfer: produced.transfer,
            release: { kind: 'pending' },
          })
        assert.deepEqual(await advances(opened, () => record('result-a')), [1, 0], 'recordResult')
        const recorded = await ok(record('result-a'), 'the responsibility')
        const after = await read(opened)
        const again = await ok(record('result-b'), 'the same responsibility under a new operation')
        assert.equal(again.operation, operation('result-b'))
        assert.equal(again.revision, recorded.revision, 'at the revision of the responsibility')
        assert.deepEqual(await read(opened), after, 'no new revision')
        assert.deepEqual(await query(opened, operation('result-b')), {
          kind: 'committed',
          receipt: again,
        })
      },
    },
    {
      name: 'P: an append that prepares a handoff alone saves the complete PendingHandoff and reads it back as pending at one new revision; a P that comes with entries is invalid, and no other P succeeds while that H is undetermined',
      run: async () => {
        const opened = await fixture.open('p-prepare')
        const { journal } = opened
        const before = await read(opened)
        const request = pendingHandoff(opened, before, 'h1')
        await refused(
          journal.appendLoop(
            commitAt(opened, before, 'p-with-entries', opened.authority, {
              append: [asked(nextCall(before), 'p-with-entries')],
              handoff: { kind: 'prepare', request },
            }),
          ),
          'invalid',
          'a P that comes with entries',
        )
        const receipt = await ok(
          journal.appendLoop(prepareWrite(opened, before, 'p1', request)),
          'P',
        )
        const after = await read(opened)
        assert.equal(Number(after.revision), Number(before.revision) + 1)
        assert.equal(receipt.revision, after.revision)
        assert.deepEqual(after.handoff, request, 'the pending handoff is the complete request')
        assert.deepEqual(await query(opened, operation('p1')), { kind: 'committed', receipt })
        await notSuccessful(
          journal.appendLoop(
            prepareWrite(opened, after, 'p2', pendingHandoff(opened, after, 'h2')),
          ),
          'a second P at the same position',
        )
        const elsewhere = pendingHandoff(opened, after, 'h3', 'elsewhere')
        const overriding = await refused(
          journal.appendLoop(prepareWrite(opened, after, 'p3', elsewhere)),
          'invalid',
          'a P at another position while h1 is undetermined',
        )
        assert.equal(overriding.kind === 'invalid' ? overriding.field : '', 'handoff')
        assert.deepEqual(await read(opened), after, 'the original H stays')
      },
    },
    {
      name: 'Ja resolve: a prepared outcome publishes exactly its message with one message event, clears the pending handoff and advances one revision; the retry recognizes the receipt; an outcome that does not match P, or a Ja without the message, is invalid',
      run: async () => {
        const opened = await fixture.open('ja-resolve')
        const { journal } = opened
        const open = await read(opened)
        const request = pendingHandoff(opened, open, 'h1')
        await ok(journal.appendLoop(prepareWrite(opened, open, 'p1', request)), 'P')
        const prepared1 = prepared(request)
        const before = await read(opened)
        const emitted = (await events(opened)).length
        const mismatched = prepared(pendingHandoff(opened, before, 'h9'))
        await refused(
          journal.appendLoop(resolveWrite(opened, before, 'ja-mismatch', mismatched)),
          'invalid',
          'a resolve whose outcome names another request',
        )
        await refused(
          journal.appendLoop(
            resolveWrite(opened, before, 'ja-no-message', prepared1, { events: [] }),
          ),
          'invalid',
          'a prepared resolve without its message event',
        )
        assert.deepEqual(await read(opened), before, 'the refusals wrote nothing')
        const ja = resolveWrite(opened, before, 'ja1', prepared1)
        const receipt = await ok(journal.appendLoop(ja), 'Ja')
        const after = await read(opened)
        assert.equal(Number(after.revision), Number(before.revision) + 1)
        assert.equal(after.handoff, null)
        const all = await events(opened)
        assert.equal(all.length, emitted + 1, 'one message event')
        assert.deepEqual(all.at(-1)?.body, {
          kind: 'message',
          message: request.candidate,
          source: evidence(`admission/${request.reference.operation}`),
        })
        assert.deepEqual(await ok(journal.appendLoop(ja), 'the retry'), receipt)
        assert.deepEqual(await read(opened), after, 'the retry wrote nothing')
        await notSuccessful(
          journal.appendLoop(resolveWrite(opened, after, 'ja-again', prepared1)),
          'a second Ja of the same H',
        )
      },
    },
    {
      name: 'Ja resolve of a rejected outcome: no message enters the history and no event is written, the pending handoff is cleared and one revision is allocated',
      run: async () => {
        const opened = await fixture.open('ja-rejected')
        const { journal } = opened
        const open = await read(opened)
        const request = pendingHandoff(opened, open, 'h1')
        await ok(journal.appendLoop(prepareWrite(opened, open, 'p1', request)), 'P')
        const before = await read(opened)
        const emitted = (await events(opened)).length
        const rejected = outcomeOf(request, {
          kind: 'rejected',
          reason: 'malformed',
          evidence: evidence('rejected/h1'),
        })
        await refused(
          journal.appendLoop(
            resolveWrite(opened, before, 'ja-published', rejected, {
              events: [
                { kind: 'message', message: request.candidate, source: evidence('rejected/h1') },
              ],
            }),
          ),
          'invalid',
          'a rejected resolve that publishes the candidate',
        )
        const receipt = await ok(
          journal.appendLoop(resolveWrite(opened, before, 'ja1', rejected)),
          'the rejected Ja',
        )
        const after = await read(opened)
        assert.equal(Number(after.revision), Number(before.revision) + 1)
        assert.equal(receipt.revision, after.revision)
        assert.equal((await events(opened)).length, emitted, 'no event')
        assert.equal(after.handoff, null)
      },
    },
    ...loopRecordCases(fixture),
  ]
}
