import {
  App,
  Notice,
  PluginSettingTab,
  Setting,
  requestUrl,
  type SettingDefinitionItem,
  type SettingDefinitionGroup,
  type SettingGroup,
  type SettingGroupItem,
} from "obsidian";
import { editionName, PRO_CHECKOUT_URL, type LicenseHttp } from "./pro.ts";
import {
  BRANCH_EMPHASIS_RANGE,
  DEFAULT_TEXT_SIZING,
  DEPTH_FALLOFF_RANGE,
  FOLDER_TEXT_RANGE,
  LIEF_TEXT_RANGE,
  type TextSizingSettings,
} from "./text-sizing.ts";
import type LiefworkPlugin from "./main.ts";
import { resolvePalette } from "./theme.ts";
import { resolveBranchSort } from "./branch-sort.ts";

/** Adapt Obsidian's `requestUrl` to the injected `LicenseHttp` shape the pure
 *  licence logic (pro.ts) consumes. `throw: false` → non-2xx resolves and only
 *  a transport failure rejects, which is exactly how pro.ts tells a rejected
 *  key apart from an unreachable store. */
const requestUrlHttp: LicenseHttp = async (req) => {
  const res = await requestUrl(req);
  let json: unknown = null;
  try {
    json = res.json;
  } catch {
    /* non-JSON body — pro.ts treats it as an unexpected store response */
  }
  return { status: res.status, json };
};

/** Control keys the declarative tab reads/writes through getControlValue /
 *  setControlValue — each maps onto a plugin getter/setter pair, not a
 *  `plugin.settings` bag (the plugin keeps its state in typed fields). */
type ControlKey =
  | "palette"
  | "style"
  | "branchSort"
  | "fronds"
  | "showMeristemNotes"
  | "display"
  | "selectionMagnify"
  | "labelEchoes"
  | "showPictures"
  | "spectralPulse";

const PRO_DISCLOSURE =
  "Activation and key removal each contact lemonsqueezy.com once; nothing else ever leaves your vault.";

/** The plugin's settings tab, declared through Obsidian 1.13's
 *  `getSettingDefinitions()` so every setting is searchable in the settings
 *  search (the directory scan's one true finding, 24 July 2026). Stateful rows
 *  — the four live text-sizing sliders and the Pro licence flow — are `render`
 *  items; the rest are plain controls. `display()` stays as a thin fallback
 *  renderer over the SAME definitions for Obsidian < 1.13 (minAppVersion is
 *  1.8.7), so nothing is written twice. */
export class LiefworkSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: LiefworkPlugin,
  ) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const pro = this.plugin.proStore;
    // Definitions are re-read on every render (and by rerender() below), so a
    // value computed here — the activation date — is as live as a callback.
    const proState = pro.getState();
    const edition = editionName(pro.isPro());
    return [
      // ── Display — free accessibility knobs (deliberately NOT under Pro). ──
      // These sliders set the renderer's own sizes (see text-sizing.ts); open
      // corals redraw instantly via plugin.setTextSizing.
      {
        type: "group",
        heading: "Display",
        items: [
          this.textSizingSlider("Branch names", "The largest a branch's name is drawn. Smaller branches scale with it.", FOLDER_TEXT_RANGE, "folderText"),
          this.textSizingSlider("Lief names", "How big the names of notes and files are. Above the default, close neighbours may overlap.", LIEF_TEXT_RANGE, "liefText"),
          this.textSizingSlider(
            "Depth falloff",
            "How quickly branch names shrink with depth. Low shrinks them fast; high keeps them alike.",
            DEPTH_FALLOFF_RANGE,
            "depthFalloff",
          ),
          this.textSizingSlider(
            "Branch emphasis",
            "How much a branch's size keeps its name large. At 0 only its depth counts.",
            BRANCH_EMPHASIS_RANGE,
            "branchEmphasis",
          ),
          // One-click restore for the whole display section (the per-slider
          // rotate-ccw buttons reset one knob each; this resets them all).
          {
            name: "Reset display settings",
            desc: "Restore all sliders above to their defaults.",
            render: (setting) => {
              setting.addButton((b) =>
                b.setButtonText("Reset to defaults").onClick(async () => {
                  await this.plugin.setTextSizing({ ...DEFAULT_TEXT_SIZING });
                  new Notice("Liefwork: display settings restored to defaults");
                  this.rerender(); // rebuild so the sliders snap back
                }),
              );
            },
          },
        ],
      },
      // ── Coral — structural display (rebuilds open corals on change). ──
      {
        type: "group",
        heading: "Coral",
        items: [
          // First in the group, so anyone missing the old look finds it at
          // once (on by default since the founder's call, 17 December 2026).
          {
            name: "Fold big folders",
            desc:
              "On: a folder with many notes shows them on small side branches, called fronds, " +
              "so it stays compact. Off: all of a folder's notes on one long branch, as before 0.3.0.",
            control: { type: "toggle", key: "fronds" },
          },
          {
            name: "Palette",
            desc:
              "Twilight is the Liefwork app's look. Meridian is the earlier night look. " +
              "Meltemi is light: Cycladic whitewash in strong sun. The command " +
              "\"Toggle light/dark coral\" switches between Twilight and Meltemi.",
            control: {
              type: "dropdown",
              key: "palette",
              options: { twilight: "Twilight", meridian: "Meridian", meltemi: "Meltemi (light)" },
            },
          },
          {
            name: "Style",
            desc:
              "Default fans every branch out at the same angle. Organic starts wider " +
              "and lets each branch lean in a little more than the last, so dense " +
              "corals read more like a plant.",
            control: { type: "dropdown", key: "style", options: { default: "Default", organic: "Organic" } },
          },
          {
            name: "Sort branches by",
            desc:
              "The order along each branch, base to tip. Sub-branches come first, " +
              "then notes at the tip, each in this order. Date puts the newest at the tip; " +
              "size puts the biggest sub-branch at the base; name puts A at the tip.",
            control: { type: "dropdown", key: "branchSort", options: { date: "Date", size: "Size", name: "Name" } },
          },
          {
            name: "Show meristem notes on branches",
            desc:
              "Show each branch's folder-note as a lief pinned at the branch base — " +
              "matching the file explorer, which lists it as a note. Off by default: " +
              "the folder-note stays the branch's own page (its meristem).",
            control: { type: "toggle", key: "showMeristemNotes" },
          },
          {
            name: "Display",
            desc:
              "All files (the default) shows your notes, images, PDFs and every other file " +
              "the file explorer lists — click one to open it in Obsidian's own viewer. " +
              "Notes only shows just your markdown notes, which keeps memory corals tidy.",
            control: { type: "dropdown", key: "display", options: { notes: "Notes only", all: "All files" } },
          },
          {
            name: "Show pictures",
            desc: "With All files on, draw images and videos as their own pictures. Off, they are names like any other file.",
            control: { type: "toggle", key: "showPictures" },
          },
          // Core, not a Pro perk: default ON so the keyboard cursor (and click-
          // selection) stays findable at a glance. Lives in Coral, not the Pro
          // section, so it never reads as paywalled.
          {
            name: "Magnify the selected item",
            desc: "Enlarge the highlighted note so the cursor stays easy to find, especially on big branches. Branch names keep their size.",
            control: { type: "toggle", key: "selectionMagnify" },
          },
          {
            name: "Add label razzle dazzle",
            desc: "Show faint copies of a name on either side of it when the cursor magnifies it.",
            control: { type: "toggle", key: "labelEchoes" },
          },
        ],
      },
      // The Obsidian review bot bans the plugin name inside settings headings,
      // so the Liefwork Pro section is headed just "Pro"; the full product name
      // lives in the setting descriptions below.
      {
        type: "group",
        heading: "Pro",
        items: [
          // Item 7: which edition this install has, first in the group.
          { name: edition.name, desc: edition.desc },
          {
            name: "Licence",
            desc:
              `Liefwork Pro is active on this install${proState ? ` (activated ${proState.activatedAt.slice(0, 10)})` : ""}. ` +
              PRO_DISCLOSURE,
            // A key is active (a gifted install without a key gets the Gift
            // row instead, and no Remove button for a key it never had).
            visible: () => pro.getState() !== null,
            render: (setting) => {
              setting.addButton((b) =>
                b.setButtonText("Remove key").onClick(async () => {
                  b.setDisabled(true);
                  await pro.removeKey(requestUrlHttp);
                  new Notice("Liefwork: licence key removed");
                  this.rerender();
                }),
              );
            },
          },
          {
            name: "Gift",
            desc: "Pro is yours — a gift, with thanks for being here early.",
            visible: () => pro.isGift() && pro.getState() === null,
          },
          {
            name: "Licence key",
            desc: createFragment((frag) => {
              frag.appendText("Paste the Liefwork Pro key from your purchase email, then activate. ");
              frag.createEl("a", { text: "Get a licence key", href: PRO_CHECKOUT_URL });
              frag.appendText(". " + PRO_DISCLOSURE);
            }),
            // Shown whenever no key is active, gift or not: a gifted user may
            // still buy and activate a key to support the work.
            visible: () => pro.getState() === null,
            render: (setting) => {
              let pendingKey = "";
              setting
                .addText((t) => t.setPlaceholder("Licence key").onChange((v) => (pendingKey = v)))
                .addButton((b) =>
                  b
                    .setButtonText("Activate")
                    .setCta()
                    .onClick(async () => {
                      b.setDisabled(true);
                      const result = await pro.activate(requestUrlHttp, pendingKey);
                      b.setDisabled(false);
                      if (result.ok) {
                        new Notice("Liefwork: licence activated — thank you!");
                        this.rerender();
                      } else if (result.reason === "network") {
                        new Notice("Couldn't reach the store — check your connection and try again.");
                      } else {
                        new Notice(`Liefwork: the licence key was rejected — ${result.message}`);
                      }
                    }),
                );
            },
          },
          // Pro perk — a cosmetic thank-you (see agent-colors.ts). Visible to
          // everyone; without a key the toggle is locked with a "Pro" tag, the
          // same gentle upsell as the color picker's Pro-tagged wheel and named
          // swatches (five accents free; the deep-sea set + the color space are
          // the perk).
          {
            name: "Spectral pulse",
            desc: "An agent's coral tint drifts gently through neighbouring hues as it pulses.",
            aliases: ["Pro"],
            render: (setting) => {
              if (pro.isPro()) {
                setting.addToggle((t) =>
                  t.setValue(this.plugin.getSpectralPulseSetting()).onChange(async (v) => {
                    await this.plugin.setSpectralPulse(v);
                  }),
                );
              } else {
                setting.nameEl.createSpan({ cls: "liefwork-pro-tag", text: "Pro" });
                setting.addToggle((t) => t.setValue(false).setDisabled(true));
              }
            },
          },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    switch (key as ControlKey) {
      case "palette":
        return this.plugin.getPalette();
      case "style":
        return this.plugin.getStyle();
      case "branchSort":
        return this.plugin.getBranchSort();
      case "fronds":
        return this.plugin.getFronds();
      case "showMeristemNotes":
        return this.plugin.getShowMeristemNotes();
      case "display":
        return this.plugin.getAllFiles() ? "all" : "notes";
      case "selectionMagnify":
        return this.plugin.getSelectionMagnify();
      case "labelEchoes":
        return this.plugin.getLabelEchoes();
      case "showPictures":
        return this.plugin.getShowPictures();
      case "spectralPulse":
        return this.plugin.getSpectralPulseSetting();
    }
    return undefined;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key as ControlKey) {
      case "palette":
        return this.plugin.setPalette(resolvePalette({ palette: value }));
      case "style":
        return this.plugin.setStyle(value === "organic" ? "organic" : "default");
      case "branchSort":
        return this.plugin.setBranchSort(resolveBranchSort(value));
      case "fronds":
        return this.plugin.setFronds(value === true);
      case "showMeristemNotes":
        return this.plugin.setShowMeristemNotes(value === true);
      case "display":
        return this.plugin.setAllFiles(value === "all");
      case "selectionMagnify":
        return this.plugin.setSelectionMagnify(value === true);
      case "labelEchoes":
        return this.plugin.setLabelEchoes(value === true);
      case "showPictures":
        return this.plugin.setShowPictures(value === true);
      case "spectralPulse":
        return this.plugin.setSpectralPulse(value === true);
    }
  }

  /** Re-render after an action changed what the rows show (a slider reset, the
   *  Pro state flipping). On 1.13+ `update()` re-reads the definitions and the
   *  visibility predicates; on the fallback path display() is the renderer. */
  private rerender(): void {
    // Feature-detected, not version-gated: `update` / `refreshDomState` exist
    // exactly where definitions render (1.13+); below that, display() is the
    // renderer. Typed as optional so the 1.8.7 floor stays honest.
    const tab = this as unknown as { update?: () => void; refreshDomState?: () => void };
    if (tab.update) {
      tab.update();
      tab.refreshDomState?.();
    } else if (this.containerEl.isShown()) {
      this.display();
    }
  }

  /** Whether this Obsidian renders tabs from getSettingDefinitions() (1.13+).
   *  Feature-detected, not version-parsed: the base class only carries
   *  `update` where the declarative renderer exists. */
  private declarative(): boolean {
    return typeof (PluginSettingTab.prototype as { update?: unknown }).update === "function";
  }

  /** Fallback for Obsidian < 1.13.0 (declarative tabs unsupported): render the
   *  same definitions imperatively — no row is written twice. Not called on
   *  1.13+, where the framework renders from getSettingDefinitions() and skips
   *  display(); the deprecation is the API's, the floor (1.8.7) is ours. */
  display(): void {
    if (this.declarative()) return;
    const { containerEl } = this;
    containerEl.empty();
    for (const item of this.getSettingDefinitions()) this.renderFallback(containerEl, item);
  }

  private renderFallback(containerEl: HTMLElement, item: SettingDefinitionItem): void {
    if ("type" in item && (item.type === "group" || item.type === "list")) {
      const group = item as SettingDefinitionGroup;
      if (group.heading) new Setting(containerEl).setName(group.heading).setHeading();
      for (const child of group.items ?? []) this.renderFallback(containerEl, child);
      return;
    }
    if ("type" in item) return; // pages: none declared
    const def = item as SettingGroupItem & { name: string };
    const visible = typeof def.visible === "function" ? def.visible() : def.visible !== false;
    if (!visible) return;
    const setting = new Setting(containerEl).setName(def.name);
    if (def.desc) setting.setDesc(def.desc);
    if ("render" in def && def.render) {
      def.render(setting, undefined as unknown as SettingGroup);
    } else if ("control" in def && def.control) {
      const c = def.control;
      const key = c.key;
      if (c.type === "toggle") {
        setting.addToggle((t) =>
          t.setValue(this.getControlValue(key) === true).onChange((v) => void this.setControlValue(key, v)),
        );
      } else if (c.type === "dropdown") {
        setting.addDropdown((d) => {
          for (const [k, label] of Object.entries(c.options)) d.addOption(k, label);
          d.setValue(String(this.getControlValue(key))).onChange((v) => void this.setControlValue(key, v));
        });
      }
    }
  }

  /** One text-sizing slider + a restore-default button (the reset idiom of
   *  Obsidian's own font-size setting) as a `render` definition. Imperative
   *  because it is live: `setInstant(true)` so a drag updates open corals as
   *  it moves — setTextSizing redraws in place (no rebuild). The coral view's
   *  own "Aa" overlay shares this state; if it changes the values while this
   *  tab is open, these sliders show stale positions until the tab re-renders
   *  — acceptable. */
  private textSizingSlider(
    name: string,
    desc: string,
    range: { min: number; max: number; step: number },
    key: keyof TextSizingSettings,
  ): SettingGroupItem {
    return {
      name,
      desc,
      render: (setting) => {
        setting
          .addExtraButton((b) =>
            b
              .setIcon("rotate-ccw")
              .setTooltip("Restore default")
              .onClick(async () => {
                await this.plugin.setTextSizing({ [key]: DEFAULT_TEXT_SIZING[key] });
                this.rerender(); // rebuild so the slider snaps back to the default
              }),
          )
          .addSlider((s) =>
            s
              .setLimits(range.min, range.max, range.step)
              .setValue(this.plugin.getTextSizing()[key])
              // Deprecated upstream because newer apps show the value inline; on
              // the 1.8.7–1.12 apps this plugin still supports the tooltip is the
              // only readout. Deliberate (scan recommendation); drop with the floor.
              .setDynamicTooltip()
              .setInstant(true)
              .onChange(async (v) => {
                await this.plugin.setTextSizing({ [key]: v });
              }),
          );
      },
    };
  }
}
