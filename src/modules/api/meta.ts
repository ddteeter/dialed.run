/**
`GET /v1/meta`: the API's version, with no token.
*/
import { API_VERSION, type ApiMeta } from "../../lib/contracts/api-v1/meta";

export function apiMeta(): ApiMeta {
  return { apiVersion: API_VERSION };
}
