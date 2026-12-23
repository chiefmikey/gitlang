import { Octokit } from '@octokit/rest';

import {
  isNotFoundError,
  isRateLimitError,
  isValidLogin,
  parseOwnerName,
} from '../validation';
import {
  GitHubRateLimitError,
  MAX_CONCURRENCY,
  MAX_REPO_PAGES,
  REPOS_PER_PAGE,
  toRateLimitError,
} from './githubSafety';

interface LanguageEdge {
  size: number;
  node: { name: string };
}

interface ListedRepo {
  fork?: boolean;
  name: string;
  node_id: string;
}

interface LanguagesResponse {
  nodes: ({ languages?: { edges: LanguageEdge[] } | null } | null)[];
}

interface MergedResult {
  repos: string[];
  langs: Record<string, number>[];
}

const CACHE_TTL_MS = 5 * 60 * 1000;
// Bounded so that an attacker cycling through account names cannot grow the
// per-container cache without limit.
const MAX_CACHE_ENTRIES = 200;
// Bounding the page count caps the cost of a single request for a huge account.
const MAX_PAGES = MAX_REPO_PAGES;
// Repositories per language lookup. Looking up 100 at a time, or paging them
// one GraphQL query after another, overruns the Lambda timeout on big accounts.
const LANGUAGES_BATCH_SIZE = 50;
const cache = new Map<string, { data: MergedResult; expires: number }>();

const LANGUAGES_QUERY = `
  query($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Repository {
        languages(first: 20, orderBy: {field: SIZE, direction: DESC}) {
          edges {
            size
            node { name }
          }
        }
      }
    }
  }
`;

const edgesToLangs = (edges: LanguageEdge[]): Record<string, number> => {
  const result: Record<string, number> = {};
  for (const edge of edges) {
    result[edge.node.name] = edge.size;
  }
  return result;
};

// Runs `task` over `items` with at most MAX_CONCURRENCY in flight, returning
// results in input order. Nothing new is started once a task has failed.
const mapConcurrent = async <TItem, TResult>(
  items: TItem[],
  task: (item: TItem) => Promise<TResult>,
): Promise<TResult[]> => {
  const results: TResult[] = [];
  const state = { failed: false, next: 0 };

  const worker = async (): Promise<void> => {
    while (!state.failed && state.next < items.length) {
      const index = state.next;
      state.next += 1;
      results[index] = await task(items[index]).catch((error: unknown) => {
        state.failed = true;
        throw error;
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENCY, items.length) }, worker),
  );
  return results;
};

const listPage = async (
  octokit: Octokit,
  name: string,
  isOrg: boolean,
  page: number,
): Promise<{ data: ListedRepo[]; link: string }> => {
  const options = {
    direction: 'desc',
    // Older repos otherwise list with a legacy node_id that GraphQL deprecates.
    headers: { 'x-github-next-global-id': '1' },
    page,
    per_page: REPOS_PER_PAGE,
    sort: 'updated',
  } as const;
  const { data, headers } = isOrg
    ? await octokit.rest.repos.listForOrg({
        ...options,
        org: name,
        type: 'public',
      })
    : await octokit.rest.repos.listForUser({
        ...options,
        type: 'owner',
        username: name,
      });
  return { data, link: headers.link ?? '' };
};

const listRepos = async (
  octokit: Octokit,
  name: string,
  isOrg: boolean,
): Promise<ListedRepo[]> => {
  let first: { data: ListedRepo[]; link: string };
  try {
    first = await listPage(octokit, name, isOrg, 1);
  } catch (error) {
    // An unknown account means "no repositories", not a server failure.
    if (isNotFoundError(error)) {
      return [];
    }
    throw error;
  }

  // GitHub omits the Link header when everything fits on one page.
  const lastPage = Number(
    /[&?]page=(\d+)[^>]*>;\s*rel="last"/u.exec(first.link)?.[1] ?? 1,
  );
  if (lastPage > MAX_PAGES) {
    console.warn(
      `merged: truncated ${name} at ${String(MAX_PAGES * REPOS_PER_PAGE)} repositories`,
    );
  }
  const rest = await mapConcurrent(
    Array.from(
      { length: Math.min(lastPage, MAX_PAGES) - 1 },
      (_, index) => index + 2,
    ),
    async (page) => listPage(octokit, name, isOrg, page),
  );

  // A repo updated while the pages are being read can shift onto a second page.
  const unique = new Map(
    [first, ...rest]
      .flatMap(({ data }) => data)
      .map((repo) => [repo.node_id, repo]),
  );
  return [...unique.values()];
};

// GraphQL reports an exhausted quota as an HTTP 200 carrying a RATE_LIMITED
// error, which the status-based check in toRateLimitError cannot see.
const toGraphqlRateLimitError = (
  error: unknown,
): GitHubRateLimitError | undefined => {
  if (!(error instanceof Error) || !isRateLimitError(error)) {
    return undefined;
  }
  const { headers, message }: Error & { headers?: Record<string, string> } =
    error;
  const reset = Number(headers?.['x-ratelimit-reset']);
  return new GitHubRateLimitError(
    message,
    429,
    Number.isFinite(reset) ? reset : undefined,
  );
};

// A repo deleted or made private since it was listed comes back as a null node
// alongside a NOT_FOUND error; the rest of the batch is still good.
const partialData = (error: unknown): LanguagesResponse | undefined => {
  const { data, errors } = (error ?? {}) as {
    data?: LanguagesResponse;
    errors?: { type?: string }[];
  };
  return errors?.every(({ type }) => type === 'NOT_FOUND') === true
    ? data
    : undefined;
};

const fetchLanguages = async (
  octokit: Octokit,
  ids: string[],
): Promise<Record<string, number>[]> => {
  let response: LanguagesResponse;
  try {
    response = await octokit.graphql(LANGUAGES_QUERY, { ids });
  } catch (error) {
    const partial = partialData(error);
    if (partial === undefined) {
      throw toGraphqlRateLimitError(error) ?? error;
    }
    response = partial;
  }
  return response.nodes.map((node) =>
    edgesToLangs(node?.languages?.edges ?? []),
  );
};

const fetchRepoLanguages = async (
  octokit: Octokit,
  name: string,
  isOrg: boolean,
): Promise<MergedResult> => {
  try {
    const listed = await listRepos(octokit, name, isOrg);
    const owned = listed.filter((repo) => repo.fork !== true);
    const ids = owned.map((repo) => repo.node_id);
    const batches = await mapConcurrent(
      Array.from(
        { length: Math.ceil(ids.length / LANGUAGES_BATCH_SIZE) },
        (_, index) =>
          ids.slice(
            index * LANGUAGES_BATCH_SIZE,
            (index + 1) * LANGUAGES_BATCH_SIZE,
          ),
      ),
      async (batch) => fetchLanguages(octokit, batch),
    );
    return { langs: batches.flat(), repos: owned.map((repo) => repo.name) };
  } catch (error) {
    // Preserve reset / Retry-After so the handler can pass them to the client.
    throw toRateLimitError(error) ?? error;
  }
};

const cacheKey = (isOrg: boolean, name: string): string =>
  `${isOrg ? 'org' : 'user'}:${name.toLowerCase()}`;

const storeInCache = (key: string, data: MergedResult): void => {
  const now = Date.now();
  // Re-insert so Map iteration order reflects recency of the write.
  cache.delete(key);
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [entryKey, entry] of cache) {
      if (entry.expires <= now) {
        cache.delete(entryKey);
      }
    }
  }
  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done === true) {
      break;
    }
    cache.delete(oldest.value);
  }
  cache.set(key, { data, expires: now + CACHE_TTL_MS });
};

const fetchMerged = async (
  username: string,
  token: string,
): Promise<MergedResult> => {
  if (token === '') {
    return { langs: [], repos: [] };
  }

  const { isOrg, name } = parseOwnerName(username);
  if (!isValidLogin(name)) {
    return { langs: [], repos: [] };
  }

  // GitHub logins are case-insensitive, so normalize to stop case variants
  // from bypassing the cache.
  const key = cacheKey(isOrg, name);
  const cached = cache.get(key);
  if (cached !== undefined && cached.expires > Date.now()) {
    return cached.data;
  }

  const octokit = new Octokit({ auth: token });
  const result = await fetchRepoLanguages(octokit, name, isOrg);
  storeInCache(key, result);

  return result;
};

export { parseOwnerName } from '../validation';
export { edgesToLangs, MAX_CACHE_ENTRIES, MAX_PAGES };
export default fetchMerged;
