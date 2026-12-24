import { hostOnHttp } from "./callers";

hostOnHttp(
  "feed",
  import.meta.glob("../../specs/feed/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
