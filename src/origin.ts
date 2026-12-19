import type { GitHub } from './github.ts';

/**
 * The protected branch that has a commit in its ancestry: main, or one that begins with "release/".
 * Undefined when there is none, and then the commit must not reach prod.
 */
export async function originOf(api: GitHub, repo: string, commit: string): Promise<string | undefined> {
  const releases = await api.get<{ ref: string; object: { sha: string } }[]>(`/repos/${repo}/git/matching-refs/heads/release/?per_page=100`);
  const branches = [{ name: 'main', head: 'main' }, ...releases.map(({ ref, object }) => ({ name: ref.replace('refs/heads/', ''), head: object.sha }))];
  for (const { name, head } of branches) {
    const { status } = await api.get<{ status: string }>(`/repos/${repo}/compare/${commit}...${head}`);
    if (status === 'ahead' || status === 'identical') return name;
  }
  return undefined;
}
