import { describe, it, expect } from 'vitest';

// Static import: compiling the component is collection time, not test time, so a
// busy machine cannot push it past the per-test timeout.
import App from '../../../../client/src/components/App.svelte';

describe('App', () => {
  it('exports the component module', () => {
    expect(App).toBeDefined();
  });
});
