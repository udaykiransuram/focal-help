import {readFile} from 'node:fs/promises'
import {neon} from '@neondatabase/serverless'
import {randomUUID} from 'node:crypto'
import {admission} from '../api/_quota.js'

// Run only from an operator's terminal with the dedicated Focal connection.
// Never print connection strings, client fingerprints or raw driver errors.
export async function runQuotaTask(task) {
  if (!process.env.FOCAL_DATABASE_URL || !['migrate','verify','status','pause','resume'].includes(task)) {
    console.error('Set FOCAL_DATABASE_URL and choose migrate, verify, status, pause or resume.')
    process.exitCode = 1
    return
  }
  try {
    const sql = neon(process.env.FOCAL_DATABASE_URL, {fetchOptions:{signal:AbortSignal.timeout(30000)}})
    if (task === 'migrate') {
      const text = await readFile(new URL('./limits.sql', import.meta.url), 'utf8')
      const statements = text.split(/^-- statement\s*$/m)
      await sql.transaction(statements.map(statement => sql.query(statement)))
    }
    if (task === 'verify' || task === 'migrate') {
      const key = process.env.FOCAL_QUOTA_KEY
      // Validate the relay query without reserving any real TURN capacity.
      const [status] = await sql`SELECT * FROM public.focal_reserve_v1('request',repeat('0',64),repeat('1',64))`
      if (status?.status !== 200 || typeof status.low !== 'boolean') throw Error()
      // Exercise concurrent HTTP transactions against one synthetic claim.
      // No real invitation, relay credential or quota reservation is created.
      const room = randomUUID()
      const statuses = await Promise.all(Array.from({length:8}, () =>
        admission(process.env.FOCAL_DATABASE_URL, key)('answer', 'release-check', room)))
      if (statuses.filter(code => code === 200).length !== 1 ||
          statuses.filter(code => code === 409).length !== 7) throw Error()
      console.log('Focal concurrent claim check passed (one accepted, seven declined).')
    }
    if (task === 'pause' || task === 'resume') {
      const rows = await sql`UPDATE public.focal_relay_policy SET enabled = ${task === 'resume'}
        WHERE singleton RETURNING enabled`
      if (rows.length !== 1) throw Error()
    }
    const [state] = await sql`SELECT enabled, daily_limit, rolling_limit,
        coalesce(sum(issued) FILTER (WHERE day = (now() AT TIME ZONE 'UTC')::date), 0)::int AS today,
        coalesce(sum(issued), 0)::int AS rolling
      FROM public.focal_relay_policy LEFT JOIN public.focal_relay_days
        ON day >= (now() AT TIME ZONE 'UTC')::date - 31
      WHERE singleton GROUP BY singleton`
    if (!state) throw Error()
    console.log('Focal TURN reservations', state.enabled ? 'enabled' : 'paused')
    console.log('UTC day', state.today, '/', state.daily_limit, '· 32 UTC days', state.rolling, '/', state.rolling_limit)
    if (state.rolling >= .8 * state.rolling_limit || state.today >= .8 * state.daily_limit)
      console.warn('Check Cloudflare bandwidth and remaining capacity. At least 80% of one reservation budget is in use.')
  } catch (err) {
    const raw = err?.code ?? err?.sourceError?.cause?.code
    const code = /^[0-9A-Z_]{3,32}$/.test(raw) ? raw : 'error'
    console.error('Focal quota operation failed.', code)
    process.exitCode = 1
  }
}

if (import.meta.main) await runQuotaTask(process.argv[2] ?? 'status')
