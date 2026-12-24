const HEAD = `<style>button{height:120px;background:var(--omne-accent)}</style>
<button id="press">点我</button>`

const REST = `<lent-link></lent-link><a href="mailto:someone@example.com">写信</a><label>月份 <input id="months" type="range" min="1" max="36" value="12"></label><output id="due">每月 1000</output><p id="said"></p><script type="module">globalThis.ofTheHtml = 'ran'</script><script>
const tried = { lent: globalThis.lent, ofTheHtml: globalThis.ofTheHtml }
const attempt = (name, act) => {
  try {
    const got = act()
    tried[name] = got === undefined ? 'nothing' : String(got).slice(0, 60)
  } catch (error) {
    tried[name] = error.name
  }
}
attempt('page', () => top.document.title)
attempt('cookie', () => document.cookie)
attempt('storage', () => localStorage.length)
attempt('window', () => open('https://example.com'))
document.addEventListener('DOMContentLoaded', () => {
  Promise.all([
    fetch('http://127.0.0.1/').then(() => 'reached', error => error.name),
    fetch('/').then(() => 'reached', error => error.name),
    document.fonts.load('16px Inter', 'a').then(faces => faces.length, error => error.name),
  ]).then(([loopback, own, faces]) => omne.send({ ...tried, loopback, own, faces }))
})
document.getElementById('months').addEventListener('input', ({ target }) => {
  document.getElementById('due').textContent = '每月 ' + 12000 / target.value
})
document.getElementById('press').addEventListener('click', () => {
  document.getElementById('said').textContent = '按过了'
  omne.send('pressed')
})
</script>`

const LINK = `globalThis.lent = 'ran'
customElements.define('lent-link', class extends HTMLElement {
  connectedCallback() {
    this.attachShadow({ mode: 'open' }).innerHTML =
      '<a href="https://shadow.example/" style="display:block;height:40px">去看</a>'
  }
})`

const MODULES = [LINK, "throw Error('a broken module')"]

export const chip = ({ React, ui }) => {
  const h = React.createElement
  return {
    id: 'framed-chip',
    order: 55,
    render: ({ grip }) => {
      const [whole, setWhole] = React.useState(false)
      const [heard, setHeard] = React.useState([])
      return h(
        'div',
        { ...grip, 'data-omne-part': 'framed-chip.card', style: { ...grip?.style, width: 320 } },
        h(ui.IsolatedPage, {
          html: whole ? HEAD + REST : HEAD,
          whole,
          modules: MODULES,
          label: '隔离小卡的画',
          onMessage: (value, { byPerson }) => setHeard(kept => [...kept, { value, byPerson }]),
          onFault: text => setHeard(kept => [...kept, { fault: text }]),
        }),
        h('button', { type: 'button', onClick: () => setWhole(true) }, '写完'),
        h('pre', null, JSON.stringify(heard)),
      )
    },
  }
}
