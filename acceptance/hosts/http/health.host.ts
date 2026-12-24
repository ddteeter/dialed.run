import { hostOnHttp } from "./callers";

hostOnHttp(
  "health",
  import.meta.glob("../../specs/health/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
