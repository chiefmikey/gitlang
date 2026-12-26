import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

type Handler = (event: { request: { uri: string } }) => { uri: string };

const source = readFileSync('infra/cloudfront/spaRouter.js', 'utf8');
// The CloudFront runtime has no modules, so run the file as a script and take
// the handler it declares
const context: { handler?: Handler } = {};
runInNewContext(source, context);

const route = (uri: string): string | undefined =>
  context.handler?.({ request: { uri } }).uri;

describe('CloudFront SPA router', () => {
  it('has no destructuring, which the CloudFront runtime rejects', () => {
    expect(source).not.toMatch(/\b(const|let|var)\s*[[{]/u);
  });

  it('has no unicode regex flag, which the CloudFront runtime rejects', () => {
    const code = source.replaceAll(/^\s*\/\/.*$/gmu, '');
    expect(code).not.toMatch(/\/[dgimsy]*[uv][dgimsuvy]*(?=[\s),.;])/u);
  });

  it.each([
    '/',
    '/chiefmikey',
    '/owner/repo.js',
    '/user/a,b@author',
    '/one~two',
    '/@org',
    '/assets',
    '/dist/some-repo',
  ])('serves index.html for %s', (uri) => {
    expect(route(uri)).toBe('/index.html');
  });

  it.each([
    '/dist/bundle.6e5559c6ab05.js',
    '/assets/favicon.ico',
    '/assets/img/gitlang.svg',
    '/assets/social.png',
  ])('leaves the file %s alone', (uri) => {
    expect(route(uri)).toBe(uri);
  });
});
