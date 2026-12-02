import { StatusBar, Style } from '@capacitor/status-bar';
import { isIosCapacitor } from './platform';

export type AppearanceMode = 'dark' | 'light';

export function applyAppearance(mode: AppearanceMode = 'light'): void {
  const resolved: AppearanceMode = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'light' ? '#E8F2F4' : '#0B0B0C');
  if (isIosCapacitor()) {
    void StatusBar.setStyle({ style: resolved === 'light' ? Style.Dark : Style.Light });
  }
}
