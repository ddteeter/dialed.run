/**
 * The gender backfill (design 369 §5): products made before the gender
 * column get one. Its own door, so the daily upkeep's closet step reaches
 * it without widening products' parent door.
 */
export {
  backfillProductGenders,
  genderCutoff,
  type FilledWith,
} from "./backfill";
