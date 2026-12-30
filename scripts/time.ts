/** @layout Timed command runner: prints wall time for a script command. */

export {};

const args = Bun.argv.slice(2);
const sep = args.indexOf('--');
const label = sep > 0 ? args.slice(0, sep).join(' ') : (args[0] ?? 'command');
const command = sep > 0 ? args.slice(sep + 1).join(' ') : args.slice(1).join(' ');
if (!command) {
  console.error('usage: time.ts <label> -- <command>');
  process.exit(2);
}
const start = performance.now();
const proc = Bun.spawn(['bash', '-c', command], {
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
});
const code = await proc.exited;
const elapsed = performance.now() - start;
const text = elapsed >= 1000 ? `${(elapsed / 1000).toFixed(2)}s` : `${Math.round(elapsed)}ms`;
console.log(`[time] ${label} ${text}${code === 0 ? '' : ` (exit ${code})`}`);
process.exit(code);
