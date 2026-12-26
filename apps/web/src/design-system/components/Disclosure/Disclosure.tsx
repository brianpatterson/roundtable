import { Collapsible } from '@base-ui/react/collapsible';
import { ChevronRight } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import styles from './Disclosure.module.css';

export interface DisclosureProps {
  /** The heading's text, which names the button that opens and closes the content. */
  readonly title: string;
  readonly level?: 3 | 4 | 5;
  /**
   * Text under the title, open or closed: plain words, read out as the button's description. It's
   * outside the button, whose name is the title alone, but a click on it opens and closes too.
   */
  readonly summary?: ReactNode;
  /** Buttons beside the heading, outside it: they don't open or close anything. */
  readonly actions?: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}

const HEADINGS = { 3: 'h3', 4: 'h4', 5: 'h5' } as const;

/**
 * A heading that opens and closes the content under it. Closed content stays mounted, only hidden,
 * so a half-typed field in it is still there when it's opened again.
 */
export function Disclosure({
  title,
  level = 3,
  summary,
  actions,
  open,
  onOpenChange,
  children,
}: DisclosureProps) {
  const Heading = HEADINGS[level];
  const summaryId = useId();

  return (
    <Collapsible.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <div className={styles.header}>
        <div className={styles.lead}>
          <Heading className={styles.heading}>
            <Collapsible.Trigger
              className={styles.trigger}
              aria-describedby={summary === undefined ? undefined : summaryId}
            >
              <ChevronRight className={styles.chevron} size={20} aria-hidden="true" />
              {title}
            </Collapsible.Trigger>
          </Heading>
          {summary !== undefined && (
            <div id={summaryId} className={styles.summary}>
              {summary}
            </div>
          )}
        </div>
        {actions !== undefined && <div className={styles.actions}>{actions}</div>}
      </div>
      <Collapsible.Panel keepMounted className={styles.panel}>
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
