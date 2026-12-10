// The module is compiled in a worker started from this plugin's own files, and the worker answers 2 + 40.
const sum = new Promise(done => {
  const worker = new Worker(new URL('./worker.js', import.meta.url))
  worker.onmessage = event => done(event.data)
  worker.onerror = event => done(`worker: ${event.message ?? 'failed'}`)
})

export const chip = ({ React }) => ({
  id: 'wasm-chip',
  order: 55,
  render: ({ grip }) => {
    const [answer, keep] = React.useState('算着')
    React.useEffect(() => {
      let left = true
      sum.then(value => left && keep(String(value)))
      return () => {
        left = false
      }
    }, [])
    return React.createElement(
      'div',
      { ...grip, 'data-omne-part': 'wasm-chip.card' },
      `模块答 ${answer}`,
    )
  },
})
