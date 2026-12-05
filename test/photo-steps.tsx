import { useEffect, useRef } from "react";

import type { PhotoStep } from "../src/ui";

function KeepAsPicked({
  file,
  onReady,
}: Readonly<{ file: File; onReady: (ready: File) => void }>): undefined {
  // Once per picked file: the sheet keeps the step mounted while it
  // travels out, and a next pick reuses it, so the step remembers the
  // file it handed on rather than whether it handed one.
  const handed = useRef<File | undefined>(undefined);
  useEffect(() => {
    if (handed.current === file) return;
    handed.current = file;
    onReady(file);
  });
}

/**
 * A photo step that keeps the picked file as it is, at once: for the
 * tests of everything on a photo screen that is not W3's blur. The step
 * is required (#1579), so a test that does not care what it does hands
 * in this one.
 */
export const keepAsPicked: PhotoStep = (file, onReady) => (
  <KeepAsPicked file={file} onReady={onReady} />
);
