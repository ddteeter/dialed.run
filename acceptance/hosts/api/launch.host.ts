import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/launch/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
