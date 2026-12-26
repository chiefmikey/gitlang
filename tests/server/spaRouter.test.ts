import { readFileSync } from 'node:fs';

const source = readFileSync('infra/cloudfront/spa-router.js', 'utf8');
// The CloudFront runtime has no modules, so evaluate the file and take handler
const handler = new Function(`${source}; return handler;`)() as (event: {
  request: { uri: string };
}) => { uri: string };

const route = (uri: string): string => handler({ request: { uri } }).uri;

describe('CloudFront SPA router', () => {
  it('has no destructuring, which the CloudFront runtime rejects', () => {
    expect(source).not.toMatch(/\b(const|let|var)\s*[[{]/);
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
