/**
 * The door of `call/ask`: what the Call tab is asked, as `/call`'s search
 * params (design 361). Its own sub-module so the route can validate its
 * search at module scope without the screen's words and facts reaching
 * the client's entry chunk.
 */
export {
  CALL_DAYS,
  callAskSchema,
  type CallDay,
  type CallTabAsk,
  type CallTime,
} from "./ask";
