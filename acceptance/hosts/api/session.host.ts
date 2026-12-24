import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/session/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
