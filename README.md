# Liefwork — Grow your thinking

A new way to see your files and folders. Liefwork draws your vault, or any folder, as a **coral**: every folder becomes a branch, every sub-folder a child branch, every note a **lief**. 

It is the same vault, seen differently. 

This allows you to see the full structure in one glance, and then zoom into any note or file.

![A whole Obsidian vault opening as a Liefwork coral from the ribbon, zooming into one branch and back out to the full view](assets/readme/coral-open-vault.gif)

## The file explorer, reinvented

Since the birth of modern computing, folders have been treated as nested containers: boxes in boxes. To see what is inside any one box you have to open it. 

In a file explorer like Obsidian's to see the content of folders you need to expand them. On even small vaults, expand everything and it becomes an enormous scroll where most items are off screen, and it can be difficult to tell which file belongs to which path.

A coral shows the whole structure in one shape. Deeply nested folders become the outermost twigs, and you can see at a glance which branches hold notes and which hold branches of their own. Zoom out for the bird's-eye view of a project; zoom in to any branch to read and work on its notes.

Open a folder of your work and you will be able to "see" it for the first time. (You can also try this with any local folder at [liefwork.com/open](https://liefwork.com/open): it all happens on your computer, and no sign-up is needed.)

A branch's files cluster at its end, sorted by date with the newest nearest the tip. When a folder holds many files, they are organised into **fronds**: short stems that group them by date. The data on disk remains exactly the same - it is just seen differently.

![A coral up close with labels: a branch is a folder, a lief is a note or file, the meristem is the growing tip, and a frond holds a big folder's notes by date](assets/readme/coral-anatomy.png)

The coral can grow in any direction. Add a note or a folder and the rest of the structure makes room for it, however large the vault, with no overlaps. 

It is a live view of the folders on your disk: create a folder in the explorer and its branch grows on the coral as you watch.

![A new folder created in Obsidian's file explorer, and the matching branch appearing on the open coral beside it](assets/readme/branch-appears-live.gif)


## Three looks

The coral has its own palettes, independent of your Obsidian theme: **Twilight** (the default, the Liefwork app's look), **Meridian** (the original night look) and **Meltemi** (light). Choose one under Settings → Liefwork → Palette; the HUD and controls follow your Obsidian theme. 

![The coral in the Twilight palette, the default](assets/readme/coral-twilight.png)

![The coral in the Meridian palette, the original night look](assets/readme/coral-meridian.png)

![The coral in the light Meltemi palette, on Obsidian's light theme](assets/readme/coral-meltemi-light.png)


## A home for your AI agents (Pro version)

In nature a coral is a partnership: the polyp builds the structure, and the algae living in it feed it. A Liefwork coral can work the same way. CLI agents such as Claude Code, Codex and Gemini CLI are folder-tree natives; a coral makes the same tree just as clear to you.

Right-click any branch (i.e. folder) and choose **Call my agent**. Pick Claude Code, Codex, Gemini CLI or OpenCode, or type any other start command, and a terminal opens in that folder with the agent already started (Liefwork Pro, Mac and Windows). 

The terminal and its branch share a colour, and the coral shows a pip for each agent at work, so with several agents running, the coral (i.e. your data itself) becomes a live dashboard of the work. 

This provides a clear view of where in your files each agent is working. There is no dashboard in the way - the data itself is the dashboard.

![Right-clicking a branch, choosing "Call my agent", then Claude Code and a colour: a terminal opens with Claude Code started, and the branch takes the terminal's colour; a second branch gets a terminal of its own](assets/readme/call-my-agent.gif)

![A coral with four branches tinted by their open agent terminals, each marked with a pip, and Claude Code running in the terminal beside it](assets/readme/coral-agent-dashboard.png)

## The Liefwork AI Memory System (Pro version)

For effective AI memory, you want two things that are somewhat at odds with each other:
- A complete record of every decision and action taken and its reasoning
- The ability to orient new sessions cheaply only on the context that matters.

The Liefwork Memory System achieves both through an elegant solution that draws on the coral architecture. 

Key to this is treating folders as something more than empty boxes to put things in. In a Liefwork coral the tip of each branch is treated as an organiser of that branch. This is achieved through a simple folder note for each branch. In the coral, clicking the label of each branch will display its folder note. (In the conventional file explorer these appear as notes named after their parent folders).

On initial set-up, AI agents read the contents of branches and summarise them at the tips. The summaries of higher branches distil the summaries of lower ones. 

New sessions can then orient quickly and cheaply anywhere in the coral.

This basic architecture is then paired with a simple set of growth rules to record work and update the summaries.

**Seed as coral** (Liefwork Pro) turns a folder into a memory coral by copying into it:

- a **Growth Charter**, one plain Markdown file of rules your agents read and follow;
- pointer files for the big CLI agents (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`), each sending its agent to the Charter, so agents from any provider can work in the same coral.

The branch will be given a small marker so you can tell at a glance which branches have been seeded.

Agents opened in a coral follow the Growth Charter. This instructs them to log as individual notes each user prompt and a summary of their work in response on the appropriate branch. These branches grow with the work. (At the outset of a session the agent will ask the user to confirm recording preference.)

At the end of a session the agent **rolls up** the memory, updating the branch's summary note as well as those above it, up to the root as appropriate. How "high" any individual memory is rolled up is a judgement call made by the AI along with the user. For example the note of a "Logo design" branch in a bigger project may summarise details of different draft versions, while the root note simply states the task's status.

Every branch then carries a short, current summary of what lies beneath it. Open a new agent anywhere in the coral and it will orient on a few summary notes and be ready to pick work back up, with all the relevant context. In our testing that costs about 11,000 tokens whether the coral holds a week of work or a year ([Benchmarks](#benchmarks--the-liefwork-memory-system)).

Meanwhile a complete record of the work sits in the coral below which can be consulted to resolve conflicts or revisit why a particular decision was taken. However this full context is only read if it is needed.

![Seeding a folder as a memory coral: the dialog takes a description and a founding prompt, the coral opens with a seed mark, and the explorer shows Growth Charter.md, CLAUDE.md, AGENTS.md and GEMINI.md](assets/readme/seed-as-coral.gif)

The Charter itself is open for use and modification, including for commercial purposes, under CC BY 4.0: [the Growth Charter and its pointer files](https://gist.github.com/Phoelectrix/3f0792da29ac3bc1450a1ffad712e4db). The plugin is not needed for it to work; agents will follow the charter the same way whether the coral is rendered visually or not.

This system can be used interchangeably by different agents so you are never locked in to one provider. It is also human readable and editable - open any folder note to read what agents are orienting on and adapt as necessary.

To stop, right-click the seeded folder and choose **De-seed**. The Charter and root summary move into an archive folder, the pointer files go to the trash, and all your other notes stay where they are. **Reactivate** brings it back.

## Core terms

- **Coral** — your vault's files and folders rendered as one living, growing structure. The coral *is* your folders and their contents, drawn differently.
- **Branch** — a folder. Sub-folders are child branches.
- **Lief** — a file or note, drawn as a leaf along its branch.
- **Meristem** — a branch's growing tip, which organises and summarises the branch. In conventional terms, this is a folder note.
- **Frond** — when a folder holds many files, they are organised along short sub-branches by date, inside a coloured envelope.

## Basic and Pro

Liefwork comes in two editions. Settings → Liefwork shows which one you have.

**Liefwork Basic is free.** It shows your vault as a coral, with every display, sorting and folding setting.

**Liefwork Pro is full access, for working with AI agents: a one-time purchase of €3.99** through Lemon Squeezy, activated by pasting the key into the plugin's settings. It adds:

- Liefwork's own terminals (Mac and Windows), with "Call my agent" to work with AI on any branch.
- A terminal window carries the same colour as the branch it was opened on (selected when the terminal is launched). This makes it easy to keep track of multiple agents.
- Memory corals: seeding, de-seeding and reactivating.

**If you installed Liefwork before 0.3.0, you have Pro already**, as a thank-you. Nothing to do: it is recorded on each device the first time 0.3.0 runs there.

**What Basic shows.** A new install opens once with a welcome that says it is Liefwork Basic and what Pro adds. Reaching for a Pro feature in Basic shows a short note with the price and an "Upgrade now" button.

Pro is also available for free for educators and students and anyone else who would like to use it but is unable to pay - e.g. due to the lack of a credit card. Just email pavlos@liefwork.com explaining in simple, human terms your situation. Once approved we will send you a key for free.

Liefwork Pro sales are necessary to support the project and ensure its future. We thank you for your support and will work hard to constantly improve the experience.

## Installation

**From Obsidian (recommended)** — Settings → Community plugins → Browse, search **Liefwork**, then Install and Enable.

**Requirements** — Obsidian 1.8.7 or later. Desktop only: the coral reads folder creation times through Node's `fs`, which has no mobile equivalent. Liefwork Pro's terminals run on Mac and on Windows 10 version 1809 or later.

**Manual Installation** — download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/phoelectrix/liefwork-obsidian/releases/latest) into `<your vault>/.obsidian/plugins/liefwork/`, then reload Obsidian and enable Liefwork under Community plugins.

## Getting started

- **Open a coral:** click the ribbon's sprout icon for the whole vault, or right-click a folder → "Open as Liefwork coral". Liefs sit on their branch with the newest near the tip, and the oldest near the base.
- **Move around:** drag to pan, wheel or pinch to zoom, double-click a node to fit its branch, "Show full view" to return to the whole coral. 
- **Label and lief sizes:** the on-coral "Aa" control sets how big branch and lief names are. Size adjusters are also in the plugin's settings.
- **Read & write:** click a lief to open it in Obsidian's editor. Liefwork also has a Preview mode for quickly scanning note contents: it is off by default, and the Preview button turns it on.
- **Right-click a node** in the coral for the full menu: new lief, new branch, promote a lief into a branch (or demote a one-note branch back into a lief), rename, delete, plus every command your file explorer's menu offers.
- **Big folders:** a folder with many notes shows them in "fronds", each inside a leaf-shaped outline. To keep every note on one long branch instead, switch off *Fold big folders*, the first setting under Settings → Liefwork → Coral. 
- *Sort branches by* in settings orders branches by date, size or name.
- **Display settings:** *Show meristem notes on branches* draws each branch's folder note as a lief pinned at the branch base (explorer parity; off by default). *Display: All files / Notes only* — All files, the default, also shows images, videos, PDFs and everything else the explorer lists, each opening in Obsidian's own viewer.
- **Pictures:** with All files on, images and videos are shown as thumbnails, and hovering one shows it large with its name. The *Show pictures* toggle switches this off.
- **Grow a memory coral (Pro):** "Seed as coral" scaffolds a folder into a Liefwork memory coral — `Growth Charter.md` (the open instruction set any AI agent reads to grow the coral), pointer files for the big CLI agents (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md` — each redirects its agent to the Charter), and the root meristem note. "De-seed" makes it dormant again: the scaffold moves into a dated archive sub-folder of its own, your notes stay where they are, and "Reactivate archived seed" brings the scaffold back. A folder offers exactly one of these at a time — Seed when it has no Charter, De-seed when it has one, Reactivate or Seed anew when it has an archived one.
- **Agents (Pro, Mac and Windows):** "Open terminal here" opens a colour-coded terminal at that branch, and "Call my agent" opens one with your agent already started: Claude Code, Codex, Gemini CLI or OpenCode, or any other by its start command. The branch takes the terminal's colour and the coral shows a pip for each agent at work — with several terminals the coral becomes a live dashboard of the work. Closing a terminal that is still running something asks you to confirm first.

![A lief selected on the coral and shown magnified, with its note open in the preview panel beside it](assets/readme/coral-with-preview.png)

## Using the Liefwork Memory System

Seeding a folder adds a **Growth Charter**: one plain Markdown file of rules that any agent able to read files can follow. Nothing runs in the background; the Charter and your notes are the whole system.

### How it works

- **One branch per topic.** Work on a subject goes on its branch, whenever you come back to it. The newest notes sit nearest the tip.
- **Two liefs per exchange.** Your request is saved word for word as a `prompt` lief, and the agent's answer as a short `response` lief.
- **Roll up and prune.** At the end of a session the agent updates the branch's meristem, then each one above it up to the root. A meristem says where things stand *now*, not everything that happened: old lines are dropped, shortened or moved down. This is what keeps the start of the next session short and cheap.

### Day to day

1. **Start:** open a terminal on the coral and ask the agent to get its bearings, e.g. *"Get your bearings, then let's work on x."* It reads the root and the branch's meristem.
2. **Say how to record:** as you go, or only when you ask. The agent asks at the start.
3. **Work.** When the subject changes, the agent moves to the right branch, or starts one.
4. **Roll up before you stop.** Tell the agent when a piece of work is done; that is when it records it and updates the meristems.

### What to seed

- **An empty folder:** write a founding prompt in the seed dialog. It becomes the first lief.
- **A folder with work in it:** your notes stay where they are. In the first session the agent asks what to read and proposes branches; you approve or adjust them.
- **Thinking inside, everything else beside.** Decisions, reasons and open questions go in the coral. Code stays in its repo.

### Good habits

- Name branches short, with the key word first: they are drawn as labels.
- Link notes by name, `[[Note]]`, never as "the note above".
- The agent's summaries are drafts. Edit any you disagree with.
- To keep a hand-ordered branch in order, put images and other files in a sub-folder: a branch follows `order` only when every item has one.

*Corals seeded before 0.3.0 may hold a Claude Code logging hook. 0.3.0 neither installs it nor touches existing corals; to remove it, De-seed the folder and then Reactivate it.*

## Benchmarks — the Liefwork Memory System

**Does an agent answer as well from a coral?** On **LongMemEval-S** — the benchmark built to measure how well a system recalls facts buried in a long history — a Liefwork coral answered **70% correctly against full-context's 40%**. Long histories bury facts in the middle, where a model reads past them; a coral keeps them summarised at the tip of the branch they belong to. These are early results (n=10, grown automatically on Sonnet 4.6, a deliberate floor), but they put accuracy in the band of strong production memory systems.

**What it costs to catch up.** Measured on Liefwork's own coral (4 July 2026, Anthropic's `count_tokens` API): Claude Code (Opus 4.8) read three roll-up notes to start a session — **11,114 tokens**, against **2,105,209 tokens** across 1,455 notes in the coral as a whole: **~190× less to read** to become current. The read-set stays roughly constant while the corpus grows, so that ratio widens as a coral ages.

A coral is **cheaper to read and more accurate to answer from** than the history it distils. Both figures depend on how well the roll-ups are kept — which is what the Growth Charter's rules exist for.

## What this plugin does to your vault

- **Desktop only.** It reads folder creation times via Node's `fs` (`statSync` birthtime) — mobile has no such API.
- **New notes carry frontmatter.** When notes are created through the Liefwork coral or Preview, it stamps `created` and `order` frontmatter in them. Displaying a folder as a coral does not modify existing notes.
- **Folder-note rename sync** (inside open corals only): renaming a meristem folder renames its folder note to match, and vice versa.
- **Thumbnails are made on your computer.** Pictures in the coral come from your system's own thumbnail maker (Quick Look on Mac, the thumbnail cache on Windows), or are decoded in Obsidian when it has none. Liefwork keeps them in memory while the coral is open and writes none to disk; your system may keep its own, as it does for Finder or Explorer.
- **No telemetry.** The plugin collects nothing. Its only network calls are the user-initiated licence activation described under [Network](#network--full-disclosure) below.
- **Terminals run commands on your computer.** A Liefwork terminal is a real shell (your login shell on Mac, PowerShell on Windows), started in the branch's folder with your own user's rights. Whatever you, or an agent you start in it, type there runs like it would in any terminal app, and can read and change files anywhere your user account can — not only in the vault. That is what lets an agent work on a code repository that lives beside the vault. Closing the tab ends the shell and whatever it started.
- **Terminal files outside the vault.** To run a terminal, the plugin needs node-pty, a small native library (MIT licence, its text included). It ships inside `main.js` — nothing is downloaded — and on first use the files for your computer alone are written to `~/Library/Application Support/Liefwork/terminals` (Mac) or `%APPDATA%\Liefwork\terminals` (Windows), each checked against its SHA-256 hash before it is loaded, and rewritten if it has changed. Nothing else is written outside the vault.
- **Removing the terminal files.** Uninstalling the plugin does not remove that folder; delete it by hand if you want it gone. It is rewritten on the next terminal start.
- **Seeding a coral writes only Markdown files**, into the folder you choose — nothing that runs, and nothing in hidden folders:
  - `Growth Charter.md` — the coral's canonical growth instructions.
  - `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` — three short pointer files redirecting Claude Code, AGENTS.md-standard agents (Codex, Copilot, Cursor and friends) and Gemini CLI to the Charter. They are deliberately **not rendered in the coral** — they are configuration breadcrumbs, not memory — but remain visible in Obsidian's file explorer as normal.
  - the root meristem note, plus — if you type a founding prompt — a `prompt — founding intent.md` note holding it (the coral's founding lief).

  Everything survives a de-seed: **"De-seed"** moves the Charter, the meristem and the founding lief into a dated sub-folder, renamed so they no longer govern anything, and leaves a log of what moved and how to restore it. The three agent pointer files go to your trash instead — they are generated breadcrumbs, and **"Reactivate archived seed"** writes them again along with restoring everything else (except the logging hook of a coral seeded before 0.3.0, which stays in the archive). A pointer file you have edited yourself is archived with the rest, never trashed. Your own notes — including any created after seeding — stay exactly where they are.

## Network — full disclosure

The plugin's only network surface is licence handling, and every call is user-initiated from the settings tab:

- **Activate** sends the pasted key once to Lemon Squeezy's public licence-activation endpoint (`api.lemonsqueezy.com`, via Obsidian's `requestUrl`). On success the entitlement is stored locally and trusted from then on — there is no startup or recurring validation, ever.
- **Remove key** sends one best-effort deactivation request to the same endpoint so the activation slot is freed; the local key is cleared whether or not the store answers.

Nothing else ever leaves your vault: no telemetry, no analytics, no update checks, no requests of any other kind. "Get a licence key" and "Upgrade now" simply open the store page in your browser.


## License

Source-available — see [LICENSE](LICENSE). Free to read, run, audit, and modify for individual, non-profit, and educational use; competing redistribution is not permitted, and bespoke client work must credit Liefwork and pass the license along (LICENSE §2.4). Every released version automatically converts to Apache-2.0 four years after its release date as recorded in the [CHANGELOG](CHANGELOG.md).

**Why this licence.** Liefwork is made by one person. The licence keeps the code open to read, audit and change, while stopping a larger company from repackaging it as a competing product, and four years after each release that version becomes Apache-2.0 regardless. GitHub and Obsidian show it as an unrecognised licence only because it is not one of the standard open-source licences.

## Repository layout
This repository contains the plugin and exactly the systems it depends on —
the release tree of a larger private monorepo:
- `obsidian-plugin/` — the plugin itself (source, tests, build config).
- `vendor/liefwork-desktop/` — the Liefwork engine and canvas renderer the
  plugin runs on, shared with the Liefwork desktop app and copied in at a
  pinned commit (`PIN`). Changes to it are made upstream, never here.
- `test/`, `obsidian-plugin/test/` — the suites (`bun run test:all`).
- `scripts/verify-plugin-release.ts` — the release gate.

`main.js` in each release is built from this tree with esbuild —
`cd obsidian-plugin && npm run build` reproduces it.
