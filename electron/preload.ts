import { contextBridge, ipcRenderer } from 'electron';
import type { BuildLogEvent, StudioApi } from '../shared/types';

const studioApi: StudioApi = {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  pickDirectory: () => ipcRenderer.invoke('dialog:pickDirectory'),
  pickFile: () => ipcRenderer.invoke('dialog:pickFile'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  getRepoStatus: () => ipcRenderer.invoke('repo:status'),
  syncRepo: (autoCreateFork = true) => ipcRenderer.invoke('repo:sync', autoCreateFork),
  getIssueWorkStates: () => ipcRenderer.invoke('workstates:get'),

  fetchConnectorIssues: () => ipcRenderer.invoke('github:fetchIssues'),

  captureWebviewDom: (webContentsId) => ipcRenderer.invoke('dom:capture', webContentsId),
  testSelectorsLive: (params) => ipcRenderer.invoke('dom:testSelectors', params),
  generateAndApplyConnector: (params) => ipcRenderer.invoke('connector:generateAndApply', params),
  diagnoseAndFixConnector: (input) => ipcRenderer.invoke('connector:diagnoseAndFix', input),
  cancelAiRequest: () => ipcRenderer.invoke('ai:cancel'),
  fetchPrFeedback: (prNumber) => ipcRenderer.invoke('github:fetchPrFeedback', prNumber),
  applyPrLabels: (params) => ipcRenderer.invoke('github:applyPrLabels', params),
  fixPrFormatting: (params) => ipcRenderer.invoke('git:fixPrFormatting', params),
  pushPrUpdate: (params) => ipcRenderer.invoke('git:pushPrUpdate', params),
  detectExistingConnector: (url) => ipcRenderer.invoke('connector:detectExisting', url),
  loadExistingConnector: (issueNumber) => ipcRenderer.invoke('connector:loadExisting', issueNumber),
  revertConnectorFile: (connectorRelPath) =>
    ipcRenderer.invoke('connector:revertFile', connectorRelPath),
  saveConnectorEdits: (params) => ipcRenderer.invoke('connector:saveEdits', params),
  getCurrentDiff: () => ipcRenderer.invoke('git:diff'),

  buildAndTestFirefox: (targetUrl) => ipcRenderer.invoke('build:firefox', targetUrl),
  stopBuildProcess: () => ipcRenderer.invoke('build:stop'),
  onBuildLog: (callback: (event: BuildLogEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: BuildLogEvent) => {
      callback(payload);
    };
    ipcRenderer.on('build:log', listener);
    return () => {
      ipcRenderer.removeListener('build:log', listener);
    };
  },

  commitConfirmedFix: (params) => ipcRenderer.invoke('git:commitFix', params),
  createPullRequest: (input) => ipcRenderer.invoke('github:createPr', input),
};

contextBridge.exposeInMainWorld('studioApi', studioApi);
