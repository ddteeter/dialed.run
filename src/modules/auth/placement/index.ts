/**
 * Where the request being answered was placed (design 370 §A4): the
 * Worker's entry opens the scope, and auth's sign-up hooks read it.
 */
export {
  inPlacement,
  requestPlacement,
  type Placement,
  type SignUpPlacement,
} from "./scope";
