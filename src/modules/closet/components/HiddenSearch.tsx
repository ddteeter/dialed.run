import type { JSX } from "react";

import type { ClosetSearch } from "../inputs";

/**
 * The rest of the closet's search, as hidden fields, for a no-script GET
 * form that changes one part of it: WORKS AT's span, or the sort. Read
 * off the search itself rather than listed field by field, so a filter
 * added to `ClosetSearch` rides along in every form the day it is added;
 * the list once named three and left `sort` and `type` behind.
 */
export function HiddenSearch({
  search,
  omit,
}: Readonly<{
  search: ClosetSearch;
  /**
  What the form sets itself, in its own fields.
  */
  omit: readonly (keyof ClosetSearch)[];
}>): JSX.Element {
  const kept = Object.entries(search).filter(
    ([key, value]) =>
      value !== undefined && omit.every((omitted) => omitted !== key),
  );
  return (
    <>
      {kept.map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={String(value)} />
      ))}
    </>
  );
}
