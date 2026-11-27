import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/call/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
