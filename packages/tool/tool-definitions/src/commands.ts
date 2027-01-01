import type { Command, Field } from './protocol.ts'
import type { ProgramSide } from './program-side.ts'

const CLOSED: ProgramSide = { kind: 'closed' }
const integer = { type: 'integer' }
const text = { type: 'string' }
const flag = { type: 'boolean' }
const fileType = { enum: ['file', 'directory', 'symlink'] }
type Data = Extract<ProgramSide, { kind: 'data' }>
const value = (required: readonly string[], properties: object): Data => ({
  kind: 'data',
  external: false,
  schema: { type: 'object', required, properties },
})
/** Where the name a moved path had is still written, and over how many of the files that was looked for. */
const still_named = {
  type: 'array',
  items: {
    type: 'object',
    required: ['path', 'line', 'text'],
    properties: { path: text, line: integer, text },
  },
}
const looked = { enum: ['whole', 'part', 'none'] }
const skipped = {
  type: 'array',
  items: {
    type: 'object',
    required: ['why', 'count', 'first'],
    properties: { why: text, count: integer, first: { type: 'array', items: text } },
  },
}
const changing = {
  version: text,
  effect: text,
  set_aside: text,
  leftover: text,
  unguarded: flag,
  changed_since_read: flag,
}
const EDITED = value(['version', 'effect'], changing)
const asides = {
  type: 'array',
  items: { type: 'object', required: ['path', 'id'], properties: { path: text, id: text } },
}
const WROTE = value(['version', 'effect'], { ...changing, bytes: integer })
const SAVED = value(['version', 'effect', 'media_type', 'bytes'], {
  ...changing,
  media_type: text,
  bytes: integer,
})

const path: Field = {
  name: 'path',
  kind: 'string',
  required: true,
  description:
    'Absolute path, or a path relative to the workspace root, such as "." or "sub/file.txt".',
}
const mode: Field = {
  name: 'mode',
  kind: 'string',
  choices: ['create', 'replace'],
  default: 'create',
  description:
    'Create a new file or replace an existing file. create fails when the file exists; replace writes nothing over content this session has not read, and answers what stands there.',
}
const writeMode: Field = {
  ...mode,
  choices: ['create', 'replace', 'append'],
  description:
    'Create a new file, replace an existing file, or append to the end of a file. create fails when the file exists; replace writes nothing over content this session has not read, and answers what stands there; append creates a missing file and writes nothing when the file changed under it.',
}
const old: Field = {
  name: 'old_text',
  kind: 'string',
  required: true,
  description: 'Exact nonempty original text. Exactly one match is required.',
}
const replacement: Field = {
  name: 'new_text',
  kind: 'text',
  required: true,
  description: 'Replacement text. Original line endings remain unchanged elsewhere.',
}
const version: Field = {
  name: 'expected_version',
  kind: 'string',
  description: 'Optional observed version condition. A version grants no access.',
}
const after: Field = {
  name: 'after',
  kind: 'string',
  description: 'The next of the previous page, to go on after it. Omit to start.',
}
const limit: Field = {
  name: 'limit',
  kind: 'positive',
  description: 'Maximum entries or hits of one page. Omit for the most one page holds.',
}
const recursive: Field = {
  name: 'recursive',
  kind: 'boolean',
  description: 'Include descendants. Omit for false.',
}
const terminal: Field = {
  name: 'terminal',
  kind: 'terminal',
  description:
    'Copy the complete terminal id and generation. An invalid reference never falls back to one-shot execution.',
}
const env: Field = {
  name: 'env',
  kind: 'env',
  description: 'Explicit string environment entries. Execution overrides apply to this call only.',
}
const cwd: Field = {
  name: 'cwd',
  kind: 'string',
  description:
    'Directory for this call. Omit to use the configured directory or current terminal directory.',
}
const BASE: readonly Field[] = [
  {
    name: 'base',
    kind: 'string',
    description:
      'The file this one was made from, by its path before the change, or "none" for a file that is new. Word, Excel and PowerPoint files are compared with it before they are handed over, and are not when something else changed too.',
  },
  {
    name: 'base_ref',
    kind: 'reference',
    description: 'The same by its content reference, such as of an attachment, instead of base.',
  },
  {
    name: 'meant',
    kind: 'strings',
    description:
      'The places that were to change, written as open and find write them: "Sheet1!B2:D5", "Sheet1", "Heading › 第 2 段", "第 3 张 › 标题 1". Omit when none was.',
  },
]
function withHelp(commands: readonly Command[]): readonly Command[] {
  return [
    ...commands,
    {
      name: 'help',
      readOnly: true,
      summary: 'Show the full usage of one command, or list the commands and the rules.',
      program: CLOSED,
      fields: [
        {
          name: 'name',
          kind: 'string',
          choices: commands.map(command => command.name),
          description: 'The command to explain. Omit to list all commands and the rules.',
        },
      ],
    },
  ]
}

export const filesCommands: readonly Command[] = withHelp([
  {
    name: 'read',
    readOnly: true,
    summary: 'Read a UTF-8 text page with version and byte offsets.',
    program: value(['text', 'offset_bytes', 'next_offset_bytes', 'eof', 'version'], {
      text,
      offset_bytes: integer,
      next_offset_bytes: integer,
      eof: flag,
      version: text,
    }),
    fields: [
      path,
      {
        name: 'offset_bytes',
        kind: 'offset',
        description: 'Byte offset. Omit for zero. Start and end must preserve UTF-8 boundaries.',
      },
      {
        name: 'limit_bytes',
        kind: 'positive',
        description: 'Maximum bytes requested. Omit to use resultMaxBytes.',
      },
    ],
  },
  {
    name: 'open',
    readOnly: true,
    summary:
      'Open an image, audio, PDF, Word, Excel or PowerPoint file to perceive, or a video (omit start_seconds/end_seconds for duration, size and audio; pass both to perceive that interval).',
    program: CLOSED,
    fields: [
      { ...path, required: false },
      {
        name: 'ref',
        kind: 'reference',
        description: 'A content reference instead of path.',
      },
      { name: 'start_seconds', kind: 'seconds', description: 'Start of the interval.' },
      { name: 'end_seconds', kind: 'seconds', description: 'End of the interval.' },
      {
        name: 'modalities',
        kind: 'strings',
        choices: ['frames', 'audio'],
        description: 'Omit for both.',
      },
      {
        name: 'frames',
        kind: 'frames',
        description: 'Omit for about 16 frames, at most 2 a second.',
      },
    ],
  },
  {
    name: 'preview',
    readOnly: true,
    summary:
      'Read an existing file by path, store an immutable version in one step, open its preview in this session, and return its #omne-file/... link.',
    program: CLOSED,
    fields: [path, ...BASE],
  },
  {
    name: 'publish',
    readOnly: true,
    summary:
      'Read an existing file by path, store an immutable downloadable version in one step, and return its #omne-file/... link.',
    program: CLOSED,
    fields: [path, ...BASE],
  },
  {
    name: 'write',
    summary:
      'Create, replace or append to UTF-8 file bytes (mode defaults to "create"; parents=true creates missing parent directories). Write a long text in parts: create with the first part, then append the rest.',
    program: WROTE,
    inParts: 'write the first part with mode "create", then the rest with mode "append"',
    fields: [
      path,
      {
        name: 'text',
        kind: 'text',
        required: true,
        description:
          'UTF-8 text: the whole file, or the part to append. No newline conversion occurs.',
      },
      writeMode,
      {
        name: 'parents',
        kind: 'boolean',
        description: 'Create missing parent directories first. Omit for false.',
      },
      version,
    ],
  },
  {
    name: 'save',
    summary:
      'Create or replace a file with the original bytes of a content reference (mode defaults to "create"; parents=true creates missing parent directories).',
    program: SAVED,
    fields: [
      path,
      {
        name: 'ref',
        kind: 'reference',
        required: true,
        description:
          'The content reference as a receipt gives it: storage, key, mediaType, bytes and digest.',
      },
      mode,
      {
        name: 'parents',
        kind: 'boolean',
        description: 'Create missing parent directories first. Omit for false.',
      },
      version,
    ],
  },
  {
    name: 'edit',
    summary: 'Replace exactly one original match and return a diff.',
    program: EDITED,
    fields: [path, old, replacement],
  },
  {
    name: 'patch',
    summary: 'Preflight all exact edits before one batch submission.',
    program: value(['published'], {
      published: { type: 'array', items: text },
      set_aside: asides,
      leftover: asides,
      unguarded: flag,
      changed_since_read: { type: 'array', items: text },
    }),
    fields: [
      {
        name: 'edits',
        kind: 'edits',
        required: true,
        description:
          'Nonempty list of {path,old_text,new_text}. Paths are absolute or relative to the workspace root. Match against original files. Duplicate or overlapping ranges are rejected.',
      },
    ],
  },
  {
    name: 'list',
    readOnly: true,
    summary:
      'List actual entry names and metadata (relative paths like "." resolve from the working directory).',
    fields: [path, after, limit],
    program: value(['entries', 'next', 'skipped'], {
      entries: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'type', 'size_bytes'],
          properties: { name: text, type: fileType, size_bytes: integer },
        },
      },
      next: { type: ['string', 'null'] },
      skipped,
    }),
  },
  {
    name: 'find',
    readOnly: true,
    summary:
      'Find entries by name, or lines of files by text or regular expression, and tell what was skipped (match defaults to "name").',
    program: value(['hits', 'next', 'skipped'], {
      hits: {
        type: 'array',
        items: {
          type: 'object',
          required: ['path', 'line', 'text'],
          properties: {
            path: text,
            line: { type: ['integer', 'null'] },
            text: { type: ['string', 'null'] },
          },
        },
      },
      next: { type: ['string', 'null'] },
      skipped,
    }),
    fields: [
      path,
      {
        name: 'pattern',
        kind: 'string',
        required: true,
        description:
          'For name: part of a name, or a glob such as "*.ts" or "src/**/*.{ts,tsx}" (with a slash it is matched against the path below path). For content: the exact text. For regex: an RE2 expression for one line.',
      },
      {
        name: 'match',
        kind: 'string',
        choices: ['name', 'content', 'regex'],
        default: 'name',
        description:
          'name finds entries; content and regex find lines, with their numbers, or in a Word, Excel or PowerPoint file with their places.',
      },
      recursive,
      { name: 'ignore_case', kind: 'boolean', description: 'Omit for false.' },
      {
        name: 'exclude',
        kind: 'strings',
        description: 'Names of directories not to enter, such as "node_modules".',
      },
      {
        name: 'gitignore',
        kind: 'boolean',
        description: 'Leave out what the .gitignore files below path ignore. Omit for false.',
      },
      after,
      limit,
    ],
  },
  {
    name: 'info',
    readOnly: true,
    summary: 'Observe metadata and a bounded binary sample.',
    fields: [path],
    program: value(['type', 'size_bytes', 'modified_ms', 'version'], {
      type: fileType,
      size_bytes: integer,
      modified_ms: { type: 'number' },
      version: text,
    }),
  },
  ...['move', 'copy'].map(name => ({
    name,
    summary: `${name === 'move' ? 'Move' : 'Copy'} a path to an authorized destination.`,
    program:
      name === 'move'
        ? value(['version', 'still_named', 'looked'], { version: text, still_named, looked })
        : value(['version'], { version: text }),
    fields: [
      path,
      {
        name: 'target',
        kind: 'string',
        required: true,
        description:
          'Destination path, absolute or relative to the workspace root. The host names its authorized parent.',
      } satisfies Field,
      {
        name: 'replace',
        kind: 'boolean',
        description: 'Allow destination replacement. Omit for false.',
      } satisfies Field,
      version,
    ],
  })),
  {
    name: 'delete',
    summary: 'Remove the selected path.',
    fields: [path, recursive, version],
    program: value(['removed'], { removed: flag }),
  },
  {
    name: 'mkdir',
    summary: 'Create a directory.',
    program: value(['version'], { version: text }),
    fields: [
      path,
      { name: 'parents', kind: 'boolean', description: 'Create missing parents. Omit for false.' },
    ],
  },
])

/** What a one-shot command needs outside the sandbox: the machine itself, or one destination. */
export const OUTSIDE = 'outside'
export const OUTSIDE_HOST = 'host'
const OUTSIDE_SAYS =
  'What the command needs outside the sandbox. "host": run it on the computer itself, as the user, outside the sandbox (Docker, gh, pushing over SSH, writing outside the working directory). "name:port": keep it in the sandbox and let it connect to that one destination, for example "api.example.com:443", or "localhost:5432" for a service already running here. Either may be asked about first. Leave it out for everything else, and not with terminal.'

export const shellCommands: readonly Command[] = withHelp([
  {
    name: 'create_session',
    summary: 'Create a persistent terminal for subsequent calls in the current session.',
    program: CLOSED,
    fields: [
      cwd,
      env,
      {
        name: 'columns',
        kind: 'positive',
        description: 'Terminal columns. Supply together with rows.',
      },
      {
        name: 'rows',
        kind: 'positive',
        description: 'Terminal rows. Supply together with columns.',
      },
    ],
  },
  {
    name: 'execute',
    summary:
      'Execute a script once or in the referenced terminal. For slow one-shot commands while doing independent work, set run_in_background=true (what it prints meanwhile is kept, and the outcome comes back as a system reminder).',
    program: {
      ...value(['exit_code', 'signal', 'stdout', 'stderr', 'duration_ms'], {
        exit_code: { type: ['integer', 'null'] },
        signal: { type: ['string', 'null'] },
        stdout: text,
        stderr: text,
        duration_ms: { type: 'number' },
      }),
      unless: ['terminal'],
    },
    fields: [
      {
        name: 'script',
        kind: 'text',
        required: true,
        description: 'Script passed to the configured shell or terminal.',
      },
      terminal,
      cwd,
      env,
      { name: 'stdin', kind: 'text', description: 'Optional UTF-8 standard input.' },
      {
        name: 'run_in_background',
        kind: 'boolean',
        description:
          'true starts a one-shot execution in the background and returns a placeholder at once; not with terminal.',
      },
      {
        name: OUTSIDE,
        kind: 'string',
        description: OUTSIDE_SAYS,
      },
    ],
    background: { unless: ['terminal'] },
  },
  {
    name: 'close_session',
    summary: 'Close the exact referenced terminal and report confirmation.',
    program: CLOSED,
    fields: [{ ...terminal, required: true }],
  },
  {
    name: 'info',
    readOnly: true,
    summary:
      'Show the current execution environment, live terminal sessions and retained processes.',
    program: CLOSED,
    fields: [],
  },
])

export const screenCommands: readonly Command[] = withHelp([
  {
    name: 'screens',
    readOnly: true,
    summary: 'List the screens of the machine: identifier, name, pixels, scale and place.',
    fields: [],
  },
  {
    name: 'capture',
    readOnly: true,
    summary:
      'Take a picture of one screen so the model sees it (omit screen for the primary display; optional region {x, y, width, height} in physical pixels crops a rectangle; omit region for the full screen).',
    fields: [
      {
        name: 'screen',
        kind: 'string',
        description:
          'The identifier of a screen, as screens lists it. Omit for the primary screen.',
      },
      {
        name: 'region',
        kind: 'region',
        description:
          'A rectangle of the screen to take instead of all of it, in its physical pixels as screens gives them: { x, y, width, height }. Take one to see small things larger.',
      },
    ],
  },
])

export const codeCommands: readonly Command[] = [
  {
    name: 'execute',
    summary: 'Run one TypeScript program and return its result.',
    program: { kind: 'value', external: true, schema: {} },
    fields: [
      {
        name: 'code',
        kind: 'text',
        description:
          'The body of an async function, in TypeScript. Top-level await and return work. Send real line breaks. Give code or path, not both.',
      },
      {
        name: 'path',
        kind: 'string',
        description:
          'The path of a file that holds such a body. The file is read once, now; later changes do not reach this run.',
      },
      {
        name: 'input',
        kind: 'json',
        description:
          'Optional JSON value, given as the value itself (an object as an object, not as a string that holds JSON). The program reads it as the constant input.',
      },
      {
        name: 'run_in_background',
        kind: 'boolean',
        description:
          'true starts the program in the background and returns a placeholder at once; its outcome comes back later as a system reminder.',
      },
    ],
    background: { unless: [] },
  },
  {
    name: 'help',
    readOnly: true,
    summary: 'Show how to write a program: the rules and the limits here.',
    fields: [],
  },
]
