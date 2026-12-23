// The "Call my agent" picker: one row per agent, then "Other…" with a box
// for the start command. Resolves the choice, or null if dismissed.

import { App, Modal, Setting } from "obsidian";
import { AGENTS, startCommandFrom, type AgentChoice } from "./agent-choice-list.ts";

export function chooseAgent(app: App, branchName: string): Promise<AgentChoice | null> {
  return new Promise((resolve) => {
    new (class extends Modal {
      private settled = false;
      onOpen() {
        this.titleEl.setText("Call my agent");
        this.contentEl.createEl("p", {
          text: `Which agent should start in "${branchName}"?`,
          cls: "setting-item-description",
        });
        for (const agent of AGENTS) {
          new Setting(this.contentEl)
            .setName(agent.name)
            .setDesc(agent.command)
            .addButton((b) => b.setButtonText("Call").onClick(() => this.finish(agent)));
        }
        let typed = "";
        const other = () => {
          const command = startCommandFrom(typed);
          if (command) this.finish({ name: command.split(/\s+/)[0], command });
        };
        new Setting(this.contentEl)
          .setName("Other…")
          .setDesc("The command that starts your agent.")
          .addText((t) => {
            t.setPlaceholder("aider");
            t.onChange((v) => {
              typed = v;
            });
            t.inputEl.addEventListener("keydown", (e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                other();
              }
            });
          })
          .addButton((b) => b.setButtonText("Call").onClick(other));
      }
      private finish(v: AgentChoice | null) {
        if (this.settled) return;
        this.settled = true;
        this.close();
        resolve(v);
      }
      onClose() {
        this.contentEl.empty();
        if (!this.settled) {
          this.settled = true;
          resolve(null);
        }
      }
    })(app).open();
  });
}
