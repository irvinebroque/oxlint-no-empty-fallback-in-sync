# oxlint-no-empty-fallback-in-sync

Oxlint plugin that flags passing an empty array fallback (`[]`) from a caught read failure into destructive sync, replace, prune, or reconciliation calls.

## The Problem

Swallowing a failed upstream or database read with `.catch(() => [])` or `catch { return []; }` can look harmless when rendering a UI placeholder. When that same empty array flows into a snapshot replacement, reconciliation, or pruning step, however, the system treats a transient read outage as an **authoritative empty dataset**.

In production, this causes catastrophic silent data loss:

- **Full table or cache wipeouts**: a single network blip, upstream 503, or expired token causes `replaceSnapshot([])` or `deleteMissing([])` to delete every previously synced record.
- **Cascading downstream deletions**: derived search indexes, feeds, and projections observe the empty snapshot and purge valid entries across the system.
- **Hidden failures**: because the read error was caught and turned into `[]`, jobs exit with status 0 and alerts never fire until users notice missing data.

## Problematic Code

### Direct `.catch(() => [])` passed into a snapshot replacement

```ts
export async function syncCatalog() {
  // If fetchCatalog() times out, `rows` becomes [] and erases the entire catalog.
  const rows = await fetchCatalog().catch(() => []);
  await replaceSnapshot(rows);
}
```

### Empty fallback flowing through array transformations

Transformations like `.map()`, `.filter()`, `.flatMap()`, `.slice()`, `.sort()`, `.toSorted()`, `.reverse()`, and `.toReversed()` preserve emptiness, so the failure still wipes out stored records:

```ts
export async function refreshFeed() {
  const rows = await listRemoteItems().catch(() => []);
  const normalized = rows.filter(Boolean).map(normalizeItem);
  await store.replaceAll(normalized);
}
```

### Swallowing errors inside a helper function

```ts
async function fetchActiveMembers() {
  try {
    return await upstream.listMembers();
  } catch {
    return [];
  }
}

export async function runReconciliation() {
  const members = await fetchActiveMembers();
  // A transient upstream error looks identical to "zero active members".
  await deleteMissing(members);
}
```

### Passing an inline or wrapped fallback into sync/prune APIs

```ts
export async function syncInventory() {
  await syncAll({
    items: await db.list().catch(() => {
      return [];
    }),
  });
}
```

The rule inspects calls whose name starts with `replaceAll` (single-argument snapshot replacement), `replaceSnapshot`, `replaceItems`, `replaceRows`, `replaceCollection`, `syncAll`, `syncRows`, `syncCollection`, `syncSnapshot`, `reconcile`, `prune`, `deleteMissing`, `deleteAbsent`, `truncate`, or `removeMissing` (case-insensitive), while ignoring pure local helper functions and two-argument `String.prototype.replaceAll(search, replacement)`.

## Safe Alternatives

### Let read failures abort the sync

```ts
export async function syncCatalog() {
  const rows = await fetchCatalog();
  await replaceSnapshot(rows);
}
```

### Log and rethrow instead of returning an empty snapshot

```ts
async function fetchActiveMembers() {
  try {
    return await upstream.listMembers();
  } catch (error) {
    logger.error('Failed to fetch members; aborting reconciliation', error);
    throw error;
  }
}

export async function runReconciliation() {
  const members = await fetchActiveMembers();
  await deleteMissing(members);
}
```

### Use an explicit result discriminant before reconciling

```ts
async function tryFetchCatalog() {
  try {
    return { ok: true as const, rows: await fetchCatalog() };
  } catch (error) {
    return { ok: false as const, error };
  }
}

export async function syncCatalog() {
  const result = await tryFetchCatalog();
  if (!result.ok) {
    return;
  }
  await replaceSnapshot(result.rows);
}
```

## Usage

Install the plugin alongside Oxlint:

```sh
npm install -D oxlint oxlint-no-empty-fallback-in-sync
```

Add it to your `.oxlintrc.json`:

```json
{
  "jsPlugins": ["oxlint-no-empty-fallback-in-sync"],
  "rules": {
    "oxlint-no-empty-fallback-in-sync/no-empty-fallback-in-sync": "error"
  }
}
```

### Programmatic usage

```js
import { rule } from 'oxlint-no-empty-fallback-in-sync';

export default {
  meta: { name: 'my-plugin' },
  rules: {
    'no-empty-fallback-in-sync': rule,
  },
};
```

## Development

```sh
npm install
npm test
```

## License

MIT © Brendan Irvine-Broque — see [LICENSE](LICENSE).
