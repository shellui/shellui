import { useRef, useState } from 'react';
import { Button } from '../../../../components/ui/button';
import { Input } from '../../../../components/ui/input';

interface EditableTitleProps {
  /** The title shown now. */
  value: string;
  /** True when a custom title replaces the default one. */
  custom: boolean;
  label: string;
  resetLabel: string;
  disabled?: boolean;
  /** Returns a message when the text cannot be used, or null. */
  validate?: (text: string) => string | null;
  /** Called with the new text, or null to go back to the default title. */
  onCommit: (title: string | null) => void;
}

/** A title the person edits in place. Enter or leaving the field saves, Escape cancels. */
export function EditableTitle({
  value,
  custom,
  label,
  resetLabel,
  disabled,
  validate,
  onCommit,
}: EditableTitleProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);
  const shown = draft ?? value;

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const text = (draft ?? value).replace(/\s+/g, ' ').trim();
    const problem = text && text !== value ? (validate?.(text) ?? null) : null;
    setError(problem);
    setDraft(problem ? text : null);
    if (problem || text === value) return;
    onCommit(text || null);
  };

  return (
    <div
      className="flex min-w-0 flex-1 flex-col gap-0.5"
      data-slot="nav-editor-title"
    >
      <div className="flex items-center gap-1">
        <Input
          value={shown}
          aria-label={label}
          disabled={disabled}
          maxLength={120}
          aria-invalid={error ? true : undefined}
          className="h-8 min-w-0 flex-1"
          onChange={(event) => setDraft(event.target.value)}
          onFocus={() => {
            cancelled.current = false;
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              cancelled.current = true;
              setDraft(null);
              setError(null);
              event.currentTarget.blur();
            }
          }}
        />
        {custom ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onCommit(null)}
          >
            {resetLabel}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p
          role="alert"
          className="text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
