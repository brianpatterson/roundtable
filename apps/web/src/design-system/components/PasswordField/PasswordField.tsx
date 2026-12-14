import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '../IconButton/IconButton';
import { TextField, type TextFieldProps } from '../TextField/TextField';

export interface PasswordFieldProps extends Omit<TextFieldProps, 'type' | 'trailing'> {
  /** The eye button's name, read out with whether it's on (`aria-pressed`): "Show password". */
  readonly showLabel: string;
}

/**
 * A `TextField` for a password, with an eye button at its end that shows what was typed and
 * hides it again. Material's password field.
 *
 * Shown, it's a text field, which browsers would spellcheck (Chrome's Enhanced Spell Check sends
 * the text to Google) and phones would autocapitalize and autocorrect, changing a new password
 * behind the user's back. So all three are off, shown or not.
 */
export function PasswordField({ showLabel, ...field }: PasswordFieldProps) {
  const [shown, setShown] = useState(false);

  return (
    <TextField
      {...field}
      type={shown ? 'text' : 'password'}
      spellCheck={false}
      autoCapitalize="none"
      autoCorrect="off"
      trailing={
        <IconButton label={showLabel} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={20} /> : <Eye size={20} />}
        </IconButton>
      }
    />
  );
}
