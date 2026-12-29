import { DeviceConnection } from './DeviceConnection.tsx';
import { deviceRefresh, remoteWorkspace } from './device-connection.ts';
import { useEffect, useState } from 'react';
import { interfaceSettings } from '../../src/client/interface.ts';
import { createTaskClient } from '../../src/client/tasks.ts';
import { reportInterfaceReady } from '../../src/client/build.ts';
import { defaultInterface, type InterfaceSettings } from '../../src/shared/interface.ts';
import { TodayApp } from '../today/TodayApp.tsx';
import { ProjectsApp } from '../projects/ProjectsApp.tsx';
import { InterfaceContext } from './interface-context.ts';
import { Loading } from './Loading.tsx';
import { reduceMotion } from './motion.ts';
import './keep-place.ts';
import './pressed.ts';
import { turnPage } from './turn-page.ts';
import type { Destination, Workspace } from './WorkspaceShell.tsx';

const preferenceKey = 'focusflow-device-display';
function deviceDisplay(value: InterfaceSettings): InterfaceSettings {
  if (!remoteWorkspace()) return value;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
    if (!saved || typeof saved !== 'object') return value;
    const { sound, volume, size, appearance, reducedMotion } = saved as Partial<InterfaceSettings>;
    return { ...value, sound: sound ?? value.sound, volume: volume ?? value.volume, size: size ?? value.size, appearance: appearance ?? value.appearance, reducedMotion: reducedMotion ?? value.reducedMotion };
  } catch { return value; }
}

// The page draws the theme itself, so every device can have its own. The desktop window takes the color of its
// title bar buttons from the theme color of the page.
const darkSystem = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme(appearance: InterfaceSettings['appearance']) {
  const root = document.documentElement;
  root.dataset.theme = appearance === 'system' ? darkSystem.matches ? 'dark' : 'light' : appearance;
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = getComputedStyle(root).getPropertyValue('--page').trim();
}
applyTheme('system');

function apply(settings: InterfaceSettings) {
  applyTheme(settings.appearance);
  reduceMotion(settings.reducedMotion);
  document.documentElement.lang = settings.language;
  document.documentElement.dataset.size = settings.size;
  if (remoteWorkspace()) {
    try { localStorage.setItem('focusflow-device-language', settings.language); } catch { /* Apply it for this session. */ }
  }
}

export function WorkspaceApp() {
  return <DeviceConnection><Workspace /></DeviceConnection>;
}

function Workspace() {
  const [settings, setSettings] = useState(defaultInterface);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [destination, setDestination] = useState<Destination | undefined>();
  const [readError, setReadError] = useState(false);
  useEffect(() => {
    let active = true;
    void interfaceSettings().then(deviceDisplay).then(value => {
      if (!active) return;
      apply(value);
      setSettings(value);
      setWorkspace(value.start);
      if ((!remoteWorkspace() || document.documentElement.dataset.windowsClient === 'true') && value.start === 'projects') {
        void createTaskClient().read().then(() => reportInterfaceReady()).catch(() => {});
      }
    }).catch(() => {
      if (active) { setReadError(true); setWorkspace('personal'); }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!remoteWorkspace()) return;
    let active = true;
    const refresh = () => void interfaceSettings().then(deviceDisplay).then(value => {
      if (!active) return;
      apply(value);
      setSettings(value);
      setReadError(false);
    }).catch(() => {});
    window.addEventListener(deviceRefresh, refresh);
    return () => { active = false; window.removeEventListener(deviceRefresh, refresh); };
  }, []);
  useEffect(() => {
    const follow = () => { applyTheme(settings.appearance); };
    darkSystem.addEventListener('change', follow);
    return () => { darkSystem.removeEventListener('change', follow); };
  }, [settings.appearance]);
  async function reload() {
    const value = deviceDisplay(await interfaceSettings());
    apply(value);
    setSettings(value);
    setReadError(false);
    return value;
  }
  async function save(next: InterfaceSettings) {
    if (!remoteWorkspace()) {
      const value = await interfaceSettings(next);
      apply(value); setSettings(value);
      return;
    }
    if (next.language !== settings.language || next.start !== settings.start) await interfaceSettings(next);
    const { size, appearance, sound, volume, reducedMotion } = next;
    try { localStorage.setItem(preferenceKey, JSON.stringify({ size, appearance, sound, volume, reducedMotion })); } catch { /* This device keeps the setting until it closes. */ }
    apply(next); setSettings(next);
  }
  function change(next: Workspace, place?: Destination) { turnPage(() => { setDestination(place); setWorkspace(next); }); }
  return <InterfaceContext.Provider value={{settings, save, reload, readError}}>
    {workspace === 'personal' ? <TodayApp onWorkspaceChange={change} /> :
      workspace === 'projects' ? <ProjectsApp onWorkspaceChange={change} start={destination} />
        : <div className="shell"><aside className="sidebar"><Loading /></aside><main><Loading /></main></div>}
  </InterfaceContext.Provider>;
}
