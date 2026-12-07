import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag, LogOut, Monitor, Moon, Sun } from 'lucide-react';
import {
  MenuHeader,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  useMode,
  type Mode,
} from '../../design-system';
import styles from './AccountMenu.module.css';

const MODE_ICONS: Record<Mode, ReactNode> = {
  system: <Monitor size={20} />,
  light: <Sun size={20} />,
  dark: <Moon size={20} />,
};

export interface AccountMenuItemsProps {
  readonly name: string;
  readonly email: string;
  readonly onReportProblem: () => void;
  readonly onSignOut: () => void;
}

/**
 * The account menu's items, the same in every Frame: who is signed in, the Mode, Report a problem
 * and Sign out. The signed-in shell builds them; a Frame puts them in a `Menu` under its own
 * trigger.
 */
export function AccountMenuItems({
  name,
  email,
  onReportProblem,
  onSignOut,
}: AccountMenuItemsProps) {
  const { t } = useTranslation('shell');
  const { mode, setMode } = useMode();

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
