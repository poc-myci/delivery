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

/** Everyone who had a hand in a change: who wrote its commits, and who opened its pull requests. */
export function authorsOf(commits: Commit[], pullRequests: { user: { login: string } | null }[]): string[] {
  const authors = commits.filter((commit) => !isMergeByGitHub(commit)).map(({ sha, author }) => {
    // Without an account there is nobody to compare the approver with.
    if (!author) throw new InputError(`The author of commit ${sha} has no GitHub account, so nobody can be ruled out as its author.`);
    return author.login;
  });
  for (const { user } of pullRequests) if (user) authors.push(user.login);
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
  if (valid.length === 0) {
    throw new InputError(`${environment} needs approval by one of its approvers (${team.join(', ')}) who did not write the change (${authors.join(', ')}).`);
  }
  return [...new Set(valid)];
}
