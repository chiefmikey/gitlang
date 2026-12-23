// @vitest-environment node
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

// html-webpack-plugin prints build errors through pretty-error -> renderkid, which only runs
// when a build fails. package.json overrides renderkid's parser and selector libraries, so a
// bad override would otherwise pass the build and surface only on the next broken one.
const load = createRequire(import.meta.url);

describe('build error renderer', () => {
  it('renders an error with the overridden parser and selector libraries', () => {
    const PrettyError = load('pretty-error');
    const rendered = new PrettyError()
      .withoutColors()
      .render(new Error('renderer probe'));

    expect(rendered).toContain('renderer probe');
  });
});
