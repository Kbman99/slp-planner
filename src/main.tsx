import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AppProblem, ErrorBoundary } from './components/Problems';
import './styles.css';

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
