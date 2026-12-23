// Which shell a terminal starts, and with what environment. Pure; unit-tested.

export interface ShellSpec {
  file: string;
  args: string[];
}

/** Mac: the user's login shell as a login shell, so PATH comes from their
 *  profile (Obsidian started from the Dock has a bare PATH, and Claude Code
 *  usually lives in ~/.local/bin). Windows: Windows PowerShell, always present. */
export function defaultShell(platform: string, env: Record<string, string | undefined>): ShellSpec {
  if (platform === "win32") return { file: "powershell.exe", args: ["-NoLogo"] };
  return { file: env.SHELL || "/bin/zsh", args: ["-l"] };
}

/** The terminal's environment: Obsidian's, minus Electron's own switches,
 *  plus what a colour terminal announces. */
export function terminalEnv(base: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (k.startsWith("ELECTRON_") || k === "NODE_OPTIONS") continue;
    env[k] = v;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  env.TERM_PROGRAM = "Liefwork";
  if (!env.LANG && !env.LC_ALL) env.LANG = "en_US.UTF-8";
  return env;
}
