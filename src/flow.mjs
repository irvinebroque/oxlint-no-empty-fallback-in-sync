import { binding, origin } from './value-origin.mjs';
import { setVisitorKeys, walk } from './walk.mjs';

const isFunction = (node) =>
  node?.type === 'FunctionDeclaration' ||
  node?.type === 'FunctionExpression' ||
  node?.type === 'ArrowFunctionExpression';

export function find(root, predicate, descend = false) {
  let found;
  if (root) {
    walk(root, (node) => {
      if (found || (!descend && isFunction(node))) {
        return false;
      }
      if (predicate(node)) {
        found = node;
        return false;
      }
    });
  }
  return found;
}

export function callable(source, expr) {
  const value = origin(source, expr);
  if (isFunction(value)) {
    return value;
  }
  const decl = binding(source, value)?.defs[0]?.node;
  if (decl?.type === 'FunctionDeclaration') {
    return decl;
  }
}

export function rule(pattern, visitors, meta = {}) {
  return {
    meta,
    create(context) {
      setVisitorKeys(context.sourceCode.visitorKeys);
      if (!pattern.test(context.sourceCode.text)) {
        return {};
      }
      return visitors(
        context.sourceCode,
        (node, message) => {
          context.report({ node, message });
        },
        context,
      );
    },
  };
}
