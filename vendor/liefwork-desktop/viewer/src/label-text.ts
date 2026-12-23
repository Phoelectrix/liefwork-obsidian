// Label text constants and the word-wrap helper shared by the leaf label
// pipeline. Moved out of the retired SVG renderer (render.ts).

export const LABEL_LINE_HEIGHT = 1.2;      // em
export const LABEL_CHAR_WIDTH_EM = 0.55;   // rough glyph advance for our sans-serif
export const LABEL_MAX_WIDTH_FACTOR = 1.5; // text column width capped at 1.5 × block length

export function wrapText(input: string, maxChars: number): string[] {
  const words = input.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    // A single word longer than the line budget: break it hard so we don't
    // overflow. Rare in practice (long filenames, URLs), but ensures bounded
    // label width even for worst-case names.
    if (word.length > maxChars) {
      if (current) { lines.push(current); current = ""; }
      for (let i = 0; i < word.length; i += maxChars) {
        const piece = word.slice(i, i + maxChars);
        if (i + maxChars >= word.length) current = piece;
        else lines.push(piece);
      }
      continue;
    }
    if (!current) current = word;
    else if ((current + " " + word).length <= maxChars) current += " " + word;
    else { lines.push(current); current = word; }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

