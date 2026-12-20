import './instrument';
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary fallback={<div style={{ padding: 24, color: '#fca5a5' }}>Something went wrong. The error was reported to Sentry.</div>}>
      <App />
    </Sentry.ErrorBoundary>
  </React.StrictMode>
);
