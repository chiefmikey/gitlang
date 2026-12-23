import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGraphql = vi.fn();
const mockListForOrg = vi.fn();
const mockListForUser = vi.fn();

vi.mock('@octokit/rest', () => ({
  Octokit: class {
    graphql = mockGraphql;
    rest = {
      repos: { listForOrg: mockListForOrg, listForUser: mockListForUser },
    };
  },
}));

import fetchMerged, {
  edgesToLangs,
  parseOwnerName,
} from '../../../../server/helpers/github/merged';

const repo = (name: string, fork = false) => ({
  fork,
  name,
  node_id: `id-${name}`,
});

// One REST list page, with the Link header GitHub sends for `last` pages.
const listing = (names: string[], last = 1) => ({
  data: names.map((name) => repo(name)),
  headers:
    last > 1
      ? {
          link: `<https://api.github.com/user/1/repos?per_page=100&page=2>; rel="next", <https://api.github.com/user/1/repos?per_page=100&page=${last}>; rel="last"`,
        }
      : {},
});

// Each repo's only language is named after its node id, so order is checkable.
const languagesFor = (ids: string[]) => ({
  nodes: ids.map((id) => ({
    languages: { edges: [{ node: { name: id }, size: 1 }] },
  })),
});

const names = (count: number) =>
  Array.from({ length: count }, (_, index) => `r${String(index)}`);

const delay = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const loadFresh = async () => {
  vi.resetModules();
  return import('../../../../server/helpers/github/merged');
};

beforeEach(() => {
  vi.restoreAllMocks();
  mockGraphql.mockReset();
  mockListForOrg.mockReset();
  mockListForUser.mockReset();
  mockGraphql.mockImplementation(async (_query, { ids }) => languagesFor(ids));
});

describe('parseOwnerName', () => {
  it('strips @ prefix and marks as not an org', () => {
    expect(parseOwnerName('@angular')).toEqual({
      isOrg: false,
      name: 'angular',
    });
  });

  it('strips org: prefix and marks as org', () => {
    expect(parseOwnerName('org:vercel')).toEqual({
      isOrg: true,
      name: 'vercel',
    });
  });

  it('strips org/ prefix and marks as org', () => {
    expect(parseOwnerName('org/vercel')).toEqual({
      isOrg: true,
      name: 'vercel',
    });
  });

  it('returns plain username as not an org', () => {
    expect(parseOwnerName('torvalds')).toEqual({
      isOrg: false,
      name: 'torvalds',
    });
  });
});

describe('edgesToLangs', () => {
  it('converts an edges array to a language record', () => {
    const edges = [
      { size: 1000, node: { name: 'TypeScript' } },
      { size: 500, node: { name: 'JavaScript' } },
    ];
    expect(edgesToLangs(edges)).toEqual({ TypeScript: 1000, JavaScript: 500 });
  });

  it('returns an empty record for an empty edges array', () => {
    expect(edgesToLangs([])).toEqual({});
  });

  it('last value wins when the same language appears twice', () => {
    const edges = [
      { size: 100, node: { name: 'TypeScript' } },
      { size: 200, node: { name: 'TypeScript' } },
    ];
    expect(edgesToLangs(edges)).toEqual({ TypeScript: 200 });
  });
});

describe('fetchMerged', () => {
  it('returns empty result when token is empty', async () => {
    const result = await fetchMerged('torvalds', '');
    expect(result).toEqual({ repos: [], langs: [] });
    expect(mockListForUser).not.toHaveBeenCalled();
  });

  it('lists a user by most recently updated and returns aligned langs', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockResolvedValue(listing(['a', 'b']));

    await expect(fetchFresh('torvalds', 'tok')).resolves.toEqual({
      langs: [{ 'id-a': 1 }, { 'id-b': 1 }],
      repos: ['a', 'b'],
    });
    expect(mockListForUser).toHaveBeenCalledWith({
      direction: 'desc',
      headers: { 'x-github-next-global-id': '1' },
      page: 1,
      per_page: 100,
      sort: 'updated',
      type: 'owner',
      username: 'torvalds',
    });
    expect(mockListForOrg).not.toHaveBeenCalled();
  });

  it('lists an organization through the org endpoint', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForOrg.mockResolvedValue(listing(['a']));

    const result = await fetchFresh('org:vercel', 'tok');

    expect(result.repos).toEqual(['a']);
    expect(mockListForOrg).toHaveBeenCalledWith(
      expect.objectContaining({ org: 'vercel', type: 'public' }),
    );
    expect(mockListForUser).not.toHaveBeenCalled();
  });

  it('drops forks before looking up languages', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockResolvedValue({
      data: [repo('a'), repo('forked', true), repo('c')],
      headers: {},
    });

    const result = await fetchFresh('torvalds', 'tok');

    expect(result.repos).toEqual(['a', 'c']);
    expect(mockGraphql.mock.calls[0][1].ids).toEqual(['id-a', 'id-c']);
  });

  it('fetches later pages in parallel and keeps page and batch order', async () => {
    const { default: fetchFresh } = await loadFresh();
    const all = names(1200);
    let inFlight = 0;
    let maxInFlight = 0;
    mockListForUser.mockImplementation(async ({ page }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Later pages answer first.
      await delay(20 - page);
      inFlight -= 1;
      return listing(all.slice((page - 1) * 100, page * 100), 12);
    });
    mockGraphql.mockImplementation(async (_query, { ids }) => {
      await delay(ids[0] === 'id-r0' ? 20 : 1);
      return languagesFor(ids);
    });

    const result = await fetchFresh('big', 'tok');

    expect(result.repos).toEqual(all);
    expect(result.langs).toEqual(all.map((name) => ({ [`id-${name}`]: 1 })));
    expect(maxInFlight).toBe(10);
    expect(mockGraphql).toHaveBeenCalledTimes(24);
    expect(mockGraphql.mock.calls[0][1].ids).toHaveLength(50);
  });

  it('lists a repo once when it shifts between pages mid-listing', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockImplementation(async ({ page }) =>
      listing(page === 1 ? ['a', 'b'] : ['b', 'c'], 2),
    );

    const result = await fetchFresh('shifty', 'tok');

    expect(result.repos).toEqual(['a', 'b', 'c']);
  });

  it('truncates at MAX_PAGES and says so', async () => {
    const { MAX_PAGES, default: fetchFresh } = await loadFresh();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockListForUser.mockImplementation(async ({ page }) =>
      listing([`p${String(page)}`], 500),
    );

    const result = await fetchFresh('huge', 'tok');

    expect(mockListForUser).toHaveBeenCalledTimes(MAX_PAGES);
    expect(result.repos).toHaveLength(MAX_PAGES);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('truncated'));
  });

  it('yields {} for a repo that vanished between listing and lookup', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockResolvedValue(listing(['a', 'gone', 'c']));
    const data = languagesFor(['id-a', 'id-gone', 'id-c']);
    mockGraphql.mockRejectedValue(
      Object.assign(new Error('Could not resolve to a node'), {
        data: { nodes: [data.nodes[0], null, data.nodes[2]] },
        errors: [{ path: ['nodes', 1], type: 'NOT_FOUND' }],
      }),
    );

    await expect(fetchFresh('someone', 'tok')).resolves.toEqual({
      langs: [{ 'id-a': 1 }, {}, { 'id-c': 1 }],
      repos: ['a', 'gone', 'c'],
    });
  });

  it('yields {} for a null node', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockResolvedValue(listing(['gone']));
    mockGraphql.mockResolvedValue({ nodes: [null] });

    const result = await fetchFresh('someone', 'tok');

    expect(result.langs).toEqual([{}]);
  });

  it('throws on a partial error that is not just a missing repo', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockResolvedValue(listing(['a', 'b']));
    const failure = Object.assign(new Error('Something went wrong'), {
      data: { nodes: [null, null] },
      errors: [{ type: 'NOT_FOUND' }, { type: 'INTERNAL' }],
    });
    mockGraphql.mockRejectedValue(failure);

    await expect(fetchFresh('someone', 'tok')).rejects.toBe(failure);
  });

  it('stops on a mid-run GraphQL rate limit and reports its reset', async () => {
    const { default: fetchFresh } = await loadFresh();
    const { GitHubRateLimitError } =
      await import('../../../../server/helpers/github/githubSafety');
    mockListForUser.mockImplementation(async ({ page }) =>
      listing(names(2000).slice((page - 1) * 100, page * 100), 20),
    );
    let calls = 0;
    mockGraphql.mockImplementation(async (_query, { ids }) => {
      calls += 1;
      if (calls === 3) {
        throw Object.assign(new Error('API rate limit exceeded'), {
          errors: [{ type: 'RATE_LIMITED' }],
          headers: { 'x-ratelimit-reset': '1700000000' },
        });
      }
      await delay(5);
      return languagesFor(ids);
    });

    const error = await fetchFresh('busy', 'tok').catch((e: unknown) => e);
    await delay(20);

    expect(error).toBeInstanceOf(GitHubRateLimitError);
    expect((error as { reset?: number }).reset).toBe(1_700_000_000);
    // 40 batches in total; only those already in flight were sent.
    expect(mockGraphql.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it('reports an unknown account as empty', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockRejectedValue(
      Object.assign(new Error('Not Found'), { status: 404 }),
    );

    await expect(fetchFresh('ghost', 'tok')).resolves.toEqual({
      langs: [],
      repos: [],
    });
    expect(mockGraphql).not.toHaveBeenCalled();
  });

  it('serves a second call from the cache', async () => {
    const { default: fetchFresh } = await loadFresh();
    mockListForUser.mockResolvedValue(listing(['a']));

    await fetchFresh('cacheduser', 'tok');
    await fetchFresh('cacheduser', 'tok');

    expect(mockListForUser).toHaveBeenCalledTimes(1);
    expect(mockGraphql).toHaveBeenCalledTimes(1);
  });
});
