export interface ScalingRules {
  min: number;
  max: number;
  /** Add a worker when the oldest job has waited longer than this. */
  upAfterSeconds: number;
  /** Then give the new worker this long to help before adding another. */
  upEverySeconds: number;
  /** Remove a worker after this long with nothing waiting. Slower than adding, so workers don't flap. */
  downAfterSeconds: number;
}

export interface ScalingState {
  lastAddedAt: number;
  quietSince: number | null;
}

/** Decides how many workers there should be. Times are in seconds. Updates `state`. */
export function decideWorkers(rules: ScalingRules, state: ScalingState, now: number, workers: number, oldestJobSeconds: number): number {
  if (workers < rules.min) return rules.min;
  // A job is always waiting for a moment, even on a quiet day.
  if (oldestJobSeconds >= 1) state.quietSince = null;
  else state.quietSince ??= now;

  if (oldestJobSeconds > rules.upAfterSeconds) {
    if (workers >= rules.max || now - state.lastAddedAt < rules.upEverySeconds) return workers;
    state.lastAddedAt = now;
    return workers + 1;
  }
  if (state.quietSince !== null && workers > rules.min && now - state.quietSince >= rules.downAfterSeconds) {
    state.quietSince = now; // One at a time.
    return workers - 1;
  }
  return workers;
}
