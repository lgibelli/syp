import { useEffect } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { jobManager } from '@/core/job-manager';
import { AboutView } from '@/ui/AboutView';
import { DiagnosticsView } from '@/ui/DiagnosticsView';
import { useHashRoute } from '@/ui/hooks';
import { JobsList } from '@/ui/JobsList';
import { JobView } from '@/ui/JobView';
import { SettingsView } from '@/ui/SettingsView';
import { Wizard } from '@/ui/Wizard';

const NAV: [string, string][] = [
  ['/', 'New transfer'],
  ['/jobs', 'Jobs'],
  ['/settings', 'Settings'],
  ['/diagnostics', 'Check services'],
  ['/about', 'About'],
];

export function App() {
  const route = useHashRoute();
  useEffect(() => {
    void jobManager.restoreTimers();
  }, []);
  const page = route.parts[0] ?? '';
  let view;
  if (page === 'jobs' && route.parts[1]) view = <JobView id={route.parts[1]} />;
  else if (page === 'jobs') view = <JobsList />;
  else if (page === 'settings') view = <SettingsView />;
  else if (page === 'diagnostics') view = <DiagnosticsView />;
  else if (page === 'about') view = <AboutView />;
  else view = <Wizard />;

  return (
    <div class="layout">
      <aside class="sidebar">
        <div class="brand">
          <img src={browser.runtime.getURL('/icon/48.png')} alt="" />
          <span>SYP</span>
        </div>
        <nav class="nav">
          {NAV.map(([path, label]) => (
            <a
              key={path}
              href={`#${path}`}
              class={(path === '/' ? page === '' : page === path.slice(1)) ? 'active' : ''}
            >
              {label}
            </a>
          ))}
        </nav>
      </aside>
      <main class="main">{view}</main>
    </div>
  );
}
