// Error categories appear in the project's Runtime Logs. Never log request data.
const categories = new Set(['script', 'promise', 'render', 'assistant', 'connection', 'offline-install'])
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }
  const headers = req.headers
  if (headers.origin !== 'https://focal-help.vercel.app' || headers['sec-fetch-site'] !== 'same-origin') {
    return res.status(403).end()
  }
  const category = headers['x-focal-error']
  if ((!categories.has(category) && category !== 'monitor') || headers['transfer-encoding'] ||
      (headers['content-length'] && headers['content-length'] !== '0') || req.url.includes('?')) {
    return res.status(400).end()
  }
  // A browser probe follows the same path without creating a false customer error.
  if (category === 'monitor') console.info('Focal monitoring check')
  else console.error('Focal client error', category)
  return res.status(204).end()
}
