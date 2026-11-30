export interface Interval {
  low: number;
  high: number;
}

/**
 * Wilson score interval for a proportion (95% by default).
 * Unlike the naive rate, it stays honest with few observations:
 * 1 failure in 3 runs is not "33% flaky", it is "somewhere between 2% and 79%".
 */
export function wilson(successes: number, trials: number, z = 1.96): Interval {
  if (trials === 0) return { low: 0, high: 1 };
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}
