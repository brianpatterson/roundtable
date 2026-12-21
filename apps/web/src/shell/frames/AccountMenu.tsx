import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag, LogOut, Monitor, Moon, Sun, UserRound } from 'lucide-react';
import {
  MenuHeader,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  PAPER_SIZES,
  THEMES,
  useMode,
  useTheme,
  type Mode,
  type PaperSize,
  type Theme,
} from '../../design-system';
import { usePreferences, useSetPaperSize, useSetTheme } from '../../modules/identity';
import { LOOKS } from '../look';
import styles from './AccountMenu.module.css';

const MODE_ICONS: Record<Mode, ReactNode> = {
  system: <Monitor size={20} />,
  light: <Sun size={20} />,
  dark: <Moon size={20} />,
};

export interface AccountMenuItemsProps {
  readonly name: string;
  readonly email: string;
  /** Opens the account page. */
  readonly onAccount: () => void;
  readonly onReportProblem: () => void;
  readonly onSignOut: () => void;
}

/**
 * The account menu's items, the same in every Frame: who is signed in, the Mode, the Theme and the Paper size,
 * the account page, Report a problem and Sign out. The signed-in shell builds them; a Frame puts them in a `Menu`
 * under its own trigger.
 *
 * The Theme is the account's, so choosing one asks the server (identity's `useSetTheme`) and is
 * never applied before it answers: meanwhile the group shows the choice, disabled. Once stored,
 * the shell applies it from the refetched session, the Frame changes (closing this menu with the
 * old one) and focus moves to the new Frame's account button. If it fails, the group shows the
 * Theme there still is, and the shell's snackbar the error.
 *
 * The Paper size (ADR-0126) is the account's too, set the same way (identity's
 * `useSetPaperSize`). Nothing is checked, and the group is disabled, until the preferences are
 * read; if that read failed, Letter is checked and choosing still works. The read's error is
 * shown where the Paper size is used, not here.
 */
export function AccountMenuItems({
  name,
  email,
  onAccount,
  onReportProblem,
  onSignOut,
}: AccountMenuItemsProps) {
  const { t } = useTranslation('shell');
  const { mode, setMode } = useMode();
  const { theme } = useTheme();
  const { setTheme, pending } = useSetTheme();
  const { paperSize } = usePreferences();
  const paperSizeChange = useSetPaperSize();

  return (
    <>
      <MenuHeader>
        <strong className={styles.accountName}>{name}</strong>
        <span>{email}</span>
      </MenuHeader>
      <MenuSeparator />
      <MenuRadioGroup label={t('appearance')} value={mode} onValueChange={setMode}>
        <MenuRadioItem value="system" icon={MODE_ICONS.system}>
          {t('mode.system')}
        </MenuRadioItem>
        <MenuRadioItem value="light" icon={MODE_ICONS.light}>
          {t('mode.light')}
        </MenuRadioItem>
        <MenuRadioItem value="dark" icon={MODE_ICONS.dark}>
          {t('mode.dark')}
        </MenuRadioItem>
      </MenuRadioGroup>
      <MenuRadioGroup
        label={t('themeChoice')}
        value={pending ?? theme}
        onValueChange={(next: Theme) => setTheme(next)}
        disabled={pending !== null}
      >
        {THEMES.map((value) => {
          const Icon = LOOKS[value].icon;

          return (
            <MenuRadioItem key={value} value={value} icon={<Icon size={20} />}>
              {t(`theme.${value}`)}
            </MenuRadioItem>
          );
        })}
      </MenuRadioGroup>
      <MenuRadioGroup
        label={t('paperSizeChoice')}
        value={paperSizeChange.pending ?? paperSize ?? null}
        onValueChange={(next: PaperSize) => paperSizeChange.setPaperSize(next)}
        disabled={paperSize === undefined || paperSizeChange.pending !== null}
      >
        {PAPER_SIZES.map((value) => (
          <MenuRadioItem key={value} value={value}>
            {t(`paperSize.${value}`)}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem icon={<UserRound size={20} />} onClick={onAccount}>
        {t('accountPage')}
      </MenuItem>
      <MenuItem icon={<Flag size={20} />} onClick={onReportProblem}>
        {t('reportProblem')}
      </MenuItem>
      <MenuItem icon={<LogOut size={20} />} onClick={onSignOut}>
        {t('signOut')}
      </MenuItem>
    </>
  );
}
