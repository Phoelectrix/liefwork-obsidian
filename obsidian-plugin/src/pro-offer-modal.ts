import { App, Modal, Setting } from "obsidian";
import { PRO_CHECKOUT_URL } from "./pro.ts";
import {
  BASIC_FEATURES,
  PRO_FEATURES,
  WELCOME_COPY,
  proPromptCopy,
  type ProFeature,
} from "./pro-offer.ts";

function buttons(modal: Modal, closeLabel: string): void {
  new Setting(modal.contentEl)
    .addButton((b) => b.setButtonText(closeLabel).onClick(() => modal.close()))
    .addButton((b) =>
      b
        .setButtonText("Upgrade now")
        .setCta()
        .onClick(() => {
          window.open(PRO_CHECKOUT_URL);
          modal.close();
        }),
    );
}

/** A Basic user reached for a Pro feature: say so once, simply. */
export class ProPromptModal extends Modal {
  constructor(
    app: App,
    private readonly feature: ProFeature,
  ) {
    super(app);
  }

  onOpen() {
    const copy = proPromptCopy(this.feature);
    this.modalEl.addClass("liefwork-pro-offer");
    this.titleEl.setText(copy.title);
    const body = this.contentEl.createDiv({ cls: "liefwork-pro-offer-body" });
    for (const p of copy.paragraphs) body.createEl("p", { text: p });
    buttons(this, "Not now");
  }

  onClose() {
    this.contentEl.empty();
  }
}

export function explainPro(app: App, feature: ProFeature): void {
  new ProPromptModal(app, feature).open();
}

/** Shown once, on a new install: this is Liefwork Basic, here is Pro. */
export class WelcomeModal extends Modal {
  onOpen() {
    const c = WELCOME_COPY;
    this.modalEl.addClass("liefwork-pro-offer");
    this.titleEl.setText(c.title);
    const body = this.contentEl.createDiv({ cls: "liefwork-pro-offer-body" });
    body.createEl("p", { text: c.intro });
    body.createEl("p", { text: c.basicHeading });
    const basic = body.createEl("ul");
    for (const f of BASIC_FEATURES) basic.createEl("li", { text: f });
    body.createEl("p", { text: c.proHeading });
    const pro = body.createEl("ul");
    for (const f of PRO_FEATURES) pro.createEl("li", { text: f });
    body.createEl("p", { text: c.closing });
    buttons(this, "Start with Basic");
  }

  onClose() {
    this.contentEl.empty();
  }
}
