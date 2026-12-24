import { hostOnHttp } from "./callers";

hostOnHttp(
  "kit",
  import.meta.glob("../../specs/kit/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
