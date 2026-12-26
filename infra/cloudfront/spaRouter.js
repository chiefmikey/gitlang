// CloudFront Function (cloudfront-js-2.0), viewer request, static site behavior
// only. Path-based deep links (/user, /owner/repo) serve index.html. Never use
// distribution error pages for this: they also turn the API's 403 and 404 into
// a 200 home page. The runtime has no destructuring, so read event.request
// directly (the lint autofix would destructure a local copy). It also rejects
// the regex u flag, so leave it off whatever lint says.
function handler(event) {
  if (
    !/^\/(assets|dist)\/.*\.(css|ico|jpg|js|json|map|png|svg|txt|webp|woff2?)$/.test(
      event.request.uri,
    )
  ) {
    event.request.uri = '/index.html';
  }

  return event.request;
}
