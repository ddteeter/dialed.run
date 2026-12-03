import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Turnstile's siteverify, answered on this machine (#1501). The e2e
 * server's `TURNSTILE_VERIFY_ORIGIN` points at the stub server that
 * serves this (`e2e/garmin/stub-origin.ts`), so no sign-up waits on
 * Cloudflare.
 *
 * It answers as Cloudflare does for its always-pass test secret, which is
 * what the suite ran on before: success for any token, with the testing
 * key's mark, so `verifyTurnstile` skips the hostname and action checks
 * exactly as it did. A request with no token is refused as Cloudflare
 * refuses one, so a form that sent none still fails here.
 */
export function answerSiteverify(
  request: IncomingMessage,
  response: ServerResponse,
): void {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (chunk: string) => {
    body += chunk;
  });
  request.on("end", () => {
    const token = new URLSearchParams(body).get("response") ?? "";
    const answer =
      token === ""
        ? { success: false, "error-codes": ["missing-input-response"] }
        : {
            success: true,
            "error-codes": [],
            hostname: "example.com",
            metadata: { result_with_testing_key: true },
          };
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(answer));
  });
}
