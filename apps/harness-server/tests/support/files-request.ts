const strings = (values: readonly string[]) => ({
  kind: 'array',
  items: values.map(value => ({ kind: 'string', value })),
})

/** What a tool that works on files declares it needs. */
const NEEDS_FILES = {
  value: {
    kind: 'object',
    entries: [
      { key: 'facilities', value: strings(['files']) },
      { key: 'isolation', value: strings([]) },
      { key: 'layers', value: strings(['host_machine']) },
    ],
  },
}
/** The part of a fixed request that tells which tool is called and how. */
export const callOfFiles = (environment: object | null = NEEDS_FILES) => ({
  availability: {
    definition: { name: 'Files', kind: 'function', declarations: { environment } },
  },
  command: null,
  arguments: { effective: '{}' },
})
