import { useId, type ReactNode } from "react";

/** The folds a page has open: `useCollapsed` on one key, read as the set of open ones. */
export type Folds = {
  collapsed: Set<string>;
  toggle: (id: string) => void;
};

/**
 * A secondary section of a record's page: its heading with a count, closed until it is asked for,
 * so the page reads as a list of what the record has. A page keeps which of its folds are open in
 * this browser, for every record of its kind. A closed fold draws nothing of its section, so what
 * was half typed there goes when it closes.
 */
export function Fold({
  id,
  label,
  count,
  folds,
  level = 3,
  children,
}: {
  id: string;
  label: string;
  /** How many the section holds, where the page knows. */
  count?: number;
  folds: Folds;
  level?: 2 | 3;
  children: ReactNode;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  const open = folds.collapsed.has(id);
  const panel = useId();
  return (
    <section className={"fold" + (open ? " is-open" : "")}>
      <Heading>
        <button
          type="button"
          className="fold-toggle"
          aria-expanded={open}
          aria-controls={open ? panel : undefined}
          onClick={() => folds.toggle(id)}
        >
          <span className="fold-mark" aria-hidden="true" />
          {label}
          {count !== undefined && (
            <>
              {" "}
              <span className="count">{count}</span>
            </>
          )}
        </button>
      </Heading>
      {open && (
        <div className="fold-body" id={panel}>
          {children}
        </div>
      )}
    </section>
  );
}
