import type { ReactNode } from "react";
export function ErrorMessage({ error }: { error: unknown }) {
  return error ? (
    <p className="error" role="alert">
      {error instanceof Error ? error.message : String(error)}
    </p>
  ) : null;
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
/** The record a quick-add form just made, named and linked beside its input (UI roadmap step
 * 2.3): the list keeps its sort, so the new record may land off screen. The status region stays
 * mounted, so each add is announced once; the next add replaces it. */
export function AddedLine({
  added,
}: {
  added: { title: string; href: string } | null;
}) {
  return (
    <p className="added-line" role="status">
      {added && (
        <>
          Added: <a href={added.href}>{added.title}</a>
        </>
      )}
    </p>
  );
}
