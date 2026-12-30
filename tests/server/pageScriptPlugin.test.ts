import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { addScripts } from '../../build-tools/pageScriptPlugin';

const read = (file: string): string =>
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repo paths
  readFileSync(file, 'utf8');

describe('page script plugin', () => {
  it('adds each bundle before </body> of the real template', () => {
    const template = read('public/index.html');
    const html = addScripts(template, ['dist/bundle.abc.js', 'dist/b.js']);

    expect(html).toContain(
      '<script src="/dist/bundle.abc.js"></script><script src="/dist/b.js"></script></body>',
    );
    expect(
      html.replaceAll(/<script src="\/dist\/[^"]*"><\/script>/gu, ''),
    ).toBe(template);
  });

  it('fails the build instead of shipping a page with no app', () => {
    expect(() => addScripts('<html></html>', ['dist/a.js'])).toThrow('</body>');
    expect(() => addScripts('<body></body>', [])).toThrow('no script');
  });

  // No patched release of html-minifier-terser exists; keep it out of the tree.
  it('does not install html-minifier-terser', () => {
    // Matches the end of a "packages" key, however deeply it is nested.
    expect(read('package-lock.json')).not.toContain(
      'node_modules/html-minifier-terser":',
    );
  });
});
