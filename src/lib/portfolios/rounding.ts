/**
 * Largest-remainder (Hamilton) percentage rounding ensuring displayed values sum to exactly 100.0
 * (at the requested decimal precision). Zero-value buckets never receive remainder bumps.
 */
export function roundPercentagesTo100(
  values: readonly number[],
  decimals = 1
): number[] {
  if (values.length === 0) return [];

  const nonNeg = values.map((v) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0
  );
  const total = nonNeg.reduce((sum, v) => sum + v, 0);
  if (total <= 0) {
    return values.map(() => 0);
  }

  const scale = 10 ** Math.max(0, Math.floor(decimals));
  const targetUnits = Math.round(100 * scale);

  const floors: number[] = [];
  const remainders: number[] = [];
  let floorSum = 0;

  for (let i = 0; i < nonNeg.length; i++) {
    const scaled = (nonNeg[i] / total) * targetUnits;
    const fl = Math.floor(scaled);
    floors.push(fl);
    remainders.push(scaled - fl);
    floorSum += fl;
  }

  const diff = targetUnits - floorSum;
  if (diff > 0) {
    const eligibleIndices = nonNeg
      .map((val, idx) => ({ val, idx, rem: remainders[idx] }))
      .filter((item) => item.val > 0)
      .sort((a, b) => {
        if (Math.abs(b.rem - a.rem) > 1e-12) {
          return b.rem - a.rem;
        }
        if (b.val !== a.val) {
          return b.val - a.val;
        }
        return a.idx - b.idx;
      });

    for (let k = 0; k < diff && k < eligibleIndices.length; k++) {
      floors[eligibleIndices[k].idx] += 1;
    }
  }

  return floors.map((u) => u / scale);
}
