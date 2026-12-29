# Verifying Focal

[Help center](https://focal-help.vercel.app/) · [Guided troubleshooting](https://focal-help.vercel.app/#troubleshoot) · [Project overview](../README.md)

## Automated checks

The [GitHub Actions workflow](../.github/workflows/ci.yml) installs locked dependencies, runs the [Node tests](../tests), type-checks the app, builds the production files and checks that the service worker exists. It needs no AI account.

| Area | What to verify |
| --- | --- |
| Search and diagnosis | A misspelled connection question still finds the right guide. A card format error leads to recovery advice. |
| Walkthroughs | Each path can resume. Early resolution and unresolved summaries reflect the steps actually completed. Formatting requires a backup confirmation. |
| AI tools | Ordinary chat offers guide search and troubleshooting. A step-specific question also exposes `current_step`. Unknown tool results cannot add arbitrary guide links. |
| Offline use | The service worker caches public guide assets and ignores sign-in requests, query strings, external requests and the lazy assistant bundle. |
| Privacy | Error reports use fixed categories. The app suppresses reports during account handoffs and honors browser and in-app privacy preferences. |

## Release checks performed locally

The production build passed 41 tests. Browser checks included all nine walkthroughs, offline reloads, blocked storage, a missing assistant bundle, sign-in cancellation and layouts from 320 to 1487 pixels wide. Automated accessibility checks found no violations across ten states at two widths. Manual accessibility evaluation and physical-device testing remain separate tasks.

### One-minute walkthrough

The [demo](https://focal-help.vercel.app/demo/) shows the production interface with sample AI responses. Its [1080p MP4](../public/demo/focal.mp4) includes on-screen instructions and a separate [English caption file](../public/demo/focal.vtt). The clip is 60 seconds long at 30 frames per second. All 1,800 frames decoded successfully. The chapter buttons, caption cues and app link were tested in Chrome at 320, 390 and 1366 pixels.

### Real OpenRouter account

In Chrome, a signed-in session on the local production build exercised all three AI Connect tools.

1. **Review current step** explained airplane mode and app permissions. The source link opened the reconnection guide.
2. **Guided troubleshooting** returned two battery choices. Selecting **The battery runs out quickly** opened the three-step battery guide.
3. **Search Focal guides** retrieved the right article for a follow-up on step two. The model described lowering display brightness by one step indoors and cited the battery guide.
4. After sign-out the walkthrough stayed on step two. Finishing early produced a summary covering two of three steps.

This check used the [OpenRouter free model router](https://openrouter.ai/openrouter/free). Other providers and hosted sign-in sessions can behave differently.

### Repeatable browser checks

Separate local checks used a scripted wallet with the real SDK on desktop and mobile. They verified clickable choices, guide citations and the step-specific tool without consuming provider requests. The scripted wallet is outside the app and CI.

### Local load test

After `npm run build`, start the production preview.

```sh
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

Run `npm run test:load` in another terminal. The [test](../scripts/check-load.mjs) checks each response against the build on disk and then runs eight concurrent requests at a time. The local run verified all 330 responses. These numbers describe static delivery on localhost. No load was sent to Vercel or AI providers.

## Storage and diagnostics

Bookmarks use local storage. Walkthroughs use session storage. When storage is unavailable the app keeps changes in memory until reload. A same-tab sign-in can restore a known route for up to ten minutes. AI Connect can retain a conversation in the tab and a web sign-in in the browser. Sign out on shared devices.

The [offline worker](../scripts/sw.js) caches the public document, entry scripts, shared preloads, stylesheet, font, photo and icon. Browsers can evict this cache. Close old tabs to let an updated worker activate.

On the configured production domain, [reporting](../src/monitoring.ts) groups page views into home, article and troubleshooting. It skips queries, wallet handoffs, offline visits and browsers with Do Not Track or Global Privacy Control. The [error endpoint](../api/client-error.js) accepts an empty same-origin request carrying a known error category. It logs the category without a stack trace, account data or search text. The hosting provider handles network metadata.

For a release, check a cited answer, a targeted follow-up, the memory-card safeguard and an offline reload. In Vercel, check the build logs for the offline build ID and filter Runtime Logs for `Focal client error`. Error reporting is best effort. If needed, promote the previous working deployment in Vercel.
