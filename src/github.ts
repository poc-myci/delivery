/** The few calls to GitHub's API that promotion needs. */
export interface GitHub {
  get<T>(path: string): Promise<T>;
  /** Undefined when it does not exist. */
  find<T>(path: string): Promise<T | undefined>;
  put<T>(path: string, body: object): Promise<T>;
}

export function github(token: string, api: string, request: typeof fetch = fetch): GitHub {
  const call = (path: string, init: RequestInit = {}) =>
    request(`${api}${path}`, {
      ...init,
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(30_000),
    });
  const fail = async (path: string, response: Response): Promise<never> => {
    throw new Error(`GitHub answered ${response.status} for ${path}: ${(await response.text()).slice(0, 500)}`);
  };
  return {
    async get<T>(path: string) {
      const response = await call(path);
      return response.ok ? ((await response.json()) as T) : fail(path, response);
    },
    async find<T>(path: string) {
      const response = await call(path);
      if (response.status === 404) return undefined;
      return response.ok ? ((await response.json()) as T) : fail(path, response);
    },
    async put<T>(path: string, body: object) {
      const response = await call(path, { method: 'PUT', body: JSON.stringify(body) });
      return response.ok ? ((await response.json()) as T) : fail(path, response);
    },
  };
}
