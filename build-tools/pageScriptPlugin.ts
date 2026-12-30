import { readFile } from 'node:fs/promises';

import type { Compiler } from 'webpack';

// Writes index.html: the page template plus one <script> tag per entry bundle.
// Replaces html-webpack-plugin, whose html-minifier-terser dependency has open
// security advisories with no patched release.
export const addScripts = (html: string, files: string[]): string => {
  if (!html.includes('</body>')) {
    throw new Error('page template has no </body> to put the bundle before');
  }
  if (files.length === 0) {
    throw new Error('the build produced no script to add to the page');
  }
  const tags = files.map((file) => `<script src="/${file}"></script>`).join('');
  return html.replace('</body>', () => `${tags}</body>`);
};

export default class PageScriptPlugin {
  constructor(private readonly template: string) {}

  public apply(compiler: Compiler): void {
    const name = 'PageScriptPlugin';
    const { Compilation, sources } = compiler.webpack;

    compiler.hooks.thisCompilation.tap(name, (compilation) => {
      compilation.hooks.processAssets.tapPromise(
        { name, stage: Compilation.PROCESS_ASSETS_STAGE_SUMMARIZE },
        async () => {
          // Rebuild in watch mode when the template changes.
          compilation.fileDependencies.add(this.template);
          const files = [...compilation.entrypoints.values()]
            .flatMap((entry) => entry.getFiles())
            .filter((file) => file.endsWith('.js'));
          // eslint-disable-next-line security/detect-non-literal-fs-filename -- our own template path
          const html = await readFile(this.template, 'utf8');
          compilation.emitAsset(
            'index.html',
            new sources.RawSource(addScripts(html, files)),
          );
        },
      );
    });
  }
}
