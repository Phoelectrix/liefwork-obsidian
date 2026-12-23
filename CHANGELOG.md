# Changelog

Release dates recorded here are the authoritative "release date of a
version" for the purposes of §12 (future open-source conversion) of the
[LICENSE](LICENSE).

## 0.3.1 — 23 December 2026

**The build check passes.** The plugin now builds from a clean checkout
after a single install at the repository root, as Obsidian's review
requires: the terminal library it embeds is now listed at the root too,
and its install script is not needed and does not run. The plugin itself
is unchanged.

## 0.3.0 — 23 December 2026

Liefwork now comes in two editions, Basic and Pro, and Pro brings
Liefwork's own terminals: agents start at a branch without any other
plugin. The coral itself now runs on the Liefwork app's engine.

**Basic and Pro.** Liefwork Basic is free: the coral, sorting and all
display settings. Liefwork Pro is a one-time purchase of €3.99: the
built-in terminals with "Call my agent", seeding, de-seeding and
reactivating memory corals, the full colour picker and the spectral pulse. Reaching for a Pro feature in Basic
shows a short note with the price and an "Upgrade now" button; a new
install opens with a welcome that says which edition it is. Settings →
Liefwork says which edition an install has. **Every install that had
Liefwork before this version gets Pro as a gift**, kept on the device and
never granted twice. New installs start on Basic.

**No more support prompts.** The support dialogs and the Ice Cream Man are
retired; the Pro note above is the only ask, and only when you reach for a
Pro feature.

**Liefwork's own terminals (Pro, Mac and Windows).** "Open terminal here"
opens a real shell in the branch's folder, inside Obsidian, and the new
"Call my agent" opens one with an agent already started: Claude Code,
Codex, Gemini CLI or OpenCode, or any other by its start command.
Each terminal takes its branch's colour on its tab, its top edge and its
cursor, and the coral shows its pip; several can run at once. Closing a
terminal that is still running something asks first, and closing it ends
everything it started. Copy and paste work as in any terminal. A terminal
restored after a restart keeps its branch and colour. The terminal library
ships inside the plugin and is written once to a folder outside the vault
(see the README). These are the only terminals: Liefwork no longer opens
the community Terminal plugin, so on Linux and Windows before 10 version
1809 the coral offers no terminal commands.

**Preview starts off.** A coral opens with its preview panel off in every
place, its own window included; a click opens the note in Obsidian's editor.
The Preview button turns the panel on.

**Meltemi on white, one set of file colours.** Meltemi now sits on
Obsidian's own white, with no haze or darkened edge. All three looks colour
files as Twilight does (pictures magenta, data green, code olive, and so
on); Meltemi's notes and documents are teal.

**The app's engine and look.** The coral is drawn by the same engine and
renderer as the Liefwork app. **Twilight**, the app's look, is the new
default; Meridian and Meltemi stay as options. Branches are drawn as
tapering wood.

**Pictures in the coral.** Images and videos are drawn as their own pictures, in their own proportions, sharper
as you zoom in. Hover one to see it large with its name. JPG, PNG, GIF,
WebP, HEIC, TIFF, SVG, PSD and video all work where your system can make a
thumbnail of them. "Show pictures" switches it off.

**All files, by default.** The coral now shows every file in your vault,
not only notes. To go back, set Settings → Liefwork → Display to **Notes
only**. If you had already chosen one, your choice stands.

**Bigger corals.** A coral can show up to 40,000 items (was 8,000), and
rebuilds while you type wait for a pause, so typing stays smooth.

**Order.** New setting **Sort branches by**: date (as before), size, or
name. Liefs now sit at the tip of every branch, after its sub-branches, so
they are not lost on big branches.

**Fronds, on by default.** A folder with many notes now shows them on
small side branches, called fronds, each named for its dates, so a folder
of hundreds of notes reads at a glance. Each folder's notes, and each
frond, sit inside a leaf-shaped outline, as in the Liefwork app. **To get
the old look back,** switch off Settings → Liefwork → Coral → **Fold big
folders**, the first setting there: every note goes back on one long
branch.

**Seeding writes only Markdown.** The Claude Code logging hook is
retired: seeding no longer writes `.claude/settings.json`, the hook
script, its state file or a manifest, and the dialog no longer offers
it. A seeded coral now holds only notes and folders, and the Growth
Charter no longer mentions the hook. Corals you seeded earlier are left
as they are. To take an old coral's hook out, De-seed it, then
Reactivate it: everything comes back except the hook, whose files stay
in the archive. Its entry comes out of `.claude/settings.json`, and
anything else in that file stays.

**The Growth Charter, brought up to date.** *Seed as Coral* now writes the
Liefwork AI Memory System (LMS) v1.1: things waiting on you go at the top
of a branch's summary, decisions say who made them, passwords and keys stay
out, every note carries its time, and links are kept working when a note is
renamed. Corals you already have are not changed.

**Smaller things.**
- The text size controls (Settings, and "Aa" on the coral) are remade for
  the new engine: Branch names, Lief names, Depth falloff and Branch
  emphasis. Sizes saved in 0.2.0 meant something else and are not carried
  over.
- In the Default style every branch now leaves at 68.75 degrees (was 60).
- A selected branch name keeps its size; only one too small to read is
  magnified.
- Meridian has its original colours: amber branch names, white notes, teal
  files and a peach-rose selection.
- In Meltemi a selected item has a dark cover and no glow.
- A magnified branch name has a soft backing, so names behind it no longer
  show through.
- The seeded-folder badge is back.
- The side copies beside a magnified name are off by default; "Add label
  razzle dazzle" brings them back.
- Notes and terminals opened from a coral in its own window open beside
  it in that window.
- A selected agent terminal's tab keeps its colour.
- Cmd-click (Ctrl-click) adds to the item you clicked last, with the
  preview off too, and every item in a set looks the same. A click on
  empty space starts a new set.
- A double-click made of small drags no longer throws the view out to the
  whole coral.
- Settings changes made in quick succession can no longer overwrite each
  other.

## 0.2.0 — 22 September 2026

Liefwork steps into the light: a Cycladic light mode, a second branching
style, and the settings tab Obsidian's directory scan asked for.

**Light mode.** A new Theme setting switches the coral between the dark
Meridian look and **Meltemi** — whitewash in strong sun, cool shade marks,
a dark terracotta for non-note files and one sunlit stone colour for the
path back to the root. The command "Toggle light/dark coral" flips it in
place, same camera, for an instant comparison. Light mode is free.

**Small text holds its weight on white.** Dark text on a bright field
loses to anti-aliasing what light text on dark gains from glow, so every
label in light mode is drawn with full opacity and a hairline stroke of
its own colour. Big titles barely notice; labels at 8–12 px stay legible.

**Branch titles lift clear of their branches.** A meristem's title now
sits a little further along its ray, in proportion to how much of the
coral hangs beneath it, so titles of heavy branches stop colliding when
you zoom out. The dark look gains a small lift too, slightly larger
dot-glyphs and a marginally steeper attention curve, so on a wide view the
biggest titles stand alone a little more; its geometry is otherwise
unchanged.

**A second branching style.** The new Style setting offers **Organic**
beside the default fan: the first branch departs wider and each branch
after it leans in a little more than the last, with a floor so no branch
ever folds onto its parent. Dense corals read more like a plant than a
comb. Existing corals keep the default until you choose otherwise.

**Settings are searchable.** The settings tab is now declared through
Obsidian's setting definitions (1.13+), so every Liefwork setting shows up
in the settings search. Older Obsidian versions see the same tab as
before.

**Renaming a coral's own root folder keeps its folder note in sync**, the
one case the rename guard had missed.

## 0.1.6 — 5 August 2026

Fixes to the logging keeper and the coral pane, and two camera controls
tuned at the vault.

**The logging keeper survives a moving working directory.** It was
registered by a path relative to the session's working directory — and a
session's working directory moves as the work moves, so once an agent
worked deeper in the coral the hook failed on every prompt. It is now
anchored to the folder the session started in, and the script locates its
own coral rather than trusting where it was run from.

**A coral you drag between panes keeps the mode it was showing.** Moving a
coral from the sidebar into the main area no longer switches the preview
panel on, and its Preview button no longer reads the opposite of what is
happening. Where a coral *opens* still follows the placement default;
moving one never changes it.

**You can pull back further from a coral** — the zoom-out limit was fixed
at a 25% margin around the full view and is now twice that, so a wide
coral's long branch labels can be read without leaving the frame.

**Trackpad pinch zooms as directly as a two-finger scroll.** A pinch was
being treated as an ordinary scroll despite reporting much smaller
movements, which made it feel unresponsive.

**Clearer about who keeps the memory system's discipline.** The Growth
Charter and the README now say plainly that the recording and pruning are
the agent's job and yours — the logging hook is a reminder, not the
mechanism — and where that reminder is active.

## 0.1.5 — 28 July 2026

The seeding lifecycle is simpler, and the coral's right-click menu is
quieter.

**Seeding now offers one move per folder, decided by its Growth Charter.**
No Charter, so it can be seeded. Its own Charter, so it can be de-seeded.
An archived Charter and none live, so it can be reactivated or seeded
anew. **Re-seed is retired** — it was de-seed then seed, which you can
still do in two deliberate steps.

**"Undo seeding" is now "De-seed".** Undo promised a return to the exact
previous state; what it does is move the scaffold into a dormant one that
**"Reactivate archived seed"** restores.

**Seeding a folder inside a coral now gives it a real Growth Charter**,
after a dialog explaining that it will govern that folder and everything
beneath it while the parent's stays active — agents read both and follow
the nearer one. Previously such a folder got only a meristem note, which
read as a command that had done nothing.

**Fixes and refinements**

- A folder with a hand-written `CLAUDE.md` is no longer mistaken for a
  seeded coral. It was being badged as one and offered the de-seed
  command, which would have archived your own file and stopped it
  governing.
- The "Archive existing content too" option is gone. It moved your notes
  somewhere nothing could bring them back from.
- De-seed sends the three agent pointer files to your trash rather than
  the archive, and Reactivate writes them again; a pointer you have
  edited yourself is archived instead. Reactivate also restores the
  logging hook it had been leaving behind, and clears the spent archive
  folder once only its own log remains.
- A coral takes its name from its folder — a different name produced a
  stray note that no longer matched the folder it summarised.
- The coral's right-click menu no longer repeats the Terminal plugin's
  commands, and Liefwork's own "Open agent terminal here" closes the
  menu. Without the Terminal plugin it now explains itself and changes
  nothing at all; "Stop agent terminal", which stopped nothing, is gone.
- README rewritten: installation, a guide to using the memory system,
  screenshots, and the benchmark figures.

(Converts to Apache-2.0 on 28 July 2030 per LICENSE §12.)

## 0.1.4 — 24 July 2026

Build-verification follow-ups — no feature changes. The root `build`
script now leaves `main.js` at the repository root where verification
looks for it; the `builtin-modules` package is replaced by Node's own
`builtinModules` (byte-identical output). (Converts to Apache-2.0 on
24 July 2030 per LICENSE §12.)

## 0.1.3 — 24 July 2026

`fundingUrl` now points at the Lemon Squeezy storefront
(liefwork.lemonsqueezy.com — a stable, directly reachable page one click
from supporting the project). No other changes. (Converts to Apache-2.0
on 24 July 2030 per LICENSE §12.)

## 0.1.2 — 24 July 2026

Directory health follow-ups — no feature changes. `fundingUrl` points at
the stable product page (the checkout's per-session redirect read as
unreachable to automated checks); a root `build` script (+ esbuild at the
root) enables the directory's build verification against this tree.
(Converts to Apache-2.0 on 24 July 2030 per LICENSE §12.)

## 0.1.1 — 24 July 2026

Directory-review hardening — no feature changes. Visibility toggles moved
from inline styles to stylesheet classes; timers and rAF bound to their own
window (pop-out correctness); lockfiles ship with the release tree so builds
verify; typed-lint clean. Adds this repository's CONTRIBUTING.md. (Converts
to Apache-2.0 on 24 July 2030 per LICENSE §12.)

## 0.1.0 — 23 July 2026

Initial public release: Liefwork for Obsidian — live coral pane, Liefwork
Source-Available License v1.0. (Converts to Apache-2.0 on 23 July 2030 per
LICENSE §12.)
