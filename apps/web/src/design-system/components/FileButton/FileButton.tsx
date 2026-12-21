import { useRef, type Ref } from 'react';
import { Button, type ButtonVariant } from '../Button/Button';
import styles from './FileButton.module.css';

export interface FileButtonProps {
  /** Its text and accessible name. */
  readonly label: string;
  /** The file types the picker offers, as the input's `accept` takes them (`.docx,.md`). */
  readonly accept: string;
  /** Called once with the file chosen; never when the picker is cancelled. */
  readonly onFile: (file: File) => void;
  readonly disabled?: boolean;
  /** Defaults to `outlined`. */
  readonly variant?: ButtonVariant;
  /** The button, for a page that sends focus back to it. */
  readonly ref?: Ref<HTMLButtonElement>;
}

/**
 * A `Button` that opens the file picker: one Tab stop, Enter and Space open it as a click does. The
 * `<input type="file">` behind it is visually hidden and never focusable on its own, and is cleared
 * after each choice, so the same file can be chosen again.
 */
export function FileButton({
  label,
  accept,
  onFile,
  disabled = false,
  variant = 'outlined',
  ref,
}: FileButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <span className={styles.fileButton}>
      <Button
        ref={ref}
        variant={variant}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </Button>
      <input
        ref={inputRef}
        className={styles.input}
        type="file"
        accept={accept}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];

          event.currentTarget.value = '';

          if (file) onFile(file);
        }}
      />
    </span>
  );
}
