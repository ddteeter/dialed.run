/**
 * The table the Worker answers from: `operation-rows.ts`, built once.
 */
import { operationRows } from "./operation-rows";
import type { Operation } from "./operations";

/**
The table, once built.
*/
const table: { rows?: readonly Operation[] } = {};

/**
Every row the API answers, built on first use.
*/
export function operations(): readonly Operation[] {
  table.rows ??= operationRows();
  return table.rows;
}
