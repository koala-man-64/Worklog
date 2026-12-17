import type { DiscussedRepository } from "./apiTypes";

export type RepositoryGroup<
  T extends DiscussedRepository = DiscussedRepository,
> = {
  /** The remote's host and owner, lowercased: what the group's repositories share. Empty for none. */
  key: string;
  /** The same as the repositories' own addresses write it, or "No remote". */
  label: string;
  repositories: T[];
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where a remote lives: its identity without the repository's own name, such as `github.com/team`. */
function ownerKey(remoteIdentity: string): string {
  const parts = remoteIdentity.split("/").filter(Boolean);
  parts.pop();
  // Azure DevOps puts `_git` between the project and the repository.
  if (parts[parts.length - 1] === "_git") parts.pop();
  return parts.join("/");
}

/** The owner as an address writes it: an identity is lowercased, and a project's name reads better as given. */
function ownerLabel(key: string, url: string): string {
  return key
    .split("/")
    .map((part) => url.match(new RegExp(escaped(part), "i"))?.[0] ?? part)
    .join("/");
}

/**
 * The index's order: repositories grouped by where their remote lives, the largest group first
 * and those with no remote last. Within a group the foundations come first: by dependency tier,
 * untiered ones after, then by name.
 */
export function repositoryGroups<T extends DiscussedRepository>(
  repositories: T[],
): RepositoryGroup<T>[] {
  const groups = new Map<string, RepositoryGroup<T>>();
  for (const repo of repositories) {
    const key = ownerKey(repo.remoteIdentity ?? "");
    const group = groups.get(key);
    if (group) group.repositories.push(repo);
    else
      groups.set(key, {
        key,
        label: key ? ownerLabel(key, repo.url) : "No remote",
        repositories: [repo],
      });
  }
  for (const group of groups.values())
    group.repositories.sort(
      (a, b) =>
        (a.tier ?? Infinity) - (b.tier ?? Infinity) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
  return [...groups.values()].sort(
    (a, b) =>
      Number(!a.key) - Number(!b.key) ||
      b.repositories.length - a.repositories.length ||
      a.label.localeCompare(b.label),
  );
}
