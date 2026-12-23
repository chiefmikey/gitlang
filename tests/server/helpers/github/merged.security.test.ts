import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const page = (name: string) => ({
  data: [{ fork: false, name, node_id: `id-${name}` }],
  headers: {},
});

const loadFresh = async () => {
  vi.resetModules();
  return import('../../../../server/helpers/github/merged');
};

beforeEach(() => {
  mockGraphql.mockReset();
  mockListForOrg.mockReset();
  mockListForUser.mockReset();
  mockGraphql.mockResolvedValue({ nodes: [{ languages: { edges: [] } }] });
  mockListForOrg.mockResolvedValue(page('a'));
  mockListForUser.mockResolvedValue(page('a'));
});

describe('fetchMerged request construction (injection)', () => {
  it('passes repo ids only as GraphQL variables, never in query text', async () => {
    const { default: fetchMerged } = await loadFresh();
    await fetchMerged('torvalds', 'tok');
    const [query, variables] = mockGraphql.mock.calls[0];

    expect(query).not.toContain('id-a');
    expect(variables.ids).toEqual(['id-a']);
  });

  it('never reaches GitHub with a login that is not a valid GitHub login', async () => {
    const { default: fetchMerged } = await loadFresh();
    for (const bad of [
      'x") { id } #',
      'a b',
      '',
      '@',
      'org:',
      '..',
      'a'.repeat(40),
      'a\nb',
    ]) {
      await expect(fetchMerged(bad, 'tok')).resolves.toEqual({
        langs: [],
        repos: [],
      });
    }

    expect(mockListForUser).not.toHaveBeenCalled();
    expect(mockListForOrg).not.toHaveBeenCalled();
  });

  it('still routes @user, org:name and org/name correctly', async () => {
    const { default: fetchMerged } = await loadFresh();
    await fetchMerged('@someone', 'tok');
    await fetchMerged('org:acme', 'tok');
    await fetchMerged('org/other', 'tok');

    expect(mockListForUser.mock.calls[0][0].username).toBe('someone');
    expect(mockListForOrg.mock.calls[0][0].org).toBe('acme');
    expect(mockListForOrg.mock.calls[1][0].org).toBe('other');
  });
});

describe('fetchMerged cache', () => {
  it('is case-insensitive so case variants cannot bypass it', async () => {
    const { default: fetchMerged } = await loadFresh();
    await fetchMerged('Torvalds', 'tok');
    await fetchMerged('torvalds', 'tok');
    await fetchMerged('TORVALDS', 'tok');
    await fetchMerged('@torvalds', 'tok');

    expect(mockListForUser).toHaveBeenCalledTimes(1);
  });

  it('keeps user and org namespaces separate', async () => {
    const { default: fetchMerged } = await loadFresh();
    await fetchMerged('same', 'tok');
    mockListForOrg.mockResolvedValue(page('b'));
    const org = await fetchMerged('org:same', 'tok');

    expect(org.repos).toEqual(['b']);
    expect(mockListForOrg).toHaveBeenCalledTimes(1);
  });

  it('is bounded in size (oldest entries are evicted)', async () => {
    const { MAX_CACHE_ENTRIES, default: fetchMerged } = await loadFresh();
    for (let index = 0; index <= MAX_CACHE_ENTRIES; index += 1) {
      await fetchMerged(`user${index}`, 'tok');
    }
    const calls = mockListForUser.mock.calls.length;

    expect(calls).toBe(MAX_CACHE_ENTRIES + 1);

    // user0 was the oldest entry and must have been evicted
    await fetchMerged('user0', 'tok');

    expect(mockListForUser.mock.calls.length).toBe(calls + 1);

    // the most recent entry is still cached
    await fetchMerged(`user${MAX_CACHE_ENTRIES}`, 'tok');

    expect(mockListForUser.mock.calls.length).toBe(calls + 1);
  });

  it('does not cache failures', async () => {
    const { default: fetchMerged } = await loadFresh();
    mockGraphql.mockRejectedValueOnce(new Error('network'));

    await expect(fetchMerged('flaky', 'tok')).rejects.toThrow('network');

    const result = await fetchMerged('flaky', 'tok');

    expect(result.repos).toEqual(['a']);
  });
});

describe('fetchMerged upstream errors', () => {
  it('rethrows outages from the listing instead of reporting no repos', async () => {
    const { default: fetchMerged } = await loadFresh();
    const outage = Object.assign(new Error('Bad Gateway'), { status: 502 });
    mockListForUser.mockRejectedValue(outage);

    await expect(fetchMerged('busy', 'tok')).rejects.toBe(outage);
  });

  it('fails when a later page fails rather than returning a partial list', async () => {
    const { default: fetchMerged } = await loadFresh();
    mockListForUser
      .mockResolvedValueOnce({
        ...page('a'),
        headers: {
          link: '<https://api.github.com/x?per_page=100&page=2>; rel="last"',
        },
      })
      .mockRejectedValueOnce(
        Object.assign(new Error('Not Found'), { status: 404 }),
      );

    await expect(fetchMerged('flaky', 'tok')).rejects.toThrow('Not Found');
    expect(mockGraphql).not.toHaveBeenCalled();
  });

  it('wraps an HTTP 429 so reset / Retry-After survive to the handler', async () => {
    const { default: fetchMerged } = await loadFresh();
    const { GitHubRateLimitError } =
      await import('../../../../server/helpers/github/githubSafety');
    mockListForUser.mockRejectedValue(
      Object.assign(new Error('secondary limit'), {
        response: { headers: { 'retry-after': '42' } },
        status: 429,
      }),
    );

    const error = await fetchMerged('busy2', 'tok').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitHubRateLimitError);
    expect((error as { retryAfter?: number }).retryAfter).toBe(42);
  });
});
