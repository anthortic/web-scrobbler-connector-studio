import Store from 'electron-store';
import os from 'node:os';
import path from 'node:path';
import type { AppSettings, IssueWorkState } from '../../shared/types';

interface StoreSchema {
  settings: AppSettings;
  workStates: Record<number, IssueWorkState>;
}

const defaultRepoDir = path.join(os.homedir(), 'web-scrobbler');

const store = new Store<StoreSchema>({
  name: 'connector-studio-config',
  defaults: {
    settings: {
      repoDir: defaultRepoDir,
      githubToken: '',
      geminiApiKey: '',
      geminiModel: 'gemini-3.8-flash',
      firefoxBinaryPath: '',
      analysisMode: 'local-first',
      geminiThinkingLevel: 'auto',
    },
    workStates: {},
  },
});

export function getSettings(): AppSettings {
  return {
    analysisMode: 'local-first',
    ...store.get('settings'),
  };
}

export function saveSettings(partial: Partial<AppSettings>): AppSettings {
  const next: AppSettings = {
    ...store.get('settings'),
    ...partial,
  };
  store.set('settings', next);
  return next;
}

export function getWorkStates(): Record<number, IssueWorkState> {
  return store.get('workStates') || {};
}

export function upsertWorkState(state: IssueWorkState): Record<number, IssueWorkState> {
  const current = getWorkStates();
  const next = {
    ...current,
    [state.issueNumber]: state,
  };
  store.set('workStates', next);
  return next;
}
