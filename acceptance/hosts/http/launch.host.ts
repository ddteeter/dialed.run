import { hostOnHttp } from "./callers";

hostOnHttp(
  "launch",
  import.meta.glob("../../specs/launch/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
