export function mount(
  host: HTMLElement,
  doc: unknown,
  config: {
    source: string;
    draft: boolean;
    discard: () => void;
    stash: (doc: unknown) => void;
    focus?: string;
    save?: (document: unknown) => Promise<number>;
  },
): () => void;
export function thumbnail(host: HTMLElement, doc: unknown): void;
