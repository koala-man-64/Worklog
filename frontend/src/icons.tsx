import type { ReactNode } from "react";

// One stroke icon set, drawn on a 24px grid in the current text colour.
const shapes = {
  today: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  work: (
    <>
      <path d="M9 6h11M9 12h11M9 18h11" />
      <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth={3} />
    </>
  ),
  tickets: (
    <>
      <path d="M3.5 7.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v2a2.5 2.5 0 0 0 0 5v2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-2a2.5 2.5 0 0 0 0-5z" />
      <path d="M14.5 5.5v13" strokeDasharray="1.5 2" />
    </>
  ),
  reminders: (
    <>
      <path d="M6 11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z" />
      <path d="M10 20.5a2 2 0 0 0 4 0M12 5V3.5" />
    </>
  ),
  roadmaps: (
    <>
      <circle cx="6" cy="5" r="2" />
      <circle cx="18" cy="19" r="2" />
      <path d="M6 7v4a3 3 0 0 0 3 3h6a3 3 0 0 1 3 3" />
    </>
  ),
  diagrams: (
    <>
      <rect x="8.5" y="3.5" width="7" height="5" rx="1" />
      <rect x="3" y="15.5" width="7" height="5" rx="1" />
      <rect x="14" y="15.5" width="7" height="5" rx="1" />
      <path d="M12 8.5V12M6.5 15.5V12h11v3.5" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20a6 6 0 0 1 12 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.4a6 6 0 0 1 3 5.6" />
    </>
  ),
  resources: (
    <>
      <path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" />
      <path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" />
    </>
  ),
  agents: (
    <>
      <rect x="4.5" y="8" width="15" height="11.5" rx="2.5" />
      <path d="M12 8V5" />
      <circle cx="12" cy="3.75" r="1.25" />
      <path d="M9.5 13.5h.01M14.5 13.5h.01" strokeWidth={3} />
    </>
  ),
  chats: (
    <>
      <path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-4 4v-4a2 2 0 0 1-2-2z" />
      <path d="M8 8.5h8M8 11.5h5" />
    </>
  ),
  live: (
    <>
      <circle cx="5" cy="12" r="2.25" />
      <circle cx="12" cy="12" r="2.75" />
      <circle cx="19" cy="12" r="2.25" />
      <path d="M7.25 12h1.5l1.35-2.8 2.7 5.6 1.3-2.8h2.65" />
    </>
  ),
  review: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12.5l2.5 2.5 4.5-5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.5-4.5" />
    </>
  ),
  usage: (
    <>
      <path d="M4 20h16" />
      <path d="M7 16.5v-4M12 16.5V5.5M17 16.5v-7" />
    </>
  ),
  guide: (
    <>
      <path d="M12 6.5C10.2 5.2 7.7 4.5 4.5 4.5v13c3.2 0 5.7.7 7.5 2 1.8-1.3 4.3-2 7.5-2v-13c-3.2 0-5.7.7-7.5 2z" />
      <path d="M12 6.5v13" />
    </>
  ),
  expand: <path d="M9 6l6 6-6 6" />,
  collapse: <path d="M6 9l6 6 6-6" />,
  back: <path d="M15 6l-6 6 6 6" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  grip: (
    <path
      d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"
      strokeWidth={3}
    />
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof shapes;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  );
}
