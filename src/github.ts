import { setTimeout as sleep } from 'node:timers/promises';

/** The few calls to GitHub's API that promotion needs. */
export interface GitHub {
  get<T>(path: string): Promise<T>;
  /** Undefined when it does not exist. */
  find<T>(path: string): Promise<T | undefined>;
  put<T>(path: string, body: object): Promise<T>;
  delete(path: string, body: object): Promise<void>;
}

/** How often to try a write. GitHub refuses it when another app writes to the repo at the same moment. */
const ATTEMPTS = 5;

export function github(token: string, api: string, request: typeof fetch = fetch, pauseMs = 1000): GitHub {
  const call = (path: string, init: RequestInit = {}) =>
    request(`${api}${path}`, {
      ...init,
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(30_000),
    });
  const fail = async (path: string, response: Response): Promise<never> => {
    throw new Error(`GitHub answered ${response.status} for ${path}: ${(await response.text()).slice(0, 500)}`);
  };
  // A file that has changed since it was read is refused each time, because the body says which version it replaces.
  const write = async (path: string, method: string, body: object): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
      const response = await call(path, { method, body: JSON.stringify(body) });
      if (response.ok) return response;
      if (response.status !== 409 || attempt === ATTEMPTS) return fail(path, response);
      await sleep(attempt * pauseMs);
    }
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
      return (await (await write(path, 'PUT', body)).json()) as T;
    },
    async delete(path: string, body: object) {
      await write(path, 'DELETE', body);
    },
  };
}
