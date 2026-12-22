import { hostOnHttp } from "./callers";

hostOnHttp(
  "session",
  import.meta.glob("../../specs/session/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
