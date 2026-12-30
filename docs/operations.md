# Focal operations

[Production](https://focal-help.vercel.app/) · [Monitor runs](https://github.com/udaykiransuram/focal-help/actions/workflows/monitor.yml) · [Release checks](verification.md) · [Hardware checks](camera-validation.md)

## What the monitor measures

The [scheduled GitHub workflow](../.github/workflows/monitor.yml) runs at minutes 13 and 43 of each hour on the original repository's main branch. GitHub can delay scheduled jobs. Check the last run time, especially after a period of repository inactivity. The workflow also supports **Run workflow**.

A clean Chrome session opens the public site, searches for a connection issue, opens the reconnection guide and advances to step two. It checks that AI Connect offers TensorPass, dismisses the panel and checks the same step again. It also opens Camera remote and checks that Start camera is available before any permission request. An empty same-origin POST with the category `monitor` must return HTTP 204. Vercel records **Focal monitoring check** at info level. The probe blocks analytics and external account calls. It spends no AI credits. It cannot detect wrong model answers, provider outages or quota exhaustion.

On failure the probe waits 20 seconds and starts over once. A second failure adds a stage-specific error to GitHub Actions and fails the run. The workflow has a five-minute job timeout. Native [GitHub Actions notifications](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs) follow the account's [notification preferences](https://github.com/settings/notifications). Check web or email delivery for the account that last changed or re-enabled the schedule. There is no separate paging service. A green run confirms the browser journey only.

## Respond to a failed check

1. Open the failing run. A checkout, dependency or browser startup failure calls for checking the runner before changing the site. For a failed browser check, reproduce the named stage in a fresh tab.
2. For **Home**, **Search** or **Guide**, compare the active Vercel deployment and alias with the last passing release. Check the build and the service worker version. Test a fresh browser and a returning visitor.
3. For **TensorPass**, check the production public site key, SDK asset loading and site registration. During a provider incident, guide visitors to **Troubleshoot without AI**. Avoid automatic question resubmission.
4. For **Remote**, check that the remote script is available and that an offline user can get back to the guides. The probe never starts a camera or shares a preview. To exercise pairing, use [the phone checks](camera-validation.md#two-phone-acceptance-checks). If opening the tool works but pairing fails, check the allowed origin, the response status of `/api/remote` and Vercel Runtime Cache availability in the configured region. Cache eviction or competing answers can require a new invitation. Try private Wi-Fi without client isolation. Focal does not relay video through TURN. Keep invitation links, request bodies, codes and footage out of logs.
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
