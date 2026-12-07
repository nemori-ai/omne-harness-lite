const FOCUS_S = 25 * 60

// One timer for the module: the widget and the menu bar title are two views of it.
const listeners = new Set()
let left = FOCUS_S
let ticking

const shown = seconds =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

function tell() {
  for (const listener of listeners) listener()
}

function start() {
  if (ticking !== undefined) return
  ticking = setInterval(() => {
    left = Math.max(left - 1, 0)
    if (left === 0) stop()
    tell()
  }, 1000)
  tell()
}

function stop() {
  clearInterval(ticking)
  ticking = undefined
  tell()
}

function reset() {
  stop()
  left = FOCUS_S
  tell()
}

function follow(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const timer = ({ React, ui }) => {
  function Timer({ tucked }) {
    const [, redraw] = React.useReducer(count => count + 1, 0)
    React.useEffect(() => follow(redraw), [])
    if (tucked) return null
    return React.createElement(
      'div',
      { style: { display: 'grid', gap: 8, justifyItems: 'center' } },
      React.createElement(
        'p',
        { 'data-pomodoro': 'left', style: { fontSize: 32, margin: 0 } },
        shown(left),
      ),
      React.createElement(
        'div',
        { style: { display: 'flex', gap: 8 } },
        ticking === undefined
          ? React.createElement(ui.Button, { onClick: start }, '开始')
          : React.createElement(ui.Button, { onClick: stop }, '暂停'),
        React.createElement(ui.Button, { variant: 'ghost', onClick: reset }, '重来'),
      ),
    )
  }
  return {
    title: '番茄钟',
    width: 220,
    height: 150,
    edge: 'right',
    render: ({ subject }) => React.createElement(Timer, { tucked: subject.tucked }),
  }
}

export const trayTitle = () => ({
  watch: say => {
    const update = () => say(ticking === undefined ? '' : `专注 ${shown(left)}`)
    update()
    return follow(update)
  },
})
