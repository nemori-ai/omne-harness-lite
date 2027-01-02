const HOST = 'chat.example.com'

// What the host turned down before anything left. Every other failure leaves it open whether the request arrived.
const NEVER_LEFT = /^(?:host-not-declared|credential-|not-held|invalid-request)/u

/** One request to the chat. `status` 0: there is no answer; `left`: it may have arrived all the same. */
async function api(ports, method, path, body) {
  const answer = await ports.outbound.request({
    method,
    host: HOST,
    path,
    credential: 'token',
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (answer.outcome !== 'done') {
    const why = answer.reason ?? answer.outcome
    return { status: 0, why, left: !NEVER_LEFT.test(why), headers: {}, body: null }
  }
  const { status, headers, body: text } = answer.value
  let read = null
  try {
    read = JSON.parse(text)
  } catch {
    read = null
  }
  return { status, headers, why: read?.error ?? `status ${status}`, left: true, body: read }
}

/** What only reads: an answer, or it throws, and is tried again later by whoever asked. */
async function reads(ports, path) {
  const answer = await api(ports, 'GET', path)
  if (answer.status !== 200 || answer.body === null) throw new Error(answer.why)
  return answer.body
}
const query = fields =>
  Object.entries(fields)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&')

const placeOf = ({ id, name, direct }, from) =>
  direct ? { id, name: from.name, kind: 'private' } : { id, name, kind: 'group' }
const speakerOf = ({ id, name, guest, bot }) => ({
  id,
  name,
  kind: bot ? 'bot' : guest ? 'outsider' : 'colleague',
})
const KINDS = { message: 'said', edit: 'edited', recall: 'withdrawn' }

/** One thing that happened there, in the shape every platform is turned into. A message keeps its own id, so told twice it is one. */
function heardOf({ seq, type, message, room, from, mentions }, me) {
  const isNew = type === 'message'
  return {
    id: isNew ? message.id : `${type}-${seq}`,
    kind: KINDS[type],
    of: isNew ? null : message.id,
    place: placeOf(room, from),
    topic: room.direct ? null : message.thread,
    from: speakerOf(from),
    addressed: room.direct || mentions.includes(me.id) ? 'yes' : 'no',
    text: message.text,
    at: message.at,
  }
}
const landed = ({ id, room, thread }) => ({
  id,
  place: room,
  topic: room.startsWith('d-') ? null : (thread ?? id),
})

export function house() {
  return {
    about: {
      hearsUnaddressed: true,
      topics: true,
      history: true,
      startsTalks: true,
      speaksAs: 'assistant',
      maxChars: 4000,
      carriesId: true,
    },
    form: {
      title: '内部聊天',
      steps: [
        { says: '在聊天的管理页建一个机器人，把它拉进要用的群。' },
        { says: '把它的令牌填在「插件」页 house-chat 的设置里。' },
      ],
    },

    async check({ ports }) {
      const answer = await api(ports, 'GET', '/api/me')
      if (answer.status === 200) return { kind: 'ready', self: answer.body }
      if (answer.why.startsWith('credential-missing'))
        return { kind: 'fault', faults: [{ kind: 'key-missing', what: '令牌' }] }
      if (answer.status === 401)
        return { kind: 'fault', faults: [{ kind: 'key-refused', what: '令牌' }] }
      return { kind: 'fault', faults: [{ kind: 'unreachable' }] }
    },

    async pull({ cursor, ports }) {
      const me = await reads(ports, '/api/me')
      const { items, last } = await reads(ports, `/api/updates?${query({ after: cursor })}`)
      return { heard: items.map(item => heardOf(item, me)), cursor: String(last) }
    },

    // Once, and never again from here: what is not known is looked for with find.
    async send({ id, to, text, ports }) {
      const answer = await api(ports, 'POST', '/api/messages', {
        ref: id,
        text,
        ...(to.place === null ? { person: to.person } : { room: to.place.id, thread: to.topic }),
      })
      if (answer.status === 200 && answer.body !== null)
        return { kind: 'sent', ...landed(answer.body) }
      if (answer.status === 429)
        return { kind: 'too-soon', afterMs: 1000 * (Number(answer.headers['retry-after']) || 5) }
      if (answer.status >= 400 && answer.status < 500)
        return { kind: 'refused', reason: answer.why, gone: answer.status === 404 }
      return answer.left
        ? { kind: 'unknown', reason: answer.why }
        : { kind: 'refused', reason: answer.why }
    },

    async find({ id, to, text, byText, ports }) {
      const room = to.place?.id
      const { items } = await reads(
        ports,
        `/api/messages?${query(byText ? { room, thread: to.topic } : { ref: id })}`,
      )
      const me = await reads(ports, '/api/me')
      const found = items.findLast(each => each.from === me.id && (!byText || each.text === text))
      return found === undefined ? { kind: 'not-there' } : { kind: 'found', ...landed(found) }
    },

    async history({ place, topic, before, ports }) {
      const me = await reads(ports, '/api/me')
      const page = query({ room: place.id, thread: topic, before })
      const { items, more } = await reads(ports, `/api/messages?${page}`)
      return {
        kind: 'read',
        messages: items.map(each => ({
          id: each.id,
          from: speakerOf({ id: each.from, name: each.name, bot: each.from === me.id }),
          text: each.text,
          at: each.at,
        })),
        more: more ? items[0].id : null,
      }
    },

    async people({ find, ports }) {
      const asked =
        'name' in find ? { words: find.name } : 'group' in find ? { room: find.group } : find
      const { people, rooms } = await reads(ports, `/api/directory?${query(asked)}`)
      return {
        kind: 'read',
        people: people.map(({ id, name, title, guest }) => ({
          id,
          name,
          title: title || null,
          outside: guest,
        })),
        groups: rooms.map(({ id, name }) => ({ id, name, outside: false })),
      }
    },
  }
}
