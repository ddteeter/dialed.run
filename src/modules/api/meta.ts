/**
`GET /v1/meta`: the API's version, and the oldest app it serves, with no token.
*/
import { API_VERSION, type ApiMeta } from "../../lib/contracts/api-v1/meta";

/**
 * The oldest version of the iOS app this API serves (D-255): an older one
 * shows only its update screen, so raising it locks those runners out
 * until they update. No app has shipped, so none is too old.
 */
export const MINIMUM_APP_VERSION = "0.0.0";

export function apiMeta(): ApiMeta {
  return { apiVersion: API_VERSION, minimumAppVersion: MINIMUM_APP_VERSION };
}
