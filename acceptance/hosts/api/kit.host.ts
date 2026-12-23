import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/kit/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
