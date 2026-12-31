/** A definition that writes no reference optional, with every other thing a reference can say. */
export const WRITTEN = {
  category: 'AgentDefinition',
  name: 'plain',
  type: 'master',
  summary: 'Helps.',
  references: [
    { capability: { category: 'tool', name: 'Files' }, resident: true },
    { capability: { category: 'tool', name: 'Shell' }, resident: false },
    { capability: { category: 'skill', name: 'review' }, resident: true },
    { capability: { category: 'mcp', name: 'board' } },
  ],
  attributes: [{ item: 'model' }],
  inherit: { from: 'tenant', categories: ['tool'], resident: true },
}
