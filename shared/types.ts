export type AnalysisMode = 'local-first' | 'local-only' | 'gemini-only';

export interface AppSettings {
  repoDir: string;
  githubToken: string;
  geminiApiKey: string;
  geminiModel: string;
  firefoxBinaryPath: string;
  analysisMode?: AnalysisMode;
  geminiThinkingLevel?: 'auto' | 'low' | 'medium' | 'high';
}

export interface LocalDomAnalysis {
  strategy:
    | 'repo-connector-match'
    | 'platform-fingerprint'
    | 'mediasession-oracle'
    | 'semantic-heuristic'
    | 'none';
  platformName?: string;
  matchedConnectorFile?: string;
  minedConnectorCount?: number;
  confidence: number;
  reasons: string[];
  playerSelector?: string;
  artistSelector?: string;
  trackSelector?: string;
  artistTrackSelector?: string;
  albumSelector?: string;
  trackArtSelector?: string;
  pauseButtonSelector?: string;
  playButtonSelector?: string;
  currentTimeSelector?: string;
  durationSelector?: string;
  playingStateSelector?: string;
  hasActiveAudioElement: boolean;
  sampleArtist?: string;
  sampleTrack?: string;
}

export interface RepoStatus {
  exists: boolean;
  isClean: boolean;
  currentBranch: string;
  defaultBranch: string;
  upstreamUrl: string | null;
  originUrl: string | null;
  forkOwner: string | null;
  dirtyFiles: string[];
}

export interface ConnectorIssue {
  id: number;
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  labels: string[];
  extractedUrl: string | null;
  extractedUrls?: string[];
  userLogin: string;
}

export interface MediaElementInfo {
  tag: 'audio' | 'video';
  paused: boolean;
  ended: boolean;
  currentTime: number;
  duration: number | null;
  src: string;
  id: string;
  className: string;
}

export interface DomCaptureResult {
  url: string;
  title: string;
  capturedAt: string;
  mediaSession: {
    playbackState: string | null;
    title: string | null;
    artist: string | null;
    album: string | null;
    artworkUrls: string[];
  } | null;
  mediaElements: MediaElementInfo[];
  sanitizedHtml: string;
  htmlByteLength: number;
  localAnalysis?: LocalDomAnalysis;
}

export interface LiveSelectorTestResult {
  url: string;
  playerFound: boolean;
  artist: string | null;
  track: string | null;
  album: string | null;
  trackArt: string | null;
  isPlaying: boolean | null;
  currentTime: string | null;
  duration: string | null;
  warnings: string[];
}

export interface GeneratedConnectorPayload {
  siteSlug: string;
  label: string;
  id: string;
  matches: string[];
  connectorCode: string;
  connectorsTsEntry: string;
  detectedSelectorsSummary: string;
  notes: string;
  source?: 'local' | 'gemini';
  confidence?: number;
  diagnosis?: string;
}

export interface ExistingConnectorInfo {
  label: string;
  id: string;
  siteSlug: string;
  connectorRelPath: string;
  matches: string[];
  urlAlreadyMatched: boolean;
}

export interface DestructiveDiffWarning {
  isDestructive: boolean;
  deletedLines: number;
  removedSymbols: string[];
  summary: string;
}

export interface AppliedConnectorResult {
  mode?: 'new' | 'update';
  branchName: string;
  connectorRelPath: string;
  connectorAbsPath: string;
  connectorCode: string;
  connectorDiff?: string;
  connectorsTsDiff: string;
  destructiveWarning?: DestructiveDiffWarning | null;
  generated: GeneratedConnectorPayload;
}

export interface IssueWorkState {
  issueNumber: number;
  issueTitle: string;
  siteSlug: string;
  label: string;
  branchName: string;
  connectorRelPath: string;
  mode?: 'new' | 'update';
  status: 'drafted' | 'committed' | 'pr_opened';
  commitSha?: string;
  prUrl?: string;
  prNumber?: number;
}

export interface BuildLogEvent {
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
  timestamp: string;
}

export interface BuildAndTestResult {
  success: boolean;
  buildOutputDir: string | null;
  webExtLaunched: boolean;
  manualInstructions?: string;
  error?: string;
}

export interface CreatePrInput {
  issueNumber: number;
  branchName: string;
  title: string;
  body: string;
  mode?: 'new' | 'update';
}

export interface CreatePrResult {
  prUrl: string;
  prNumber: number;
  headRef: string;
  baseRef: string;
}

export interface DiagnoseAndFixInput {
  issue: ConnectorIssue;
  previousCode: string;
  previousSummary: string;
  previousNotes: string;
  capture: DomCaptureResult;
  liveTest: LiveSelectorTestResult | null;
  userHint?: string;
  prFeedback?: PrFeedbackSummary | null;
  connectorRelPath: string;
  branchName: string;
  mode?: 'new' | 'update';
}

export interface PrCheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  title: string | null;
  summary: string | null;
  htmlUrl: string | null;
}

export interface PrReviewSummary {
  author: string;
  state: string;
  body: string;
  submittedAt: string;
}

export interface PrInlineComment {
  author: string;
  path: string;
  line: number | null;
  body: string;
  diffHunk: string;
  createdAt: string;
}

export interface PrIssueComment {
  author: string;
  body: string;
  createdAt: string;
}

export type PrCategoryLabel =
  | 'new-feature'
  | 'core-fix'
  | 'new-connector'
  | 'fixed-connector'
  | 'updated'
  | 'maintenance';

export type PrVersionLabel = 'major-change' | 'minor-change' | 'patch-change';

export interface ApplyPrLabelsResult {
  applied: boolean;
  permissionDenied?: boolean;
  labels: string[];
  message: string;
}

export interface PrFeedbackSummary {
  prNumber: number;
  title: string;
  state: string;
  merged: boolean;
  draft: boolean;
  mergeableState: string | null;
  htmlUrl: string;
  headSha: string;
  labels?: string[];
  updatedAt: string;
  fetchedAt: string;
  checks: PrCheckRun[];
  reviews: PrReviewSummary[];
  inlineComments: PrInlineComment[];
  issueComments: PrIssueComment[];
}

export interface StudioApi {
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  pickDirectory: () => Promise<string | null>;
  pickFile: () => Promise<string | null>;
  openExternal: (url: string) => Promise<void>;

  getRepoStatus: () => Promise<RepoStatus>;
  syncRepo: (autoCreateFork?: boolean) => Promise<{ status: RepoStatus; log: string[] }>;
  getIssueWorkStates: () => Promise<Record<number, IssueWorkState>>;

  fetchConnectorIssues: () => Promise<ConnectorIssue[]>;

  captureWebviewDom: (webContentsId: number) => Promise<DomCaptureResult>;
  testSelectorsLive: (params: {
    webContentsId: number;
    connectorCode: string;
  }) => Promise<LiveSelectorTestResult>;
  generateAndApplyConnector: (params: {
    issue: ConnectorIssue;
    capture: DomCaptureResult;
    forceGemini?: boolean;
  }) => Promise<AppliedConnectorResult>;
  diagnoseAndFixConnector: (input: DiagnoseAndFixInput) => Promise<AppliedConnectorResult>;
  cancelAiRequest: () => Promise<boolean>;
  fetchPrFeedback: (prNumber: number) => Promise<PrFeedbackSummary>;
  applyPrLabels: (params: {
    prNumber: number;
    categoryLabel: PrCategoryLabel;
    versionLabel: PrVersionLabel;
  }) => Promise<ApplyPrLabelsResult>;
  fixPrFormatting: (params: {
    branchName: string;
    connectorRelPath: string;
  }) => Promise<{ pushed: boolean; message: string }>;
  pushPrUpdate: (params: {
    issueNumber: number;
    branchName: string;
    connectorRelPath: string;
    label: string;
    prNumber: number;
  }) => Promise<{ pushed: boolean; commitSha?: string; message: string }>;
  detectExistingConnector: (url: string) => Promise<ExistingConnectorInfo | null>;
  loadExistingConnector: (issueNumber: number) => Promise<AppliedConnectorResult | null>;
  revertConnectorFile: (connectorRelPath: string) => Promise<{
    connectorCode: string;
    connectorDiff: string;
    connectorsTsDiff: string;
    destructiveWarning: DestructiveDiffWarning | null;
  }>;
  saveConnectorEdits: (params: {
    connectorRelPath: string;
    connectorCode: string;
  }) => Promise<{
    connectorsTsDiff: string;
    connectorDiff: string;
    fullDiff: string;
    destructiveWarning: DestructiveDiffWarning | null;
  }>;
  getCurrentDiff: () => Promise<string>;

  buildAndTestFirefox: (targetUrl: string) => Promise<BuildAndTestResult>;
  stopBuildProcess: () => Promise<void>;
  onBuildLog: (callback: (event: BuildLogEvent) => void) => () => void;

  commitConfirmedFix: (params: {
    issue: ConnectorIssue;
    siteSlug: string;
    label: string;
    branchName: string;
    connectorRelPath: string;
    mode?: 'new' | 'update';
  }) => Promise<IssueWorkState>;
  createPullRequest: (input: CreatePrInput) => Promise<CreatePrResult>;
}
