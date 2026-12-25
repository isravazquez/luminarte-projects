import { execFileSync } from "node:child_process";

// macOS: proc_pid_rusage devuelve tiempo de usuario y sistema en ticks Mach.
const sample = `
import ctypes as c, subprocess, sys
lib = c.CDLL('/usr/lib/libproc.dylib')
scale = (c.c_uint32 * 2)()
c.CDLL(None).mach_timebase_info(c.byref(scale))
rows = subprocess.check_output(['ps','-axo','pid,ppid,comm'], text=True).splitlines()[1:]
total = 0
for row in rows:
    pid, parent, comm = row.split(None,2)
    if parent != sys.argv[1] or not comm.endswith('workerd'): continue
    data = (c.c_uint64 * 64)()
    assert lib.proc_pid_rusage(int(pid),0,c.byref(data)) == 0
    total += data[2] + data[3]
print(total * scale[0] / scale[1] / 1e6)
`;
const cpu = () => Number(execFileSync("python3", ["-c", sample, String(process.pid)]));
const samples = new Map();
export async function measure(label, operation) {
  if (process.argv.includes("--queries")) {
    const result = await operation();
    if (result?.headers) console.log(label, "prepare", result.headers.get("X-Prepared"));
    return result;
  }
  if (!process.argv.includes("--bench")) return operation();
  const before = cpu();
  const start = performance.now();
  const result = await operation();
  const elapsed = performance.now() - start;
  const delta = cpu() - before;
  if (!samples.has(label)) samples.set(label, []);
  samples.get(label).push([delta, elapsed]);
  return result;
}
export function report() {
  for (const [label, rows] of samples) {
    const values = rows.slice(-25);
    if (process.env.LOCAL_VARIANT && process.argv.includes("--series")) {
      console.log("SERIES", JSON.stringify({ label, values }));
    }
    const percentile = (i, p) => values.map(row => row[i]).sort((a,b) => a-b)[Math.ceil(p * values.length)-1].toFixed(2);
    console.log(label, values.length, "CPU p50/p95 ms", percentile(0,.5), percentile(0,.95), "wall p50/p95 ms", percentile(1,.5), percentile(1,.95));
  }
}
