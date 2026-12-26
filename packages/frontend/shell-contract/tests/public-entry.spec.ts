import { expect, it } from 'vitest'
import { ShellAssemblyError, slots } from '@omne-harness/shell-contract'

const rootEntry = await import('@omne-harness/shell-contract')

it('exports the toast store, the figure store, the assembly error, the slot table, the contracts of the six shell points and of the actions, the key functions, the attribute a floating item is dragged by, what a host lays out of an attached item, the three point declarations, the two needs, the standing of a protocol need, the point it refers to and which of its operations only a person does, the declaration of a part with its check and its reading, the projection of the changes, the colours a look may not take for its own with how near is too near, and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ACTION_TOKENS',
    'APP_PART',
    'DRAWN_BY_ATTRIBUTE',
    'FELL_BACK',
    'FLOAT_GRIP_ATTRIBUTE',
    'FOR_PERSON',
    'GRANTS_ITSELF',
    'GUEST_FORMS_POINT',
    'HANDED_POINT',
    'KEYMAP_POINT',
    'LAYOUT_POINT',
    'LENT_ENTRIES',
    'NEAR_RESERVED',
    'NO_TENANT',
    'PARTS_POINT',
    'PART_ATTRIBUTE',
    'PORTS_POINT',
    'PROTOCOLS_POINT',
    'READ_FOR_ALL',
    'RENDER_POINT',
    'RESERVED_CHORDS',
    'RESERVED_TOKENS',
    'SPEAKS_AS_SYSTEM',
    'STYLE_POINT',
    'ShellAssemblyError',
    'TOKENS_POINT',
    'actionAt',
    'actionsContract',
    'apart',
    'attachWhile',
    'attachedEntry',
    'bareChord',
    'byPersonOf',
    'changesOn',
    'chordLabel',
    'chordOf',
    'createFigureStore',
    'createToastStore',
    'defineChoicePoint',
    'defineFunctionPoint',
    'defineKeyedPoint',
    'definePart',
    'definePoint',
    'defineRenderPoint',
    'itemEntry',
    'judgeBinding',
    'keyClashes',
    'keymapContract',
    'keymapOf',
    'layersOf',
    'lookScope',
    'needPoint',
    'needProtocol',
    'needStanding',
    'normalChord',
    'partFault',
    'partsOn',
    'pluginContracts',
    'projectionOn',
    'protocolClientOf',
    'resolveKey',
    'serviceKey',
    'shellContracts',
    'shellGuestForms',
    'slotPoints',
    'slots',
    'tenantScope',
    'tokensPutBy',
    'tooNear',
    'valueFault',
  ])
})

it('declares eight slots, three that hold one and five lists', () => {
  expect(slots).toEqual({
    gate: { kind: 'one' },
    pages: { kind: 'list' },
    sidebar: { kind: 'list' },
    float: { kind: 'list' },
    back: { kind: 'one' },
    say: { kind: 'one' },
    attached: { kind: 'list' },
    actions: { kind: 'list' },
  })
  expect(ShellAssemblyError.prototype).toBeInstanceOf(Error)
})

it('declares the six points of the shell itself: the login gate fixed and closed, the other five open while running, the most specific item counting', () => {
  const { shellContracts } = rootEntry
  expect(
    shellContracts.map(contract => [
      contract.name,
      contract.arity,
      contract.binding,
      contract.resolve,
      contract.scopes === undefined || contract.scopes === 'all' ? 'open' : contract.scopes.why,
      contract.example.includes('no member of a plugin') ? 'none to write' : 'a member to copy',
    ]),
  ).toEqual([
    ['shell.gate', 'one', 'build', 'conflict', 'no-tenant', 'none to write'],
    ['shell.pages', 'list', 'run', 'most-specific', 'open', 'a member to copy'],
    ['shell.sidebar', 'list', 'run', 'most-specific', 'open', 'a member to copy'],
    ['shell.float', 'list', 'run', 'most-specific', 'open', 'a member to copy'],
    ['shell.back', 'one', 'run', 'most-specific', 'open', 'a member to copy'],
    ['shell.say', 'one', 'run', 'most-specific', 'open', 'a member to copy'],
  ])
})
