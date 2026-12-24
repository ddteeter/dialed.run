import { hostOnHttp } from "./callers";

hostOnHttp(
  "verdict",
  import.meta.glob("../../specs/verdict/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
