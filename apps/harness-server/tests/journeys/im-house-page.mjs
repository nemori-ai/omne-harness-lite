// A page to play the colleagues on, in the chat a made-up company wrote itself. What it writes goes straight into the stand-in.
import { createServer } from 'node:http'
import {
  HOUSE_TOKEN,
  startHouse,
} from '../../../../packages/im/im-contract/tests/stand-in/house.ts'

const PAGE = `<!doctype html><html lang="zh"><meta charset="utf-8"><title>内部聊天：扮同事</title>
<style>body{font:15px/1.6 system-ui;max-width:42rem;margin:2rem auto;padding:0 1rem}li{margin:.3rem 0}form{display:flex;gap:.5rem}input{flex:1}</style>
<h1>内部聊天</h1><p>你扮同事小李。群里点名要写 @小助理。</p><ul id="all"></ul>
<form id="say"><select name="room"><option value="group">华东退货项目组</option><option value="private">跟助理私聊</option></select><input name="text" placeholder="说一句" autocomplete="off"><button>发</button></form>
<script>
const all = document.querySelector('#all')
async function reads() {
  const said = await (await fetch('/all')).json()
  all.replaceChildren(...said.map(({ who, room, text }) => Object.assign(document.createElement('li'), { textContent: '［' + room + '］' + who + '：' + text })))
}
document.querySelector('#say').addEventListener('submit', async event => {
  event.preventDefault()
  await fetch('/say', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.target))) })
  event.target.text.value = ''
  await reads()
})
setInterval(reads, 2000); reads()
</script></html>`

/** The chat with its page. `says` is what the page does when the person sends. */
export async function housePage() {
  const house = await startHouse()
  const say = (text, where = 'group') =>
    house.say('u-li', where === 'group' ? house.room : house.directWith('u-li'), text)
  const all = () =>
    house.messages.map(({ from, room, text }) => ({
      who: { 'u-li': '小李', 'u-bot': '小助理' }[from] ?? from,
      room: room === house.room ? '群' : '私聊',
      text,
    }))
  const server = createServer(async (request, response) => {
    const json = body =>
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (request.url === '/all') return void json(all())
    if (request.url === '/say' && request.method === 'POST') {
      const parts = []
      for await (const part of request) parts.push(part)
      const { text, room } = JSON.parse(Buffer.concat(parts).toString())
      if (text !== '') say(text, room)
      return void json({})
    }
    return void response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    host: house.host,
    page: `http://127.0.0.1:${String(server.address().port)}`,
    token: HOUSE_TOKEN,
    say,
    all,
    async close() {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      await house.close()
    },
  }
}
