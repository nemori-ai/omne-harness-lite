import { describe, expect, it } from 'vitest'
import { pngSize, treeOf } from '../src/page.ts'
import { currentRawCdpAxTreeDecoder, setRawCdpAxTreeDecoder } from '../src/raw-cdp-bypass.ts'

const ax = (
  nodeId: string,
  fields: {
    role?: string
    name?: string
    value?: string
    parentId?: string
    backend?: number
    ignored?: boolean
    states?: Record<string, unknown>
  } = {},
) => ({
  nodeId,
  ...(fields.ignored === undefined ? {} : { ignored: fields.ignored }),
  ...(fields.role === undefined ? {} : { role: { value: fields.role } }),
  ...(fields.name === undefined ? {} : { name: { value: fields.name } }),
  ...(fields.value === undefined ? {} : { value: { value: fields.value } }),
  ...(fields.parentId === undefined ? {} : { parentId: fields.parentId }),
  ...(fields.backend === undefined ? {} : { backendDOMNodeId: fields.backend }),
  properties: Object.entries(fields.states ?? {}).map(([name, value]) => ({
    name,
    value: { value },
  })),
})

describe('the tree a page shows, as the instance reads it', () => {
  it('keeps the elements, with parents across the nodes the browser leaves out', () => {
    const tree = treeOf([
      ax('1', { role: 'RootWebArea', name: 'Form', backend: 1 }),
      ax('2', { ignored: true, parentId: '1', backend: 2 }),
      ax('3', { role: 'generic', parentId: '2' }),
      ax('4', {
        role: 'button',
        name: 'Save',
        parentId: '3',
        backend: 4,
        states: { disabled: true, focusable: true },
      }),
    ])
    expect(tree).toEqual([
      {
        node: 1,
        role: 'RootWebArea',
        name: 'Form',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
      {
        node: 4,
        role: 'button',
        name: 'Save',
        states: ['disabled'],
        value: null,
        secret: false,
        parent: 1,
      },
    ])
  })

  it('takes a state that is true, mixed or the text true, and no other', () => {
    const [node] = treeOf([
      ax('1', {
        role: 'checkbox',
        backend: 1,
        states: {
          checked: 'mixed',
          expanded: 'true',
          selected: false,
          required: true,
          focused: 'false',
        },
      }),
    ])
    expect(node?.states).toEqual(['checked', 'expanded', 'required'])
  })

  it('marks a field whose value the browser masks as a secret; the masked value is never the text', () => {
    const [password, plain, empty] = treeOf([
      ax('1', { role: 'textbox', name: 'Password', value: '••••', backend: 1 }),
      ax('2', { role: 'textbox', name: 'Name', value: 'Ada', backend: 2 }),
      ax('3', { role: 'textbox', name: 'Empty', value: '', backend: 3 }),
    ])
    expect(password).toMatchObject({ secret: true, value: '\u2022\u2022\u2022\u2022' })
    expect(plain).toMatchObject({ secret: false, value: 'Ada' })
    expect(empty).toMatchObject({ secret: false, value: '' })
  })

  it('marks a password input as a secret by its type too, when it is empty and shows no dots', () => {
    const [password, name] = treeOf(
      [
        ax('1', { role: 'textbox', name: 'Password', value: '', backend: 1 }),
        ax('2', { role: 'textbox', name: 'Name', value: '', backend: 2 }),
      ],
      new Set([1]),
    )
    expect(password).toMatchObject({ secret: true, value: '' })
    expect(name).toMatchObject({ secret: false })
  })

  it('reads the size of a picture from its header', () => {
    const header = new Uint8Array(24)
    const view = new DataView(header.buffer)
    view.setUint32(16, 1280)
    view.setUint32(20, 800)
    expect(pngSize(header)).toEqual({ width: 1280, height: 800 })
  })

  it('extracts safe href URLs from link properties while ignoring javascript and data URLs', () => {
    const [valid, jsLink, dataLink] = treeOf([
      ax('1', {
        role: 'link',
        name: 'Item B09XYZ',
        backend: 1,
        states: { url: 'https://www.amazon.com/dp/B09XYZ1234' },
      }),
      ax('2', {
        role: 'link',
        name: 'Run',
        backend: 2,
        states: { url: 'javascript:void(0)' },
      }),
      ax('3', {
        role: 'link',
        name: 'Inline',
        backend: 3,
        states: { url: 'data:text/html,hi' },
      }),
    ])
    expect(valid?.value).toBe('https://www.amazon.com/dp/B09XYZ1234')
    expect(jsLink?.value).toBeNull()
    expect(dataLink?.value).toBeNull()
  })

  it('installs and restores a RawCdpAxTreeDecoder cleanly via its narrow port', () => {
    expect(currentRawCdpAxTreeDecoder()).toBeNull()
    const fake = { decodeTree: () => [] }
    const restore = setRawCdpAxTreeDecoder(fake)
    try {
      expect(currentRawCdpAxTreeDecoder()).toBe(fake)
    } finally {
      restore()
    }
    expect(currentRawCdpAxTreeDecoder()).toBeNull()
  })
})
