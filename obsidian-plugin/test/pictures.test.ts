// Image and video liefs as their pictures (src/pictures.ts): where a
// thumbnail comes from, and that an edited file is asked for again.
import { expect, test } from "bun:test";
import { createCoralPictures, hasPictureType, type PictureHost } from "../src/pictures.ts";

type Bmp = ImageBitmap & { from: string; closed: boolean };
const bmp = (width: number, height: number, from: string): Bmp => {
  const b = { width, height, from, closed: false, close() { b.closed = true; } };
  return b as unknown as Bmp;
};
const gif = (w: number, h: number) => new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0, 0]);
const ask = (path: string, devicePx = 200) => ({ path, devicePx, video: false, dimsOnly: false, priority: "screen" as const });
const settle = () => new Promise((r) => setTimeout(r, 15));

function setup(over: Partial<PictureHost> = {}, files: Record<string, { size: number; mtime: number }> = {}) {
  const log: string[] = [];
  const all: Record<string, { size: number; mtime: number }> = {
    "P/a.gif": { size: 14, mtime: 1 }, "P/b.heic": { size: 9, mtime: 1 }, "P/c.mp4": { size: 9e9, mtime: 1 }, "P/d.fig": { size: 9, mtime: 1 }, ...files,
  };
  const pictures = createCoralPictures({
    stat: (p) => all[p] ?? null,
    head: async () => gif(320, 200),
    read: async (p) => { log.push(`read ${p}`); return gif(320, 200).buffer as ArrayBuffer; },
    osThumbnail: async (p, px) => { log.push(`os ${p} ${px}`); return bmp(px, px / 2, "os"); },
    decodeImage: async () => { log.push("decode"); return bmp(320, 200, "browser"); },
    scale: async (b) => b,
    schedule: (fn) => { fn(); return () => {}; },
    ...over,
  });
  return { pictures, log, all };
}

test("the system's thumbnail is used first, at the size asked; the file is not read", async () => {
  const { pictures, log } = setup();
  pictures.want([ask("P/a.gif")]);
  await settle();
  expect(log).toEqual(["os P/a.gif 256"]);
  expect((pictures.bitmap("P/a.gif", 200) as Bmp).from).toBe("os");
  expect(pictures.dims("P/a.gif")).toEqual({ w: 320, h: 200 }); // the header's, before any picture
});

test("a HEIC or a video brings its own shape with its picture", async () => {
  const { pictures } = setup();
  pictures.want([ask("P/b.heic"), ask("P/c.mp4")]);
  await settle();
  expect(pictures.dims("P/b.heic")).toEqual({ w: 256, h: 128 });
  expect(pictures.dims("P/c.mp4")).toEqual({ w: 256, h: 128 });
});

test("with no system thumbnail, an image is decoded and a video stays a text lief, never read whole", async () => {
  for (const osThumbnail of [null, async () => { throw new Error("none"); }]) {
    const { pictures, log } = setup({ osThumbnail });
    pictures.want([ask("P/a.gif"), ask("P/c.mp4")]);
    await settle();
    expect((pictures.bitmap("P/a.gif", 200) as Bmp).from).toBe("browser");
    expect(pictures.dims("P/c.mp4")).toBeNull();
    expect(log).toEqual(["read P/a.gif", "decode"]);
  }
});

test("a type no system draws, and a file that is gone, have no picture", async () => {
  const { pictures, log } = setup();
  pictures.want([ask("P/d.fig"), ask("P/gone.png")]);
  await settle();
  expect(pictures.dims("P/d.fig")).toBeNull();
  expect(pictures.dims("P/gone.png")).toBeNull();
  expect(log).toEqual([]);
  expect(hasPictureType("x/IMG.HEIC")).toBe(true);
  expect(hasPictureType("x/note.md")).toBe(false);
});

test("a huge image the system can't draw is not read into memory", async () => {
  const { pictures, log } = setup({ osThumbnail: null }, { "P/a.gif": { size: 200 * 2 ** 20, mtime: 1 } });
  pictures.want([ask("P/a.gif")]);
  await settle();
  expect(pictures.dims("P/a.gif")).toBeNull();
  expect(log).toEqual([]);
});

test("an edited picture is fetched again; an unchanged one is not", async () => {
  const { pictures, log, all } = setup();
  pictures.want([ask("P/a.gif")]);
  await settle();
  pictures.want([ask("P/a.gif")]);
  await settle();
  expect(log.length).toBe(1);
  all["P/a.gif"] = { size: 14, mtime: 2 };
  pictures.want([ask("P/a.gif")]);
  await settle();
  expect(log.length).toBe(2);
});

test("news reaches the coral, and destroy lets every picture go", async () => {
  const { pictures } = setup();
  const news: boolean[] = [];
  pictures.onChange((d) => news.push(d));
  pictures.want([ask("P/a.gif")]);
  await settle();
  expect(news).toContain(true);
  const held = pictures.bitmap("P/a.gif", 200) as Bmp;
  pictures.destroy();
  expect(held.closed).toBe(true);
  expect(pictures.bitmap("P/a.gif", 200)).toBeUndefined();
});
