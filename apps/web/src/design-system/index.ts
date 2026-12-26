// The design system's public interface (ADR-0024): modules and the shell import from here, never
// from the files behind it. Material-style components on Base UI, styled with CSS Modules and the
// tokens in tokens/. Only this folder imports @base-ui/react.
export { Alert, type AlertProps, type AlertTone } from './components/Alert/Alert';

export { Avatar, type AvatarProps } from './components/Avatar/Avatar';

export { Button, type ButtonProps, type ButtonVariant } from './components/Button/Button';

export {
  ButtonAnchor,
  ButtonLink,
  type ButtonAnchorProps,
  type ButtonLinkProps,
} from './components/ButtonLink/ButtonLink';

export { Checkbox, type CheckboxProps } from './components/Checkbox/Checkbox';

export { Chip, type ChipProps } from './components/Chip/Chip';

export {
  Comparison,
  type ComparisonLabels,
  type ComparisonProps,
  type ComparisonSide,
} from './components/Comparison/Comparison';

export { Dialog, type DialogProps } from './components/Dialog/Dialog';

export { Disclosure, type DisclosureProps } from './components/Disclosure/Disclosure';

export { Fab, type FabProps } from './components/Fab/Fab';

export { FileButton, type FileButtonProps } from './components/FileButton/FileButton';

export { FormDialog, type FormDialogProps } from './components/FormDialog/FormDialog';

export {
  FormattingBar,
  type FormattingBarItem,
  type FormattingBarProps,
} from './components/FormattingBar/FormattingBar';

export { IconButton, type IconButtonProps } from './components/IconButton/IconButton';

export {
  Illustration,
  type IllustrationName,
  type IllustrationProps,
} from './components/Illustration/Illustration';

export { BackLink, Link } from './components/Link/Link';

export {
  Menu,
  MenuHeader,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  type MenuItemProps,
  type MenuProps,
  type MenuRadioGroupProps,
  type MenuRadioItemProps,
} from './components/Menu/Menu';

export {
  MarkdownDocument,
  markdownTokens,
  type MarkdownDocumentProps,
  type MarkdownToken,
} from './components/MarkdownDocument/MarkdownDocument';

export {
  NavigationDrawer,
  NavigationItem,
  type NavigationDrawerProps,
} from './components/NavigationDrawer/NavigationDrawer';

export { Page, type PageProps } from './components/Page/Page';

export { PageHeaderSlot, PageHeaderSlotProvider } from './components/PageHeader/PageHeader';

export { PagedDocument, type PagedDocumentProps } from './components/PagedDocument/PagedDocument';

export { PasswordField, type PasswordFieldProps } from './components/PasswordField/PasswordField';

export { PreviewDialog, type PreviewDialogProps } from './components/PreviewDialog/PreviewDialog';

export { Roundel } from './art/fantasy/Roundel';

export { Scene, type SceneName, type SceneProps } from './components/Scene/Scene';

export { SectionHeader, type SectionHeaderProps } from './components/SectionHeader/SectionHeader';

export {
  Select,
  type SelectGroup,
  type SelectOption,
  type SelectProps,
} from './components/Select/Select';

export {
  SnackbarProvider,
  createSnackbars,
  useSnackbar,
  type SnackbarTone,
  type Snackbars,
} from './components/Snackbar/Snackbar';

export { Surface, type SurfaceFill, type SurfaceProps } from './components/Surface/Surface';

export { TextArea, type TextAreaProps } from './components/TextArea/TextArea';

export { TextField, type TextFieldProps } from './components/TextField/TextField';

export { TopAppBar, type TopAppBarProps } from './components/TopAppBar/TopAppBar';

export { useExpandedLayout } from './layout/useExpandedLayout';

export { MODES, ModeProvider, useMode, type Mode } from './theme/ModeProvider';

export { ThemeProvider, useTheme } from './theme/ThemeProvider';

export { DEFAULT_THEME, THEMES, isAvailableTheme, toTheme, type Theme } from './theme/themes';

// Paper sizes (ADR-0126): the account's choice, and the sheets the paged preview draws.
export { PAPER, PAPER_SIZES, PX_PER_PT, type PaperDimensions, type PaperSize } from './paper';
