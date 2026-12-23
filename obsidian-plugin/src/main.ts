/// <reference types="node" />
import { FileSystemAdapter, Plugin, Notice, TFolder, TFile, type TAbstractFile, type WorkspaceLeaf } from "obsidian";
import { resolveFronds } from "./fronds.ts";
import { PlantView, LIEFWORK_VIEW_TYPE } from "./plant-view.ts";
import { ancestorFolders } from "./lief-writer.ts";
import { confirm, pickFolderLevel } from "./name-prompt-modal.ts";
import { LIEFWORK_TERMINAL_VIEW } from "./pty/terminal-view.ts";
import { nodeRequire, stopAllPtys } from "./pty/pty-host.ts";
import {
  SeedCoralModal,
  readCoralFacts,
  applyLifecyclePlan,
  applyArchivePlan,
  deseedArchives,
  todayISO,
} from "./seed-coral-modal.ts";
import {
  classifyFolder,
  coralMenuActions,
  isPristinePointer,
  planDeseed,
  planReactivate,
  LEGACY_HOOK_FILES,
  archiveHoldsOldHook,
} from "./coral-lifecycle.ts";
import { GROWTH_CHARTER_BASENAME, AGENT_POINTER_BASENAMES } from "./seed-templates.ts";
import { settingsAfterDeseed } from "./settings-merge.ts";
import { folderNoteSyncRename, folderRenameFromNote } from "./folder-note-sync.ts";
import { BindingStore } from "./binding-store.ts";
import { applyTabDeco, clearTabDeco } from "./terminal-tab-deco.ts";
import { branchPillLabel } from "./terminal-integration.ts";
import { folderContains, pathsForVaultChange, renameInOpenCoral, resolveAllFiles } from "./view-behavior.ts";
import { explainPro, WelcomeModal } from "./pro-offer-modal.ts";
import { GIFT_DECLINE_KEY, GIFT_RULE, ProStore, applyGift, folderPredatesUpdate, layoutShowsPriorUse, type GiftState, type ProState } from "./pro.ts";
import { spectralShiftActive } from "./agent-colors.ts";
import { LiefworkSettingTab } from "./settings-tab.ts";
import { hasPictureType } from "./pictures.ts";
import { DEFAULT_TEXT_SIZING, mergeTextSizing, type TextSizingSettings } from "./text-sizing.ts";
import { legacyThemeOf, resolvePalette, togglePalette, type CoralPalette } from "./theme.ts";
import { resolveStyle, type CoralStyle } from "./style.ts";
import { resolveBranchSort, type BranchSort } from "./branch-sort.ts";
import { registerTerminals } from "./pty/terminals.ts";
import { noteKeyPress } from "./rebuild-pacing.ts";

/** Shape of the plugin's persisted data (loadData/saveData). */
interface LiefworkPluginData {
  pro?: ProState | null;
  /** Pro as a gift (see pro.ts, GIFT_RULE). Written once, at the first load of
   *  a version that grants it; never removed by removing a key. */
  giftedPro?: GiftState;
  /** The version that declined the gift (GIFT_RULE "existing-only", fresh
   *  install): the decision is recorded so it is never revisited. */
  giftDeclinedIn?: string;
  /** Pro perk toggles (cosmetic; see agent-colors.ts). The raw user choice is
   *  persisted — the entitlement gate is applied at read time, so removing a
   *  key silences a perk without forgetting the preference. */
  perks?: { spectralPulse?: boolean };
  /** Coral text-sizing knobs (free accessibility feature; see text-sizing.ts). */
  display?: Partial<TextSizingSettings>;
  /** Coral ingest settings (§3/§4, folders-are-branches). Structural — changing
   *  either rebuilds every open coral. */
  showMeristemNotes?: boolean;
  allFiles?: boolean;
  /** Magnify the selected item (keyboard-cursor legibility, Task 5). Free —
   *  NOT nested under `perks` (that bag is Pro-gated cosmetic toggles only) —
   *  and default ON. */
  selectionMagnify?: boolean;
  /** "Add label razzle dazzle": echoes beside a magnified name. Default off. */
  labelEchoes?: boolean;
  /** Image and video liefs as their pictures. Absent = on. */
  showPictures?: boolean;
  /** Coral colour palette (see theme.ts). Absent = resolved from `theme`
   *  (0.2.0's key): light keeps Meltemi, anything else is Twilight. Free. */
  palette?: CoralPalette;
  /** 0.2.0's colour theme, still written ("light" for Meltemi, else "dark")
   *  so a step back to 0.2.0 keeps light mode. Read only to migrate. */
  theme?: "dark" | "light";
  /** Coral branching style (see style.ts). Absent = default, the shipped
   *  uniform fan; "organic" = wider first angle with capped decay. Structural. */
  style?: CoralStyle;
  /** How each branch's children are ordered (branch-sort.ts). Absent = date. */
  branchSort?: BranchSort;
  /** Fold big folders into fronds (item 3). Absent = on (founder, 17 December
   *  2026); only a user's own "off" is saved as false. */
  fronds?: boolean;
}

export default class LiefworkPlugin extends Plugin {
  readonly bindingStore = new BindingStore();
  /** Pro entitlement (see pro.ts). Validated once at activation time in the
   *  settings tab; from then on the persisted local state is trusted — the
   *  store never phones home on startup or on a schedule. */
  readonly proStore = new ProStore(async (state) => {
    await this.updateData((data) => {
      data.pro = state;
    });
  });

  /** Whether Liefwork Pro is active — for the rest of the plugin to gate on
   *  (subscribe to proStore for the change signal). */
  isPro(): boolean {
    return this.proStore.isPro();
  }

  /** The user's raw spectral-pulse choice (what the settings toggle shows). */
  private spectralPulseSetting = false;

  getSpectralPulseSetting(): boolean {
    return this.spectralPulseSetting;
  }

  /** Effective spectral pulse — the perk runs only with an active entitlement. */
  spectralPulseEnabled(): boolean {
    return spectralShiftActive(this.isPro(), this.spectralPulseSetting);
  }

  /** Persist the spectral-pulse choice and push it to every open coral. */
  async setSpectralPulse(on: boolean): Promise<void> {
    this.spectralPulseSetting = on;
    await this.updateData((data) => {
      data.perks = { ...data.perks, spectralPulse: on };
    });
    this.applyPerksToOpenViews();
  }

  private applyPerksToOpenViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      if (leaf.view instanceof PlantView) leaf.view.applyPerks();
    }
  }

  /** Whether selecting a lief/branch also LIGHTS it on the coral — the
   *  engine's cursor emphasis (magnification, plus exemption from the lief
   *  crowding cap and the peak ceiling) applied to selection, which is what
   *  makes the keyboard cursor findable at a glance. Free (NOT Pro-gated,
   *  unlike spectral pulse) and default ON. */
  private selectionMagnifySetting = true;

  /** "Add label razzle dazzle" (item 1, founder 16 December 2026): the side
   *  copies beside a magnified name. Off by default; styling, so a change
   *  remounts open corals (as the palette does). */
  private labelEchoesSetting = false;

  getLabelEchoes(): boolean {
    return this.labelEchoesSetting;
  }

  async setLabelEchoes(on: boolean): Promise<void> {
    this.labelEchoesSetting = on;
    await this.updateData((data) => {
      data.labelEchoes = on;
    });
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      if (leaf.view instanceof PlantView) leaf.view.remount();
    }
  }

  /** Image and video liefs are drawn as their pictures (pictures.ts). On by
   *  default; only the "All files" display has such liefs. */
  private showPicturesSetting = true;

  getShowPictures(): boolean {
    return this.showPicturesSetting;
  }

  async setShowPictures(on: boolean): Promise<void> {
    this.showPicturesSetting = on;
    await this.updateData((data) => {
      data.showPictures = on;
    });
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      if (leaf.view instanceof PlantView) leaf.view.remount();
    }
  }

  getSelectionMagnify(): boolean {
    return this.selectionMagnifySetting;
  }

  /** Persist the selection-magnify choice and push it to every open coral.
   *  Reuses applyPerksToOpenViews (→ PlantView.applyPerks), the same
   *  live-refresh path spectral pulse uses — it now pushes both settings. */
  async setSelectionMagnify(on: boolean): Promise<void> {
    this.selectionMagnifySetting = on;
    await this.updateData((data) => {
      data.selectionMagnify = on;
    });
    this.applyPerksToOpenViews();
  }

  /** The user's coral text-sizing knobs (free accessibility — not Pro-gated).
   *  Read at mount time via the view's DisplaySettingsAccess; changes are
   *  pushed live via applyTextSizing. */
  private textSizing: TextSizingSettings = { ...DEFAULT_TEXT_SIZING };

  getTextSizing(): TextSizingSettings {
    return this.textSizing;
  }

  /** Persist a text-sizing change and push it to every open coral instantly.
   *  The knobs are the renderer's own adaptive targets (mount.setSizingKnobs
   *  mutates the live styling config and redraws in place, no plant rebuild),
   *  so slider drags track live with no debounce. applyTextSizing falls back
   *  to a full refresh only for a view that has no mount yet. */
  async setTextSizing(patch: Partial<TextSizingSettings>): Promise<void> {
    this.textSizing = mergeTextSizing({ ...this.textSizing, ...patch });
    await this.updateData((data) => {
      // Over what is saved: 0.2.0's own sizes stay for a step back to it.
      data.display = { ...(data.display ?? {}), ...this.textSizing };
    });
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      if (leaf.view instanceof PlantView) leaf.view.applyTextSizing(this.textSizing);
    }
  }

  /** Show each branch's folder-note as a base-pinned lief (§3). Structural. */
  private showMeristemNotes = false;
  /** Display non-md files as liefs (§4). Structural. */
  private allFilesMode = true;

  /** Coral colour palette (theme.ts). A change remounts every open coral in
   *  the other palette, keeping the camera, so it lands in the same view. */
  private palette: CoralPalette = "twilight";

  getPalette(): CoralPalette { return this.palette; }

  async setPalette(p: CoralPalette): Promise<void> {
    this.palette = p;
    await this.updateData((data) => {
      data.palette = p;
      data.theme = legacyThemeOf(p);
    });
    // A look change, not a structural one: remount (settingRefreshMode).
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      if (leaf.view instanceof PlantView) leaf.view.remount();
    }
  }

  /** Coral branching style (style.ts). Structural: a change re-runs the
   *  layout engine for every open coral (refresh keeps the camera). */
  private style: CoralStyle = "default";

  getStyle(): CoralStyle { return this.style; }

  async setStyle(s: CoralStyle): Promise<void> {
    this.style = s;
    await this.updateData((data) => {
      data.style = s;
    });
    this.refreshOpenViews();
  }

  /** How each branch's children are ordered (branch-sort.ts). Structural, as style. */
  private branchSort: BranchSort = "date";

  getBranchSort(): BranchSort { return this.branchSort; }

  async setBranchSort(s: BranchSort): Promise<void> {
    this.branchSort = s;
    await this.updateData((data) => {
      data.branchSort = s;
    });
    this.refreshOpenViews();
  }

  /** Fold big folders into fronds (item 3). Structural, as style. */
  private frondsSetting = true;

  getFronds(): boolean { return this.frondsSetting; }

  async setFronds(on: boolean): Promise<void> {
    this.frondsSetting = on;
    await this.updateData((data) => {
      data.fronds = on;
    });
    this.refreshOpenViews();
  }

  getShowMeristemNotes(): boolean { return this.showMeristemNotes; }
  getAllFiles(): boolean { return this.allFilesMode; }

  async setShowMeristemNotes(on: boolean): Promise<void> {
    this.showMeristemNotes = on;
    await this.updateData((data) => {
      data.showMeristemNotes = on;
    });
    this.refreshOpenViews();
  }

  async setAllFiles(on: boolean): Promise<void> {
    this.allFilesMode = on;
    await this.updateData((data) => {
      data.allFiles = on;
    });
    this.refreshOpenViews();
  }

  /** Rebuild every open coral — for structural settings that change the tree
   *  shape (unlike the text-sizing knobs, which redraw in place). */
  private refreshOpenViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      if (leaf.view instanceof PlantView) leaf.view.refresh();
    }
  }

  async onload() {
    // The gift reads the RAW saved data: null means a fresh install, which
    // matters once GIFT_RULE is "existing-only".
    const raw: unknown = await this.loadData();
    // No saved settings: look for a coral in the saved layout (pro.ts).
    let priorUse = false;
    if (raw === null || raw === undefined) {
      try {
        const ws = await this.app.vault.adapter.read(`${this.app.vault.configDir}/workspace.json`);
        priorUse = layoutShowsPriorUse(ws, LIEFWORK_VIEW_TYPE);
      } catch {
        /* no saved layout */
      }
      // An update keeps the plugin's folder and rewrites its files (pro.ts).
      const adapter = this.app.vault.adapter;
      if (!priorUse && adapter instanceof FileSystemAdapter && this.manifest.dir) {
        try {
          const fs = nodeRequire()("fs") as typeof import("fs");
          const dir = adapter.getFullPath(this.manifest.dir);
          priorUse = folderPredatesUpdate(fs.statSync(dir).birthtimeMs, fs.statSync(`${dir}/main.js`).mtimeMs);
        } catch {
          /* no answer: the other signs stand */
        }
      }
    }
    const localDecline = this.app.loadLocalStorage(GIFT_DECLINE_KEY) !== null;
    const gift = applyGift(raw, GIFT_RULE, this.manifest.version, undefined, priorUse, localDecline);
    // A decline stays on this device (pro.ts applyGift): never in data.json.
    if (gift.declined) {
      this.app.saveLocalStorage(GIFT_DECLINE_KEY, this.manifest.version);
      // A decline is made once per device, on a new install with no earlier
      // Liefwork: exactly when the welcome to Liefwork Basic belongs.
      this.app.workspace.onLayoutReady(() => new WelcomeModal(this.app).open());
    }
    const data = gift.data as LiefworkPluginData;
    if (gift.changed) {
      // A failed write must not stop the plugin loading: the gift still holds
      // for this session and the decision is simply made again next launch.
      try {
        await this.saveData(data);
      } catch {
        /* read-only vault, sync lock, full disk — carry on */
      }
    }
    this.proStore.load(data.pro ?? null, data.giftedPro ?? null);
    this.spectralPulseSetting = data.perks?.spectralPulse === true;
    this.textSizing = mergeTextSizing(data.display);
    this.showMeristemNotes = data.showMeristemNotes === true;
    this.allFilesMode = resolveAllFiles(data.allFiles);
    this.selectionMagnifySetting = data.selectionMagnify !== false; // default ON
    this.labelEchoesSetting = data.labelEchoes === true; // default OFF
    this.showPicturesSetting = data.showPictures !== false; // default ON
    this.palette = resolvePalette(data);
    this.style = resolveStyle(data.style);
    this.branchSort = resolveBranchSort(data.branchSort);
    this.frondsSetting = resolveFronds(data.fronds);
    this.addSettingTab(new LiefworkSettingTab(this.app, this));

    // Activating/removing a key changes the EFFECTIVE perk state without the
    // setting toggle moving — re-push it to open corals on entitlement flips.
    this.register(this.proStore.subscribe(() => this.applyPerksToOpenViews()));

    this.registerView(
      LIEFWORK_VIEW_TYPE,
      (leaf) =>
        new PlantView(
          leaf,
          this.bindingStore,
          {
            isPro: () => this.isPro(),
            spectralShift: () => this.spectralPulseEnabled(),
            spectralPulseSetting: () => this.getSpectralPulseSetting(),
            setSpectralPulse: (on) => this.setSpectralPulse(on),
          },
          {
            textSizing: () => this.getTextSizing(),
            setTextSizing: (patch) => this.setTextSizing(patch),
            showMeristemNotes: () => this.getShowMeristemNotes(),
            allFiles: () => this.getAllFiles(),
            selectionMagnify: () => this.getSelectionMagnify(),
            palette: () => this.getPalette(),
            labelEchoes: () => this.getLabelEchoes(),
            showPictures: () => this.getShowPictures(),
            style: () => this.getStyle(),
            branchSort: () => this.getBranchSort(),
            fronds: () => this.getFronds(),
          },
        ),
    );

    // Liefwork's own terminals (Mac, Windows): a Pro feature. A terminal tied
    // to a branch binds itself when it starts, after a restart too, so its
    // branch keeps its tint and pips.
    // Obsidian reloading (Ctrl+R) or quitting: no terminal may outlive it.
    this.registerDomEvent(window, "beforeunload", () => stopAllPtys());
    registerTerminals(this, {
      allowed: () => this.isPro(),
      started: (leaf, branchPath, color) => {
        if (this.bindingStore.all().some((b) => b.leaf === leaf)) return;
        this.bindingStore.create({ branchPath, color, leaf, launchedVia: "builtin" });
      },
      confirmClose: (label) =>
        confirm(
          this.app,
          "Close this terminal?",
          `Something is still running in "${label}". Closing the tab stops it.`,
          "Close",
        ),
      unloading: () => this.unloadingTerminals,
    });

    this.addRibbonIcon("sprout", "Open Liefwork coral (vault root)", () => {
      void this.openPlant("/");
    });

    this.addCommand({
      id: "open-coral",
      name: "Open coral for vault root",
      callback: () => { void this.openPlant("/"); },
    });

    // The light/dark A/B: one keystroke, same camera, instant comparison.
    this.addCommand({
      id: "toggle-theme",
      name: "Toggle light/dark coral",
      callback: () => { void this.setPalette(togglePalette(this.palette)); },
    });

    this.addCommand({
      id: "open-coral-window",
      name: "Open coral for vault root in new window",
      callback: () => { void this.openPlant("/", "window"); },
    });

    // The viewer's tuning panel, hosted in the coral pane (dev-panel.ts). Kept
    // past the 21 July tuning session: it is how the shipped defaults get
    // re-tuned against a real vault, and "copy JSON" emits a fragment that
    // pastes straight into liefwork-defaults.ts.
    this.addCommand({
      id: "toggle-dev-panel",
      name: "Dev: toggle coral tuning panel",
      callback: () => {
        const views = this.app.workspace
          .getLeavesOfType(LIEFWORK_VIEW_TYPE)
          .map((leaf) => leaf.view)
          .filter((v): v is PlantView => v instanceof PlantView);
        if (views.length === 0) {
          new Notice("Liefwork: open a coral first");
          return;
        }
        // Toggle on the active coral if one is focused, else the first open one
        // — so the panel lands where you're looking in a multi-coral workspace.
        const active = this.app.workspace.getActiveViewOfType(PlantView);
        const target = active ?? views[0];
        const shown = target.toggleDevPanel();
        if (!shown) new Notice("Liefwork: tuning panel closed");
      },
    });

    // Apply/clear terminal-tab decoration to match live bindings.
    const reconcileTabs = () => {
      for (const b of this.bindingStore.all()) {
        if (b.leaf && (b.launchedVia === "integrated" || b.launchedVia === "builtin")) {
          applyTabDeco(b.leaf as WorkspaceLeaf, b.color, branchPillLabel(b.branchPath));
        }
      }
    };
    this.register(this.bindingStore.subscribe(reconcileTabs));

    // End bindings whose terminal leaf has closed.
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        // Only Liefwork's own terminals count as live: a binding left from an
        // older version's Terminal-plugin tab ends here, clearing its tint.
        const live = new Set(this.app.workspace.getLeavesOfType(LIEFWORK_TERMINAL_VIEW));
        for (const b of this.bindingStore.all()) {
          const leafBound = b.launchedVia === "integrated" || b.launchedVia === "builtin";
          if (leafBound && b.leaf && !live.has(b.leaf as WorkspaceLeaf)) {
            clearTabDeco(b.leaf as WorkspaceLeaf);
            this.bindingStore.endByLeaf(b.leaf);
          }
        }
      }),
    );

    // Right-click a folder → "Open as Liefwork coral" + status-aware seed
    // lifecycle items. One move per state: no Charter → Seed · own Charter →
    // De-seed · archived Charter → Reactivate or Seed anew. (Re-seed retired 28
    // July: it is de-seed then seed, and the user can still do exactly that.)
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) =>
          item
            .setTitle("Open as Liefwork coral")
            .setIcon("sprout")
            .onClick(() => { void this.openPlant(file.path); }),
        );
        menu.addItem((item) =>
          item
            .setTitle("Open as Liefwork coral in new window")
            .setIcon("sprout")
            .onClick(() => { void this.openPlant(file.path, "window"); }),
        );

        const status = classifyFolder(readCoralFacts(this.app, file));
        for (const action of coralMenuActions(status)) {
          if (action === "seed") {
            menu.addItem((item) =>
              item
                .setTitle("Seed as coral")
                .setIcon("sprout")
                .onClick(() => {
                  // Seeding, De-seed and Reactivate are all Pro (founder,
                  // 22 December 2026): anything to do with the Charter is Pro.
                  if (!this.isPro()) return explainPro(this.app, "seed");
                  new SeedCoralModal(this.app, file, (p) => void this.openPlant(p)).open();
                }),
            );
          } else if (action === "deseed") {
            menu.addItem((item) =>
              item
                .setTitle("De-seed")
                .setIcon("sprout")
                .onClick(() => {
                  if (!this.isPro()) return explainPro(this.app, "seed");
                  void this.runLifecycle(file, "deseed");
                }),
            );
          } else if (action === "reactivate") {
            menu.addItem((item) =>
              item
                .setTitle("Reactivate archived seed")
                .setIcon("sprout")
                .onClick(() => {
                  if (!this.isPro()) return explainPro(this.app, "seed");
                  void this.runLifecycle(file, "reactivate");
                }),
            );
          }
        }
      }),
    );

    // Live update: any vault change debounces a rebuild of open plant views.
    // A folder or md file records its new path; a rename also records its old
    // path (including a `.md` old path when the note was renamed to a non-md
    // extension, whose stale node must still be pruned) — see pathsForVaultChange.
    const onVaultChange = (f: TAbstractFile, oldPath?: string) => {
      // A change "appears" in the coral when it's a folder, a markdown file, or
      // — in all-files mode — any file. The pure fn also prunes a non-md old
      // path when all-files is on (a renamed/deleted image had a live node).
      const allFiles = this.allFilesMode;
      const newAppears = !(f instanceof TFile) || f.extension === "md" || allFiles;
      const paths = pathsForVaultChange(newAppears, f.path, oldPath, allFiles);
      if (paths.length === 0) return;
      // Fan out to each view NOW; each view debounces on ITS OWN window's
      // clock. The old design debounced here on the MAIN window's setTimeout —
      // and a hidden Electron window's timers are FROZEN (measured: a 300ms
      // timeout never fires), so working in a pop-out that covered the main
      // window meant the rebuild never even started until the main window was
      // next raised. The paint must be scheduled where the paint will happen.
      for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
        const view = leaf.view;
        if (view instanceof PlantView) view.queueRefreshForPaths(paths);
      }
    };
    // NOTE: deliberately NO "modify" listener that rebuilds (the one below only
    // redraws an edited picture). With headings off, the tree's
    // shape depends only on file/folder names + ctimes — content edits can't
    // change it, and rebuilding the whole plant on every autosave was the
    // dominant avoidable lag while working inside a watched folder. The M3
    // recency colour will want a cheap recolor-on-modify path, NOT a rebuild.
    //
    // Register the vault listeners only AFTER the layout is ready: during vault
    // load Obsidian replays a `create` for every existing file, which would fire
    // a spurious full rebuild of every open plant on each app launch. Rename-sync
    // handlers are wrapped for the same reason — vault load fires no renames, so
    // nothing is missed by waiting.
    // Key presses anywhere in Obsidian, main window and pop-outs: a coral's
    // rebuild (seconds on a big one, blocking) is held off while he types.
    const onKey = () => noteKeyPress(Date.now());
    this.registerDomEvent(document, "keydown", onKey, { capture: true, passive: true });
    this.registerEvent(
      this.app.workspace.on("window-open", (w) => {
        this.registerDomEvent(w.doc, "keydown", onKey, { capture: true, passive: true });
      }),
    );

    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.vault.on("create", onVaultChange));
      this.registerEvent(this.app.vault.on("delete", onVaultChange));
      this.registerEvent(this.app.vault.on("rename", onVaultChange));
      this.registerEvent(
        this.app.vault.on("modify", (file) => {
          if (!this.showPicturesSetting || !this.allFilesMode || !hasPictureType(file.path)) return;
          for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
            if (leaf.view instanceof PlantView) leaf.view.pictureEdited(file.path);
          }
        }),
      );

      // Keep a meristem's folder-note (summary) in sync when its folder is renamed,
      // so the folder-note convention (basename == folder name) doesn't break. The
      // note rename itself fires another `rename` → onVaultChange rebuild.
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          if (!(file instanceof TFolder)) return;
          if (!this.renameInOpenCoral(oldPath, file.path)) return;
          const plan = folderNoteSyncRename(
            oldPath,
            file.path,
            (p) => this.app.vault.getAbstractFileByPath(p) instanceof TFile,
          );
          if (!plan) return;
          const note = this.app.vault.getAbstractFileByPath(plan.from);
          if (note instanceof TFile) {
            void this.app.fileManager
              .renameFile(note, plan.to)
              .catch((e) => new Notice(`Liefwork: couldn't sync the folder note — ${(e as Error).message}`));
          }
        }),
      );

      // Reverse: when the meristem's folder-note is itself renamed (e.g. from its
      // title bar or the explorer), rename the folder to match — otherwise the
      // basename == folder-name convention breaks and the branch loses its summary.
      // Loop-safe with the handler above (see folderRenameFromNote). The folder
      // rename then fires another `rename` → onVaultChange rebuild.
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          if (!(file instanceof TFile) || file.extension !== "md") return;
          if (!this.renameInOpenCoral(oldPath, file.path)) return;
          const plan = folderRenameFromNote(oldPath, file.path);
          if (!plan) return;
          const folder = this.app.vault.getAbstractFileByPath(plan.from);
          if (folder instanceof TFolder) {
            void this.app.fileManager
              .renameFile(folder, plan.to)
              .catch((e) => new Notice(`Liefwork: couldn't sync the folder note — ${(e as Error).message}`));
          }
        }),
      );
    });

    // "Reveal in Liefwork coral" — added to a markdown file's menu (the editor's
    // ⋮ "more options", the file explorer, etc.). Skip our own plant node menu
    // (source "liefwork-plant-view") where it'd be redundant.
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, _source, leaf) => {
        // Skip inside our own coral view — revealing a note in the coral you're
        // already looking at is redundant. Detect by the leaf's view (the coral
        // now fires the menu with the file-explorer's source tag, so we can't
        // key off the source string).
        if (leaf?.view instanceof PlantView) return;
        if (!(file instanceof TFile) || file.extension !== "md") return;
        menu.addItem((i) =>
          i
            .setTitle("Reveal in Liefwork coral")
            .setIcon("sprout")
            .onClick(() => void this.revealInPlant(file)),
        );
      }),
    );
  }

  /** Every change to the saved settings goes through here, one at a time:
   *  each reads the file as the last one left it, so two quick changes (a
   *  setting and a licence activation, say) can never drop each other. A
   *  failed save does not stop the next. */
  private dataQueue: Promise<void> = Promise.resolve();
  updateData(change: (data: LiefworkPluginData) => void): Promise<void> {
    const run = this.dataQueue.then(async () => {
      const data = ((await this.loadData()) ?? {}) as LiefworkPluginData;
      change(data);
      await this.saveData(data);
    });
    this.dataQueue = run.catch(() => undefined);
    return run;
  }

  /** Set as the plugin unloads, so its terminals close without asking. */
  private unloadingTerminals = false;

  onunload() {
    this.unloadingTerminals = true;
    stopAllPtys();
    for (const b of this.bindingStore.all()) {
      if ((b.launchedVia === "integrated" || b.launchedVia === "builtin") && b.leaf) {
        clearTabDeco(b.leaf as WorkspaceLeaf);
      }
    }
    // NOTE: do NOT detachLeavesOfType here — the Obsidian guidelines forbid a
    // plugin destroying the user's layout on unload/update; the deferred coral
    // leaves are restored on next load.
  }

  /** True when a rename (old → new path) touches the folder of any open coral
   *  view. The folder-note rename sync is a coral convention — it must never act
   *  on vaults or subtrees where the user hasn't opened a coral (it would collide
   *  with e.g. the Folder Notes plugin and silently rename user folders). Both
   *  sides of the rename are checked (see renameInOpenCoral): renaming the open
   *  coral's OWN root folder matches only on the old path. */
  private renameInOpenCoral(oldPath: string, newPath: string): boolean {
    const corals: string[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      const fp = leaf.getViewState().state?.folderPath;
      if (typeof fp === "string") corals.push(fp);
    }
    return renameInOpenCoral(corals, oldPath, newPath);
  }

  /** Run a reversible seed-lifecycle action on a folder. Archive-over-delete:
   *  De-seed archives ALL the seed documents (not data) into a dated
   *  `_archive — de-seeded (…)/` with a provenance log; Reactivate restores them.
   *  Named De-seed rather than "Undo seeding" (founder, 28 July): undo promises
   *  a return to the exact previous state; this moves the scaffold to dormant.
   *  Nothing is ever deleted. */
  private async runLifecycle(folder: TFolder, kind: "deseed" | "reactivate"): Promise<void> {
    const folderPath = folder.path === "/" ? "" : folder.path;
    const exists = (name: string) =>
      Boolean(this.app.vault.getAbstractFileByPath(folderPath ? `${folderPath}/${name}` : name));
    try {
      if (kind === "deseed") {
        const adapter = this.app.vault.adapter;
        const at = (rel: string) => (folderPath ? `${folderPath}/${rel}` : rel);
        // The retired logging hook (0.2.x and earlier): archive whichever of
        // its files this coral holds. The manifest says whether Liefwork
        // created settings.json — read it BEFORE `applyArchivePlan`, whose
        // renames relocate it into the archive.
        const hookFiles: string[] = [];
        for (const rel of LEGACY_HOOK_FILES) if (await adapter.exists(at(rel))) hookFiles.push(rel);
        let settingsCreatedByUs = false;
        const manifestPath = at(".claude/.coral-seed-manifest.json");
        if (await adapter.exists(manifestPath)) {
          try {
            const manifest = JSON.parse(await adapter.read(manifestPath)) as { settingsCreatedByUs?: unknown };
            settingsCreatedByUs = manifest?.settingsCreatedByUs === true;
          } catch {
            /* malformed manifest → not ours to archive; the entry is still un-merged in place */
          }
        }
        // Split the present pointers: untouched ones are trashed (regenerated
        // on Reactivate), edited ones are archived like any other marker — the
        // user's words never go to the trash.
        const pristine: string[] = [];
        const edited: string[] = [];
        for (const pointer of AGENT_POINTER_BASENAMES) {
          if (!exists(pointer)) continue;
          const file = this.app.vault.getAbstractFileByPath(at(pointer));
          let untouched = false;
          if (file instanceof TFile) {
            try {
              untouched = isPristinePointer(await this.app.vault.read(file));
            } catch {
              /* unreadable → treat as edited, so it is archived rather than trashed */
            }
          }
          (untouched ? pristine : edited).push(pointer);
        }
        const plan = planDeseed({
          folderPath,
          meristemName: `${folder.name || this.app.vault.getName()}.md`,
          markerNames: [GROWTH_CHARTER_BASENAME, ...edited].filter((n) => exists(n)),
          pointerNames: pristine,
          hasFoundingLief: exists("prompt — founding intent.md"),
          hookFiles,
          today: todayISO(),
        });
        await applyArchivePlan(this.app, plan);
        // settings.json isn't moved by planDeseed. Our hook entry comes out in
        // place, whoever made the file, so whatever else the user has added
        // stays live; the file is archived whole only when Liefwork created it
        // and nothing else was in it. A file without our entry is never touched.
        const settingsPath = at(".claude/settings.json");
        if (await adapter.exists(settingsPath)) {
          const next = settingsAfterDeseed(await adapter.read(settingsPath), settingsCreatedByUs);
          if (next.action === "archive") {
            await adapter.rename(settingsPath, `${plan.archiveFolder}/settings.json`);
          } else if (next.action === "write") {
            await adapter.write(settingsPath, next.content);
          } else if (next.action === "unparseable") {
            new Notice(
              "Liefwork: .claude/settings.json couldn't be parsed — the old logging hook entry was NOT removed. " +
                "Remove the UserPromptSubmit hook for coral-log-keeper.mjs by hand.",
            );
          }
        }
        new Notice(`Liefwork: de-seeded “${folder.name}” — seed documents are dormant in the archive (Reactivate to restore)`);
      } else {
        const archive = deseedArchives(folder)[0];
        if (!archive) {
          new Notice(`Liefwork: nothing to reactivate on “${folder.name}”`);
          return;
        }
        // The vault API can't see dot-files, so ask the adapter whether the
        // old hook's hidden files sit in the archive too; listing them keeps the
        // archive from being trashed with them inside.
        const archivedNames = archive.children.map((c) => c.name);
        for (const rel of LEGACY_HOOK_FILES) {
          const base = rel.slice(rel.lastIndexOf("/") + 1);
          if (base.startsWith(".") && (await this.app.vault.adapter.exists(`${archive.path}/${base}`))) {
            archivedNames.push(base);
          }
        }
        // The retired logging hook is NOT put back: its files stay in the
        // archive, and planReactivate keeps the archive folder for them.
        const keptHook = archiveHoldsOldHook(archivedNames);
        const plan = planReactivate({
          folderPath,
          archiveFolder: archive.path,
          meristemName: `${folder.name || this.app.vault.getName()}.md`,
          archivedNames,
        });
        await applyLifecyclePlan(this.app, plan);
        new Notice(
          keptHook
            ? `Liefwork: reactivated “${folder.name}”. The old Claude Code logging hook stays in ${archive.name}; Liefwork no longer uses it.`
            : `Liefwork: reactivated “${folder.name}”`,
        );
      }
    } catch (err) {
      new Notice(`Liefwork: couldn't ${kind} — ${(err as Error).message}`);
    }
  }

  private async openPlant(
    folderPath: string,
    where: "sidebar" | "tab" | "window" = "sidebar",
  ): Promise<WorkspaceLeaf> {
    // Default: open in the LEFT sidebar (as a tab beside the file explorer) — the
    // coral is an explorer replacement, and notes then open in the main area with
    // the HUD off. "window" opens a new OS window (pop-out, HUD on); "tab" a
    // main-area tab. Sidebar falls back to a tab if no left dock (mobile).
    const ws = this.app.workspace;
    // Sidebar reuse: reveal an existing coral leaf for this folder rather than
    // piling up duplicate "Liefwork" sidebar tabs on every ribbon click (they'd
    // also persist in the saved layout). getViewState().state reads the folder
    // WITHOUT loading a deferred view. Explicit "tab"/"window" always open fresh.
    if (where === "sidebar") {
      for (const leaf of ws.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
        if (leaf.getViewState().state?.folderPath === folderPath) {
          await ws.revealLeaf(leaf);
          return leaf;
        }
      }
    }
    const leaf =
      where === "sidebar" ? (ws.getLeftLeaf(false) ?? ws.getLeaf("tab")) : ws.getLeaf(where);
    await leaf.setViewState({
      type: LIEFWORK_VIEW_TYPE,
      active: true,
      state: { folderPath },
    });
    await ws.revealLeaf(leaf);
    return leaf;
  }

  /** "Reveal in Liefwork coral" (editor ⋮ menu): if an open plant already shows
   *  the note, bring it to front + select it; otherwise let the user pick which
   *  ancestor folder to open a new plant at, then select the note there. */
  private async revealInPlant(file: TFile): Promise<void> {
    const ws = this.app.workspace;
    // Match by the leaf's saved folderPath (read from getViewState, which works
    // on a DEFERRED leaf) rather than `view instanceof PlantView` — after an app
    // restart the coral leaf is deferred and its view isn't a PlantView yet, so
    // the old check missed it and opened a duplicate coral.
    for (const leaf of ws.getLeavesOfType(LIEFWORK_VIEW_TYPE)) {
      const folderPath = leaf.getViewState().state?.folderPath;
      if (typeof folderPath === "string" && folderContains(folderPath, file.path)) {
        await leaf.loadIfDeferred?.();
        await ws.revealLeaf(leaf);
        if (leaf.view instanceof PlantView) leaf.view.revealNote(file.path);
        return;
      }
    }
    const folder = await pickFolderLevel(this.app, "Reveal in Liefwork coral", ancestorFolders(file.path));
    if (folder === null) return;
    const leaf = await this.openPlant(folder);
    if (leaf.view instanceof PlantView) leaf.view.revealNote(file.path);
  }
}
