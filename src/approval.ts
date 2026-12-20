import { InputError } from './schema.ts';

/** One entry of a run's review history, as GitHub returns it. */
export interface Review {
  state: string;
  user: { login: string } | null;
  environments: { name: string }[];
}

interface Account {
  login: string;
  type?: string;
}

/** A commit, as GitHub returns it. author is null when its email belongs to no account. */
export interface Commit {
  sha: string;
  author: Account | null;
  committer: Account | null;
  parents: unknown[];
  commit: { verification?: { verified: boolean } };
}

/** GitHub made this merge. It can still hold changes of a person, who solved a conflict on the website. See merges.ts. */
export const isMergeByGitHub = ({ parents, committer, commit }: Commit): boolean =>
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

/** Bots that decide themselves what they write. Any other bot writes what somebody told it to, and does not say who. */
const BOTS: readonly string[] = ['dependabot[bot]'];

/** Commits of a bot count only in a pull request that the same bot opened. */
function requirePerson({ sha, author, committer }: Commit, openers: string[]): void {
  for (const account of [author, committer]) {
    if (!account || (account.type !== 'Bot' && !account.login.endsWith('[bot]'))) continue;
    if (BOTS.includes(account.login) && openers.includes(account.login)) continue;
    throw new InputError(`Commit ${sha} was made by ${account.login}, so nobody can tell which person wrote it. Make the change again under your own name.`);
  }
}

/**
 * Who wrote a commit, and who made it: one person can commit under the name of another. Nobody wrote a merge
 * that is in clean. openers are whoever opened its pull request.
 */
export function peopleOf(commits: Commit[], clean: ReadonlySet<string>, openers: string[] = []): string[] {
  commits.forEach(requireSignature);
  const written = commits.filter(({ sha }) => !clean.has(sha));
  written.forEach((commit) => requirePerson(commit, openers));
  return [...new Set(
    written
      .flatMap(({ sha, author, committer }) => [loginOf(author, 'author', sha), loginOf(committer, 'committer', sha)])
      .filter((login) => login !== 'web-flow'), // GitHub itself, for a commit made on its website
  )];
}

/**
 * Everyone who had a hand in a change. A squash keeps one author of a pull request, so the commits
 * that were pushed to it count too.
 */
export function authorsOf(changes: { commit: Commit; pulls: MergedPull[] }[], clean: ReadonlySet<string>): string[] {
  const authors = changes.flatMap(({ commit, pulls }) => {
    requireSignature(commit);
    const openers = pulls.flatMap(({ user }) => (user ? [user.login] : []));
    if (!clean.has(commit.sha)) requirePerson(commit, openers);
    // The committer of a commit from a pull request may be whoever merged it, who wrote nothing.
    const own = pulls.length === 0 ? peopleOf([commit], clean) : clean.has(commit.sha) ? [] : [loginOf(commit.author, 'author', commit.sha)];
    return [...own, ...openers, ...pulls.flatMap(({ user, commits }) => peopleOf(commits, clean, user ? [user.login] : []))];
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
  if (valid.length === 0) {
    // GitHub keeps no approval when only failed jobs run again.
    const forgotten = history.length === 0 ? ` If it was approved before, run the job approve-${environment} again, and not only the failed jobs.` : '';
    throw new InputError(`${environment} needs approval by one of its approvers (${team.join(', ')}) who did not write the change (${authors.join(', ')}).${forgotten}`);
  }
  return [...new Set(valid)];
}
