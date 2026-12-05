import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { detectTeamStorage } from './lib/teamFolder';
import { moveRenamedKeys } from './lib/storage';
import './index.css';

moveRenamedKeys(); // settings saved under the old key prefix (lib/storage.ts)

// Where saved teams live (the shared save folder, through Professor's Eye's server), before any page asks for them.
void detectTeamStorage().finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
