/**
 * A repository's queue runs by work class first and by the order the person sets second, so a
 * step changes places only with a neighbour of its own class: a swap across two classes is saved
 * and leaves the queue as it was.
 */
export function canMove(
  queue: readonly { workClass?: string | null }[],
  index: number,
  delta: -1 | 1,
): boolean {
  const step = queue[index];
  const neighbour = queue[index + delta];
  return (
    !!step &&
    !!neighbour &&
    (step.workClass ?? "") === (neighbour.workClass ?? "")
  );
}

/** The queue as its runs of one work class, each step with its place in the whole queue. */
export function classRuns<T extends { workClass?: string | null }>(
  queue: readonly T[],
): { workClass: string; steps: { step: T; index: number }[] }[] {
  const runs: { workClass: string; steps: { step: T; index: number }[] }[] = [];
  queue.forEach((step, index) => {
    const workClass = step.workClass ?? "";
    const last = runs[runs.length - 1];
    if (last && last.workClass === workClass) last.steps.push({ step, index });
    else runs.push({ workClass, steps: [{ step, index }] });
  });
  return runs;
}
