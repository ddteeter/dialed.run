import { describe, expect, it } from "vitest";

import {
  ZONE_COOKIE,
  ZONE_COOKIE_MAX_AGE_S,
  zoneFromCookieHeader,
} from "../../src/lib/zone-cookie";

/**
 * The device's zone, parsed out of the `Cookie` header it rode in on
 * (#1110). The value is the browser's to write, so only a zone `Intl`
 * accepts comes through.
 */
// What `Headers` hands back for a request with no cookie at all.
const NO_HEADER = new Headers().get("cookie");

describe("zoneFromCookieHeader", () => {
  it("names the cookie and keeps it a year (the owner, 2026-12-05)", () => {
    expect(ZONE_COOKIE).toBe("dialed_tz");
    expect(ZONE_COOKIE_MAX_AGE_S).toBe(365 * 24 * 60 * 60);
  });

  it("reads the zone, as written, from among the other cookies", () => {
    expect(zoneFromCookieHeader("a=1; dialed_tz=America/Chicago;b=2")).toBe(
      "America/Chicago",
    );
    expect(zoneFromCookieHeader("dialed_tz=UTC")).toBe("UTC");
  });

  it("reads it first in the header, and with no space after a semicolon", () => {
    expect(zoneFromCookieHeader("dialed_tz=Asia/Tokyo;a=1")).toBe("Asia/Tokyo");
    expect(zoneFromCookieHeader("a=1;dialed_tz=Asia/Tokyo")).toBe("Asia/Tokyo");
  });

  it("reads nothing with no header, or none of its cookies", () => {
    expect(zoneFromCookieHeader(NO_HEADER)).toBeUndefined();
    expect(zoneFromCookieHeader("")).toBeUndefined();
    expect(zoneFromCookieHeader("theme=dark; d1b=x")).toBeUndefined();
  });

  it("does not take a cookie whose name only ends with the zone's", () => {
    expect(zoneFromCookieHeader("old_dialed_tz=Asia/Tokyo")).toBeUndefined();
    expect(zoneFromCookieHeader("xdialed_tz=Asia/Tokyo")).toBeUndefined();
  });

  it("refuses a zone Intl does not know, and an empty one", () => {
    expect(zoneFromCookieHeader("dialed_tz=Not/AZone")).toBeUndefined();
    expect(zoneFromCookieHeader("dialed_tz=")).toBeUndefined();
  });

  it("refuses an escaped value: the head script writes the zone as it is", () => {
    expect(zoneFromCookieHeader("dialed_tz=America%2FChicago")).toBeUndefined();
    expect(zoneFromCookieHeader("dialed_tz=%E0%A4%A")).toBeUndefined();
  });
});
