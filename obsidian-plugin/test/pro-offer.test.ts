import { expect, test } from "bun:test";
import {
  BASIC_FEATURES,
  PRO_FEATURES,
  PRO_PRICE,
  SUSTAINABILITY_LINE,
  WELCOME_COPY,
  proPromptCopy,
  type ProFeature,
} from "../src/pro-offer.ts";

test("the price is €3.99, one-time", () => {
  expect(PRO_PRICE).toBe("€3.99");
});

test("the Pro prompt names the feature, the price and the founder's sustainability line", () => {
  const names: Record<ProFeature, string> = {
    terminal: "Liefwork's own terminals are part of Liefwork Pro",
    agent: "Call my agent is part of Liefwork Pro",
    seed: "Seeding, de-seeding and reactivating memory corals is part of Liefwork Pro",
  };
  for (const [feature, opening] of Object.entries(names) as [ProFeature, string][]) {
    const copy = proPromptCopy(feature);
    expect(copy.paragraphs[0]).toBe(`${opening}, a one-time purchase of €3.99.`);
    expect(copy.paragraphs).toContain(
      "Pro purchases are vital to Liefwork's sustainability. Thank you for your support.",
    );
  }
  expect(SUSTAINABILITY_LINE).toBe("Pro purchases are vital to Liefwork's sustainability. Thank you for your support.");
});

test("the welcome says Basic, lists both editions, the price, and why sales matter", () => {
  expect(WELCOME_COPY.intro).toContain("Liefwork Basic");
  expect(WELCOME_COPY.proHeading).toContain("one-time purchase of €3.99");
  expect(WELCOME_COPY.closing).toContain("sustainability");
  expect(BASIC_FEATURES.length).toBeGreaterThan(0);
  expect(PRO_FEATURES.join(" ")).toMatch(/terminals/);
  expect(PRO_FEATURES.join(" ")).toMatch(/Call my agent/);
  expect(PRO_FEATURES.join(" ")).toMatch(/Seeding/);
});
