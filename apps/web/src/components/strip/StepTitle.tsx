export type StepState = 'done' | 'current' | 'locked';

/** "1 · Pick a pair" in the folder tab; a check replaces the number once done. */
export function StepTitle({ n, title, state }: { n: number; title: string; state: StepState }) {
  return (
    <span className={state === 'locked' ? 'opacity-70' : undefined}>
      {state === 'done' ? '✓' : n} · {title}
    </span>
  );
}
