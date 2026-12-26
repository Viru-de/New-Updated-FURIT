import {createRoot} from 'react-dom/client';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/500.css';
import '@fontsource/noto-sans-devanagari/600.css';
import '@fontsource/noto-sans-devanagari/700.css';
import '@fontsource/noto-sans-devanagari/800.css';
import App from './App.tsx';
import './index.css';
import { initDisableNumberInputScroll } from './utils/disableNumberInputScroll';
import { getDesktopBridge } from './platform/desktopBridge';
import { db } from './services/db';

// Initialize global mouse-wheel protection for all numeric inputs ERP-wide
initDisableNumberInputScroll();

const rootElement = document.getElementById('root')!;

async function bootstrapApplication() {
  if (getDesktopBridge()?.db) {
    const hydrated = await db.hydrateDesktopDatabase();
    if (!hydrated) {
      const errorMsg =
        db.getLastDesktopWriteError() ||
        'Unable to open the local SQLite database. Please restart HariKripa ERP.';
      rootElement.textContent = '';
      const panel = document.createElement('div');
      panel.setAttribute(
        'style',
        'min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#f8fafc;color:#0f172a;font-family:Plus Jakarta Sans,sans-serif;'
      );
      const card = document.createElement('div');
      card.setAttribute(
        'style',
        'max-width:460px;background:#fff;border:1px solid #fecdd3;border-radius:16px;padding:24px;box-shadow:0 4px 24px rgba(15,23,42,0.08);'
      );
      const title = document.createElement('h1');
      title.textContent = 'Database Initialization Error';
      title.setAttribute('style', 'font-size:18px;font-weight:700;color:#9f1239;margin:0 0 8px;');
      const body = document.createElement('p');
      body.textContent = errorMsg;
      body.setAttribute('style', 'font-size:13px;line-height:1.5;color:#475569;margin:0;');
      card.appendChild(title);
      card.appendChild(body);
      panel.appendChild(card);
      rootElement.appendChild(panel);
      return;
    }
  }

  createRoot(rootElement).render(<App />);
}

void bootstrapApplication();

