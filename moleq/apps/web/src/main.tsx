import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './app/App';
import { useStore } from './app/store';

// Test/automation hook (read-only access to state for Playwright assertions); no data leaves the page.
(window as unknown as { __moleq: typeof useStore }).__moleq = useStore;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
