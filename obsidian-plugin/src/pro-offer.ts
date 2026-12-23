/** What Liefwork Basic and Liefwork Pro offer, in the words the plugin shows:
 *  the Pro prompt (a Basic user reaching for a Pro feature) and the welcome on
 *  a new install. Founder, 22 December 2026: Pro is a one-time purchase of
 *  €3.99; the Ice Cream Man and every other support prompt are retired, so
 *  these two dialogs are the only places the plugin asks for anything.
 *
 *  Obsidian-free by design: the dialogs (pro-offer-modal.ts) only render it. */

/** Must match the Lemon Squeezy checkout. Change both together. */
export const PRO_PRICE = "€3.99";

export const SUSTAINABILITY_LINE =
  "Pro purchases are vital to Liefwork's sustainability. Thank you for your support.";

/** The Basic user reached for one of these. */
export type ProFeature = "terminal" | "agent" | "seed";

const FEATURE_NAME: Record<ProFeature, string> = {
  terminal: "Liefwork's own terminals are",
  agent: "Call my agent is",
  seed: "Seeding, de-seeding and reactivating memory corals is",
};

export interface ProPromptCopy {
  title: string;
  paragraphs: string[];
}

export function proPromptCopy(feature: ProFeature): ProPromptCopy {
  return {
    title: "A Liefwork Pro feature",
    paragraphs: [
      `${FEATURE_NAME[feature]} part of Liefwork Pro, a one-time purchase of ${PRO_PRICE}.`,
      SUSTAINABILITY_LINE,
      "Already bought it? Paste your key in Settings → Liefwork.",
    ],
  };
}

/** Free in Liefwork Basic. */
export const BASIC_FEATURES: readonly string[] = [
  "Any folder, or the whole vault, as a living coral that grows as you work",
  "Pan, zoom and preview; read, write, move and rename notes on the coral",
  "Every display, sorting and folding setting, dark and light, pictures included",
];

/** What Pro adds. */
export const PRO_FEATURES: readonly string[] = [
  "Liefwork's own terminals, on Mac and Windows, with Call my agent to work with AI on any branch",
  "Each terminal carries the colour of its branch, so it is easy to keep track of several agents",
  "Seeding memory corals: the Growth Charter your agents read and grow",
];

export interface WelcomeCopy {
  title: string;
  intro: string;
  basicHeading: string;
  proHeading: string;
  closing: string;
}

export const WELCOME_COPY: WelcomeCopy = {
  title: "Welcome to Liefwork",
  intro: "You are using Liefwork Basic, the free edition.",
  basicHeading: "Liefwork Basic, free:",
  proHeading: `Liefwork Pro, a one-time purchase of ${PRO_PRICE}, adds:`,
  closing: "Plugin sales are important to the project's sustainability. Thank you for your support.",
};
