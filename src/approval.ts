import { InputError } from './schema.ts';

/** One entry of a run's review history, as GitHub returns it. */
export interface Review {
  state: string;
  user: { login: string } | null;
  environments: { name: string }[];
}

/** A commit, as GitHub returns it. author is null when its email belongs to no account. */
export interface Commit {
  sha: string;
  author: { login: string } | null;
  committer: { login: string } | null;
  parents: unknown[];
  commit: { verification?: { verified: boolean } };
}

/** GitHub made this merge itself, so whoever pressed the button wrote nothing. A merge made by hand can hide changes. */
const isMergeByGitHub = ({ parents, committer, commit }: Commit): boolean =>
  parents.length > 1 && committer?.login === 'web-flow' && commit.verification?.verified === true;

/** A pull request that was merged, with the commits that were pushed to it. */
export interface MergedPull {
  user: { login: string } | null;
  commits: Commit[];
}

/** Without a signature, the author of a commit is only a claim: Git accepts any name and address. */
function requireSignature({ sha, commit }: Commit): void {
  if (commit.verification?.verified !== true) {
    throw new InputError(`Commit ${sha} has no signature that GitHub could verify, so nobody can be ruled out as its author. See docs.github.com/authentication/managing-commit-signature-verification.`);
  }
}

/** Without an account there is nobody to compare an approver with. */
function loginOf(user: { login: string } | null, role: string, sha: string): string {
  if (!user) {
    throw new InputError(`The ${role} of commit ${sha} has no GitHub account, so nobody can be ruled out as its author. Its email address must belong to an account: see github.com/settings/emails.`);
  }
  return user.login;
}

/** Who wrote a commit, and who made it: one person can commit under the name of another. */
export function peopleOf(commits: Commit[]): string[] {
  commits.forEach(requireSignature);
  return [...new Set(
    commits
      .filter((commit) => !isMergeByGitHub(commit))
      .flatMap(({ sha, author, committer }) => [loginOf(author, 'author', sha), loginOf(committer, 'committer', sha)])
      .filter((login) => login !== 'web-flow'), // GitHub itself, for a commit made on its website
  )];
}

/**
 * Everyone who had a hand in a change. A squash keeps one author of a pull request, so the commits
 * that were pushed to it count too.
 */
export function authorsOf(changes: { commit: Commit; pulls: MergedPull[] }[]): string[] {
  const authors = changes.flatMap(({ commit, pulls }) => {
    requireSignature(commit);
    // The committer of a commit from a pull request may be whoever merged it, who wrote nothing.
    const own = pulls.length === 0 ? peopleOf([commit]) : isMergeByGitHub(commit) ? [] : [loginOf(commit.author, 'author', commit.sha)];
    return [...own, ...pulls.flatMap(({ user, commits }) => [...(user ? [user.login] : []), ...peopleOf(commits)])];
  });
  return [...new Set(authors)];
}

/** The people whose approval counts. Throws when there are none. */
export function approversOf(environment: string, team: string[], authors: string[], history: Review[]): string[] {
  // GitHub does not tell logins apart by case.
  const has = (logins: string[], login: string) => logins.some((other) => other.toLowerCase() === login.toLowerCase());
  const valid = history
    .filter(({ state, environments }) => state === 'approved' && environments.some(({ name }) => name === environment))
    .flatMap(({ user }) => (user ? [user.login] : []))
    .filter((login) => has(team, login) && !has(authors, login));
  // GitHub keeps no approval when only failed jobs run again.
  if (history.length === 0) throw new InputError(`Nobody has approved this attempt for ${environment}. Run the job approve-${environment} again, and not only the failed jobs.`);
  if (valid.length === 0) {
    throw new InputError(`${environment} needs approval by one of its approvers (${team.join(', ')}) who did not write the change (${authors.join(', ')}).`);
  }
  return [...new Set(valid)];
}
