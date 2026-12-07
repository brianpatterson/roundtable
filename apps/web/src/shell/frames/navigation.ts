import { Briefcase, CalendarDays, Users, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** One of the app's main pages, as a Frame shows it in its navigation. */
export interface NavigationEntry {
  readonly to: '/' | '/applications' | '/personas';
  readonly label: string;
  readonly icon: LucideIcon;
  /** Marked as the current page only on its own address, not on the pages under it. */
  readonly exact: boolean;
}

/**
 * The app's main pages, in the order every Frame shows them. Each is marked only on its own
 * address: the Agenda's `/` starts every other one.
 */
export function useNavigation(): readonly NavigationEntry[] {
  const { t } = useTranslation('shell');

  return [
    { to: '/', label: t('nav.agenda'), icon: CalendarDays, exact: true },
    { to: '/applications', label: t('nav.applications'), icon: Briefcase, exact: true },
    { to: '/personas', label: t('nav.personas'), icon: Users, exact: true },
  ];
}
