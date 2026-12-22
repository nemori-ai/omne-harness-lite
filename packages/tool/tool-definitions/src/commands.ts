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
const WRITTEN = value(['version', 'effect'], { version: text, effect: text })
const WROTE = value(['version', 'effect'], { version: text, effect: text, bytes: integer })
const SAVED = value(['version', 'effect', 'media_type', 'bytes'], {
  version: text,
  effect: text,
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
  description: 'Create a new file or replace an existing file. create fails when the file exists.',
}
const writeMode: Field = {
  ...mode,
  choices: ['create', 'replace', 'append'],
  description:
    'Create a new file, replace an existing file, or append to the end of a file. create fails when the file exists; append creates a missing file and writes nothing when the file changed under it.',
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
const offset: Field = {
  name: 'offset',
  kind: 'offset',
  description: 'Zero-based facility page offset. Omit to start at zero.',
}
const limit: Field = {
  name: 'limit',
  kind: 'positive',
  description: 'Maximum entries or hits. Omit to let the facility choose a page.',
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
      'Open an image, audio or PDF to perceive, or a video (omit start_seconds/end_seconds for duration, size and audio; pass both to perceive that interval).',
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
    fields: [path],
  },
  {
    name: 'publish',
    readOnly: true,
    summary:
      'Read an existing file by path, store an immutable downloadable version in one step, and return its #omne-file/... link.',
    program: CLOSED,
    fields: [path],
  },
  {
    name: 'write',
    summary:
      'Create, replace or append to UTF-8 file bytes (mode defaults to "create"; parents=true creates missing parent directories). Write a long text in parts: create with the first part, then append the rest.',
    program: WROTE,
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
    ],
  },
  {
    name: 'edit',
    summary: 'Replace exactly one original match and return a diff.',
    program: WRITTEN,
    fields: [path, old, replacement],
  },
  {
    name: 'patch',
    summary: 'Preflight all exact edits before one batch submission.',
    program: value(['published'], { published: { type: 'array', items: text } }),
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
    fields: [path, offset, limit],
    program: value(['entries', 'next_offset'], {
      entries: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'type', 'size_bytes'],
          properties: { name: text, type: fileType, size_bytes: integer },
        },
      },
      next_offset: { type: ['integer', 'null'] },
    }),
  },
  {
    name: 'find',
    readOnly: true,
    summary: 'Find names or file content with facility pagination (match defaults to "name").',
    program: value(['hits', 'next_offset', 'truncated'], {
      hits: {
        type: 'array',
        items: {
          type: 'object',
          required: ['path', 'offset_bytes'],
          properties: { path: text, offset_bytes: { type: ['integer', 'null'] } },
        },
      },
      next_offset: { type: ['integer', 'null'] },
      truncated: flag,
    }),
    fields: [
      path,
      {
        name: 'pattern',
        kind: 'string',
        required: true,
        description: 'UTF-8 search pattern passed to the facility.',
      },
      {
        name: 'match',
        kind: 'string',
        choices: ['name', 'content'],
        default: 'name',
        description: 'Select name matching or content matching.',
      },
      recursive,
      offset,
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
    program: value(['version'], { version: text }),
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
      'Execute a script once or in the referenced terminal. For slow one-shot commands while doing independent work in parallel, set run_in_background=true (running output is staged automatically for BkgToolCalls output).',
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

const TAB_FIELD: Field = {
  name: 'tab',
  kind: 'string',
  required: true,
  description: 'A tab of this session, as open or tabs gives it.',
}

const BROWSER_ITEM_SCHEMA = {
  type: 'object',
  required: ['ref', 'role', 'name', 'states'],
  properties: {
    ref: text,
    role: text,
    name: text,
    states: { type: 'array', items: text },
  },
}
const browserData = (required: readonly string[], properties: object): Data => ({
  kind: 'data',
  external: true,
  schema: { type: 'object', required, properties },
})

export const browserCommands: readonly Command[] = withHelp([
  {
    name: 'open',
    summary: 'Open url or go back/forward/reload; returns page outline.',
    program: browserData(['tab', 'url', 'title', 'outline', 'more'], {
      tab: text,
      url: text,
      title: text,
      outline: { type: 'array', items: BROWSER_ITEM_SCHEMA },
      more: integer,
      challenge: { type: ['string', 'null'] },
    }),
    fields: [
      { name: 'url', kind: 'string', description: 'An http or https address. Give url or go.' },
      {
        name: 'go',
        kind: 'string',
        choices: ['back', 'forward', 'reload'],
        description: 'Move a tab in its history instead of opening an address; needs tab.',
      },
      { name: 'tab', kind: 'string', description: 'The tab to open it in. Omit for a new tab.' },
    ],
  },
  {
    name: 'find',
    readOnly: true,
    summary: 'Find elements by name words (optional role); returns refs.',
    program: browserData(['tab', 'items', 'more'], {
      tab: text,
      items: { type: 'array', items: BROWSER_ITEM_SCHEMA },
      more: integer,
    }),
    fields: [
      TAB_FIELD,
      {
        name: 'query',
        kind: 'string',
        required: true,
        description: 'Words the accessible name contains, any case.',
      },
      {
        name: 'role',
        kind: 'string',
        description:
          'Only elements of this role, as the outline names roles: button, link, textbox, combobox, checkbox, heading…',
      },
    ],
  },
  {
    name: 'read',
    readOnly: true,
    summary: 'Read text or structure (with ref= on controls) via cursor:"str".',
    program: browserData(['tab', 'what', 'content', 'cursor'], {
      tab: text,
      what: text,
      content: text,
      cursor: { type: ['string', 'null'] },
    }),
    fields: [
      TAB_FIELD,
      {
        name: 'what',
        kind: 'string',
        choices: ['text', 'structure'],
        description: 'text (the default) or structure: roles, names and values, indented.',
      },
      {
        name: 'scope',
        kind: 'string',
        description: 'A reference: read only that element and what it holds.',
      },
      {
        name: 'cursor',
        kind: 'string',
        description: 'Where the next part starts, as the previous part gave it.',
      },
    ],
  },
  {
    name: 'act',
    summary:
      'Run 1-20 steps: {do:"click"|"hover",on}, {do:"fill",on,text:"str"}, {do:"select",on,option:"str"}, {do:"press",key}, {do:"wait",text}, {do:"scroll",direction:"down"|"up"|"top"|"bottom",on?}; on:{ref}|{role,name}|{x,y}. Batch to nav/irreversible.',
    program: browserData(['tab', 'url', 'title', 'done', 'appeared', 'gone', 'unchanged'], {
      tab: text,
      url: text,
      title: text,
      done: flag,
      appeared: { type: 'array', items: BROWSER_ITEM_SCHEMA },
      gone: integer,
      unchanged: flag,
      canvas: flag,
      challenge: { type: ['string', 'null'] },
    }),
    fields: [
      TAB_FIELD,
      {
        name: 'steps',
        kind: 'steps',
        required: true,
        description:
          'A list of steps: {do:"click"|"hover",on}, {do:"fill",on,text}, {do:"select",on,option}, {do:"press",key}, {do:"wait",text} or {do:"scroll",direction:"up"|"down"|"top"|"bottom",on?}; on is {ref}, {role,name}, or {x,y} (pixel of last whole-page shot, first step only).',
      },
    ],
  },
  {
    name: 'shot',
    readOnly: true,
    summary: 'Capture a screenshot of the page or one element.',
    program: CLOSED,
    fields: [
      TAB_FIELD,
      { name: 'scope', kind: 'string', description: 'A reference: take only that element.' },
    ],
  },
  {
    name: 'tabs',
    summary: 'List session tabs (closing close first if given).',
    program: browserData(['tabs'], {
      tabs: {
        type: 'array',
        items: {
          type: 'object',
          required: ['tab', 'url', 'title'],
          properties: { tab: text, url: text, title: text },
        },
      },
    }),
    fields: [{ name: 'close', kind: 'string', description: 'A tab to close first.' }],
  },
  {
    name: 'handoff',
    summary: 'Give tab to the person for human-only checks and wait for their reply.',
    program: CLOSED,
    fields: [
      { name: 'tab', kind: 'string', required: true, description: 'The tab to give.' },
      {
        name: 'reason',
        kind: 'string',
        required: true,
        description: 'What the person should do on the page, in one sentence.',
      },
    ],
  },
  {
    name: 'signin',
    summary: 'Sign in using remembered credentials or a secret form card.',
    program: CLOSED,
    fields: [
      { name: 'tab', kind: 'string', required: true, description: 'The tab to sign in on.' },
    ],
  },
])
