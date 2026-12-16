export function page({ React, ui, ports }) {
  const shelf = ports['reading-shelf/v1']

  function Shelf() {
    const [books, setBooks] = React.useState(undefined)
    const [draft, setDraft] = React.useState('')
    const [saving, setSaving] = React.useState(false)
    const epoch = React.useRef(0)

    React.useEffect(() => {
      let live = true
      let timer
      const load = async () => {
        const seen = epoch.current
        const answer = await shelf.list({})
        if (!live) return
        if (answer.outcome === 'succeeded' && epoch.current === seen) setBooks(answer.body.books)
        timer = setTimeout(load, 1000)
      }
      void load()
      return () => {
        live = false
        clearTimeout(timer)
      }
    }, [])

    const submit = async () => {
      const title = draft.trim()
      if (title === '' || saving) return
      epoch.current += 1
      setSaving(true)
      try {
        const answer = await shelf.add({ title })
        if (answer.outcome === 'succeeded') {
          epoch.current += 1
          setBooks(answer.body.books)
          setDraft('')
        }
      } finally {
        setSaving(false)
      }
    }

    return React.createElement(
      'div',
      { 'data-omne-part': 'reading-shelf.page', 'aria-busy': saving ? 'true' : undefined },
      React.createElement(
        ui.PageColumn,
        null,
        React.createElement(ui.PageHeader, { title: '书架' }),
        books === undefined
          ? React.createElement(ui.LoadingState, { label: '正在读取书架……' })
          : React.createElement(
              'div',
              null,
              React.createElement('input', {
                'data-omne-part': 'reading-shelf.input',
                'aria-label': '书名',
                value: draft,
                onChange: event => setDraft(event.target.value),
                onKeyDown: event => {
                  if (event.key === 'Enter') void submit()
                },
              }),
              React.createElement(
                'button',
                {
                  type: 'button',
                  'data-omne-part': 'reading-shelf.add',
                  onClick: () => void submit(),
                },
                '加入书架',
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  'data-omne-part': 'reading-shelf.boom',
                  onClick: () => {
                    throw new Error('shelf handler exploded')
                  },
                },
                '故障测试',
              ),
              React.createElement(
                'ul',
                { 'data-omne-part': 'reading-shelf.list' },
                books.map((book, idx) =>
                  React.createElement('li', { key: `${book}-${idx}` }, book),
                ),
              ),
            ),
      ),
    )
  }

  return {
    id: 'reading-shelf',
    title: '书架',
    order: 60,
    icon: 'shelf-broken-icon',
    render: () => React.createElement(Shelf),
  }
}

export function brokenIcon() {
  return function CrashingIcon() {
    throw new Error('shelf icon render exploded')
  }
}
