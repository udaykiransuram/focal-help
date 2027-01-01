# Focal Help Center

[Open Focal](https://focal-help.vercel.app/) · [Camera remote](https://focal-help.vercel.app/remote) · [Watch the 60-second demo](https://focal-help.vercel.app/demo/) · [Try troubleshooting](https://focal-help.vercel.app/#troubleshoot) · [Verification notes](docs/verification.md)

Your camera disappears from the pairing list. You find the right guide, but step two is unclear. Focal lets you ask about that exact step, check the source and pick up where you left off.

Built with [TensorPass AI Connect](https://github.com/tensorpass/aiconnect), React, TypeScript and Vite. The troubleshooting examples use a fictional compact camera. Camera remote uses a phone’s actual camera. You can read all 13 articles, follow nine guided fixes and use the remote without an AI account.

<p align="center">
  <img src="docs/desktop.png" width="73%" alt="Focal desktop search with topic filters, guided troubleshooting and popular articles">
  <img src="docs/phone.png" width="24%" alt="Mobile walkthrough showing the first connection check, a source link and the Ask AI action">
</p>

The [captioned walkthrough](https://focal-help.vercel.app/demo/) follows a battery issue from search to an offline fix. It uses the actual AI Connect interface with labeled sample replies. [A separate live OpenRouter test](docs/verification.md#real-openrouter-account) exercised all three tools.

On the live site, a [TensorPass guest session](docs/verification.md#live-tensorpass-guest-session) exercised all three tools without sign-in. The [camera guide review](docs/camera-validation.md) compares the example instructions with manufacturer documentation and records the limits of the demo.

## Try it in a minute

1. Open [Focal](https://focal-help.vercel.app/) and search for **My camera won’t connect**. Select **Troubleshoot phone connection**, then **It used to connect**.
2. Choose **Next step**. Select **Ask AI about this step** to ask about the current instruction. Open the cited guide and choose **Return to troubleshooting**.
3. Try **I’m stuck on this step** for a hint, even offline. Choose **Try this step again** and **That fixed it** to finish early, or **Still not working** to record where you stopped.
4. Expand the summary. Copy or download it to share the checks you completed. Focal never files a ticket automatically.

You can also start in **Ask AI**. Try “My battery runs out quickly. Can you help me troubleshoot?” When the model calls the troubleshooting tool, select a symptom in chat to launch the matching walkthrough.

## Take a group photo with two phones

Use current browsers with WebRTC and internet access. The two phones can be in different locations on Wi-Fi or cellular data.

1. On the camera phone, open [Camera remote](https://focal-help.vercel.app/remote). For a remote controller choose **Invite by link**, send it privately to one trusted person and return to Focal. The camera remains off. For nearby pairing, choose **Start camera**, allow access and have the controller scan the QR code.
2. On the second phone, open the invitation within two minutes and tap **Connect to camera**. Send the six digits back privately. Return to Focal before the owner approves.
3. On the camera phone, confirm who sent the code, enter the six digits, tap **Allow control** and allow camera access if asked. The controller can now see the preview and operate the camera.
4. Keep both pages visible. Use **Photo** or record a silent clip. Video, zoom and lens switching depend on hardware and browser support. Clips are limited to 60 seconds and 32 MB.
5. Stop recording before tapping **End session**. Save the files you want on each phone before leaving or reloading. Hiding either live page ends the session, as does the 30-minute limit.

### Use the full-screen viewfinder

Tap the expand icon on either preview. Turn the phone sideways to move the shutter to the right. **Fill** crops the preview to cover your display. **Fit** shows the entire frame. Each phone chooses its own view and both save the same framing. If the browser keeps its toolbar visible, the controls still fill the available space.

Pinch, tap a zoom preset or drag the slider to change the camera zoom for both phones. Tap the subject to focus. **Torch** switches the continuous light on or off. **Exposure** opens a brightness adjustment with a reset button. These controls depend on the active lens and browser. Switching cameras may change which controls appear.

Use **Timer** for a burst or **Draw** to mark the preview. Tap the collapse icon or press Escape to return to the album and other tools while staying connected. **End** disconnects both phones.

### Direct the shot

| Control | Try it while connected |
| --- | --- |
| **Timer** | Set a delay of 3, 5 or 10 seconds, or choose **Off**. Take one to five photos. Either phone can cancel. Before each timed or burst shot, the camera automatically checks that the controller is still responding. If that check takes 1.5 seconds or longer, the sequence stops. |
| **Draw** | Mark the preview with a pen, arrow or circle from either phone. Undo a mark or clear the drawing. Marks disappear after about 30 seconds and stay out of the photo. |
| **Director** | Choose a scene such as **Product** and tap **Analyze frame**. Your browser checks brightness, contrast, near-white pixels and areas of strong detail locally. **Ask AI director** sends the scene and numbers as text through TensorPass AI Connect for advice. |
| **Command** | Type “Take 3 photos in 5 seconds”, “Flip” or “Zoom to 2x” on a supported camera. The browser interprets supported English commands locally. Choose **Review command**, check the proposed actions, then tap **Run command** to execute them. |
| **Request original** | On the controller, request the latest shareable photo. On the camera phone, choose **Send original** or **Decline**. If the camera owner offers a photo first, the controller must accept it. Tap **Save JPEG** to keep the file. |

Originals are the exact saved JPEGs, up to 12 MiB each. The browser uses the best available still capture or falls back to a video frame. A JPEG may contain camera or location metadata. Transfers use the encrypted WebRTC connection and exclude videos.

During a live session, open the connection row under the preview. **Direct** means the two devices are connected directly. **Relay** means at least one endpoint is using Cloudflare TURN. **Unknown** means the browser hasn't identified the active path. Round-trip time and recent packet loss help explain a delayed preview. The browser keeps those measurements on your device.

The [pairing service](api/remote.js) holds encrypted connection details for up to two minutes. A separate database enforces [shared limits](docs/operations.md#shared-limits-and-bandwidth). Cloudflare may handle encrypted traffic and network metadata. The controller could record the preview or see your network address. Focal requests no microphone access. The AI cannot see the preview, receive captures or operate the camera.

## How AI Connect works

The [React assistant](src/Assistant.tsx) gives the model three read-only tools. The browser owns navigation and progress.

| Tool | What the visitor gets |
| --- | --- |
| [`search_guides`](src/search.ts) | Up to three guides ranked by the same search function as the help center, with instructions and precautions. |
| [`troubleshoot`](src/diagnosis.ts) | A diagnostic question and clickable choices for connection, photo, battery or storage issues. |
| [`current_step`](src/stepTool.ts) | The current instruction, hint and source when the visitor selects **Ask AI about this step**. The tool takes no arguments. |

Focal [matches tool results to local guides](src/chatResults.ts) before rendering links and buttons. The assistant cannot change camera settings or advance a walkthrough. The formatting walkthrough requires a backup confirmation.

## Run locally

Use Node.js 26 and npm. No provider credentials are needed to build, test or browse the guides.

```sh
npm ci
npm test
npm run build
npm run preview
```

Use `npm run dev` for development. The production build generates [the offline cache](scripts/build-offline.mjs). On localhost or HTTPS, visit once online and let the service worker install before trying an offline reload. AI requests require an internet connection.

For local pairing, use two visible browser windows on the same localhost origin. Vite runs the pairing API with an in-memory cache restricted to loopback. For two physical phones use the HTTPS deployment, which runs `/api/remote` with Vercel Runtime Cache.

See [browser and load tests](docs/verification.md#repeatable-browser-checks) for the local CI commands. The [operations guide](docs/operations.md) covers the scheduled production checks, alert handling and rollback.

### Configure AI and deploy

- **Sign-in** — Visitors can use AI Wallet or OpenRouter. Focal selects [OpenRouter’s free router](https://openrouter.ai/openrouter/free), so availability and responses vary.
- **Guest answers** — Register your deployment domain in [TensorPass](https://plan.tensorpass.app/sites). Set the public `VITE_TENSORPASS_SITE_KEY` in `.env.local` for development and in the hosting environment before building. Without a [site key](https://github.com/tensorpass/aiconnect#the-site-key), the SDK warns that guest answers and TensorPass sign-in are unavailable. Never put provider secrets in a `VITE_` variable.
- **Production pairing** — Configure the private TURN credentials, a dedicated Neon database and a stable server-side quota key. Follow [relay operations](docs/operations.md#turn-relay) before deploying. Local development runs without those accounts.
- **Hosting** — Deploy the repository root with the included [Vercel configuration](vercel.json). For a new domain, update [social previews](index.html), [reporting](src/monitoring.ts), the [error endpoint](api/client-error.js) and the [pairing API’s allowed origin](api/remote.js) together.

## Privacy and storage

Search runs in the browser. Bookmarks stay on the device and walkthrough progress stays in the tab. When a visitor asks AI, the provider receives the question and any requested tool results. Downloaded summaries omit chat text, account details and sign-in parameters.

**Privacy** in the footer lets visitors turn off page counts and error reports. See [verification notes](docs/verification.md) for data handling, test coverage and release checks.
