import { hostOnHttp } from "./callers";

hostOnHttp(
  "runs",
  import.meta.glob("../../specs/runs/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
