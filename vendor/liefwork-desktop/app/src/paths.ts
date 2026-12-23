/** `dir` (absolute) joined with a `/`-separated relative path; an empty
 *  `rel` is `dir` itself. */
export function joinPath(dir: string, rel: string): string {
  if (!rel) return dir;
  return dir.endsWith("/") ? dir + rel : `${dir}/${rel}`;
}
