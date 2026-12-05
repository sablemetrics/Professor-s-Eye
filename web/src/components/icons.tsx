import { useEffect, useState, type SVGProps } from 'react';

/** Small stroke icons (24×24 grid), inherit currentColor. */
const Icon = ({ d, ...props }: SVGProps<SVGSVGElement> & { d: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...props}
  >
    <path d={d} />
  </svg>
);

type P = SVGProps<SVGSVGElement>;
export const MetaIcon = (p: P) => <Icon d="M4 20V10m6 10V4m6 16v-7m4 7H2" {...p} />;
export const PokemonIcon = (p: P) => (
  <Icon
    d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-9 9h6m6 0h6m-6 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
    {...p}
  />
);
export const TrophyIcon = (p: P) => (
  <Icon
    d="M8 4h8v5a4 4 0 0 1-8 0V4Zm0 2H4a3 3 0 0 0 4 4m8-4h4a3 3 0 0 1-4 4m-4 3v4m-4 3h8m-6-3h4"
    {...p}
  />
);
export const CalcIcon = (p: P) => (
  <Icon
    d="M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm2 4h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"
    {...p}
  />
);
export const LearnIcon = (p: P) => (
  <Icon
    d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0zM22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5"
    {...p}
  />
);
export const PracticeIcon = (p: P) => (
  <Icon d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 3v3M12 18v3M3 12h3M18 12h3" {...p} />
);
export const BuilderIcon = (p: P) => (
  <Icon d="M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm13 0v6m-3-3h6" {...p} />
);
export const ToolsIcon = (p: P) => (
  <Icon d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3.6 17.4a2 2 0 0 0 2.8 2.8l5.7-5.7a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.5-.3-.3-2.5 2.6-2.6Z" {...p} />
);
export const SimIcon = (p: P) => (
  <Icon d="M9 3h6M10 3v5l-4.6 8.4A2 2 0 0 0 7.2 19.5h9.6a2 2 0 0 0 1.8-3.1L14 8V3M7.5 14h9" {...p} />
);
export const FolderIcon = (p: P) => (
  <Icon d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" {...p} />
);
export const SunIcon = (p: P) => (
  <Icon
    d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-5v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"
    {...p}
  />
);
export const MoonIcon = (p: P) => <Icon d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" {...p} />;

/** Pokéball mark for the app logo. */
export const SearchIcon = (p: P) => (
  <Icon d="M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Zm5.3-2.2L21 21" {...p} />
);
export const CloseIcon = (p: P) => <Icon d="M6 6l12 12M18 6 6 18" {...p} />;
export const GearIcon = (p: P) => (
  <Icon
    d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z"
    {...p}
  />
);
export const RefreshIcon = (p: P) => (
  <Icon d="M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4m-4 5a8 8 0 0 0 14.9 3.9M20 20v-4h-4" {...p} />
);
export const UserIcon = (p: P) => (
  <Icon d="M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0" {...p} />
);
export const ChevronIcon = (p: P) => <Icon d="M9 6l6 6-6 6" {...p} />;
export const BagIcon = (p: P) => (
  <Icon d="M5 8h14l-1 12H6L5 8Zm4 0V6a3 3 0 0 1 6 0v2" {...p} />
);
export const HeartIcon = (p: P) => (
  <Icon d="M12 20s-7-4.4-9-9a4.6 4.6 0 0 1 9-2.4A4.6 4.6 0 0 1 21 11c-2 4.6-9 9-9 9Z" {...p} />
);
export const LinkIcon = (p: P) => (
  <Icon d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" {...p} />
);
export const MailIcon = (p: P) => (
  <Icon d="M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm0 1 8 6 8-6" {...p} />
);
export const GlobeIcon = (p: P) => (
  <Icon d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-9 9h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" {...p} />
);

/** The Database section: a computer (the app's storage box). */
/** Seconds between the Database icon's shifty glances: rare, at random (an easter egg, not a loop). */
export const SHIFTY_MIN = 45;
export const SHIFTY_MAX = 240;
const shiftyDelay = () => (SHIFTY_MIN + Math.random() * (SHIFTY_MAX - SHIFTY_MIN)) * 1000;

/**
 * The Database section: a computer (the app's storage box) with two little eyes on its screen. Now and
 * then, at random, the eyes dart side to side (.bp-shifty in index.css; off with "reduce motion", and
 * never while the tab is hidden).
 */
export const ComputerIcon = (p: P) => {
  const [glance, setGlance] = useState(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(() => {
        if (!document.hidden) setGlance((g) => g + 1);
        next();
      }, shiftyDelay());
    };
    next();
    return () => clearTimeout(t);
  }, []);
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...p}
    >
      <path d="M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 20h6m-3-4v4" />
      {/* key: a new glance restarts the animation */}
      <path key={glance} className={glance ? 'bp-shifty' : undefined} d="M10 10.5l1-1 1 1-1 1-1-1Zm4 0 1-1 1 1-1 1-1-1" />
    </svg>
  );
};

/**
 * The Sablemetrics logo (also the web and Mac app icons, scripts/mac/icon.svg): a purple computer whose dark
 * screen shows a jagged gem-cyan grin, with a ruby power light. Fixed colours, so it reads in both themes.
 */
export const AppLogo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
    <rect x="2" y="5" width="28" height="19.5" rx="3" fill="#5a3f8f" />
    <rect x="4.5" y="7.3" width="23" height="14" rx="1.6" fill="#0f0b18" />
    <path d="M9 11.4Q16 12.4 23 11.4Q21.7 17.4 16 17.6Q10.3 17.4 9 11.4Z" fill="#5ce8f2" />
    <path d="M9.7 13.7L11.1 12.6L12.6 14L14.3 12.7L16 14.1L17.7 12.7L19.4 14L20.9 12.6L22.3 13.7" fill="none" stroke="#0f0b18" strokeWidth="0.7" strokeLinejoin="miter" />
    <circle cx="16" cy="22.9" r="0.9" fill="#ff4d94" />
    <path d="M13.3 24.5h5.4l1 3h-7.4z" fill="#432d6e" />
    <rect x="10" y="27" width="12" height="2" rx="1" fill="#5a3f8f" />
  </svg>
);

/*
 * Sub-category icons: one per tab in each section's tab bar (Meta, Events, Learn, Practice, Tools, Settings;
 * the Database tabs use the dex pictures in Sprite.tsx). Each is unique across the app, so a tab is
 * recognisable at a glance.
 */
// Meta
export const OverviewIcon = (p: P) => <Icon d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z" {...p} />;
export const WhatWinsIcon = (p: P) => (
  <Icon d="M12 3l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 16.4l-5.3 2.7 1-5.8-4.2-4.1 5.9-.9L12 3Z" {...p} />
);
export const MechanicIcon = (p: P) => <Icon d="M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2Z" {...p} />;
export const TrendsIcon = (p: P) => <Icon d="M3 17l6-6 4 4 8-8m-6 0h6v6" {...p} />;
export const ForecastIcon = (p: P) => (
  <Icon d="M12 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM6 21h12M8.5 16.2 7.5 21m8-4.8 1 4.8M9 9a3 3 0 0 1 3-3" {...p} />
);
export const CompareIcon = (p: P) => (
  <Icon d="M12 3v18m-5 0h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0L5 7Zm14 0-3 7a3 3 0 0 0 6 0l-3-7Z" {...p} />
);
export const ArchetypesIcon = (p: P) => <Icon d="M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5" {...p} />;
export const MatchupsIcon = (p: P) => (
  <Icon d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6m-3 3 4 4m-1 1 2-2M14.5 6.5 18 3h3v3l-3.5 3.5M5 14l4 4m-2-1-3 3m-1-1 2 2" {...p} />
);
export const BaseMechanicsIcon = (p: P) => <Icon d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12v9m0-9L4 7.5" {...p} />;
export const ChangesIcon = (p: P) => <Icon d="M7 4 3 8l4 4M3 8h14m0 12 4-4-4-4m4 4H7" {...p} />;
export const CrownIcon = (p: P) => <Icon d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8Z" {...p} />;
export const DiversityIcon = (p: P) => (
  <Icon d="M21 12A9 9 0 1 1 12 3v9h9ZM15 3.5A9 9 0 0 1 20.5 9H15V3.5Z" {...p} />
);
export const GaugeIcon = (p: P) => <Icon d="M4 18a9 9 0 1 1 16 0m-8-4 4-5m-4 5h.01" {...p} />;
export const RoleTagIcon = (p: P) => <Icon d="M3 12V4h8l10 10-8 8L3 12Zm4.5-4.5h.01" {...p} />;
export const MedalIcon = (p: P) => (
  <Icon d="M7 3l3 6.5M17 3l-3 6.5M12 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Zm0-7.5v4" {...p} />
);
export const UsersIcon = (p: P) => (
  <Icon d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7m2 3.5a7 7 0 0 1 4 6" {...p} />
);
// Events
export const PodiumIcon = (p: P) => <Icon d="M2 21h20M9 21V8h6v13M3 21v-8h6m6 8v-6h6v6" {...p} />;
export const TeamSearchIcon = (p: P) => (
  <Icon d="M3 6h9M3 12h5m-5 6h5m7.5-1a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm2.5-1 3 3" {...p} />
);
export const TrainerCardIcon = (p: P) => (
  <Icon d="M3 5h18v14H3zM9 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm-3.5 5a3.5 3.5 0 0 1 7 0M15 9h3m-3 4h3" {...p} />
);
// Learn
export const BookIcon = (p: P) => <Icon d="M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2V5Zm0 14a2 2 0 0 1 2-2h14M8 7h8" {...p} />;
export const TypeChartIcon = (p: P) => <Icon d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18m6-18v18" {...p} />;
export const FormulaIcon = (p: P) => <Icon d="M18 5H6l6 7-6 7h12" {...p} />;
// Practice
export const BoltIcon = (p: P) => <Icon d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" {...p} />;
export const BurstIcon = (p: P) => (
  <Icon d="M12 2l2 5 5-2-2 5 5 2-5 2 2 5-5-2-2 5-2-5-5 2 2-5-5-2 5-2-2-5 5 2 2-5Z" {...p} />
);
export const QuizIcon = (p: P) => (
  <Icon d="M4 4h16v16H4zm5.5 5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6m0 3h.01" {...p} />
);
export const FlameIcon = (p: P) => (
  <Icon d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-1 2-2 3-3 3 0-2 0-4-1-6-2 3-4 6-4 12a6 6 0 0 0 6 6Z" {...p} />
);
export const DiceIcon = (p: P) => (
  <Icon d="M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2.5 4.5h.01m7 0h.01M12 12h.01m-3.5 3.5h.01m7 0h.01" {...p} />
);
export const BookmarkIcon = (p: P) => <Icon d="M6 3h12v18l-6-4-6 4V3Z" {...p} />;
// Tools (Team Builder and Damage Calc use BuilderIcon and CalcIcon)
export const VersusIcon = (p: P) => (
  <Icon d="M3 5l4 14 4-14m10 2a3 3 0 0 0-3-2h-1a3 3 0 0 0 0 6h1a3 3 0 0 1 0 6h-1a3 3 0 0 1-3-2" {...p} />
);
export const SpreadIcon = (p: P) => <Icon d="M4 5h16M4 10h12M4 15h8M4 20h4" {...p} />;
export const HourglassIcon = (p: P) => (
  <Icon d="M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9" {...p} />
);
export const CompassIcon = (p: P) => (
  <Icon d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.5 5.5-2 5-5 2 2-5 5-2Z" {...p} />
);
export const SkullIcon = (p: P) => (
  <Icon d="M12 3a7 7 0 0 0-7 7c0 2.5 1.3 4.2 3 5.2V19h8v-3.8c1.7-1 3-2.7 3-5.2a7 7 0 0 0-7-7ZM9 11h.01M15 11h.01M10 19v2m4-2v2" {...p} />
);
export const ShieldCheckIcon = (p: P) => (
  <Icon d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3Zm-3 9 2 2 4-4" {...p} />
);
export const CastleIcon = (p: P) => (
  <Icon d="M4 21V9l2-1V4h3v2h2V4h2v2h2V4h3v4l2 1v12H4Zm6 0v-4a2 2 0 0 1 4 0v4" {...p} />
);
export const TargetArrowIcon = (p: P) => (
  <Icon d="M12 12l9-9m-5 0h5v5M12 7a5 5 0 1 0 5 5m-5-9a9 9 0 1 0 9 9" {...p} />
);
export const FastForwardIcon = (p: P) => <Icon d="M4 6l7 6-7 6V6Zm9 0 7 6-7 6V6Z" {...p} />;
// Settings
export const DatabaseIcon = (p: P) => (
  <Icon d="M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3ZM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" {...p} />
);
export const CalendarIcon = (p: P) => <Icon d="M4 5h16v16H4zM4 10h16M8 3v4m8-4v4" {...p} />;
export const ImageIcon = (p: P) => <Icon d="M4 4h16v16H4zm0 12 5-5 4 4 3-3 4 4M15 8.5h.01" {...p} />;
export const SlidersIcon = (p: P) => (
  <Icon d="M4 6h9m4 0h3M15 4v4M4 12h3m4 0h9M9 10v4m-5 4h11m4 0h1m-3-2v4" {...p} />
);
export const WindowIcon = (p: P) => <Icon d="M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01" {...p} />;
export const InfoIcon = (p: P) => <Icon d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v5m0-8h.01" {...p} />;
