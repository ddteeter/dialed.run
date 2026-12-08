import type { JSX, ReactNode } from "react";

/**
 * Drawn copy of a sentence the screen's status region is saying: hidden
 * from a screen reader while the region says it, so it is heard once
 * (#1123, the owner's rule of 2026-12-03, as Open source's "drawn here,
 * read there, once").
 *
 * **Only while.** A region does not always keep its sentence:
 * `useFormSubmit` clears a failure's on the first input after it (R-179),
 * and a borrowed region moves on to the next announcement. Hidden for
 * good, the drawn copy would then be on screen and nowhere for a reader.
 * So the caller says whether the region is saying this copy now, usually
 * `status === sentence`, and the copy comes back the moment it is not.
 *
 * A span, so it sits inside a line of text or a band's block alike.
 */
export function Drawn({
  isHeard,
  id,
  className,
  children,
}: Readonly<{
  /**
  Whether the screen's status region is saying this copy now.
  */
  isHeard: boolean;
  /**
   * For a control read with this copy, such as a band's Try again: a
   * description reaches hidden text it points at, so the control keeps it
   * while the copy is hidden (#1639 A12).
   */
  id?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}>): JSX.Element {
  return (
    <span
      id={id}
      aria-hidden={isHeard ? true : undefined}
      className={className}
    >
      {children}
    </span>
  );
}
