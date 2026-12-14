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
 */
export function PasswordField({ showLabel, ...field }: PasswordFieldProps) {
  const [shown, setShown] = useState(false);

  return (
    <TextField
      {...field}
      type={shown ? 'text' : 'password'}
      trailing={
        <IconButton label={showLabel} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={20} /> : <Eye size={20} />}
        </IconButton>
      }
    />
  );
}
