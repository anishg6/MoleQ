/** Minimal stroke icons (original, 24×24 grid). Decorative: pair with visible text or aria-label. */
import type { ReactNode } from 'react';

const Svg = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const IconSelect = () => <Svg><path d="M5 3l14 8-6 1.5L10 19z" /></Svg>;
export const IconAtom = () => <Svg><circle cx="12" cy="12" r="5" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2" /></Svg>;
export const IconBond = () => <Svg><circle cx="6" cy="18" r="3" /><circle cx="18" cy="6" r="3" /><path d="M8.2 15.8l7.6-7.6" /></Svg>;
/** A unit cell with atoms at its corners and centre: lattice tool. */
export const IconLattice = () => <Svg><path d="M8 5h11l-3 14H5z" /><circle cx="8" cy="5" r="1.7" /><circle cx="19" cy="5" r="1.7" /><circle cx="16" cy="19" r="1.7" /><circle cx="5" cy="19" r="1.7" /><circle cx="12" cy="12" r="1.7" /></Svg>;
/** Cells with one filled: paint cells of a lattice. */
export const IconPaintCells = () => <Svg><path d="M4 4h16v16H4zM12 4v16M4 12h16" /><path d="M5.6 13.6h4.8v4.8H5.6z" fill="currentColor" stroke="none" /></Svg>;
export const IconHydrogen = () => <Svg><circle cx="12" cy="12" r="3.5" /><path d="M12 8.5V3M8.9 13.8l-4.6 2.7M15.1 13.8l4.6 2.7" /><circle cx="12" cy="3" r="1" /></Svg>;
export const IconTrash = () => <Svg><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></Svg>;
export const IconUndo = () => <Svg><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></Svg>;
export const IconRedo = () => <Svg><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 000 12h3" /></Svg>;
export const IconFit = () => <Svg><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><circle cx="12" cy="12" r="2.5" /></Svg>;
export const IconLabel = () => <Svg><path d="M4 7V4h16v3M9 20h6M12 4v16" /></Svg>;
export const IconGrid = () => <Svg><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></Svg>;
export const IconSubgrid = () => (
  <Svg><rect x="3.5" y="3.5" width="17" height="17" rx="1.5" /><path d="M12 3.5v17M3.5 12h17" /><path d="M7.75 3.5v17M16.25 3.5v17M3.5 7.75h17M3.5 16.25h17" strokeWidth="0.9" opacity=".55" /></Svg>
);
/** Two lobes about a center: orbital overlay. */
export const IconAngle = () => <Svg><path d="M4 20h16M4 20L14.5 5.5" /><path d="M11 20A7 7 0 0 0 8.1 14.3" /></Svg>;
export const IconNew = () => <Svg><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M12 11v6M9 14h6" /></Svg>;
export const IconOpen = () => <Svg><path d="M3 6h6l2 2h10v11H3z" /></Svg>;
export const IconSave = () => <Svg><path d="M5 3h12l4 4v14H5z" /><path d="M8 3v6h8V3M8 21v-7h8v7" /></Svg>;
export const IconImport = () => <Svg><path d="M12 3v12M7 10l5 5 5-5M4 21h16" /></Svg>;
export const IconExport = () => <Svg><path d="M12 15V3M7 8l5-5 5 5M4 21h16" /></Svg>;
export const IconHelp = () => <Svg><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17h.01" /></Svg>;
export const IconPanel = () => <Svg><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></Svg>;
export const IconChevron = ({ up }: { up?: boolean }) => <Svg><path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></Svg>;
export const IconX = () => <Svg><path d="M6 6l12 12M18 6L6 18" /></Svg>;
export const Logo = () => (
  <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="10" cy="16" r="6" fill="#8B7CF6" /><circle cx="23" cy="16" r="5" fill="#54D6B0" /><rect x="14" y="14.5" width="6" height="3" fill="#A1AEC2" />
  </svg>
);
