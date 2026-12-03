import { forwardRef, type InputHTMLAttributes, type ChangeEvent } from 'react';
import { cn } from '../../lib/utils';

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** `sm` for dense lists, such as the permissions of an installed app. */
  size?: 'default' | 'sm';
}

const Switch = forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, checked, onCheckedChange, size = 'default', ...props }, ref) => {
    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
      onCheckedChange?.(e.target.checked);
    };

    return (
      <label className="inline-flex items-center cursor-pointer relative">
        <input
          type="checkbox"
          ref={ref}
          checked={checked}
          onChange={handleChange}
          className="sr-only"
          {...props}
        />
        <div
          className={cn(
            'relative rounded-full border border-border transition-colors focus-within:outline-none focus-within:ring-2 focus-within:ring-ring',
            size === 'sm' ? 'h-5 w-9' : 'h-6 w-11',
            checked ? 'bg-primary' : 'bg-muted',
            className,
          )}
        >
          <div
            className={cn(
              'absolute top-[1px] left-[1px] bg-background border border-border rounded-full transition-transform',
              size === 'sm' ? 'size-4' : 'size-5',
              checked ? (size === 'sm' ? 'translate-x-4' : 'translate-x-5') : 'translate-x-0',
            )}
          />
        </div>
      </label>
    );
  },
);
Switch.displayName = 'Switch';

export { Switch };
