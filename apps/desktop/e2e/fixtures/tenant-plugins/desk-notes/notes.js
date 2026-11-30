const RETRY_MS = 1000

export const first = ({ React, ports }) => {
  const notes = ports['notes/v1']
  function First() {
    const [note, setNote] = React.useState(undefined)
    React.useEffect(() => {
      let live = true
      let timer
      const ask = async () => {
        const answer = await notes.list({})
        if (!live) return
        if (answer.outcome === 'succeeded') setNote(answer.body.notes[0])
        else timer = setTimeout(ask, RETRY_MS)
      }
      void ask()
      return () => {
        live = false
        clearTimeout(timer)
      }
    }, [])
    return React.createElement('p', { 'data-desk-notes': 'first' }, note ?? '')
  }
  return {
    title: '第一条笔记',
    width: 240,
    height: 140,
    edge: 'right',
    render: () => React.createElement(First),
  }
}
