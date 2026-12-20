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
    /** Asks for a record to link, given those linked already; answers its path, or null for none. */
    pickRef?: (linked: string[]) => Promise<string | null>;
    refresh?: (document: unknown) => Promise<unknown>;
    save?: (document: unknown, summary?: string) => Promise<number>;
  },
): () => void;
export function thumbnail(host: HTMLElement, doc: unknown): void;
export const themes: Record<"light" | "dark", Record<string, string>>;
export const palette: Record<
  "light" | "dark",
  Record<string, { fill: string; stroke: string; ink: string; badge: string }>
>;
export const catalog: {
  shapes: string[];
  colors: string[];
  lineStyles: string[];
  routings: string[];
  directions: string[];
  categories: Array<{ id: string; label: string }>;
  icons: Array<{
    id: string;
    label: string;
    category: string;
    tags: string;
    accent: string;
  }>;
};
