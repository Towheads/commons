/**
 * Whether a node version satisfies a `package.json` `engines.node` range. Reads only the forms
 * `>=X.Y.Z` and `>=X.Y.Z <M`; any other string throws, so the check fails closed.
 */
export function satisfiesEngines(version: string, range: string): boolean {
  const r = /^>=(\d+)\.(\d+)\.(\d+)(?: <(\d+))?$/.exec(range.trim());
  if (r === null) throw new Error(`engines: cannot read the node range ${JSON.stringify(range)}`);
  const v = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (v === null)
    throw new Error(`engines: cannot read the node version ${JSON.stringify(version)}`);
  const have = [Number(v[1]), Number(v[2]), Number(v[3])] as const;
  const min = [Number(r[1]), Number(r[2]), Number(r[3])] as const;
  for (let i = 0; i < 3; i++) {
    if (have[i] !== min[i]) {
      if ((have[i] as number) < (min[i] as number)) return false;
      break;
    }
  }
  return r[4] === undefined || have[0] < Number(r[4]);
}
