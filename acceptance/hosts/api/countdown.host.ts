import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/countdown/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
