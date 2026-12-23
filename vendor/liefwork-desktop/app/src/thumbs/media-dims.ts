/** Picture sizes for media paths, in order: `[w, h]` known, `0` no picture,
 *  `null` not known yet. Its own file so the Obsidian plugin can vendor the
 *  thumbnail code without the app's command types. */
export type MediaDims = (paths: string[]) => Promise<Array<[number, number] | 0 | null>>;
