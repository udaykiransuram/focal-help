// An ordinary build can never modify billing settings or reset usage.
// Refuse to publish Focal without a working shared production gate.
if (process.env.VERCEL_ENV === 'production' && process.env.VERCEL === '1') {
  if (!process.env.TURN_KEY_ID || !process.env.TURN_KEY_API_TOKEN || !process.env.FOCAL_QUOTA_KEY)
    throw new Error('Missing production TURN or quota settings')
  const {runQuotaTask} = await import('./quota-admin.mjs')
  await runQuotaTask(process.env.FOCAL_QUOTA_MIGRATE === '1' ? 'migrate' : 'verify')
}
