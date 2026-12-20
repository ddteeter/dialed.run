import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  detectFaces,
  MODEL_PATH,
  regionsFromDetections,
  WASM_PATH,
  PIXELS_MAX,
} from "../../src/modules/safety/blur/detect";
import type { Detector } from "../../src/modules/safety/blur/detect";

/**
 * `ImageBitmap` is never touched by these — the detector receives it and
 * hands it on — so a placeholder stands in for one the workers pool has
 * no way to create.
 */
const SOURCE = {} as ImageBitmap;

/**
 * Detectors the tests reach for, hoisted because a lint rule wants arrow
 * functions out of the scopes that use them once.
 */
const findsOneFace: Detector = () =>
  Promise.resolve([{ x: 1, y: 2, width: 3, height: 4 }]);
const findsNothing: Detector = () => Promise.resolve([]);
const throws: Detector = () => Promise.reject(new Error("wasm gone"));
const findsCorner: Detector = () =>
  Promise.resolve([{ x: 9, y: 9, width: 9, height: 9 }]);

afterEach(() => {
  Reflect.deleteProperty(globalThis, "FaceDetector");
});

describe("with no detector anywhere", () => {
  it("says it could not look, rather than that it found nothing", async () => {
    // The distinction the copy depends on. Reporting `{status:"ran",
    // faces:[]}` here would let the UI print "No face found" about a photo
    // nothing ever examined.
    expect(await detectFaces(SOURCE)).toEqual({ status: "unavailable" });
  });
});

describe("with a detector", () => {
  it("passes on what it found", async () => {
    expect(await detectFaces(SOURCE, findsOneFace)).toEqual({
      status: "ran",
      faces: [{ x: 1, y: 2, width: 3, height: 4 }],
    });
  });

  it("reports an empty result as having run", async () => {
    // This IS "no face found": something looked and saw nothing.
    expect(await detectFaces(SOURCE, findsNothing)).toEqual({
      status: "ran",
      faces: [],
    });
  });

  it("degrades to unavailable when the detector throws", async () => {
    // Law 5 on the client: a broken detector must leave the runner with a
    // working tap-to-blur and honest copy, not an error about a feature
    // they never asked for.
    expect(await detectFaces(SOURCE, throws)).toEqual({
      status: "unavailable",
    });
  });
});

describe("the browser's own Shape Detection API", () => {
  it("asks the browser detector for its fast mode", async () => {
    let options: unknown;
    Reflect.set(
      globalThis,
      "FaceDetector",
      function FaceDetector(given: unknown) {
        options = given;
        return { detect: () => Promise.resolve([]) };
      },
    );

    await detectFaces(SOURCE);

    // Fast mode trades a little recall for latency, which is the right
    // trade on a photo upload — and the artboard already refuses to
    // promise recall. Left unset, the detector takes its slow path on
    // every picked photo.
    expect(options).toEqual({ fastMode: true });
  });

  it("is used when the browser has one", async () => {
    const detect = vi
      .fn()
      .mockResolvedValue([
        { boundingBox: { x: 10, y: 20, width: 30, height: 40 } },
      ]);
    Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
      return { detect };
    });

    expect(await detectFaces(SOURCE)).toEqual({
      status: "ran",
      faces: [{ x: 10, y: 20, width: 30, height: 40 }],
    });
    expect(detect).toHaveBeenCalledWith(SOURCE);
  });

  it("ignores entries whose shape is not what we expect", async () => {
    Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
      return {
        detect: () =>
          Promise.resolve([
            { boundingBox: { x: 1, y: 1, width: 2, height: 2 } },
            { boundingBox: { x: "no", y: 1, width: 2, height: 2 } },
            { notABoundingBox: true },
            undefined,
          ]),
      };
    });

    // Parsed, not cast: this crosses out of a browser API we do not
    // control, and a shape change should cost a detection rather than
    // crash inside a photo upload.
    const outcome = await detectFaces(SOURCE);
    expect(outcome).toEqual({
      status: "ran",
      faces: [{ x: 1, y: 1, width: 2, height: 2 }],
    });
  });

  it("drops a box whose size is a string, however numeric it looks", async () => {
    Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
      return {
        detect: () =>
          Promise.resolve([
            { boundingBox: { x: 1, y: 1, width: "5", height: 5 } },
          ]),
      };
    });

    // `"5" > 0` is `true` in JavaScript, so the size checks cannot lean
    // on the comparison alone — without the `typeof` this box is accepted
    // and its width used as a number, which paints a region of NaN.
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
  });

  it("drops a zero-sized box", async () => {
    Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
      return {
        detect: () =>
          Promise.resolve([
            { boundingBox: { x: 1, y: 1, width: 0, height: 5 } },
          ]),
      };
    });

    // A zero-width region blurs nothing while making the copy claim a
    // face was covered.
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
  });

  it("degrades when the browser's detector rejects", async () => {
    Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
      return { detect: () => Promise.reject(new Error("not allowed")) };
    });

    expect(await detectFaces(SOURCE)).toEqual({ status: "unavailable" });
  });

  it("is ignored when the global is not constructible", async () => {
    Reflect.set(globalThis, "FaceDetector", "definitely not a constructor");
    expect(await detectFaces(SOURCE)).toEqual({ status: "unavailable" });
  });

  it("gives an explicitly passed detector precedence", async () => {
    const native = vi.fn();
    Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
      return { detect: native };
    });
    const outcome = await detectFaces(SOURCE, findsCorner);

    expect(outcome).toEqual({
      status: "ran",
      faces: [{ x: 9, y: 9, width: 9, height: 9 }],
    });
    expect(native).not.toHaveBeenCalled();
  });
});

/**
Installs a browser detector that answers with exactly this.
*/
function nativeReturning(result: unknown): void {
  Reflect.set(globalThis, "FaceDetector", function FaceDetector() {
    return { detect: () => Promise.resolve(result) };
  });
}

/**
 * The `null` a real `boundingBox` can be. Parsed through zod rather than
 * written, same idiom as the other fixtures.
 */
const NOTHING = z.null().parse(JSON.parse("null"));

describe("reading boxes out of a browser API we do not control", () => {
  it("treats a non-array result as no faces", async () => {
    nativeReturning({ notAnArray: true });
    // A shape change should cost a detection, not crash a photo upload.
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
  });

  it.each([
    ["x", { x: "no", y: 1, width: 2, height: 2 }],
    ["y", { x: 1, y: "no", width: 2, height: 2 }],
    ["width", { x: 1, y: 1, width: "no", height: 2 }],
    ["height", { x: 1, y: 1, width: 2, height: "no" }],
  ])("drops a box whose %s is not a number", async (_label, box) => {
    nativeReturning([{ boundingBox: box }]);
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
  });

  it.each([
    ["width", { x: 1, y: 1, width: 0, height: 5 }],
    ["height", { x: 1, y: 1, width: 5, height: 0 }],
    ["a negative width", { x: 1, y: 1, width: -5, height: 5 }],
  ])("drops a box with no %s to blur", async (_label, box) => {
    // A zero-area region blurs nothing while making the copy claim a face
    // was covered.
    nativeReturning([{ boundingBox: box }]);
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
  });

  it("keeps a box as far out and as large as any is read", async () => {
    const box = {
      x: PIXELS_MAX,
      y: PIXELS_MAX,
      width: PIXELS_MAX,
      height: PIXELS_MAX,
    };
    nativeReturning([{ boundingBox: box }]);
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [box] });
  });

  it.each(["x", "y", "width", "height"])(
    "drops a box whose %s is past that, which is on no photo",
    async (field) => {
      const box = { x: 1, y: 1, width: 2, height: 2, [field]: PIXELS_MAX + 1 };
      nativeReturning([{ boundingBox: box }]);
      expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
    },
  );

  it.each([
    ["a null boundingBox", { boundingBox: NOTHING }],
    ["no boundingBox at all", { somethingElse: 1 }],
    ["an entry that is not an object", "not an entry"],
  ])("skips an entry with %s", async (_label, entry) => {
    nativeReturning([entry]);
    expect(await detectFaces(SOURCE)).toEqual({ status: "ran", faces: [] });
  });

  it("keeps the good boxes beside the bad ones", async () => {
    nativeReturning([
      { boundingBox: { x: 1, y: 1, width: 2, height: 2 } },
      { boundingBox: { x: 9, y: 9, width: 0, height: 9 } },
      { boundingBox: { x: 5, y: 5, width: 5, height: 5 } },
    ]);

    // One bad box must not cost the runner the other two blurs.
    const outcome = await detectFaces(SOURCE);
    expect(outcome).toEqual({
      status: "ran",
      faces: [
        { x: 1, y: 1, width: 2, height: 2 },
        { x: 5, y: 5, width: 5, height: 5 },
      ],
    });
  });

  it("accepts a box at the origin, which is a real position", async () => {
    // Zero x/y is valid; only zero SIZE is not.
    nativeReturning([{ boundingBox: { x: 0, y: 0, width: 4, height: 4 } }]);
    expect(await detectFaces(SOURCE)).toEqual({
      status: "ran",
      faces: [{ x: 0, y: 0, width: 4, height: 4 }],
    });
  });
});

describe("loading the model at most once", () => {
  it("caches the outcome, including a failure", async () => {
    // No native detector here, so both calls fall through to the model
    // loader — which cannot load 11 MB of WASM in this pool and fails.
    // A browser that could not manage it once will not manage it on the
    // second photo, and retrying per photo would be the worst version of
    // this feature.
    const first = await detectFaces(SOURCE);
    const second = await detectFaces(SOURCE);

    expect(first).toEqual({ status: "unavailable" });
    expect(second).toEqual(first);
  });
});

describe("the assets the detector asks for", () => {
  it("names a model file this app actually ships", () => {
    // `import.meta.glob`, not readdir: these run in the workers pool,
    // which has no real filesystem. Vite resolves it at build time, so it
    // sees `public/` as it is on disk.
    const shipped = Object.keys(
      import.meta.glob("../../public/mediapipe/*.tflite", { query: "?raw" }),
    ).map((path) => path.replace("../../public", ""));

    // The failure this guards against is the worst kind this feature
    // has: a renamed asset means the detector silently never loads,
    // `unavailable` is reported, the copy honestly says we could not
    // check, and nobody finds out why.
    expect(shipped).toContain(MODEL_PATH);
  });

  it("points the runtime at a directory under the same prefix", () => {
    // Both come from `public/mediapipe/`, which is what `prebuild` stages
    // and what the model is committed beside. A path that wandered would
    // 404 at the moment a runner picks a photo.
    expect(WASM_PATH).toBe("/mediapipe/wasm");
    expect(MODEL_PATH.startsWith("/mediapipe/")).toBe(true);
  });

  it("asks for them from our own origin, not a CDN", () => {
    // Fetching the model from Google at the moment a runner uploads a
    // photo would leak the one signal this feature exists to protect.
    expect(WASM_PATH.startsWith("/")).toBe(true);
    expect(MODEL_PATH.startsWith("/")).toBe(true);
    expect(`${WASM_PATH}${MODEL_PATH}`).not.toContain("//");
  });
});

describe("turning MediaPipe's detections into regions", () => {
  it("maps origin and size across", () => {
    expect(
      regionsFromDetections([
        { boundingBox: { originX: 10, originY: 20, width: 30, height: 40 } },
      ]),
    ).toEqual([{ x: 10, y: 20, width: 30, height: 40 }]);
  });

  it("keeps every detection, in order", () => {
    const regions = regionsFromDetections([
      { boundingBox: { originX: 1, originY: 1, width: 1, height: 1 } },
      { boundingBox: { originX: 2, originY: 2, width: 2, height: 2 } },
    ]);
    expect(regions.map((region) => region.x)).toEqual([1, 2]);
  });

  it("drops a detection with no box rather than defaulting one", () => {
    // A zero region blurs nothing while letting the copy claim a face was
    // covered — the same failure the native-detector guard refuses.
    expect(regionsFromDetections([{ boundingBox: undefined }])).toEqual([]);
  });

  it("keeps the good ones beside a box-less one", () => {
    expect(
      regionsFromDetections([
        { boundingBox: undefined },
        { boundingBox: { originX: 5, originY: 6, width: 7, height: 8 } },
      ]),
    ).toEqual([{ x: 5, y: 6, width: 7, height: 8 }]);
  });

  it("finds nothing in an empty result", () => {
    expect(regionsFromDetections([])).toEqual([]);
  });
});
