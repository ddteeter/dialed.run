/**
 * The hosts a plain `http` origin may name: local dev and CI's own
 * machine. Auth runs on such an origin (`modules/auth/create-auth.ts`),
 * and the read API is mounted under `/v1/` on one (`modules/api`'s
 * dispatch), so both read this one list.
 */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/**
 * Whether `origin` is plain `http` to a local host. `origin` is a
 * configured origin, never a request's URL: a deployment's is `https`.
 */
export function isLocalHttpOrigin(origin: string): boolean {
  return (
    origin.startsWith("http://") &&
    URL.canParse(origin) &&
    LOCAL_HOSTS.has(new URL(origin).hostname)
  );
}
