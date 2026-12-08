import { readFileSync } from "node:fs";

/**
 * A file's text, or `undefined` when there is no such file. One read, not
 * a check followed by a read: the file can change or vanish between the
 * two, and the read then answers for a file the check never saw. Any
 * other failure (a directory, no permission) still throws.
 */
export function readIfPresent(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error: unknown) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * Whether a file-system error says there is no such file.
 */
export function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
