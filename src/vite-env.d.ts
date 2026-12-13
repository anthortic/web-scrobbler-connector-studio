/// <reference types="vite/client" />
import type { StudioApi } from '../shared/types';

declare global {
  interface Window {
    studioApi: StudioApi;
  }

  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          partition?: string;
          allowpopups?: string | boolean;
          preload?: string;
          useragent?: string;
        },
        HTMLElement
      >;
    }
  }
}

export interface ElectronWebviewElement extends HTMLElement {
  src: string;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  loadURL: (url: string) => Promise<void>;
  getURL: () => string;
  getWebContentsId: () => number;
}
