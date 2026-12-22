import { purgePublicPagesFor } from "../../ops/public-web";
import { submitVerdict } from "../entries";

/**
 * The verdict saved (A3), and the runner's public pages told: the one
 * body the web's Log it and the app's both press.
 */
export async function saveVerdict(
  input: Parameters<typeof submitVerdict>[0],
): Promise<void> {
  await submitVerdict(input, purgePublicPagesFor(input.userId));
}
