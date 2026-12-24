import { describe, expect, it } from "vitest";

import { ControlRefusal } from "../../src/lib/control-refusal";
import { refusalOf } from "../../src/modules/api/thrown";
import { DeniedLinkError } from "../../src/modules/closet/ops";
import { UnusablePieceError } from "../../src/modules/feed/ops";

/**
 * Every error class the server throws, against what the app's API says of
 * one (design 378, `src/modules/api/thrown.ts`). A new class fails here
 * until it is given a code in `refusalOf` or listed as a reported 500.
 */
const sources: Record<string, string> = import.meta.glob(
  "../../src/{lib,modules}/**/*.ts",
  { query: "?raw", import: "default", eager: true },
);

/**
The classes `refusalOf` answers with a code.
*/
const REFUSALS = ["ControlRefusal", "DeniedLinkError", "UnusablePieceError"];

/**
 * The classes that stay a reported 500, or that a row's own code answers
 * before the map is asked (`NotFoundError`, `UpstreamUnavailable`, the
 * session gate's). When a row starts to call something that throws one of
 * these as a refusal, it moves to `refusalOf`.
 */
const NOT_MAPPED = [
  "AccessRefused",
  "AccountClosedRefusal",
  "AccountLeavingError",
  "AdminRequiredError",
  "AuthFieldError",
  "AuthRejected",
  "AuthRequiredError",
  "BadDayError",
  "BodyTooLarge",
  "CountFailedError",
  "EmailUnconfirmedError",
  "ExtractionConflictError",
  "FieldNotOnPieceError",
  "ForbiddenError",
  "GarminUnavailable",
  "ImportUploadError",
  "InvalidPhotoError",
  "ModelUnavailableError",
  "ModerationError",
  "ModerationShapeError",
  "NotFoundError",
  "NotVisibleError",
  "PageFetchError",
  "PhotoValidationError",
  "PublicSuffixError",
  "ResetLinkExpired",
  "RunNotFoundError",
  "RunParseError",
  "SelfBlockError",
  "ServerFnArgumentRefused",
  "SettingsSectionNotFound",
  "StravaApiError",
  "SystemAccountError",
  "TermsNotAcceptedError",
  "UnreadableAnswerError",
  "UnstampedPlaceError",
  "UnzipError",
  "UpstreamError",
  "UpstreamUnavailable",
  "VitalsRefusedError",
  "WeatherBudgetSpentError",
  "WeatherUnavailableError",
];

/**
The classes a source declares that extend an error, by name.
*/
function errorClassesIn(source: string): string[] {
  return Array.from(
    source.matchAll(/\bclass (\w+) extends \w*Error\b/gu),
    ([, name = ""]) => name,
  );
}

describe("the API's thrown refusals", () => {
  it("lists every error class, as a refusal or as none", () => {
    const declared = Object.values(sources).flatMap((source) =>
      errorClassesIn(source),
    );
    // `CodedError` is the base the coded ones extend, never thrown itself.
    expect(
      declared
        .filter((name) => name !== "CodedError")
        .toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(
      [...REFUSALS, ...NOT_MAPPED].toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it("answers each refusal's code, and nothing for any other throw", () => {
    expect(refusalOf(new DeniedLinkError())).toBe("LINK_DENIED");
    expect(refusalOf(new ControlRefusal("moved on"))).toBe("CONFLICT");
    expect(refusalOf(new UnusablePieceError("retired"))).toBe("CONFLICT");
    expect(refusalOf(new Error("broken"))).toBeUndefined();
    expect(refusalOf("broken")).toBeUndefined();
  });

  it("reads a class and what it extends", () => {
    expect(
      errorClassesIn(
        "class A extends Error {}\nexport class B extends CodedError<X> {}\nclass C extends Base {}",
      ),
    ).toStrictEqual(["A", "B"]);
  });
});
