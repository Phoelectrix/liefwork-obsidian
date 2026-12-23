/** File type by extension: one table, eight types. Unknown → notes. */
export type FileType = "notes" | "docs" | "images" | "data" | "code" | "audio" | "video" | "archives";

export const FILE_TYPES: readonly FileType[] = [
  "notes", "docs", "images", "data", "code", "audio", "video", "archives",
];

const group = (type: FileType, exts: string): Array<[string, FileType]> =>
  exts.split(" ").map((e) => [e, type]);

export const EXT_TYPES: Readonly<Record<string, FileType>> = Object.fromEntries([
  ...group("notes", "md txt"),
  ...group("docs", "pdf key doc docx pages rtf ppt pptx odt epub"),
  ...group("images", "jpg jpeg heic png tif tiff gif webp bmp raw svg fig sketch psd ai"),
  ...group("data", "xlsx xls numbers json csv tsv xml yaml yml toml sqlite db"),
  ...group("code", "ts rs css js jsx tsx py go java c cpp h swift html sh rb php"),
  ...group("audio", "wav m4a aiff mp3 flac aac ogg"),
  ...group("video", "mov mp4 m4v avi mkv webm"),
  ...group("archives", "zip gz tar tgz rar 7z dmg"),
]);

/** The lowercased text after the last dot; "" when there is no dot or only a leading dot. */
export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i <= 0 ? "" : name.slice(i + 1).toLowerCase();
}

/** The name a file's type and extension are read from: its real name when
 *  `name` is an authored title. */
export const realNameOf = (b: { name: string; fileName?: string }): string => b.fileName ?? b.name;

/** The rough box's cheap media test: an image or video extension, no table lookup. */
export const looksLikeMedia = (realName: string): boolean =>
  /\.(jpe?g|png|gif|heic|heif|webp|tiff?|bmp|mov|mp4|m4v|avi|mkv|webm)$/i.test(realName);

export function fileTypeOf(name: string): FileType {
  return EXT_TYPES[extOf(name)] ?? "notes";
}
