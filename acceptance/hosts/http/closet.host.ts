import { hostOnHttp } from "./callers";

hostOnHttp(
  "closet",
  import.meta.glob("../../specs/closet/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
