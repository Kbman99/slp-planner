/// <reference types="vite/client" />

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AppProblem, ErrorBoundary } from './components/Problems';
import './styles.css';
import './tempo.css';

// Pages loaded later would bring their stylesheets in after styles.css and start winning over it. Taking them all now
// keeps styles.css last (Vite lifts these above the imports here), without a list to keep up to date.
import.meta.glob(['./components/*.css', './pages/*.css'], { eager: true });

// Making a PDF or printing puts the page in its paper colors and back. With fades paused it isn't seen on screen.
const root = document.documentElement;
window.addEventListener('beforeprint', () => root.classList.add('is-printing'));
window.addEventListener('afterprint', () => requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('is-printing'))));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={() => <AppProblem />}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
