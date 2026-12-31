# Verifying Focal

[Help center](https://focal-help.vercel.app/) · [Guided troubleshooting](https://focal-help.vercel.app/#troubleshoot) · [Project overview](../README.md)

## Automated checks

The [GitHub Actions workflow](../.github/workflows/ci.yml) installs locked dependencies, runs the [Node tests](../tests), type-checks the app, builds the production files and checks that the service worker exists. It also runs a bounded concurrency check and the [browser suite](../e2e) with external traffic blocked. It needs no AI account.

| Area | What to verify |
| --- | --- |
| Search and diagnosis | A misspelled connection question still finds the right guide. A card format error leads to recovery advice. |
| Walkthroughs | Each path can resume. Early resolution and unresolved summaries reflect the steps actually completed. Formatting requires a backup confirmation. |
| AI tools | Ordinary chat offers guide search and troubleshooting. A step-specific question also exposes `current_step`. Unknown tool results cannot add arbitrary guide links. |
| Offline use | The service worker caches public guide assets and ignores sign-in requests, query strings, external requests and the lazy assistant bundle. |
| Privacy | Error reports use fixed categories. The app suppresses reports during account handoffs and honors browser and in-app privacy preferences. |

## Release checks performed locally

The camera remote build passed 183 Node tests and 52 Playwright checks across desktop Chrome, emulated iPhone 13 WebKit and emulated Pixel 5 Chrome. Browser checks included all nine walkthroughs, offline reloads, blocked storage, a missing assistant bundle, sign-in cancellation and layouts from 320 to 1487 pixels wide. Automated accessibility checks found no violations across ten states at two widths. Manual accessibility evaluation and physical iPhone testing remain pending.

### Camera remote

The [database tests](../tests/quota-db.test.mjs) execute the release SQL in a disposable PostgreSQL engine. They cover competing role claims, expiration, daily and rolling limits, operator pause, warning thresholds and restoring settings without resetting reservations. The staged Vercel build also ran eight concurrent Neon requests for the same synthetic answer. One succeeded and seven received conflict decisions. The [six-hour production probe](../scripts/monitor-pairing.mjs) checks the selected relay and the label on both screens. It uses no physical device.

The [connection tests](../tests/remote-quality.test.mjs) cover missing or stale stats, video transport selection, loss and round-trip estimates, interruption, byte thresholds and cancellation. Local Chrome verified a Direct label, unavailable browser stats and the preview sender limits before and after switching cameras. The 400 MB stop uses simulated counters. No test deliberately exhausted the live service.

The [two-device tests](../e2e/pairing.spec.ts) decode the rendered QR code or copy a private link and connect two isolated browser contexts using WebRTC. The link test simulates messaging the invitation and returning the code. It confirms the camera remains off until the owner explicitly approves. [Relay operations](operations.md#turn-relay) describes a second mode that requires the deployed service and checks that TURN was selected on both endpoints. A canvas supplies moving test frames. The tests check that the controller receives no video before approval, a wrong code blocks approval, and declining closes both ends. After approval they check the preview pixels, grid position, zoom, lens switching, photo and silent clip downloads, disconnection and the save-before-leaving dialog. Separate browser checks cover permission denial, invalid links and a missing remote bundle. No physical camera or AI account is needed for these tests.

### Camera tools

The paired browser test cancels a countdown from the other device and runs a reviewed zoom and three-photo burst. It declines and accepts transfers in each direction and compares the controller download with the camera's saved JPEG byte for byte. It also checks shared drawing and clearing. The local frame analysis makes no network requests. A scripted wallet verifies the AI Connect guide search and the return to live video without requiring a provider account.

Use the [two-phone checklist](camera-validation.md#two-phone-acceptance-checks) for the [live toolbar](../README.md#direct-the-shot). Record results separately for browser fixtures and physical devices.

- **Timer and Draw** — Check that cancellation on either phone stops a pending burst. Confirm that both previews show the same marks and that the saved image is clean.
- **Director and Command** — Keep frame analysis and command review local. Check that only an explicit AI request sends scene measurements as text, and that a reviewed command waits for **Run command**.
- **Original transfer** — Compare the saved JPEGs byte for byte after approval. Check declines, unaccepted offers, the 12 MB limit and video exclusion. Record whether the camera provided a still or the browser used a video frame.

### Slow connections

An interrupted invitation request used to close the camera immediately. The test would keep waiting for a QR code even after the session had ended. Dropping the first request reproduced the cleanup 404 on the previous build. Losing the response after the server saved the offer also prevented the QR or link from appearing.

The camera now checks the offer with its private owner credential after an ambiguous creation failure. A saved, unanswered offer keeps its original expiry. If the offer is missing, Focal tries one fresh invitation with a new room, owner and key. It reuses the camera and existing WebRTC connection. This avoids repeating a single-use write, spending another TURN credential or extending the 42-second setup deadline. Cancellation, expiry and rate limits stop recovery. The controller can still retry a temporary invitation read failure once.

The [invitation tests](../tests/peer-invite.test.mjs) exercise a lost request, a committed but truncated or lost response, a storage failure after the room was claimed, cancellation, expiry, rate limits and persistent failures. The [browser fixture](../e2e/invitation-fault.ts) drops the first QR request before transmission or the first private link response after the server has accepted it. It verifies the camera checks the offer and requests a relay credential only once.

### Live Director checks

On [the camera tools release](https://github.com/udaykiransuram/focal-help/commit/8b69642a4cb22ef3353b88427b12003349667e91), a paired browser measured a generated scene on the deployed app. It showed 67% brightness, 27% contrast and 0% near-white pixels. The strongest detail was 74% from the left and 52% from the top. Opening the Director in automated Chrome offered account sign-in. **Back to camera** returned to the live session, where drawing, capture and sharing still worked.

In a separate browser that offered a free guest answer, the same Director question was entered through **Ask AI** on the live camera page. TensorPass searched for “remote shutter”, cited the remote guide and offered suggestions about fill lighting and framing. Only the text of the generated question was entered. This checks the live provider separately from the paired button test with the scripted wallet. The free allowance in that browser is now used up. The timer, local frame analysis, reviewed commands, shared drawing and file transfer work without an AI account.

### Remote check on physical Android

On release `4a19f92`, a OnePlus running Chrome opened a private controller invitation. The camera in the isolated Mac browser was a generated canvas stream. WebRTC stats confirmed that the selected connection used TURN. Browser automation on the phone adjusted zoom, switched the generated image, triggered a still and a silent clip, and ended both sessions. This exercised the remote controls in Android Chrome. This first controller check used no physical camera.

On release `188ac02` the OnePlus ran in the camera role. With a generated source, it transmitted video over TURN to a second Chrome session with a mobile viewport. Automation confirmed the live preview, zoom, lens switching, photo and silent video capture, and teardown. With the **real rear camera**, the owner started the camera and approved the controller. The Mac decoded the QR from the phone display, confirmed a selected TURN transport, measured silent playback advancing, ended the session and checked that the phone's track stopped. No real frame was saved or analyzed. Tests used one physical Android phone and a Mac, without a second physical phone, a physical iPhone, an optical scan or a geographically distant participant. Real lens switching and capture remain unverified.

### Physical Android check

On release `233822b`, Chrome on a physical OnePlus 15 ran the public site at 363 × 679 CSS pixels. Touch input opened the reconnection guide. Step two survived refresh and article navigation, the extra hint returned to the same step, and the summary reflected early resolution. “Lost photos after a format” returned the card guidance without an erase suggestion.

One initial five-second wait elapsed while AI Connect was opening. On retry, a guest submitted one prepared question about step one. **Review current step** returned an explanation of airplane mode and Bluetooth and local network permissions. The cited article opened and returned to the same step. No page errors or horizontal overflow appeared during the completed checks. This check covered the fictional compact camera guides.

### One-minute walkthrough

The [demo](https://focal-help.vercel.app/demo/) shows the production interface with sample AI responses. Its [1080p MP4](../public/demo/focal.mp4) includes on-screen instructions and a separate [English caption file](../public/demo/focal.vtt). The clip is 60 seconds long at 30 frames per second. All 1,800 frames decoded successfully. The chapter buttons, caption cues and app link were tested in Chrome at 320, 390 and 1366 pixels.

### Live TensorPass guest session

On the public Vercel domain, a desktop guest asked why the camera would not connect. AI Connect offered three choices. **It used to connect** opened the four-step walkthrough. Cancelling the step prompt preserved progress. Sending it then ran **Search Focal guides** and **Review current step**. The answer covered airplane mode, Bluetooth and local network permissions. The cited article opened correctly. The walkthrough survived a reload, completed all four steps and triggered a summary download. These two real replies used two guest answers on the original site-key deployment. Subsequent automated tests use a scripted provider.

### Real OpenRouter account

In Chrome, a signed-in session on the local production build exercised all three AI Connect tools.

1. **Review current step** explained airplane mode and app permissions. The source link opened the reconnection guide.
2. **Guided troubleshooting** returned two battery choices. Selecting **The battery runs out quickly** opened the three-step battery guide.
3. **Search Focal guides** retrieved the right article for a follow-up on step two. The model described lowering display brightness by one step indoors and cited the battery guide.
4. After sign-out the walkthrough stayed on step two. Finishing early produced a summary covering two of three steps.

This check used the [OpenRouter free model router](https://openrouter.ai/openrouter/free). Other providers and hosted sign-in sessions can behave differently.

### Repeatable browser checks

Install the test browsers after installing the locked npm dependencies. The following shell commands use a placeholder public site key for a local test build. Rebuild normally before shipping.

```sh
npx playwright install --with-deps chromium webkit
VITE_TENSORPASS_SITE_KEY=tpk_test_fixture_no_network npm run build
npm run test:e2e
```

Playwright starts its own local preview. On macOS, if bundled Chromium cannot make local peer connections, run `PLAYWRIGHT_USE_CHROME=1 npm run test:e2e` with Chrome installed. A [scripted wallet](../e2e/assistant.spec.ts) exercises the real SDK without contacting an AI provider. It verifies clickable tool results, a 503 followed by explicit retry, weekly and account quotas, a stalled request and cancellation. The [browser journeys](../e2e/journeys.spec.ts) check bookmarks, privacy, search, recovery prompts, persistent progress, summary downloads and offline help. The [probe test](../e2e/monitor.spec.ts) injects a reporting outage. Only the test browser receives the fixture.

### Pair iPhone and Android browser profiles

After a local build, run `node e2e/mobile-pair.mjs` on a machine with Google Chrome and Playwright WebKit installed. The [cross-browser test](../e2e/mobile-pair.mjs) pairs the iPhone 13 WebKit and Pixel 5 Chrome profiles, then switches the camera and controller roles. For local direct discovery only, Chrome uses simulated device permission in a temporary browser configured with fake media. The [moving camera fixture](../e2e/virtual-camera.mjs) uses Focal’s sample image. Neither side opens physical devices. Set `FOCAL_MOBILE_REPORT` to a local directory for screenshots of the live controls.

For a deliberate production check, `FOCAL_TURN_TEST=1 node e2e/mobile-pair.mjs` uses two invitations and up to four relay credentials. It verifies the selected relay on both peers. Both modes check the wrong-code gate, moving silent video, timer cancellation, reviewed zoom and burst, JPEG consent and byte equality, lens changes, shared annotations, local Director analysis, clip playback, a single photo and disconnect.

The controller ends each session by default. Run again with `FOCAL_CAMERA_ENDS=1` to hang up from the camera in both directions. Each time, only the initiating peer should send an end notification. Both peers must close with no errors or live tracks left behind.

The following flags can be combined with either mode.

- `FOCAL_SWAP_INVITES=1` reverses which camera uses the QR code and which uses a private link.
- `FOCAL_TEST_RECOVERY=1` interrupts the first creation request or reply in the test browser. A missing offer can produce a 404 on both the owner check and cleanup. The test must continue to a working invitation, approved video and clean disconnect.
- `FOCAL_TEST_DIRECTOR=1` exercises AI Connect with a scripted wallet and verifies a text-only prompt, a cited guide and a return to the live preview. No external model is contacted.

To test a candidate before deployment, set `FOCAL_LOCAL_BUILD=1` alongside `FOCAL_TURN_TEST=1`. Only the test browsers receive the local build. They still use the public pairing API and real relay credentials. The browser profiles share a computer. They cannot verify physical lenses, native permission prompts, separate cellular networks or an optical scan.

### Local load test

Run `npm run build` and then `npm run test:load`. The [test](../scripts/check-load.mjs) opens a temporary loopback preview, checks the worker version and verifies 13 resources byte for byte. It exercises a fixed traffic mix at concurrency 1, 8 and 32, validating 130 responses per level and reporting p50, p95 and p99. This measures local static delivery. No production or provider load is generated.

Read the [operations guide](operations.md) for monitoring, incident triage and physical phone checks. The [camera guide review](camera-validation.md) separates manufacturer references from physical tests.

## Storage and diagnostics

Bookmarks use local storage. Walkthroughs use session storage. When storage is unavailable the app keeps changes in memory until reload. A same-tab sign-in can restore a known route for up to ten minutes. AI Connect can retain a conversation in the tab and a web sign-in in the browser. Sign out on shared devices.

The [offline worker](../scripts/sw.js) caches the public document, entry scripts, shared preloads, stylesheet, font, photo and icon. Browsers can evict this cache. Close old tabs to let an updated worker activate.

On the configured production domain, [reporting](../src/monitoring.ts) groups page views into home, article and troubleshooting. It skips remote sessions, queries, wallet handoffs, offline visits and browsers with Do Not Track or Global Privacy Control. The [error endpoint](../api/client-error.js) accepts an empty same-origin request carrying a known error category. It logs the category without a stack trace, account data or search text. The hosting provider handles network metadata.

For a release, check a cited answer, a targeted follow-up, the memory-card safeguard and an offline reload. In Vercel, check the build logs for the offline build ID and filter Runtime Logs for `Focal client error`. Error reporting is best effort. If needed, promote the previous working deployment in Vercel.
