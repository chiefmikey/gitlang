import { describe, it, expect } from 'vitest';

// Static import: compiling the component is collection time, not test time, so a
// busy machine cannot push it past the per-test timeout.
import Progress from '../../../../client/src/components/Progress.svelte';

describe('Progress', () => {
  it('exports the component module', () => {
    expect(Progress).toBeDefined();
  });
});
