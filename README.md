# Project Brain

One browser tab that holds my **AI Agent HQ** and one read-only **brain** for each client project.

A brain is a client's notes, shown as a small website. Each client's notes stay in that client's own folder. Project
Brain only shows them. A small program on my PC, called the helper, serves the page. Other computers cannot reach it.

![The AI Agent HQ, in its pretend run](docs/hq-demo.png)

The picture shows the HQ in **Demo**, its pretend run. In **Live** it shows what my Claude Code agents are doing now.
It reads this from Claude Code's own session logs on the PC.

## The brain

![A brain: the map of notes, with one note open](docs/brain-note.png)

A brain is a folder of plain notes (Markdown files) and a small viewer page. The viewer draws every note as a dot on a
map shaped like a brain. A link from one note to another is a line. Each kind of note has its own region:

| Region | What it holds |
|---|---|
| Frontal | Projects, decisions |
| Parietal | Systems, tools |
| Temporal | People, teams |
| Occipital | Files, documents |
| Cerebellum | Day logs, lessons |
| Brain stem | Rules, the front page |

- **The page only shows notes.** It has no editor. A note is changed in its file, then one script builds the copy the
  page reads.
- **It works with no server and no internet.** Its own rules stop the page from making any outside connection. The
  map libraries are kept in the folder.
- **It has a 3D and a 2D map, a search, a list of open items, and a health page.** The health page lists broken links,
  notes with missing details, and text that looks like a secret key.

![The whole map](docs/brain-map.png)

The sample brain in `examples/sample-brain/` holds 18 made-up notes. To see it, open
`examples/sample-brain/Open Acme Brain.html` in Chrome. After you change a note, build the copy again. Run this from
the repo folder. It needs Node.js:

```
node examples/sample-brain/_app/build-snapshot.js examples/sample-brain
```

## About this copy

This is a copy of my private repo. Client names, the design notes and the tests are left out. The section list here
holds made-up names.

## What it does

- **One page, many sections.** A button at the bottom left opens a small list: the HQ, then one row for each client.
- **Read-only brains.** A section shows the notes of one client folder. It never changes a note.
- **Live refresh.** When a client's notes are built again, the helper sees it within a second and tells the open page.
- **AI Agent HQ.** A 3D office that shows which agent is working, what it is reading, and who is waiting for whom.
- **Automations panel.** It reads which automation workflows exist and whether their last runs worked. It only reads.
- **Placeholder pages.** A client with no brain yet gets a plain page that says so.

## How it works

```mermaid
flowchart LR
  L[Launcher<br/>desktop icon] --> S[Supervisor]
  S --> H[Helper<br/>127.0.0.1 only]
  C[Chrome tab<br/>projectbrain.localhost] <--> H
  H -->|reads| N[Client notes folders]
  H -->|reads| J[Claude Code session logs]
  H -->|HTTPS GET only| A[Automation server]
  H -->|writes only here| D[Its own data folder]
```

1. **The launcher** is a small Windows program. It starts the helper and opens the page in Chrome.
2. **The supervisor** starts the helper and starts it again after a crash. It waits a little longer each time: 1, 2, 4, 8, then
   16 seconds. After 6 crashes in 5 minutes it stops trying and writes one line that says so.
3. **The helper** is a Node.js web server. It serves the page, the sections and the live news of the HQ.
4. **The page** is plain JavaScript with no framework. It draws the bar along the bottom and one frame for each section.
5. **Each section has its own web address** on the same port: `hq.localhost`, `automations.localhost`, and
   `<client>.localhost` for each client. So the browser itself keeps one client's pages apart from another's.

## The rules it is built on

- **It listens on `127.0.0.1` only,** never on the network address.
- **It only reads.** It writes only in its own data folder, and it never deletes a file.
- **Every request passes a gate of 8 steps.** Method, request form, host name, passes, the browser's own Fetch Metadata
  headers, control routes, route by address, and path rules. The first "no" ends the request. The host check stops DNS
  rebinding.
- **No CORS header, ever.** Each kind of page gets its own strict Content-Security-Policy.
- **One secret, made once.** 32 random bytes, kept in one file. The page's pass (a cookie) and the key in each frame's address are worked out from
  it with HMAC-SHA256. None of them is printed, logged or put in a link you bookmark. A
  stop token is made new at every start.
- **The log holds codes only.** No address and no note. At most 1 MB a day.
- **One kind of outgoing connection.** The automations reader sends HTTPS `GET` requests for the workflow list and the
  run results. It runs in its own worker thread, keeps the API keys only in that thread's memory, never asks for the
  data of a run, and never follows a redirect.
- **A file is read once.** It is opened to read only, the open file is checked, and at most 64 MB is read.
- **No npm package while it runs.** The helper uses only what comes with Node.js. The HQ's 3D page is built once with
  `three` and `esbuild`.
- **Client pages get no style and no script from Project Brain.** The look reaches them only through their address and one-way
  notices from the Project Brain page.

## What is in this repo

| Folder | What it holds |
|---|---|
| `helper/` | The helper: the server, the gate, the addresses, the secret, the file reader, the notes watcher, the supervisor |
| `helper/automations/` | The automations reader, in its own worker thread |
| `helper/hq/` | The reader of Claude Code's session logs, in its own worker thread |
| `app/shell/` | The Project Brain page: the bar and the frames |
| `app/hq/` | The AI Agent HQ |
| `app/automations/` | The Automations panel |
| `app/placeholder/` | The page for a section with no brain |
| `launcher/` | The source of the Windows launcher (C#) |
| `tools/` | Tools for building and checking: the dev helper, the picture tool, the secret scan, the output filter |
| `examples/sample-brain/` | A brain: the viewer page, its code, and 18 made-up notes |
| `sections.json` | The list of sections, here with made-up names |

## Try it

You need Windows, Chrome and Node.js 22.12 or newer.

1. Clone the repo.
2. Start a helper for hand checks. It uses port 47899 and a scratch home folder, so nothing real is touched:

   ```
   node tools/dev-helper.js
   ```

3. Open `http://projectbrain.localhost:47899/` in Chrome.
4. Press Ctrl+C to stop it.

The dev helper takes every brain folder out of the list, so each client row shows its placeholder page. The HQ opens,
and its gear has the Demo run.

## What is not here

- **The tests.** My private repo has 55 unit test files, and 36 more files of browser tests. They use my real client list as
  test data, so they are not in this copy.
- **The design notes.** The comments name them (for example `architecture-v4`, `DD75`, `U6`). They are in the private
  repo.
- **The built launcher.** `tools/build-launcher.js` compiles it from `launcher/ProjectBrain.cs`.
- **The project rules.** Comments that say "CLAUDE.md rule 4" or "rule 13" point to my private rule file.
- **The brain's auto-update part.** In my own brain, the build also brings one note up to date from status files. That
  part is not here, so the build prints one line that says it was skipped.
- **The icon drawings.** `tools/make-icon.js` needs them, so it does not run in this copy.
- **`automations.json`.** The Automations panel shows only when that file is in the helper's data folder. This copy
  has no example of it.
- **My clients.** Every client name in the code and in `sections.json` is made up.

## Good to know

- Made for Chrome on Windows 11 and tested only there.
- The comments and the on-screen words talk about me ("Leon"), because it is my own tool.
- King, Orchestrator, Designer, Integrator, Coder, QA, Tester and Humanizer in the comments are my Claude Code agents. They reviewed each step.
- The fonts are under the SIL Open Font License. Their licence files are next to them.

## Licence

MIT. See `LICENSE`.
