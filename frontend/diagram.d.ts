export function mount(
  host: HTMLElement,
  doc: unknown,
  config: {
    source: string;
    draft: boolean;
    discard: () => void;
    stash: (doc: unknown) => void;
    focus?: string;
    /** How a link to a Worklog record reads; without it a link shows the record's address. */
    refLabel?: (ref: string) => string;
    save?: (document: unknown) => Promise<number>;
  },
): () => void;
export function thumbnail(host: HTMLElement, doc: unknown): void;
export const themes: Record<"light" | "dark", Record<string, string>>;
