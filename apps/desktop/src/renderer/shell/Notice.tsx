import type { ReactNode } from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert } from 'lucide-react';

export type NoticeTone = 'info' | 'done' | 'warning' | 'failed';

const ICONS = {
  info: Info,
  done: CircleCheck,
  warning: TriangleAlert,
  failed: CircleX,
} as const;

interface NoticeProps {
  readonly tone?: NoticeTone;
  /** A short line in bold before the text. */
  readonly title?: ReactNode;
  readonly children?: ReactNode;
  /** One action beside the text, such as Check again. */
  readonly action?: ReactNode;
  /** `status` for news that arrives while the person works, `alert` for an error they must see. */
  readonly role?: 'status' | 'alert' | 'note';
  readonly className?: string;
  readonly testId?: string;
}

/**
 * A message about the work on view. The icon says what kind it is, so color is never the only
 * sign: an i for information, a check for done, a triangle for a warning, a cross for a failure.
 */
export function Notice({
  tone = 'info',
  title,
  children,
  action,
  role,
  className,
  testId,
}: NoticeProps) {
  const Icon = ICONS[tone];
  return (
    <div
      className={['notice', tone === 'info' ? '' : `notice-${tone}`, className ?? '']
        .filter(Boolean)
        .join(' ')}
      {...(role === undefined ? {} : { role })}
      {...(testId === undefined ? {} : { 'data-testid': testId })}
    >
      <Icon className="icon" aria-hidden="true" />
      <div>
        {title === undefined ? null : <strong>{title}</strong>}
        {children === undefined ? null : typeof children === 'string' ? (
          <p>{children}</p>
        ) : (
          children
        )}
      </div>
      {action}
    </div>
  );
}
