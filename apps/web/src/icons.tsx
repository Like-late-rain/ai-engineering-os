type IconName =
  | 'workspace'
  | 'browser'
  | 'server'
  | 'team'
  | 'execution'
  | 'verify'
  | 'refresh'
  | 'plus'
  | 'minus'
  | 'center'
  | 'move'
  | 'close'
  | 'arrow'
  | 'lock';

export function Icon({ name, size = 20 }: { readonly name: IconName; readonly size?: number }) {
  const drawings = {
    workspace: (
      <>
        <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" />
        <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
      </>
    ),
    browser: (
      <>
        <rect x="3" y="4" width="18" height="15" rx="3" />
        <path d="M3 9h18M7 6.5h.01M10 6.5h.01M8 22h8" />
      </>
    ),
    server: (
      <>
        <rect x="4" y="3" width="16" height="7" rx="2" />
        <rect x="4" y="14" width="16" height="7" rx="2" />
        <path d="M8 6.5h.01M8 17.5h.01M12 6.5h5M12 17.5h5M12 10v4" />
      </>
    ),
    team: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 21v-3a6 6 0 0 1 12 0v3M17 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 4v2" />
      </>
    ),
    execution: (
      <>
        <path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 18" />
      </>
    ),
    verify: (
      <>
        <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    minus: <path d="M5 12h14" />,
    center: (
      <>
        <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
        <rect x="8" y="8" width="8" height="8" rx="1" />
      </>
    ),
    move: (
      <>
        <path d="M12 2v20M2 12h20m-13-7 3-3 3 3M5 9l-3 3 3 3m4 4 3 3 3-3m4-10 3 3-3 3" />
      </>
    ),
    close: <path d="m6 6 12 12M6 18 18 6" />,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    lock: (
      <>
        <rect x="5" y="10" width="14" height="11" rx="3" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {drawings[name]}
    </svg>
  );
}
