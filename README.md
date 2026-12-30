# Focal Help Center

[Open Focal](https://focal-help.vercel.app/) · [Watch the 60-second demo](https://focal-help.vercel.app/demo/) · [Try troubleshooting](https://focal-help.vercel.app/#troubleshoot) · [Verification notes](docs/verification.md)

Your camera disappears from the pairing list. You find the right guide, but step two is unclear. Focal lets you ask about that exact step, check the source and pick up where you left off.

Built with [TensorPass AI Connect](https://github.com/tensorpass/aiconnect), React, TypeScript and Vite for a fictional compact camera. All 13 articles and nine guided fixes work without an AI account.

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

See [browser and load tests](docs/verification.md#repeatable-browser-checks) for the local CI commands. The [operations guide](docs/operations.md) covers the scheduled production checks, alert handling and rollback.

### Configure AI and deploy

- **Sign-in** — Visitors can use AI Wallet or OpenRouter. Focal selects [OpenRouter’s free router](https://openrouter.ai/openrouter/free), so availability and responses vary.
- **Guest answers** — Register your deployment domain in [TensorPass](https://plan.tensorpass.app/sites). Set the public `VITE_TENSORPASS_SITE_KEY` in `.env.local` for development and in the hosting environment before building. Without a [site key](https://github.com/tensorpass/aiconnect#the-site-key), the SDK warns that guest answers and TensorPass sign-in are unavailable. Never put provider secrets in a `VITE_` variable.
- **Hosting** — Deploy the repository root with the included [Vercel configuration](vercel.json). For a new domain, update [social previews](index.html), [reporting](src/monitoring.ts) and the [error endpoint](api/client-error.js) together.

## Privacy and storage

Search runs in the browser. Bookmarks stay on the device and walkthrough progress stays in the tab. When a visitor asks AI, the provider receives the question and any requested tool results. Downloaded summaries omit chat text, account details and sign-in parameters.

**Privacy** in the footer lets visitors turn off page counts and error reports. See [verification notes](docs/verification.md) for data handling, test coverage and release checks.
