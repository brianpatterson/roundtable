import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Briefcase, Castle, Flag, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import {
  MenuHeader,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  THEMES,
  useMode,
  useTheme,
  type Mode,
  type Theme,
} from '../../design-system';
import { useSetTheme } from '../../modules/identity';
import styles from './AccountMenu.module.css';

const MODE_ICONS: Record<Mode, ReactNode> = {
  system: <Monitor size={20} />,
  light: <Sun size={20} />,
  dark: <Moon size={20} />,
};

const THEME_ICONS: Record<Theme, ReactNode> = {
  fantasy: <Castle size={20} />,
  corporate: <Briefcase size={20} />,
};

export interface AccountMenuItemsProps {
  readonly name: string;
  readonly email: string;
  readonly onReportProblem: () => void;
  readonly onSignOut: () => void;
}

/**
 * The account menu's items, the same in every Frame: who is signed in, the Mode and the Theme,
 * Report a problem and Sign out. The signed-in shell builds them; a Frame puts them in a `Menu`
 * under its own trigger.
 *
 * The Theme is the account's, so choosing one asks the server (identity's `useSetTheme`) and is
 * never applied before it answers: meanwhile the group shows the choice, disabled. Once stored,
 * the shell applies it from the refetched session, the Frame changes (closing this menu with the
 * old one) and focus moves to the new Frame's account button. If it fails, the group shows the
 * Theme there still is, and the shell's snackbar the error.
 */
export function AccountMenuItems({
  name,
  email,
  onReportProblem,
  onSignOut,
}: AccountMenuItemsProps) {
  const { t } = useTranslation('shell');
  const { mode, setMode } = useMode();
  const { theme } = useTheme();
  const setTheme = useSetTheme();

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
        value={setTheme.isPending ? setTheme.variables : theme}
        onValueChange={(next: Theme) => setTheme.mutate(next)}
        disabled={setTheme.isPending}
      >
        {THEMES.map((value) => (
          <MenuRadioItem key={value} value={value} icon={THEME_ICONS[value]}>
            {t(`theme.${value}`)}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem icon={<Flag size={20} />} onClick={onReportProblem}>
        {t('reportProblem')}
      </MenuItem>
      <MenuItem icon={<LogOut size={20} />} onClick={onSignOut}>
        {t('signOut')}
      </MenuItem>
    </>
  );
}
