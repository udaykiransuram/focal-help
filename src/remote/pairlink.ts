// The invitation stays in the fragment. Only the app on the same origin can
// accept pasted links, and neither the link nor its key should appear in errors.
const roomPattern = /^[A-Za-z0-9_-]{21}[AQgw]$/
const keyPattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/
const prefix = '#remote/join/'

function parse(value: string) {
  try { return new URL(value) } catch { return null }
}

function validOrigin(url: URL) {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return false
  if (typeof location !== 'undefined') return url.origin === location.origin
  return local || url.origin === 'https://focal-help.vercel.app'
}

function validTokens(room: string, key: string) {
  // The last base64url symbol must have zero padding bits for 16 and 32 bytes.
  return typeof room === 'string' && typeof key === 'string' && roomPattern.test(room) && keyPattern.test(key)
}

export function makePairLink(room: string, key: string, base: string): string {
  const url = parse(base)
  if (!url || !validOrigin(url) || (base !== url.origin && base !== url.origin + '/') || !validTokens(room, key)) {
    throw new Error('Could not create a pairing link.')
  }
  return url.origin + '/' + prefix + room + '/' + key
}

export function readPairLink(value: string): {room: string, key: string} | null {
  if (typeof value !== 'string' || value.length > 512) return null
  const url = parse(value)
  if (!url || !validOrigin(url) || !url.hash.startsWith(prefix)) return null
  const [room, key] = url.hash.slice(prefix.length).split('/')
  if (!validTokens(room, key)) return null
  // Comparing the original spelling also rejects URL credentials, empty
  // queries, normalized paths, whitespace and trailing fragment components.
  return value === url.origin + '/' + prefix + room + '/' + key ? {room, key} : null
}
