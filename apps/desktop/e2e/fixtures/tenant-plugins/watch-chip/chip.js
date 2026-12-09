// Asks the person for a window, then reads one frame at a time and writes what it got into the chip.
export const chip = ({ React, ports }) => ({
  id: 'watch-chip',
  order: 56,
  render: ({ grip }) => {
    const [said, say] = React.useState('还没看')
    const [lend, keep] = React.useState('')
    const observe = ports['observe']
    const ask = async () => {
      say('等人选')
      const answer = await observe.watch('这份示例想看一个窗口，验口子用的。')
      if (answer.kind !== 'lent') {
        say(`看不了：${answer.kind}${answer.why === undefined ? '' : ` ${answer.why}`}`)
        return
      }
      keep(answer.lend)
      say(`借到了 ${answer.lend}`)
    }
    const next = async () => {
      const frame = await observe.frame(lend)
      if (frame.kind !== 'frame') {
        say(`没有帧：${frame.kind}${frame.why === undefined ? '' : ` ${frame.why}`}`)
        return
      }
      const clock = await observe.now()
      say(
        `帧 ${frame.pixels.width}x${frame.pixels.height} ${frame.picture.size} 字节 ` +
          `取于 ${Math.round(frame.takenAt)} 现在 ${Math.round(clock)} 指针 ${frame.pointer.length}`,
      )
    }
    const resume = async () => {
      const answer = await observe.resume(lend)
      say(`接着看：${answer.kind}${answer.why === undefined ? '' : ` ${answer.why}`}`)
    }
    return React.createElement(
      'div',
      { ...grip, 'data-omne-part': 'watch-chip.card' },
      React.createElement('span', { 'data-watch': 'said' }, said),
      React.createElement(
        'button',
        { 'data-watch': 'ask', onClick: () => void ask() },
        '看一个窗口',
      ),
      React.createElement('button', { 'data-watch': 'next', onClick: () => void next() }, '要一帧'),
      React.createElement(
        'button',
        { 'data-watch': 'resume', onClick: () => void resume() },
        '接着看',
      ),
      React.createElement(
        'button',
        {
          'data-watch': 'release',
          onClick: () => void observe.release(lend).then(a => say(`放掉：${a.kind}`)),
        },
        '不看了',
      ),
    )
  },
})
