// Asks the person for windows, one lend for each, then reads one frame at a time and writes what it got into the chip.
export const chip = ({ React, ports }) => ({
  id: 'watch-chip',
  order: 56,
  render: ({ grip }) => {
    const [lines, keepLines] = React.useState(['还没看'])
    const [lends, keepLends] = React.useState([])
    const [at, turnTo] = React.useState(0)
    const observe = ports['observe']
    const lend = lends[at] ?? ''
    const say = line => keepLines(was => [...was, line])
    const told = answer => `${answer.kind}${answer.why === undefined ? '' : ` ${answer.why}`}`
    const ask = async () => {
      for (let more = true; more;) {
        const answer = await observe.watch('这份示例想看一个窗口，验口子用的。')
        if (answer.kind !== 'lent') return say(`看不了：${told(answer)}`)
        keepLends(was => [...was, answer.lend])
        say(`借到了 ${answer.lend}`)
        const picked = await observe.settled(answer.lend)
        if (picked.kind !== 'watching') return say(`没看成 ${answer.lend}：${told(picked)}`)
        say(`看着 ${answer.lend}：${picked.app} · ${picked.title}${picked.more ? '，还要选' : ''}`)
        more = picked.more
      }
    }
    const next = async () => {
      const frame = await observe.frame(lend)
      if (frame.kind !== 'frame') return say(`${lend} 没有帧：${told(frame)}`)
      const clock = await observe.now()
      say(
        `${lend} 帧 ${frame.pixels.width}x${frame.pixels.height} ${frame.picture.size} 字节 ` +
          `取于 ${Math.round(frame.takenAt)} 现在 ${Math.round(clock)} 指针 ${frame.pointer.length}`,
      )
    }
    const button = (what, label, run) =>
      React.createElement('button', { 'data-watch': what, onClick: () => void run() }, label)
    return React.createElement(
      'div',
      { ...grip, 'data-omne-part': 'watch-chip.card' },
      React.createElement('span', { 'data-watch': 'said' }, lines.at(-1)),
      React.createElement('span', { 'data-watch': 'log', hidden: true }, lines.join('\n')),
      button('ask', '看一个窗口', ask),
      button('other', `换一份（现在 ${lend === '' ? '没有' : lend}）`, async () =>
        turnTo(lends.length === 0 ? 0 : (at + 1) % lends.length),
      ),
      button('next', '要一帧', next),
      button('resume', '接着看', async () =>
        say(`${lend} 接着看：${told(await observe.resume(lend))}`),
      ),
      button('release', '不看了', async () =>
        say(`${lend} 放掉：${told(await observe.release(lend))}`),
      ),
    )
  },
})
