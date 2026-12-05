/**
 * `dialed/r2-delete-keys`: a delete of several R2 keys goes through
 * `deleteKeys` (`src/lib/sql/r2-delete.ts`, #1525).
 *
 * R2 refuses a delete of an empty list and of more than a thousand keys
 * (error 10027), and the local runtime accepts both, so only production
 * says so: a sweep that found nothing to delete threw it every hour after
 * the first deploy. `deleteKeys` makes no call for none and chunks the
 * rest. This rule reports a bucket's `delete` given anything but a single
 * key, read from the types: the method is `R2Bucket`'s, wherever the
 * bucket came from (a binding, a parameter, a `Pick<R2Bucket, "delete">`),
 * and the argument's type is not a string. Its one home is exempt.
 */
import type { Rule } from "eslint";
import ts from "typescript";

import { typedListener } from "./typed.ts";

/**
The file that holds `deleteKeys`, whose own chunked delete is the point.
*/
export const DELETE_KEYS_HOME = "src/lib/sql/r2-delete.ts";

/**
Whether a call runs `R2Bucket`'s `delete`, by where the method is declared.
*/
function isBucketDelete(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
): boolean {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "delete") {
    return false;
  }
  const declaration = checker.getResolvedSignature(call)?.getDeclaration();
  const owner = declaration?.parent;
  return (
    owner !== undefined &&
    (ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) &&
    owner.name?.text === "R2Bucket"
  );
}

/**
Whether every type the value can have is a string: a single key.
*/
function isSingleKey(checker: ts.TypeChecker, value: ts.Expression): boolean {
  const type = checker.getTypeAtLocation(value);
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => (part.flags & ts.TypeFlags.StringLike) !== 0);
}

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "A delete of several R2 keys goes through deleteKeys, which R2's 1 to 1,000 key limit needs (#1525).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/r2-delete-keys needs type information: run it with typed linting.",
    useDeleteKeys:
      "R2 refuses a delete of no keys or of more than 1,000 (10027), and the local runtime does not, so a list goes through `deleteKeys` (`src/lib/sql/r2-delete.ts`), which skips an empty list and chunks the rest.",
  },
};

export const r2DeleteKeys: Rule.RuleModule = {
  meta,
  create: (context) => {
    const isHome = context.filename.endsWith(DELETE_KEYS_HOME);
    return typedListener(context, (program, sourceFile, report) => {
      if (isHome) return;
      const checker = program.getTypeChecker();
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && isBucketDelete(checker, node)) {
          const [keys] = node.arguments;
          if (keys !== undefined && !isSingleKey(checker, keys)) {
            report(node, "useDeleteKeys");
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    });
  },
};
