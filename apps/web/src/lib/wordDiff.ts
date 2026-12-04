/** Whitespace-token LCS diff. Keeps "$1,800" and "7," whole. */
export type DiffPart = { value: string; op: '=' | '-' | '+' };

export function wordDiff(a: string, b: string): DiffPart[] {
  const A = a.split(/(\s+)/);
  const B = b.split(/(\s+)/);
  const n = A.length;
  const m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) out.push({ value: A[i++], op: '=' }), j++;
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ value: A[i++], op: '-' });
    else out.push({ value: B[j++], op: '+' });
  }
  while (i < n) out.push({ value: A[i++], op: '-' });
  while (j < m) out.push({ value: B[j++], op: '+' });
  return out;
}

/** Strike token — expected to differ between legs of A ⇒ B. */
export const isThreshold = (token: string) => /\$[\d,]+/.test(token);
