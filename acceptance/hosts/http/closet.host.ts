import { hostOn, signedUp } from "../../drivers/api";
import { httpDriver } from "../../drivers/http";

hostOn(
  import.meta.glob("../../specs/closet/*.accept.ts", {
    eager: true,
    import: "default",
  }),
  (home, weather) => httpDriver(() => signedUp(home, weather), weather.world),
);
