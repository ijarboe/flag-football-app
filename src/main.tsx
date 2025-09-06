import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

// Diagnostic logs
console.log('%c[Flag Football] Application starting...', 'color: #4CAF50; font-size: 14px; font-weight: bold');
console.log('%c[Flag Football] Console is working', 'color: #2196F3; font-size: 14px; font-weight: bold');

// Log environment information
console.log('%c[Flag Football] Environment:', 'color: #9C27B0; font-size: 12px', {
  isDevelopment: import.meta.env.DEV,
  mode: import.meta.env.MODE,
  baseUrl: import.meta.env.BASE_URL
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Optional but recommended for PWA installability:
// Ensure /public/sw.js exists (and bump its cache name when changed).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(console.error);
  });
}
