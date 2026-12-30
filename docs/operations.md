# Focal operations

[Production](https://focal-help.vercel.app/) · [Monitor runs](https://github.com/udaykiransuram/focal-help/actions/workflows/monitor.yml) · [Release checks](verification.md) · [Hardware checks](camera-validation.md)

## What the monitor measures

The [scheduled GitHub workflow](../.github/workflows/monitor.yml) runs at minutes 13 and 43 of each hour on the original repository's main branch. GitHub can delay scheduled jobs. Check the last run time, especially after a period of repository inactivity. The workflow also supports **Run workflow**.

A clean Chrome session opens the public site, searches for a connection issue, opens the reconnection guide and advances to step two. It checks that AI Connect offers TensorPass, dismisses the panel and checks the same step again. It also opens Camera remote and checks that Start camera is available before any permission request. An empty same-origin POST with the category `monitor` must return HTTP 204. Vercel records **Focal monitoring check** at info level. The probe blocks analytics and external account calls. It spends no AI credits. It cannot detect wrong model answers, provider outages or quota exhaustion.

On failure the probe waits 20 seconds and starts over once. A second failure adds a stage-specific error to GitHub Actions and fails the run. The workflow has a five-minute job timeout. Native [GitHub Actions notifications](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs) follow the account's [notification preferences](https://github.com/settings/notifications). Check web or email delivery for the account that last changed or re-enabled the schedule. There is no separate paging service. A green run confirms the browser journey only.

## Respond to a failed check

The separate [pairing monitor](../.github/workflows/pairing-monitor.yml) runs at minute 17 every six hours UTC and supports manual runs on main. It pairs two isolated Chrome sessions on production using generated frames and requires a selected TURN transport on both peers. It checks approval, motion, the displayed path, shutter acknowledgement and disconnect. It saves no footage or invitation and never retries automatically. GitHub reports a stage on failure and a warning if the server reports low capacity. A warning appears in Actions, with no dedicated paging service. Physical devices still need [manual checks](camera-validation.md#two-phone-acceptance-checks).

1. Open the failing run. A checkout, dependency or browser startup failure calls for checking the runner before changing the site. For a failed browser check, reproduce the named stage in a fresh tab.
2. For **Home**, **Search** or **Guide**, compare the active Vercel deployment and alias with the last passing release. Check the build and the service worker version. Test a fresh browser and a returning visitor.
3. For **TensorPass**, check the production public site key, SDK asset loading and site registration. During a provider incident, guide visitors to **Troubleshoot without AI**. Avoid automatic question resubmission.
4. For **Remote**, check that the remote script is available and that an offline user can get back to the guides. The probe never starts a camera or shares a preview. To exercise pairing, use [the phone checks](camera-validation.md#two-phone-acceptance-checks). If opening the tool works but pairing fails, check the allowed origin, the response status of `/api/remote` and Vercel Runtime Cache availability in the configured region. Cache eviction or competing answers can require a new invitation. Check the TURN service below and try a second network. Keep invitation links, request bodies, codes and footage out of logs.
5. For **Diagnostics**, check Vercel Runtime Logs for the probe and look at category-only **Focal client error** events. The monitor sends no questions, URLs, account data or stack traces. Client reports are best effort and can be disabled.
6. If a release broke the site, use Vercel's rollback control to restore the last verified production deployment. Rerun the monitor, confirm a clean walkthrough and record the affected release, time, check and recovery. Revert the source regression separately before redeploying.

## Verify failure handling without disrupting production

Run `npm test` to check success, transient recovery and a repeated failure. The repeated failure must yield one sanitized error annotation and a failed status. The browser suite checks both a working diagnostics endpoint and an injected HTTP 503 against a local preview. It also exercises a failed provider, request cancellation and quota limits through a scripted provider. These tests do not create a real incident or confirm inbox delivery.

## Test on physical phones

Use a fresh browser tab on an iPhone in Safari and on Android in Chrome. Open [Focal](https://focal-help.vercel.app/) directly. No app installation is needed.

1. Search for “Lost photos after a format”. Confirm the card guidance appears without an erase guide in the results.
2. Search for “My camera won’t connect”, tap **Troubleshoot phone connection** and **It used to connect**. Check touch targets and the onscreen keyboard.
3. Choose **Next step**, reload and confirm step two remains selected. Open the cited article and return. Test **I’m stuck on this step** and retry.
4. Open **Ask AI**. Check that the keyboard leaves the question and send controls reachable. Cancel without sending to preserve quota. Separately, an eligible guest can confirm a question, verify the citation and check the remaining count.
5. Complete the walkthrough. Check the summary and sharing controls. Record the browser, OS, model, commit and result without personal identifiers. A simulated viewport does not establish physical-device compatibility.


## TURN relay

Use a dedicated [Cloudflare TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/). Store the ID and secret as sensitive Vercel production variables named `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`. Never give them a `VITE_` prefix. Redeploy after changing either value. For rotation, confirm the new deployment works and allow 35 minutes for short-lived credentials to expire before retiring the previous key.

The pairing function issues unique 35-minute relay credentials for the two endpoints. The lifetime covers two minutes of pairing, 90 seconds of approval and 30 minutes of sharing. A provider error or a relay budget denial allows WebRTC to try direct connectivity. Restricted networks can block direct traffic. A database outage blocks new pairings to protect the quota. Existing live connections work independently.

After a local production build, run `FOCAL_TURN_TEST=1 npm run test:e2e -- e2e/pairing.spec.ts --project=desktop` only for a deliberate check against the public Focal release. This uses generated frames and forces relayed connections on both peers. The selected transport must have a successful relay candidate on each side. It consumes real relay bandwidth. Keep traces, request bodies, invitations, short codes, credentials and media out of support logs.

## Shared limits and bandwidth

Connect a dedicated Neon Postgres database to production as `FOCAL_DATABASE_URL`. Set `FOCAL_QUOTA_KEY` to 32 random bytes encoded as 64 lowercase hex characters in a sensitive server variable. Keep it stable across database password rotations. Changing it resets per-source and invitation fingerprints, so drain the old deployment and outstanding invitations first. Keep all database and TURN credentials out of client variables.

For the initial deployment or an updated [migration](../scripts/limits.sql), pass `--build-env FOCAL_QUOTA_MIGRATE=1` to `vercel deploy --prod --skip-domain`. The migration preserves counters and the operator switch. Every production build checks the relay query without spending a ticket, then requires exactly one of eight simultaneous answer claims to succeed. Inspect the logs and promote the staged build only if verified. Use the production hostname for pairing.

| Shared scope | Maximum |
| --- | --- |
| Per source | 420 valid requests and 24 creations per UTC minute |
| Per invitation | One creation, answer and TURN credential per role, with 180-second claim retention |
| TURN per source | 12 credentials per UTC minute and 80 per UTC day |
| TURN across all deployments | 100 credentials per UTC day and 1,200 over today and the previous 31 UTC days |

Postgres serializes budget decisions and reserves capacity before calling Cloudflare. Failed provider calls and unused credentials count. The database stores keyed fingerprints for source and room limits, never raw addresses, pairing codes, signaling data or footage. Expired counters stop applying immediately and are removed in batches on requests. Aggregate counts are pruned on relay requests. The four scheduled checks per day can use 256 reservations in 32 days. That leaves up to 472 fully provisioned pairs before failures, manual checks or unused invitations.

The preview sender requests up to 1.2 Mbps at 24 fps, leaving captures unchanged. On a reported relay path, a browser reporting transport bytes warns at 350 MB and ends the session at 400 MB. Either peer can trigger this. Counters include earlier direct traffic on that transport. Browsers may omit statistics or ignore settings.

These are application safeguards. They cannot enforce a provider invoice ceiling. Check [Cloudflare usage](https://developers.cloudflare.com/realtime/turn/analytics/) and [billing](https://developers.cloudflare.com/realtime/turn/faq/) separately. The 1,000 GB allowance is shared with other Realtime usage. Existing credentials may be reused outside the app until expiry, and accounting includes traffic outside the app counters.

Run `node scripts/quota-admin.mjs status` with the production database variable in a trusted terminal. At 80% of either allowance, compare reservations with provider usage. To stop new credentials immediately run the same command with `pause`. Use `resume` to reopen after investigating. Both operations preserve the usage history. If a network cannot reach the database, use the dedicated Neon SQL editor to run `UPDATE public.focal_relay_policy SET enabled = false WHERE singleton` or change the value to `true` to resume. Already issued credentials remain valid. Roll back only to a release that enforces the same shared gate.
