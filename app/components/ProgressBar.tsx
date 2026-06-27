type ProgressBarProps = {
  value: number;
  label?: string;
  indeterminate?: boolean;
};

export function ProgressBar({ value, label, indeterminate }: ProgressBarProps) {
  return (
    <div className="space-y-1.5">
      {label ? (
        <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400">
          <span>{label}</span>
          {!indeterminate ? <span>{value}%</span> : null}
        </div>
      ) : null}
      <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        {indeterminate ? (
          <div className="h-full w-1/3 animate-[progress-indeterminate_1.2s_ease-in-out_infinite] rounded-full bg-zinc-900 dark:bg-zinc-100" />
        ) : (
          <div
            className="h-full rounded-full bg-zinc-900 transition-[width] duration-150 dark:bg-zinc-100"
            style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
          />
        )}
      </div>
    </div>
  );
}
