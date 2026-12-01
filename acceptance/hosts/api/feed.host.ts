import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/feed/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
