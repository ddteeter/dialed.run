import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/health/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
