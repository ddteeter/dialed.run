import { afterEach, expect, it } from "vitest";

import { ZONE_HEAD_SCRIPT } from "../../src/lib/browser/time-zone";
import { zoneFromCookieHeader } from "../../src/lib/zone-cookie";

/**
 * The zone's head script, run the way the page runs it: as an inline
 * `<script>` in a real browser, whose cookie jar happy-dom does not have
 * (#1110).
 */
function runAsTheHeadDoes(): void {
  const script = document.createElement("script");
  script.textContent = ZONE_HEAD_SCRIPT;
  // `head.append(script)`, spelled this way for the reason
  // `zod-jitless.browser.test.ts` gives.
  document.head.replaceChildren(...document.head.childNodes, script);
  script.remove();
}

afterEach(() => {
  document.cookie = "dialed_tz=; Path=/; Max-Age=0";
});

it("writes the device's zone where the server reads it", () => {
  runAsTheHeadDoes();

  expect(zoneFromCookieHeader(document.cookie)).toBe(
    new Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
});

it("writes the zone as it is, slash and all, never escaped", () => {
  runAsTheHeadDoes();

  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(document.cookie.split("; ")).toContain(`dialed_tz=${zone}`);
});

it("keeps a year, on every path, and not Secure on plain http", () => {
  // The cookie's attributes are not readable back, so the script's own
  // text is what holds them.
  expect(ZONE_HEAD_SCRIPT).toContain(
    "; Path=/; Max-Age=31536000; SameSite=Lax",
  );
  expect(ZONE_HEAD_SCRIPT).toContain(
    '(location.protocol==="https:"?"; Secure":"")',
  );
});

/**
 * A formatter that resolves no zone, as an old engine's may.
 */
class NoZoneFormat {
  resolvedOptions(): { timeZone: undefined } {
    return { timeZone: undefined };
  }
}

it("writes nothing, and throws nothing, where Intl has no zone", () => {
  const { DateTimeFormat } = Intl;
  Object.defineProperty(Intl, "DateTimeFormat", {
    value: NoZoneFormat,
    configurable: true,
  });
  try {
    runAsTheHeadDoes();
  } finally {
    Object.defineProperty(Intl, "DateTimeFormat", {
      value: DateTimeFormat,
      configurable: true,
    });
  }

  expect(zoneFromCookieHeader(document.cookie)).toBeUndefined();
});
