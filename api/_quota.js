import {createHmac} from 'node:crypto'
import {neon} from '@neondatabase/serverless'

// Keep raw IPs, invitation IDs, TURN secrets and signaling data out of
// Postgres. A project-specific key prevents cross-service correlation.
export function admission(url, key, connect = neon) {
  let sql
  return async (action, ip, room, warn) => {
    if (!url || !/^[0-9a-f]{64}$/.test(key) || !ip || typeof ip !== 'string') throw new Error('Admission unavailable')
    sql ??= connect(url)
    const fingerprint = value => createHmac('sha256', key).update(value).digest('hex')
    const relay = action === 'camera' || action === 'controller'
    const result = await sql.query(
      relay ? 'SELECT status, low FROM public.focal_reserve_v1($1, $2, $3)'
        : 'SELECT public.focal_admit_v1($1, $2, $3) AS status',
      [action, fingerprint('ip:' + ip), fingerprint('room:' + room)],
      {fetchOptions:{signal:AbortSignal.timeout(3500), redirect:'error', cache:'no-store'}}
    )
    if (result.length !== 1 || ![200,409,429].includes(result[0].status)) throw new Error('Invalid admission decision')
    if (relay && result[0].low === true) warn?.()
    return result[0].status
  }
}
