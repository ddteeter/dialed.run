import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/runs/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
