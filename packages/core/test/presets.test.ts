import { describe, expect, it } from 'vitest';
import { FIELD_BY_KEY, SCREEN_PRESETS, validateQuery } from '../src/screener';

describe('screen presets', () => {
  it('use only known fields and pass query validation', () => {
    for (const p of SCREEN_PRESETS) {
      for (const f of p.filters) expect(FIELD_BY_KEY.has(f.field), `${p.id}: ${f.field}`).toBe(true);
      expect(FIELD_BY_KEY.has(p.sort.field)).toBe(true);
      const q = validateQuery({ filters: p.filters, sort: p.sort });
      expect(q.filters).toHaveLength(p.filters.length);
    }
  });
});
