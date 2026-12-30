import { spawn } from 'node:child_process';

// The shell runs the tool and waits for the end of its own input. NorthStar holds the other end of that input. The
// system closes it when NorthStar ends, also by force, and the shell then ends the tool, so it never goes on alone.
const GUARD = 'exec 3<&0; "$@" 3<&- & tool=$!; { read -r _ <&3; kill "$tool"; } 2>/dev/null & wait "$tool"';
const LONGEST_PAUSE_MS = 5 * 60_000;

/** Announces a name for this Mac on the local network until the returned function is called. The tool of macOS that
    does it is started again when it ends, after a pause that grows while it keeps ending. `report` hears false when
    the tool ended, and true once it has run again for a while. */
export function announceLocalName(hostname: string, address: string, port: number, report: (working: boolean) => void,
  { tool = '/usr/bin/dns-sd', pause = 5000 } = {}): () => void {
  let stopped = false, wait = pause, timer: ReturnType<typeof setTimeout> | undefined, release = () => {};
  function start() {
    const guard = spawn('/bin/sh', ['-c', GUARD, 'sh', tool, '-P', hostname.split('.')[0]!, '_focusflow._tcp', 'local', String(port), hostname, address],
      { stdio: ['pipe', 'ignore', 'ignore'] });
    let ended = false;
    release = () => { guard.stdin.destroy(); };
    guard.stdin.on('error', () => { /* The shell has ended. */ });
    const end = () => {
      if (ended) return;
      ended = true;
      release();
      clearTimeout(timer);
      if (stopped) return;
      report(false);
      timer = setTimeout(start, wait);
      timer.unref();
      wait = Math.min(LONGEST_PAUSE_MS, wait * 2);
    };
    guard.on('error', end);
    guard.on('exit', end);
    timer = setTimeout(() => { wait = pause; report(true); }, pause * 2);
    timer.unref();
  }
  start();
  return () => { stopped = true; clearTimeout(timer); release(); };
}
