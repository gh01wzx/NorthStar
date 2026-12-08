import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { LOGIN_AGENT_LABEL, loginAgentOn, loginAgentPath, repairLoginAgent, savedLoginAgent, setLoginAgent } from '../src/runtime/login-agent.ts';

test('a Mac login agent starts the same program quietly and reads as off after the checkout moves', async t => {
  const home = await mkdtemp(join(tmpdir(), 'focusflow-login-'));
  t.after(async () => {
    assert.equal(dirname(resolve(home)), resolve(tmpdir()));
    assert.ok(basename(home).startsWith('focusflow-login-'));
    await rm(home, { recursive: true, force: true });
  });
  const program = ['/Users/me/focus & flow/Electron', '/Users/me/focus & flow', '--personal', '--background'];
  assert.equal(loginAgentOn(program, home), false);

  setLoginAgent(true, program, home);
  const path = loginAgentPath(home);
  assert.equal(path, join(home, 'Library', 'LaunchAgents', LOGIN_AGENT_LABEL + '.plist'));
  const plist = await readFile(path, 'utf8');
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(plist, /<string>\/Users\/me\/focus &amp; flow<\/string>/);
  assert.match(plist, /<string>--background<\/string>/);
  assert.equal(loginAgentOn(program, home), true);
  assert.equal(loginAgentOn(['/Users/me/moved/Electron', ...program.slice(1)], home), false);

  setLoginAgent(false, program, home);
  assert.equal(existsSync(path), false);
  assert.equal(loginAgentOn(program, home), false);
  setLoginAgent(false, program, home);
});

test('a moved checkout takes over the login agent of its old place, but not one that still works', async t => {
  const home = await mkdtemp(join(tmpdir(), 'focusflow-login-'));
  t.after(async () => {
    assert.equal(dirname(resolve(home)), resolve(tmpdir()));
    assert.ok(basename(home).startsWith('focusflow-login-'));
    await rm(home, { recursive: true, force: true });
  });
  const old = ['/Users/me/focus & flow/Electron', '/Users/me/focus & flow', '--personal', '--background'];
  const moved = ['/Users/me/NorthStar/Electron', '/Users/me/NorthStar', '--personal', '--background'];
  assert.equal(savedLoginAgent(home), null);
  assert.equal(repairLoginAgent(moved, home, () => false), false, 'No saved agent: nothing to take over.');
  assert.equal(existsSync(loginAgentPath(home)), false);

  setLoginAgent(true, old, home);
  assert.deepEqual(savedLoginAgent(home), old);
  // The old checkout still exists, so its agent stays.
  assert.equal(repairLoginAgent(moved, home, () => true), false);
  assert.equal(loginAgentOn(old, home), true);
  // The old checkout is gone.
  const present = new Set(moved);
  assert.equal(repairLoginAgent(moved, home, path => present.has(path)), true);
  assert.equal(loginAgentOn(moved, home), true);
  assert.equal(repairLoginAgent(moved, home, path => present.has(path)), false, 'Already this copy.');
});
