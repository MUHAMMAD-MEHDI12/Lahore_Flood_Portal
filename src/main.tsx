import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import './lib/maplibre-setup';
import App from './App';
import './index.css';

// HashRouter is deliberate: GitHub Pages serves static files only, so a deep link
// such as /map would 404 on refresh with a browser-history router.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);
