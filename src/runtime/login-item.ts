import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import { promisify } from 'node:util';

// A start-at-login entry names the program to start by its full path, and a source run also names its checkout
// folder. When that folder or the installed app is moved or renamed, the entry still names the old path and
// nothing starts at sign-in, while Settings shows the switch as off. Such an entry is left over.
export function loginTargetGone(parts: readonly string[], exists: (path: string) => boolean, absolute: (path: string) => boolean): boolean {
  const [program, folder] = parts;
  if (!program) return false;
  return !exists(program) || !!folder && !folder.startsWith('-') && absolute(folder) && !exists(folder);
}

// Windows keeps the entry in the Run key of the current user as one command line. Electron quotes the program
// and the paths after it; the flags stay bare.
export function commandParts(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|[^\s"]+/g)].map(match => match[1] ?? match[0]);
}

export interface WindowsLoginEntry { command: string; enabled: boolean }

// The reading script prints its answer as Base64 of UTF-8 JSON, so a path in any language survives the console.
export function parseWindowsLoginEntry(output: string): WindowsLoginEntry | null {
  const value: unknown = JSON.parse(Buffer.from(output.trim(), 'base64').toString('utf8'));
  const { command, approved } = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  if (typeof command !== 'string' || !command.trim()) return null;
  // Task Manager and Windows Settings turn an entry off by giving it an odd first byte under StartupApproved.
  return { command, enabled: typeof approved !== 'number' || approved < 0 || approved % 2 === 0 };
}

const run = promisify(execFile);

// Reads the saved entry under this name, whichever program it starts. Electron only reports entries that start
// the program asking, so it cannot see an entry left by a copy that moved.
export async function readWindowsLoginEntry(name: string): Promise<WindowsLoginEntry | null> {
  if (!/^[\w.-]+$/.test(name)) throw new Error('INVALID_LOGIN_ITEM_NAME');
  const key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion';
  const script = [
    `$name = '${name}'`,
    `$command = (Get-ItemProperty -LiteralPath '${key}\\Run' -Name $name -ErrorAction SilentlyContinue).$name`,
    `$approved = (Get-ItemProperty -LiteralPath '${key}\\Explorer\\StartupApproved\\Run' -Name $name -ErrorAction SilentlyContinue).$name`,
    '$flag = if ($approved -is [byte[]] -and $approved.Length -gt 0) { [int]$approved[0] } else { -1 }',
    '$json = ConvertTo-Json -Compress @{ command = $command; approved = $flag }',
    '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))',
  ].join('; ');
  const shell = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await run(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: 15_000, windowsHide: true, maxBuffer: 64 * 1024 });
  return parseWindowsLoginEntry(stdout);
}
