import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/verdict/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
