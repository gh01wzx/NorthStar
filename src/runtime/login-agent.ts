import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix } from 'node:path';
import { loginTargetGone } from './login-item.ts';

// Starting at login on a Mac. A login item of the system cannot pass arguments, so a source run
// could not open the everyday profile quietly with it. A launch agent in the owner's own Library can,
// for the installed app and the source launcher alike, and it needs no permission to write.
export const LOGIN_AGENT_LABEL = 'dev.focusflow.desktop.login';

export const loginAgentPath = (home = homedir()) => join(home, 'Library', 'LaunchAgents', LOGIN_AGENT_LABEL + '.plist');

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unescape = (text: string) => text.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

export function loginAgentPlist(program: readonly string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key><string>${LOGIN_AGENT_LABEL}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...program.map(part => `    <string>${escape(part)}</string>`),
    '  </array>',
    '  <key>RunAtLoad</key><true/>',
    '  <key>ProcessType</key><string>Interactive</string>',
    '  <key>LimitLoadToSessionType</key><string>Aqua</string>',
    '  <key>AbandonProcessGroup</key><true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

// On only while the saved agent starts this same program, so a checkout that moved reads as off until it is repaired.
export function loginAgentOn(program: readonly string[], home = homedir()): boolean {
  try { return readFileSync(loginAgentPath(home), 'utf8') === loginAgentPlist(program); } catch { return false; }
}

export function setLoginAgent(on: boolean, program: readonly string[], home = homedir()): void {
  const path = loginAgentPath(home);
  if (!on) { rmSync(path, { force: true }); return; }
  const folder = join(home, 'Library', 'LaunchAgents');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  writeFileSync(path + '.tmp', loginAgentPlist(program));
  renameSync(path + '.tmp', path);
}

// The program a saved agent starts, or null without one.
export function savedLoginAgent(home = homedir()): string[] | null {
  let plist: string;
  try { plist = readFileSync(loginAgentPath(home), 'utf8'); } catch { return null; }
  const list = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1];
  return list === undefined ? null : [...list.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(match => unescape(match[1]!));
}

// An agent left by a copy that moved or got a new name starts nothing. This copy takes it over, so starting at
// login keeps working after the move. An agent that still starts another copy is left alone.
export function repairLoginAgent(program: readonly string[], home = homedir(), exists: (path: string) => boolean = existsSync): boolean {
  const saved = savedLoginAgent(home);
  if (!saved || loginAgentOn(program, home) || !loginTargetGone(saved, exists, posix.isAbsolute)) return false;
  setLoginAgent(true, program, home);
  return true;
}
