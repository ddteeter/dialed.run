import { vi } from "vitest";

import { env } from "../src/env";

/**
 * A stand-in for the email binding's `send`, for the test it is called in:
 * `vi.restoreAllMocks()` puts the real binding back.
 *
 * It swaps the binding, and never spies on `env.EMAIL.send` itself. The
 * binding looks its methods up as they are called, and once one line has
 * sent about ten emails the engine remembers that lookup and no longer
 * sees a spy put there later: the real `send` runs, and "no email was
 * sent" passes whatever was sent. With isolation off, an earlier file's
 * sends are enough (#1891).
 * `eslint.config.js` refuses the spy on the method.
 */
export function emailSpy() {
  type Send = (
    message: EmailMessage | EmailMessageBuilder,
  ) => Promise<EmailSendResult>;
  const send = vi.fn<Send>();
  vi.spyOn(env, "EMAIL", "get").mockReturnValue({ send });
  return send;
}
