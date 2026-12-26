// CloudFront Function (cloudfront-js-2.0), viewer request, static site behavior
// only. Path-based deep links (/user, /owner/repo) serve index.html. Never use
// distribution error pages for this: they also turn the API's 403 and 404 into
// a 200 home page.
function handler(event) {
  const { request } = event;
  const isFile =
    /^\/(assets|dist)\/.*\.(css|ico|jpg|js|json|map|png|svg|txt|webp|woff2?)$/.test(
      request.uri,
    );

  if (!isFile) {
    request.uri = '/index.html';
  }

  return request;
}
