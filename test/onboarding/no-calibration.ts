import { vi } from "vitest";

import type { CalibrateFormProps } from "../../src/modules/onboarding/components/CalibrateForm";

/**
 * How you run's handlers, for a settings sub-page test that never opens
 * How you run.
 */
export function noCalibration(): Omit<CalibrateFormProps, "start"> {
  return {
    locate: () => Promise.resolve(undefined),
    lookUpCity: () => Promise.resolve({ kind: "unavailable" }),
    saveCalibration: vi.fn(),
    onSaved: vi.fn(),
  };
}
