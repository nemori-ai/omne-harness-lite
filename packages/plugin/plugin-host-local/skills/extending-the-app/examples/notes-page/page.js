const RETRY_MS = 2000
// The page is drawn a moment before its protocol is there: this many tries say nothing.
const QUIET_TRIES = 3
const NOTES = 'notes/v1'
const WHY = {
  open: '笔记此刻没有应答。',
  absent: `服务端没有 ${NOTES}，读不到笔记。`,
  'other-major': `服务端的笔记不是 ${NOTES} 这一版，读不到。`,
  conflict: `服务端有两份 ${NOTES}，不知道该用哪一份。`,
}

export function page({ React, ui, ports, shell }) {
  const h = React.createElement
  const notes = ports[NOTES]
  function Notes() {
    const [read, setRead] = React.useState({ kind: 'reading' })
    React.useEffect(() => {
      let live = true
      let timer
      const ask = async tries => {
        const answer = await notes.list({})
        if (!live) return
        if (answer.outcome === 'succeeded') setRead({ kind: 'listed', notes: answer.body.notes })
        else if (answer.outcome !== 'unavailable') setRead({ kind: 'failed' })
        else {
          if (tries >= QUIET_TRIES) setRead({ kind: 'missing', why: shell.standing(NOTES).kind })
          timer = setTimeout(ask, RETRY_MS, tries + 1)
        }
      }
      void ask(1)
      return () => {
        live = false
        clearTimeout(timer)
      }
    }, [])
    const drawn = {
      reading: () => h(ui.LoadingState, { label: '正在读取笔记……' }),
      missing: () => h(ui.InlineNotice, { tone: 'caution' }, WHY[read.why]),
      failed: () => h(ui.InlineNotice, null, '没有读到笔记。'),
      listed: () =>
        h(
          'ul',
          null,
          read.notes.map(note => h('li', { key: note }, note)),
        ),
    }
    return h(ui.PageColumn, null, h(ui.PageHeader, { title: 'Notes' }), drawn[read.kind]())
  }
  return { title: 'Notes', order: 60, icon: 'file', render: () => h(Notes) }
}
