// The long-lived key belongs only to the Vercel function. Never return provider
// errors, arbitrary destinations or the provider's entire response to a client.
const lifetimeSeconds = 35 * 60
const endpoints = new Set([
  'turn:turn.cloudflare.com:3478?transport=udp',
  'turn:turn.cloudflare.com:3478?transport=tcp',
  'turn:turn.cloudflare.com:443?transport=udp',
  'turns:turn.cloudflare.com:443?transport=tcp',
  'turns:turn.cloudflare.com:5349?transport=tcp',
])

const opaque = s => typeof s === 'string' && /^[!-~]{1,512}$/.test(s)

export function cloudflareTurn({keyId, secret, request = fetch}) {
  if (!keyId || !secret) return null
  return async () => {
    if (!/^[a-fA-F0-9]{32}$/.test(keyId) || !opaque(secret)) throw new Error('Invalid relay configuration')
    const response = await request('https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers', {
      method:'POST', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer ' + secret, 'Content-Type':'application/json'},
      body:JSON.stringify({ttl:lifetimeSeconds}),
    })
    if (!response.ok) throw new Error('Relay unavailable')
    const {iceServers} = await response.json()
    if (Array.isArray(iceServers)) {
      for (const server of iceServers) {
        if (!opaque(server?.username) || !opaque(server?.credential) ||
          server.credential === secret || server.username === secret || !Array.isArray(server.urls)) continue
        const urls = [...new Set(server.urls.filter(url => endpoints.has(url)))]
        if (urls.length) return [{urls, username:server.username, credential:server.credential}]
      }
    }
    throw new Error('No supported relay endpoints')
  }
}
