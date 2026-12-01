import { useEffect, useState } from "react";

import { readCarriedEmail } from "../../lib/browser/carried-email";
import type { CarriedForm } from "../../lib/carried-form";

/**
 * The log-in page's email field, prefilled from what was kept beside the
 * URL (`lib/browser/carried-email`): on Au7's arrival, by the
 * session-expiry carry, and from "Email confirmed"'s Log in (Design 381),
 * by `prefill`.
 *
 * Read after mount rather than during render: the server has no session
 * storage, so reading it in render would paint one email on the server and
 * another on the client. An ordinary visit (neither in the URL) never
 * looks.
 */
export function useCarriedEmail(
  search: Readonly<{
    carried?: CarriedForm | undefined;
    prefill?: true | undefined;
  }>,
): [string, (email: string) => void] {
  const [email, setEmail] = useState("");
  const shouldLook = search.carried !== undefined || search.prefill === true;
  useEffect(() => {
    if (!shouldLook) return;
    // Anything already typed stands when nothing was carried.
    setEmail((typed) => readCarriedEmail() ?? typed);
  }, [shouldLook]);
  return [email, setEmail];
}
