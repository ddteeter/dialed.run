import { hostOnHttp } from "./callers";

hostOnHttp(
  "countdown",
  import.meta.glob("../../specs/countdown/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
