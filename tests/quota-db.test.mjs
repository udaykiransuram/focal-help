import {after, afterEach, before, beforeEach, test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

// Exercise the deployment SQL with a disposable Postgres engine. No hosted
// database, production policy or real identifiers enter this test suite.
const migration = await readFile(new URL('../scripts/limits.sql', import.meta.url), 'utf8')
const db = new PGlite()
const today = "(current_timestamp AT TIME ZONE 'UTC')::date"
const fingerprint = n => n.toString(16).padStart(64, '0')
const alice = fingerprint(10)
const bob = fingerprint(11)
const room = fingerprint(100)

before(async () => {
  await db.exec(migration)
  // The accounting day must not depend on the database session time zone.
  await db.exec("SET TIME ZONE 'Pacific/Auckland'")
})
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
after(async () => { await db.close() })

async function admit(action, ip = alice, id = room) {
  const {rows} = await db.query('SELECT public.focal_admit_v1($1,$2,$3) AS status', [action, ip, id])
  return rows[0].status
}

async function issuedToday() {
  const {rows} = await db.query(`SELECT issued FROM public.focal_relay_days WHERE day = ${today}`)
  return rows[0]?.issued ?? 0
}

test('the reservation warning counts the current ticket and only reveals a boolean', async () => {
  const reserve = async n => (await db.query('SELECT * FROM public.focal_reserve_v1($1,$2,$3)',
    ['camera',alice,fingerprint(n)])).rows[0]
  await db.exec('UPDATE public.focal_relay_policy SET daily_limit=5')
  for(let n=0;n<3;n++)assert.deepEqual(await reserve(n),{status:200,low:false})
  assert.deepEqual(await reserve(3),{status:200,low:true})
  assert.deepEqual(await reserve(4),{status:200,low:true})
  assert.deepEqual(await reserve(5),{status:429,low:true})
})

// Set the last valid hit explicitly so assertions cannot straddle a minute
// boundary, even on a slow runner. Expiry itself has separate cases below.
async function seed(bucket, hits) {
  await db.query(`INSERT INTO public.focal_limits(bucket, expires_at, hits)
    VALUES ($1, clock_timestamp() + interval '5 minutes', $2)`, [bucket, hits])
}

test('requests and creations have separate minute limits per source', async () => {
  await seed('req:' + alice, 419)
  await seed('create-ip:' + alice, 23)
  assert.equal(await admit('request'), 200)
  assert.equal(await admit('request'), 429)
  assert.equal(await admit('request', bob), 200)
  assert.equal(await admit('create', alice, fingerprint(101)), 200)
  assert.equal(await admit('create'), 429)
  assert.equal(await admit('create', bob), 200)
  assert.equal(await issuedToday(), 0)
  await db.exec("UPDATE public.focal_limits SET expires_at = clock_timestamp() - interval '1 second'")
  assert.equal(await admit('request'), 200)
  assert.equal(await admit('create'), 200)
})

test('one room accepts one claim of each kind across callers, never billing a duplicate', async () => {
  for (const action of ['camera','create','controller','answer']) {
    assert.equal(await admit(action), 200)
    assert.equal(await admit(action, bob), 409)
  }
  assert.equal(await issuedToday(), 2)
  const {rows} = await db.query(`SELECT count(*)::int AS claims FROM public.focal_limits
    WHERE bucket LIKE $1 AND expires_at BETWEEN current_timestamp + interval '180 seconds'
    AND clock_timestamp() + interval '180 seconds'`, ['%:' + room])
  assert.equal(rows[0].claims, 4)
  await db.exec("UPDATE public.focal_limits SET expires_at = clock_timestamp() - interval '1 second'")
  for (const action of ['camera','create','controller','answer']) {
    assert.equal(await admit(action, bob), 200)
  }
  assert.equal(await issuedToday(), 4)
})

test('camera and controller share the same 12 credential minute allowance per source', async () => {
  await seed('minute:' + alice, 10)
  assert.equal(await admit('camera', alice, fingerprint(101)), 200)
  assert.equal(await admit('controller', alice, fingerprint(101)), 200)
  assert.equal(await admit('controller'), 429)
  assert.equal(await admit('camera'), 429)
  assert.equal(await issuedToday(), 2)
  assert.equal(await admit('controller', bob), 200)
  assert.equal(await issuedToday(), 3)
})

test('the 80 credential source cap rolls back provisional claims and minute usage on denial', async () => {
  await seed('day:' + alice, 79)
  await seed('minute:' + alice, 10)
  assert.equal(await admit('camera'), 200)
  assert.equal(await admit('controller'), 429)
  const {rows} = await db.query('SELECT hits FROM public.focal_limits WHERE bucket = $1', ['minute:' + alice])
  assert.equal(rows[0].hits, 11)
  assert.equal(await issuedToday(), 1)
  await db.query("UPDATE public.focal_limits SET expires_at = clock_timestamp() - interval '1 second' WHERE bucket = $1",
    ['day:' + alice])
  assert.equal(await admit('controller'), 200)
  assert.equal(await issuedToday(), 2)
})

test('the global daily cap includes all sources and roles', async () => {
  await db.exec(`INSERT INTO public.focal_relay_days(day, issued) VALUES (${today}, 99)`)
  assert.equal(await admit('camera'), 200)
  assert.equal(await admit('controller', bob), 429)
  assert.equal(await issuedToday(), 100)
})

test('the global 1200 credential window includes 31 previous UTC days but excludes day 32', async () => {
  await db.exec(`
    INSERT INTO public.focal_relay_days(day, issued)
      SELECT ${today} - n, 100 FROM generate_series(1,11) n;
    INSERT INTO public.focal_relay_days(day, issued) VALUES (${today} - 31, 99), (${today} - 32, 100)
  `)
  assert.equal(await admit('controller', bob), 200)
  assert.equal(await admit('camera'), 429)
  assert.equal(await issuedToday(), 1)
})

test('lowering and restoring both limits works immediately without consuming denied claims', async () => {
  await db.exec('UPDATE public.focal_relay_policy SET daily_limit = 1, rolling_limit = 2 WHERE singleton')
  assert.equal(await admit('camera'), 200)
  assert.equal(await admit('controller', bob), 429)
  await db.exec(`UPDATE public.focal_relay_policy SET daily_limit = 2 WHERE singleton;
    INSERT INTO public.focal_relay_days(day, issued) VALUES (${today} - 1, 1)`)
  assert.equal(await admit('controller', bob), 429)
  assert.equal(await issuedToday(), 1)
  await db.exec('UPDATE public.focal_relay_policy SET rolling_limit = 3 WHERE singleton')
  assert.equal(await admit('controller', bob), 200)
  assert.equal(await issuedToday(), 2)
})

test('a missing policy fails closed and cannot silently reset relay spending', async () => {
  await db.exec('DELETE FROM public.focal_relay_policy')
  await assert.rejects(admit('camera'), {code:'P0002'})
})

test('the database rejects policy updates beyond the configured ceilings', async () => {
  for (const [daily, rolling] of [[101, 1200], [100, 1201], [-1, 0], [0, -1]]) {
    await db.exec('SAVEPOINT invalid_limit')
    await assert.rejects(db.query('UPDATE public.focal_relay_policy SET daily_limit = $1, rolling_limit = $2',
      [daily, rolling]), {code:'23514'})
    await db.exec('ROLLBACK TO SAVEPOINT invalid_limit')
  }
  await db.exec('UPDATE public.focal_relay_policy SET daily_limit = 0')
  assert.equal(await admit('camera'), 429)
  assert.equal(await issuedToday(), 0)
})

test('invalid actions, raw addresses and malformed room fingerprints fail before admission', async () => {
  for (const args of [['unsupported'], ['request', '192.0.2.3'], ['camera', alice, 'A'.repeat(64)], ['answer', alice, null]]) {
    await db.exec('SAVEPOINT invalid_input')
    await assert.rejects(admit(...args), /Invalid admission request/)
    await db.exec('ROLLBACK TO SAVEPOINT invalid_input')
  }
  assert.equal(await issuedToday(), 0)
})

test('reapplying the migration preserves existing usage, tuned budgets and an active kill switch', async () => {
  assert.equal(await admit('camera'), 200)
  await db.exec('UPDATE public.focal_relay_policy SET enabled = false, daily_limit = 4, rolling_limit = 8 WHERE singleton')
  await db.exec(migration)
  const {rows} = await db.query('SELECT enabled, daily_limit, rolling_limit FROM public.focal_relay_policy')
  assert.deepEqual(rows, [{enabled:false, daily_limit:4, rolling_limit:8}])
  assert.equal(await admit('controller', bob), 429)
  assert.equal(await admit('camera', bob, fingerprint(101)), 429)
  assert.equal(await issuedToday(), 1)
  for (const action of ['request','create','answer']) assert.equal(await admit(action), 200)
  await db.exec('UPDATE public.focal_relay_policy SET enabled = true WHERE singleton')
  assert.equal(await admit('camera'), 409)
  assert.equal(await admit('controller', bob), 200)
  assert.equal(await issuedToday(), 2)
})
