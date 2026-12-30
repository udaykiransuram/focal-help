import {createHash, timingSafeEqual} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
import {getCache} from '@vercel/functions'
import {cloudflareTurn} from './_turn.js'
import {admission} from './_quota.js'

// The relay holds opaque offers and answers only. Authorization to share a
// camera happens between the devices, after they establish a private channel.
const lifetime = 120_000
const maxBody = 49_152
const fields = {
  ice: ['op', 'room'],
  create: ['op', 'room', 'owner', 'data'],
  poll: ['op', 'room', 'owner'],
  end: ['op', 'room', 'owner'],
  join: ['op', 'room'],
  answer: ['op', 'room', 'data'],
}
const digest = value => createHash('sha256').update(value).digest('hex')
const encoded = (s, min, max = min) => typeof s === 'string' && s.length >= min &&
  s.length <= max && Buffer.from(s, 'base64url').toString('base64url') === s

function valid(body) {
  if (!body || typeof body !== 'object' || typeof body.op !== 'string' || !Object.hasOwn(fields, body.op)) return false
  const keys = body.op === 'ice' && Object.hasOwn(body, 'owner') ? ['op','room','owner'] : fields[body.op]
  return Object.keys(body).length === keys.length && keys.every(k => Object.hasOwn(body, k)) &&
    encoded(body.room, 22) && (!keys.includes('owner') || encoded(body.owner, 43)) &&
    (!keys.includes('data') || encoded(body.data, 80, 48_000))
}

// Vercel parses JSON before the handler. The local HTTP adapter supplies a stream.
async function readBody(req) {
  let body = req.body
  if (body === undefined) {
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      if (bytes > maxBody) throw new RangeError()
      chunks.push(chunk)
    }
    body = Buffer.concat(chunks)
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8')
  if (Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body)) > maxBody) throw new RangeError()
  return typeof body === 'string' ? JSON.parse(body) : body
}

export function createRemoteHandler({cache, origin, now = Date.now, turn = null, admit}) {
  // Only loopback development/test servers may use the in-memory counters.
  if (!admit && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname))
    throw new Error('Distributed limits required')
  async function take(key, limit, ttl) {
    const count = (await cache.get(key)) ?? 0
    if (!Number.isSafeInteger(count) || count >= limit) return false
    await cache.set(key, count + 1, {ttl, name:''})
    return true
  }
  // A cache miss can be transient immediately after a regional write. Read
  // again before discarding a good offer. Never replay or extend a write,
  // overwrite a competing value, or retry an explicit closed marker.
  async function readFresh(key) {
    let result
    for (const delay of [0, 75, 200, 450]) {
      if (delay) await pause(delay)
      try { result = await cache.get(key) }
      catch (error) { if (delay === 450) throw error }
      if (result != null) break
    }
    return result
  }
  const host = new URL(origin).host
  const writing = new Set()
  // Reject excessive traffic before opening a database connection. Shared
  // decisions below remain authoritative across functions and deployments.
  let minute
  const counters = new Map()
  return async function remote(req, res) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    function send(code, extra) {
      res.statusCode = code
      res.end(JSON.stringify({ok:code === 200, ...extra}))
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(405)
    }
    const h = req.headers
    if (h.origin !== origin || h.host !== host || h['sec-fetch-site'] !== 'same-origin') return send(403)
    if (req.url !== '/api/remote') return send(400)
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type'] || '') || h['content-encoding']) return send(415)
    if (Number(h['content-length']) > maxBody) return send(413)

    const window = Math.floor(now() / 60_000)
    if (window !== minute) { minute = window; counters.clear() }
    const ip = h['x-real-ip'] || req.socket?.remoteAddress || 'unknown'
    const client = digest(window + ':' + ip)
    const count = counters.get(client) || 0
    if (count >= 420 || (!count && counters.size >= 8192)) return send(429)
    counters.set(client, count + 1)

    let body
    try { body = await readBody(req) } catch (e) { return send(e instanceof RangeError ? 413 : 400) }
    if (!valid(body)) return send(400)
    const {op, room, data, owner} = body
    const key = 'offer:' + digest(room)
    // Local fast path. Exclusive creation, answer and credential claims
    // across instances live in the database, separate from the signaling cache.
    const write = op === 'ice' || op === 'create' || op === 'answer' || op === 'end'
    if (write && writing.has(key)) return send(409)
    if (write) writing.add(key)
    try {
      if (admit) {
        const status = await admit('request', ip, room)
        if (status !== 200) return send(status)
      }
      const creating = op === 'create' || (op === 'ice' && owner)
      const offer = creating ? await cache.get(key) : await readFresh(key)
      if (op === 'ice') {
        if (!turn) return send(200, {iceServers:[]})
        // A host requests before creating an offer. A controller requests
        // only for an active, unanswered invitation after decrypting it.
        if (owner && offer) return send(409)
        if (!owner) {
          if (!offer || offer.closed || !(offer.until > now())) return send(404)
          if (await cache.get('answer:' + digest(room + ':' + offer.owner))) return send(409)
        }
        const role = owner ? 'camera' : 'controller'
        if (admit) {
          const status = await admit(role, ip, room, () => res.setHeader('X-Focal-Relay-Budget','low'))
          if (status !== 200) return send(status)
        } else {
          const day = Math.floor(now() / 86400000)
          if (!await take('ice:minute:' + client, 12, 60) ||
              !await take('ice:day:' + digest(day + ':' + ip), 80, 86400)) return send(429)
          const used = 'ice:' + role + ':' + digest(room)
          if (!await take(used, 1, 180)) return send(409)
          if (await readFresh(used) !== 1) return send(503)
        }
        // Do not store credentials in the shared pairing cache.
        const iceServers = await turn()
        return send(200, {iceServers})
      }
      if (op === 'create') {
        if (offer) return send(409)
        if (admit) {
          const status = await admit('create', ip, room)
          if (status !== 200) return send(status)
        } else if (!await take('creates:' + client, 24, 60)) return send(429)
        const record = {data, owner:digest(owner), until:now() + lifetime}
        await cache.set(key, record, {ttl:120, name:''})
        // A silent storage failure must not leave the owner displaying a dead QR.
        const saved = await readFresh(key)
        if (saved?.data !== data || saved?.owner !== record.owner) return send(503)
        return send(200)
      }
      if (!offer || offer.closed) return send(404)
      if (!Number.isSafeInteger(offer.until) || offer.until <= now()) return send(410)
      if (owner && !timingSafeEqual(Buffer.from(digest(owner)), Buffer.from(offer.owner))) return send(404)
      const replyKey = 'answer:' + digest(room + ':' + offer.owner)
      const ttl = Math.ceil((offer.until - now()) / 1000)
      if (ttl < 1) return send(410)
      if (op === 'end') {
        // A tombstone prevents reusing an ended invite during its original TTL.
        await cache.set(key, {closed:true}, {ttl, name:''})
        await cache.delete(replyKey)
        return send(200)
      }
      const reply = await cache.get(replyKey)
      const remainingMs = offer.until - now()
      if (remainingMs <= 0) return send(410)
      if (op === 'poll') return send(200, {data:reply ?? null})
      if (reply) return send(409)
      if (op === 'join') return send(200, {data:offer.data, remainingMs})
      if (admit) {
        const status = await admit('answer', ip, room)
        if (status !== 200) return send(status)
      }
      const remaining = offer.until - now()
      if (remaining <= 0) return send(410)
      await cache.set(replyKey, data, {ttl:Math.ceil(remaining / 1000), name:''})
      if (await readFresh(replyKey) !== data) return send(503)
      return send(200)
    } catch {
      return send(503)
    } finally {
      if (write) writing.delete(key)
    }
  }
}

export default createRemoteHandler({
  origin:'https://focal-help.vercel.app',
  cache:getCache({namespace:'focal-remote-v1'}),
  admit:admission(process.env.FOCAL_DATABASE_URL, process.env.FOCAL_QUOTA_KEY),
  turn:cloudflareTurn({keyId:process.env.TURN_KEY_ID, secret:process.env.TURN_KEY_API_TOKEN}),
})
