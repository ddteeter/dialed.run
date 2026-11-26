import { hostOnApi } from "../../drivers/api";

hostOnApi(
  import.meta.glob("../../specs/closet/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);
