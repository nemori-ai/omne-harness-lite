export function protocol() {
  return {
    contract: {
      name: 'reading-shelf',
      major: 1,
      operations: {
        list: {
          effect: 'read',
          limit: 'small',
          body: { kind: 'object', fields: {} },
          result: {
            kind: 'object',
            fields: {
              books: { rule: { kind: 'array', item: { kind: 'text' } } },
            },
          },
        },
        add: {
          effect: 'commit',
          limit: 'small',
          body: {
            kind: 'object',
            fields: {
              title: { rule: { kind: 'text' } },
            },
          },
          result: {
            kind: 'object',
            fields: {
              books: { rule: { kind: 'array', item: { kind: 'text' } } },
            },
          },
        },
      },
    },
    handlers: {
      async list(_input, { ports }) {
        const stored = await ports.storage.get({ key: 'books' })
        const books =
          stored.outcome === 'done' && stored.value.found && Array.isArray(stored.value.value)
            ? stored.value.value.map(String)
            : []
        return { outcome: 'succeeded', body: { books } }
      },
      async add(input, { ports }) {
        const stored = await ports.storage.get({ key: 'books' })
        const prev =
          stored.outcome === 'done' && stored.value.found && Array.isArray(stored.value.value)
            ? stored.value.value.map(String)
            : []
        const books = [...prev, String(input.title)]
        await ports.storage.put({ key: 'books', value: books })
        return { outcome: 'succeeded', body: { books } }
      },
    },
  }
}
