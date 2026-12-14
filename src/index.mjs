import { propertyName } from './ast.mjs';
import { callable, find, rule as createRule } from './flow.mjs';
import { origin, unwrap } from './value-origin.mjs';

const method = (node) => (node?.type === 'CallExpression' ? propertyName(node.callee) : undefined);
const receiver = (call) => call.callee.object;
const empty = (node) => node?.type === 'ArrayExpression' && !node.elements.length;

function failedRead(source, value, seen = new Set()) {
  const init = origin(source, value);
  const call = init?.type === 'AwaitExpression' ? origin(source, init.argument) : init;
  if (call?.type !== 'CallExpression' || seen.has(call)) {
    return false;
  }
  seen.add(call);
  if (method(call) === 'catch') {
    const fn = callable(source, call.arguments[0]);
    return (
      empty(unwrap(fn?.body)) ||
      find(fn?.body, (n) => n.type === 'ReturnStatement' && empty(unwrap(n.argument)))
    );
  }
  if (
    ['map', 'flatMap', 'filter', 'slice', 'toSorted', 'toReversed', 'sort', 'reverse'].includes(
      method(call),
    )
  ) {
    return failedRead(source, receiver(call), seen);
  }
  const fn = callable(source, call.callee);
  if (!fn || fn.generator) {
    return false;
  }
  if (fn.body.type !== 'BlockStatement') {
    return failedRead(source, fn.body, seen);
  }
  return find(fn.body, (stmt) => {
    if (stmt.type === 'CatchClause') {
      return find(stmt.body, (n) => n.type === 'ReturnStatement' && empty(unwrap(n.argument)));
    }
    return stmt.type === 'ReturnStatement' && failedRead(source, stmt.argument, seen);
  });
}

export const rule = createRule(
  /catch/u,
  (source, report) => ({
    CallExpression(node) {
      const name = node.callee.name ?? propertyName(node.callee);
      if (name === 'replaceAll' && node.arguments.length > 1) {
        return;
      }
      if (
        !/^(?:replace(?:All|Snapshot|Items|Rows|Collection)|sync(?:All|Rows|Collection|Snapshot)|reconcile|prune|deleteMissing|deleteAbsent|truncate|removeMissing)/iu.test(
          name,
        )
      ) {
        return;
      }
      // A locally resolved, pure projection cannot replace a snapshot.
      const target = callable(source, node.callee);
      if (
        target &&
        !find(target.body, (n) =>
          [
            'CallExpression',
            'AssignmentExpression',
            'UpdateExpression',
            'ThrowStatement',
            'NewExpression',
          ].includes(n.type),
        )
      ) {
        return;
      }
      for (const arg of node.arguments) {
        const read = find(
          arg,
          (item) =>
            ['Identifier', 'AwaitExpression'].includes(item.type) && failedRead(source, item),
        );
        if (read) {
          report(
            read,
            'A failed read becomes an authoritative empty snapshot. Stop before reconciling or deleting data on read failure.',
          );
          break;
        }
      }
    },
  }),
  {
    type: 'problem',
    docs: {
      description:
        'Disallow passing an empty array fallback from a caught read failure into destructive sync, replace, prune, or reconciliation calls.',
    },
  },
);

export default {
  meta: { name: 'oxlint-no-empty-fallback-in-sync' },
  rules: {
    'no-empty-fallback-in-sync': rule,
  },
};
