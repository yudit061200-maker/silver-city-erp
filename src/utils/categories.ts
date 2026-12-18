import { RecordRow } from '../types';

export interface CategoryOption {
  name: string;
  count: number;
}

/**
 * Extracts all unique non-empty categories from items (case-insensitively deduplicated,
 * preferring the most frequently used casing) sorted alphabetically.
 */
export const getExistingCategories = (
  items: RecordRow[],
  extraRows: RecordRow[] = []
): CategoryOption[] => {
  const groups = new Map<
    string,
    { total: number; variants: Map<string, number> }
  >();

  const collect = (rows: RecordRow[]) => {
    for (let i = 0; i < rows.length; i++) {
      const raw = String(rows[i]?.Category ?? '').trim().replace(/\s+/g, ' ');
      if (!raw) continue;
      const key = raw.toLowerCase();
      let entry = groups.get(key);
      if (!entry) {
        entry = { total: 0, variants: new Map<string, number>() };
        groups.set(key, entry);
      }
      entry.total += 1;
      entry.variants.set(raw, (entry.variants.get(raw) || 0) + 1);
    }
  };

  collect(items || []);
  collect(extraRows || []);

  const result: CategoryOption[] = [];
  groups.forEach((entry) => {
    let bestName = '';
    let bestCount = -1;
    entry.variants.forEach((cnt, variant) => {
      if (cnt > bestCount) {
        bestCount = cnt;
        bestName = variant;
      } else if (cnt === bestCount && variant.length > 0 && bestName.length > 0) {
        // Tie-breaker: prefer Title/Capitalized casing over all-lowercase
        const vStartsUpper = /^[A-Z]/.test(variant);
        const bStartsUpper = /^[A-Z]/.test(bestName);
        if (vStartsUpper && !bStartsUpper) {
          bestName = variant;
        }
      }
    });
    if (bestName) {
      result.push({ name: bestName, count: entry.total });
    }
  });

  return result.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
};
