import { defineProtocol, ruleCodec } from '@omne-harness/public-contract'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'

const empty = ruleCodec({ kind: 'object', fields: {} })
const noteRef = ruleCodec({ kind: 'object', fields: { noteId: { rule: { kind: 'text' } } } })
const note = ruleCodec({
  kind: 'object',
  fields: { noteId: { rule: { kind: 'text' } }, title: { rule: { kind: 'text' } } },
})

export function notesProtocol(major = 1) {
  return defineProtocol({
    name: 'notes',
    major,
    operations: {
      'read-note': {
        identity: 'login',
        effect: 'read',
        limit: 'small',
        body: noteRef,
        outcomes: { succeeded: note, 'not-found': empty },
      },
      'save-note': {
        identity: 'acting-tenant',
        effect: 'commit',
        limit: 'input',
        body: note,
        outcomes: { succeeded: empty, conflict: empty },
        countsAsAccess: true,
      },
    },
    observations: {
      'watch-note': { identity: 'login', open: noteRef, frame: note, ends: ['note-deleted'] },
    },
  })
}
export type NotesProtocol = ReturnType<typeof notesProtocol>

export function notesContribution(title: string, major = 1): AccessContribution<NotesProtocol> {
  return {
    protocol: notesProtocol(major),
    operations: {
      'read-note': async (_call, body) => ({
        outcome: 'succeeded',
        body: { noteId: body.noteId, title },
      }),
      'save-note': async () => ({ outcome: 'succeeded', body: {} }),
    },
    observations: {
      'watch-note': async () => ({ outcome: 'basis-unavailable' }),
    },
  }
}

export const NOTES = { name: 'notes', major: 1 } as const

const taggedNote = ruleCodec({
  kind: 'object',
  fields: { noteId: { rule: { kind: 'text' } }, tenant: { rule: { kind: 'text' } } },
})

export function pipelineNotesProtocol(major = 1) {
  const base = notesProtocol(major)
  return defineProtocol({
    name: 'notes',
    major,
    operations: {
      'read-note': {
        identity: 'login',
        effect: 'read',
        limit: 'small',
        body: noteRef,
        outcomes: { succeeded: note, 'not-found': empty },
      },
      'save-note': {
        identity: 'acting-tenant',
        effect: 'commit',
        limit: 'input',
        body: note,
        outcomes: { succeeded: empty, conflict: empty },
        countsAsAccess: true,
      },
      'open-note': {
        identity: 'acting-tenant',
        effect: 'read',
        limit: 'small',
        body: noteRef,
        outcomes: { succeeded: note },
        countsAsAccess: true,
        delegable: true,
      },
      ping: {
        identity: 'none',
        effect: 'read',
        limit: 'small',
        body: empty,
        outcomes: { succeeded: empty },
        countsAsAccess: true,
      },
      'tag-note': {
        identity: 'acting-tenant',
        effect: 'commit',
        limit: 'small',
        body: taggedNote,
        outcomes: { succeeded: empty },
      },
    },
    observations: {
      ...base.observations,
      'watch-all': { identity: 'none', open: empty, frame: note, ends: [] },
      'watch-tenant': {
        identity: 'acting-tenant',
        limit: 'input',
        open: noteRef,
        frame: note,
        ends: ['note-deleted'],
        countsAsAccess: true,
      },
    },
  })
}
export type PipelineNotesProtocol = ReturnType<typeof pipelineNotesProtocol>
