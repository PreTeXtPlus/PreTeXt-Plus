/** A readable title from a filename: `stop-sign_v2.png` is "Stop sign v2". */
export function titleFromFilename(name: string): string {
  const words = name
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
