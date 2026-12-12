/**
 * Structural equality for parsed source rows and semantic entity views.
 * Object key order is irrelevant, array order is significant, and primitives
 * are compared with Object.is semantics. Uses an explicit worklist so deeply
 * nested structures cannot overflow the call stack.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  const stack: Array<[unknown, unknown]> = [[a, b]];
  while (stack.length > 0) {
    const pair = stack.pop();
    if (!pair) break;
    const [left, right] = pair;
    if (Object.is(left, right)) continue;
    if (Array.isArray(left) || Array.isArray(right)) {
      if (!Array.isArray(left) || !Array.isArray(right)) return false;
      if (left.length !== right.length) return false;
      for (let index = left.length - 1; index >= 0; index -= 1) {
        stack.push([left[index], right[index]]);
      }
      continue;
    }
    if (!isRecord(left) || !isRecord(right)) return false;
    const keysLeft = Object.keys(left);
    const keysRight = Object.keys(right);
    if (keysLeft.length !== keysRight.length) return false;
    for (const key of keysLeft) {
      if (!Object.hasOwn(right, key)) return false;
      stack.push([left[key], right[key]]);
    }
  }
  return true;
}

/** Narrow a value to a non-null object excluding arrays. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
