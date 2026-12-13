import { webContents } from 'electron';
import type {
  DomCaptureResult,
  LiveSelectorTestResult,
  LocalDomAnalysis,
} from '../../shared/types';

function capturePageInWebview(): DomCaptureResult {
  const MAX_HTML_CHARS = 95000;
  const STRIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META',
    'IFRAME', 'OBJECT', 'EMBED', 'CANVAS', 'HEAD',
  ]);
  const KEEP_ATTRS = new Set([
    'id', 'class', 'role', 'title', 'alt', 'type', 'name',
    'href', 'src', 'controls', 'poster', 'disabled', 'value',
  ]);

  function queryAllDeep(selector: string, root: Document | ShadowRoot | Element = document): Element[] {
    const out: Element[] = Array.from(root.querySelectorAll(selector));
    const all = Array.from(root.querySelectorAll('*'));
    for (const el of all) {
      if (el.shadowRoot) {
        out.push(...queryAllDeep(selector, el.shadowRoot));
      }
    }
    return out;
  }

  const mediaElements = queryAllDeep('audio, video').map((node) => {
    const m = node as HTMLMediaElement;
    return {
      tag: m.tagName.toLowerCase() as 'audio' | 'video',
      paused: Boolean(m.paused),
      ended: Boolean(m.ended),
      currentTime: Number.isFinite(m.currentTime) ? Number(m.currentTime.toFixed(1)) : 0,
      duration: Number.isFinite(m.duration) ? Number(m.duration.toFixed(1)) : null,
      src: (m.currentSrc || m.getAttribute('src') || '').slice(0, 200),
      id: m.id || '',
      className: typeof m.className === 'string' ? m.className : '',
    };
  });

  const hasActiveAudioElement = mediaElements.some((m) => !m.paused && !m.ended);

  let mediaSession: DomCaptureResult['mediaSession'] = null;
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
    const ms = navigator.mediaSession;
    const md = ms.metadata;
    mediaSession = {
      playbackState: ms.playbackState || null,
      title: md?.title || null,
      artist: md?.artist || null,
      album: md?.album || null,
      artworkUrls: Array.isArray(md?.artwork)
        ? md.artwork.slice(0, 3).map((a) => String(a.src || '').slice(0, 200))
        : [],
    };
  }

  function isElementVisible(el: Element): boolean {
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    } catch {
      return true;
    }
  }

  function isStableClass(cls: string): boolean {
    if (!cls || cls.length < 2 || cls.length > 52) return false;
    if (/^(css-|sc-|jss|emotion-|chakra-|MuiBox-|tw-|svelte-|astro-)/.test(cls)) return false;
    if (/__[A-Za-z0-9_-]{5,}$/.test(cls) && /[0-9]/.test(cls)) return false;
    if (/^(flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|truncate|rounded|border|shadow|cursor-|transition|duration-|opacity-|z-|overflow-|items-|justify-|gap-|space-|w-|h-|min-|max-|p-|px-|py-|pt-|pb-|pl-|pr-|m-|mx-|my-|mt-|mb-|ml-|mr-|text-|font-|leading-|tracking-|bg-|hover:|focus:|active:|sm:|md:|lg:|xl:|dark:)/.test(cls)) {
      return false;
    }
    return /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(cls);
  }

  function isStableId(id: string): boolean {
    if (!id || id.length > 52) return false;
    if (/^(:r|react-aria|ember|mui-|radix-|headlessui-|ng-)/.test(id)) return false;
    if (/[0-9]{5,}$/.test(id)) return false;
    return true;
  }

  function buildUniqueSelector(el: Element | null, scope?: Element | null): string | undefined {
    if (!el || el === document.body || el === document.documentElement) return undefined;
    const root: Document | Element = scope || document;

    const testSel = (sel: string): boolean => {
      try {
        const matches = root.querySelectorAll(sel);
        return matches.length === 1 && matches[0] === el;
      } catch {
        return false;
      }
    };

    if (el.id && isStableId(el.id)) {
      const idSel = '#' + CSS.escape(el.id);
      if (testSel(idSel)) return idSel;
    }

    const stableAttrs = [
      'data-testid',
      'data-test',
      'data-cy',
      'itemprop',
      'data-amplitude-song-info',
      'data-track',
      'data-artist',
      'data-role',
    ];
    for (const attr of stableAttrs) {
      const val = el.getAttribute(attr);
      if (val && val.length < 60) {
        const sel = '[' + attr + '="' + val.replace(/"/g, '\\"') + '"]';
        if (testSel(sel)) return sel;
      }
    }

    const tag = el.tagName.toLowerCase();
    const classes = Array.from(el.classList || []).filter(isStableClass);

    for (const cls of classes) {
      const sel = '.' + CSS.escape(cls);
      if (testSel(sel)) return sel;
    }

    if (classes.length >= 2) {
      const sel = '.' + CSS.escape(classes[0]) + '.' + CSS.escape(classes[1]);
      if (testSel(sel)) return sel;
    }

    for (const cls of classes) {
      const sel = tag + '.' + CSS.escape(cls);
      if (testSel(sel)) return sel;
    }

    if (tag === 'button' || el.getAttribute('role') === 'button') {
      const aria = el.getAttribute('aria-label') || el.getAttribute('title');
      if (aria && aria.length < 40) {
        const sel = tag + '[aria-label="' + aria.replace(/"/g, '\\"') + '"]';
        if (testSel(sel)) return sel;
      }
    }

    let parent = el.parentElement;
    for (let hops = 0; hops < 3 && parent && parent !== document.body; hops++) {
      let parentPrefix = '';
      if (parent.id && isStableId(parent.id)) {
        parentPrefix = '#' + CSS.escape(parent.id);
      } else {
        const pCls = Array.from(parent.classList || []).filter(isStableClass)[0];
        if (pCls) parentPrefix = '.' + CSS.escape(pCls);
      }
      if (parentPrefix) {
        const childPart = classes[0] ? '.' + CSS.escape(classes[0]) : tag;
        const combined = parentPrefix + ' ' + childPart;
        if (testSel(combined)) return combined;
      }
      parent = parent.parentElement;
    }

    return undefined;
  }

  function findLCA(a: Element | null, b: Element | null): Element | null {
    if (!a || !b) return a || b;
    const ancestors = new Set<Element>();
    let cur: Element | null = a;
    while (cur && cur !== document.body) {
      ancestors.add(cur);
      cur = cur.parentElement;
    }
    cur = b;
    while (cur && cur !== document.body) {
      if (ancestors.has(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function detectPlaybackAndExtras(playerRoot: Element | Document) {
    let pauseButtonSelector: string | undefined;
    let playButtonSelector: string | undefined;
    let playingStateSelector: string | undefined;
    let trackArtSelector: string | undefined;
    let currentTimeSelector: string | undefined;
    let durationSelector: string | undefined;

    const buttons = Array.from(
      playerRoot.querySelectorAll(
        'button, [role="button"], a, .jp-pause, .jp-play, [class*="play" i], [class*="pause" i], [aria-pressed]'
      )
    );

    for (const btn of buttons) {
      const hint = [
        btn.getAttribute('aria-label') || '',
        btn.getAttribute('title') || '',
        btn.getAttribute('class') || '',
        btn.id || '',
        btn.getAttribute('data-testid') || '',
      ].join(' ');
      const vis = isElementVisible(btn);
      if (!pauseButtonSelector && vis && /\bpause\b|stop-btn|pause-btn|icon-pause|fa-pause/i.test(hint)) {
        pauseButtonSelector = buildUniqueSelector(btn);
      }
      if (!playButtonSelector && !vis && /\bplay\b|play-btn|icon-play|fa-play/i.test(hint) && !/pause/i.test(hint)) {
        playButtonSelector = buildUniqueSelector(btn);
      }
      if (
        !playingStateSelector &&
        vis &&
        (btn.getAttribute('aria-pressed') === 'true' ||
          btn.getAttribute('data-playing') === 'true' ||
          /\b(is-playing|playing|plyr--playing|jp-state-playing|amplitude-playing|audio-playing)\b/i.test(
            btn.getAttribute('class') || ''
          ))
      ) {
        playingStateSelector = buildUniqueSelector(btn);
      }
    }

    // Check if the player container itself carries a playing state class
    if (!playingStateSelector && playerRoot instanceof Element) {
      const cls = playerRoot.getAttribute('class') || '';
      const m = cls.match(/\b(is-playing|playing|plyr--playing|jp-state-playing|amplitude-playing|audio-playing|mejs__playing)\b/i);
      if (m?.[1]) {
        playingStateSelector = '.' + CSS.escape(m[1]);
      }
    }

    // Detect <img> artwork or background-image artwork
    const imgs = Array.from(playerRoot.querySelectorAll('img'));
    for (const img of imgs) {
      if (!isElementVisible(img)) continue;
      const hint = [
        img.getAttribute('class') || '',
        img.id || '',
        img.getAttribute('alt') || '',
        img.getAttribute('src') || '',
      ].join(' ');
      if (/cover|art|album|thumb|track|song|poster|now/i.test(hint)) {
        trackArtSelector = buildUniqueSelector(img);
        if (trackArtSelector) break;
      }
    }

    if (!trackArtSelector) {
      const bgNodes = Array.from(
        playerRoot.querySelectorAll('[class*="cover" i], [class*="art" i], [class*="thumb" i], [class*="album" i]')
      );
      for (const node of bgNodes) {
        if (!isElementVisible(node)) continue;
        try {
          const bg = window.getComputedStyle(node).backgroundImage;
          if (bg && bg.startsWith('url(') && !bg.includes('data:image/svg')) {
            trackArtSelector = buildUniqueSelector(node);
            if (trackArtSelector) break;
          }
        } catch {
          // ignore
        }
      }
    }

    const timeNodes = Array.from(playerRoot.querySelectorAll('span, div, time, p'));
    for (const node of timeNodes) {
      if (node.children.length > 0 || !isElementVisible(node)) continue;
      const t = (node.textContent || '').trim();
      if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) continue;
      const hint = (node.getAttribute('class') || '') + ' ' + (node.id || '');
      if (
        !currentTimeSelector &&
        /current|elapsed|progress|pos|start|time/i.test(hint) &&
        !/dur|total|end|rem/i.test(hint)
      ) {
        currentTimeSelector = buildUniqueSelector(node);
      } else if (!durationSelector && /dur|total|end|length/i.test(hint)) {
        durationSelector = buildUniqueSelector(node);
      }
    }

    return {
      pauseButtonSelector,
      playButtonSelector,
      playingStateSelector,
      trackArtSelector,
      currentTimeSelector,
      durationSelector,
    };
  }

  function matchOracleInDom(
    artistStr: string,
    trackStr: string,
    sourceLabel: string,
    baseConfidence: number
  ): LocalDomAnalysis | null {
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const targetArtist = norm(artistStr);
    const targetTrack = norm(trackStr);
    if (targetArtist.length < 2 || targetTrack.length < 2) return null;

    let artistNode: Element | null = null;
    let trackNode: Element | null = null;
    let combinedNode: Element | null = null;

    const allLeaves = Array.from(
      document.querySelectorAll('span, div, p, a, h1, h2, h3, h4, li, strong, em, marquee')
    );
    for (const el of allLeaves) {
      if (el.children.length > 2 || !isElementVisible(el)) continue;
      const text = norm(el.textContent || '');
      if (!text || text.length > 180) continue;

      if (!artistNode && text === targetArtist) artistNode = el;
      if (!trackNode && text === targetTrack) trackNode = el;
      if (
        !combinedNode &&
        text.includes(targetArtist) &&
        text.includes(targetTrack) &&
        text !== targetArtist &&
        text !== targetTrack
      ) {
        combinedNode = el;
      }
    }

    const artistSel = buildUniqueSelector(artistNode);
    const trackSel = buildUniqueSelector(trackNode);
    const combinedSel = buildUniqueSelector(combinedNode);

    if (!((artistSel && trackSel) || combinedSel)) return null;

    const lca = findLCA(artistNode || combinedNode, trackNode || combinedNode);
    const playerEl =
      lca?.closest('[class*="player" i], [id*="player" i], footer, header, aside') || lca;
    const playerSelector = buildUniqueSelector(playerEl);
    const extras = detectPlaybackAndExtras(playerEl || document);

    let confidence = baseConfidence;
    if (playerSelector) confidence += 5;
    if (
      extras.pauseButtonSelector ||
      extras.playButtonSelector ||
      extras.playingStateSelector ||
      hasActiveAudioElement
    ) {
      confidence += 5;
    }

    return {
      strategy: 'mediasession-oracle',
      confidence: Math.min(confidence, 96),
      reasons: [
        `Matched ${sourceLabel} ("${artistStr}" — "${trackStr}") directly to verified DOM selectors`,
      ],
      playerSelector,
      artistSelector: artistSel && trackSel ? artistSel : undefined,
      trackSelector: artistSel && trackSel ? trackSel : undefined,
      artistTrackSelector: !(artistSel && trackSel) ? combinedSel : undefined,
      pauseButtonSelector: extras.pauseButtonSelector,
      playButtonSelector: extras.playButtonSelector,
      playingStateSelector: extras.playingStateSelector,
      trackArtSelector: extras.trackArtSelector,
      currentTimeSelector: extras.currentTimeSelector,
      durationSelector: extras.durationSelector,
      hasActiveAudioElement,
      sampleArtist: artistStr,
      sampleTrack: trackStr,
    };
  }

  function scoreBestPlayerContainer(): Element {
    const candidates = Array.from(
      document.querySelectorAll(
        '[id*="player" i], [class*="player" i], [class*="now-playing" i], [class*="nowplaying" i], [id*="nowplaying" i], [class*="audio-bar" i], footer, [role="region"]'
      )
    ).filter(isElementVisible);

    let bestEl: Element = document.body;
    let bestScore = -1;

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      // Skip tiny icons or the entire document wrapper
      if (rect.width < 120 || rect.height < 28 || rect.height > window.innerHeight * 0.85) continue;

      let score = 0;
      const hint = (el.id || '') + ' ' + (el.getAttribute('class') || '');
      if (/player|now[-_]?play|audio[-_]?bar|stream[-_]?bar/i.test(hint)) score += 20;
      if (el.querySelector('button, [role="button"], [class*="play" i], [class*="pause" i]')) score += 25;
      if (el.querySelector('audio, video, input[type="range"], progress')) score += 15;
      if (/\b\d{1,2}:\d{2}\b/.test(el.textContent || '')) score += 15;
      try {
        const pos = window.getComputedStyle(el).position;
        if (pos === 'fixed' || pos === 'sticky') score += 15;
      } catch {
        // ignore
      }

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }

    return bestEl;
  }

  function runLocalAnalysis(): LocalDomAnalysis {
    const reasons: string[] = [];

    // Stage 1: 15+ Known Radio / Streaming / Audio Player Platform Fingerprints
    const fingerprints: Array<{
      name: string;
      player: string;
      artist?: string;
      track?: string;
      artistTrack?: string;
      pause?: string;
      play?: string;
      playingState?: string;
      art?: string;
    }> = [
      {
        name: 'AmplitudeJS',
        player: '.amplitude-playing, #player, .player',
        artist: '[data-amplitude-song-info="artist"]',
        track: '[data-amplitude-song-info="name"]',
        playingState: '.amplitude-playing',
        art: '[data-amplitude-song-info="cover_art_url"]',
      },
      {
        name: 'AzuraCast',
        player: '.radio-player-widget, #radio-player-controls',
        artist: '.now-playing-artist',
        track: '.now-playing-title',
        pause: '.radio-control-pause-button',
        art: '.now-playing-art img',
      },
      {
        name: 'Centova Cast',
        player: '.cc_streaminfo, #cc_strinfo_song',
        artist: '#cc_strinfo_trackartist',
        track: '#cc_strinfo_tracktitle',
        artistTrack: '.cc_streaminfo',
      },
      {
        name: 'Sonaar MP3 Player',
        player: '.iron-audioplayer, .srp_player_boxed',
        artist: '.srp_track_artist, .artist-name',
        track: '.srp_track_title, .track-name',
        playingState: '.audio-playing',
      },
      {
        name: 'Radio.co',
        player: '.radioco-player, .radioco-nowPlaying',
        artistTrack: '.radioco-nowPlaying',
      },
      {
        name: 'Radiojar',
        player: '.rj-player, #rj-player',
        artist: '.rj-artist, .rj-track-artist',
        track: '.rj-title, .rj-track-title',
        artistTrack: '.rj-now-playing',
      },
      {
        name: 'RadioKing',
        player: '.rk-player, .radioking-player',
        artist: '.rk-artist, .track-artist',
        track: '.rk-title, .track-title',
      },
      {
        name: 'LibreTime / Airtime',
        player: '.airtime-player, #headerLiveHolder',
        artistTrack: '#currentShow, .on-air-track',
      },
      {
        name: 'Live365',
        player: '.live365-player, [class*="PlayerBar"]',
        artist: '.live365-artist, [class*="TrackArtist"]',
        track: '.live365-title, [class*="TrackTitle"]',
      },
      {
        name: 'WordPress Cue',
        player: '.cue-playlist',
        artist: '.cue-current-track-artist',
        track: '.cue-current-track-title',
        playingState: '.cue-playlist.is-playing',
      },
      {
        name: 'Podlove / Castos',
        player: '.podlove-web-player, .castos-player',
        artist: '.show-title, .podcast-title',
        track: '.episode-title',
      },
      {
        name: 'Plyr',
        player: '.plyr',
        artist: '.plyr__artist',
        track: '.plyr__title',
        playingState: '.plyr--playing',
      },
      {
        name: 'MediaElement.js',
        player: '.mejs__container',
        artistTrack: '.mejs__title, .mejs-title',
        pause: '.mejs__pause button',
        play: '.mejs__play button',
      },
      {
        name: 'jPlayer',
        player: '.jp-audio, .jp-jplayer',
        artistTrack: '.jp-title',
        play: '.jp-play',
        pause: '.jp-pause',
        playingState: '.jp-state-playing',
      },
      {
        name: 'Navidrome / Subsonic',
        player: '.react-jinke-music-player-main',
        artist: '.music-player-panel .song-artist, .audio-title a:last-child',
        track: '.music-player-panel .song-title, .audio-title a:first-child',
      },
    ];

    for (const fp of fingerprints) {
      const artistEl = fp.artist ? document.querySelector(fp.artist) : null;
      const trackEl = fp.track ? document.querySelector(fp.track) : null;
      const atEl = fp.artistTrack ? document.querySelector(fp.artistTrack) : null;

      const artistText = (artistEl?.textContent || '').trim();
      const trackText = (trackEl?.textContent || '').trim();
      const atText = (atEl?.textContent || '').trim();

      if ((artistText && trackText) || (atText && /\s[-–—]\s/.test(atText))) {
        const playerEl =
          document.querySelector(fp.player) ||
          findLCA(artistEl, trackEl) ||
          atEl?.parentElement ||
          null;
        const playerSelector = buildUniqueSelector(playerEl) || fp.player.split(',')[0].trim();
        const extras = detectPlaybackAndExtras(playerEl || document);
        reasons.push(`Matched known player platform: ${fp.name}`);
        return {
          strategy: 'platform-fingerprint',
          platformName: fp.name,
          confidence: 95,
          reasons,
          playerSelector,
          artistSelector: artistText ? fp.artist : undefined,
          trackSelector: trackText ? fp.track : undefined,
          artistTrackSelector: !artistText && atText ? fp.artistTrack : undefined,
          pauseButtonSelector:
            (fp.pause && document.querySelector(fp.pause) ? fp.pause : undefined) ||
            extras.pauseButtonSelector,
          playButtonSelector:
            (fp.play && document.querySelector(fp.play) ? fp.play : undefined) ||
            extras.playButtonSelector,
          playingStateSelector:
            (fp.playingState && document.querySelector(fp.playingState)
              ? fp.playingState
              : undefined) || extras.playingStateSelector,
          trackArtSelector:
            (fp.art && document.querySelector(fp.art) ? fp.art : undefined) ||
            extras.trackArtSelector,
          currentTimeSelector: extras.currentTimeSelector,
          durationSelector: extras.durationSelector,
          hasActiveAudioElement,
          sampleArtist: artistText || undefined,
          sampleTrack: trackText || atText || undefined,
        };
      }
    }

    // Stage 2A: MediaSession Oracle Matching
    if (mediaSession?.artist && mediaSession?.title) {
      const msMatch = matchOracleInDom(
        mediaSession.artist,
        mediaSession.title,
        'live MediaSession metadata',
        86
      );
      if (msMatch) return msMatch;
    }

    // Stage 2B: document.title Oracle Matching ("Artist - Track | Station")
    const cleanedTitle = (document.title || '')
      .replace(/^(now playing|playing|on air|live)\s*[:\-–—]\s*/i, '')
      .split(/[|•·]/)[0]
      .trim();
    const titlePair = cleanedTitle.match(/^([^-–—]{2,55})\s+[-–—]\s+([^-–—]{2,75})$/);
    if (titlePair) {
      const titleMatch = matchOracleInDom(
        titlePair[1].trim(),
        titlePair[2].trim(),
        'document.title metadata',
        80
      );
      if (titleMatch) return titleMatch;
    }

    // Stage 3: Scored Active Player Container + Semantic DOM Heuristics
    const searchScope = scoreBestPlayerContainer();
    const leafNodes = Array.from(
      searchScope.querySelectorAll('span, div, p, a, h1, h2, h3, h4, strong, em, marquee')
    ).filter((el) => el.children.length <= 1 && isElementVisible(el));

    let bestArtist: { el: Element; score: number; sel: string; text: string } | null = null;
    let bestTrack: { el: Element; score: number; sel: string; text: string } | null = null;
    let bestCombined: { el: Element; score: number; sel: string; text: string } | null = null;

    for (const el of leafNodes) {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length < 2 || text.length > 140) continue;
      if (
        /^(home|about|contact|menu|login|sign in|search|listen|live|donate|schedule|privacy|cookies|volume|mute|share|settings)$/i.test(
          text
        )
      ) {
        continue;
      }

      const hint = [
        el.id || '',
        el.getAttribute('class') || '',
        el.getAttribute('data-testid') || '',
        el.getAttribute('itemprop') || '',
        el.getAttribute('aria-label') || '',
        el.getAttribute('data-role') || '',
      ].join(' ');

      const sel = buildUniqueSelector(el);
      if (!sel) continue;

      let artistScore = 0;
      if (
        /\b(artist|performer|band|author|singer|byArtist)\b|track[-_]?artist|song[-_]?artist|now[-_]?playing[-_]?artist/i.test(
          hint
        )
      ) {
        artistScore += 48;
      }
      if (/player|now[-_]?play|current|meta/i.test(hint)) artistScore += 10;
      if (artistScore > 0 && (!bestArtist || artistScore > bestArtist.score)) {
        bestArtist = { el, score: artistScore, sel, text };
      }

      let trackScore = 0;
      if (
        /\b(track|song|track[-_]?title|song[-_]?title|track[-_]?name|song[-_]?name|now[-_]?playing[-_]?title)\b/i.test(
          hint
        ) &&
        !/artist/i.test(hint)
      ) {
        trackScore += 48;
      }
      if (
        /player|now[-_]?play|current|meta/i.test(hint) &&
        /title|name/i.test(hint) &&
        !/artist/i.test(hint)
      ) {
        trackScore += 36;
      }
      if (trackScore > 0 && (!bestTrack || trackScore > bestTrack.score)) {
        bestTrack = { el, score: trackScore, sel, text };
      }

      if (/^[^-–—|]{2,60}\s+[-–—]\s+[^-–—|]{2,80}$/.test(text)) {
        let combScore = searchScope !== document.body ? 38 : 28;
        if (/now[-_]?play|current|track|song|player|meta|info|marquee|ticker/i.test(hint)) {
          combScore += 30;
        }
        if (!bestCombined || combScore > bestCombined.score) {
          bestCombined = { el, score: combScore, sel, text };
        }
      }
    }

    const hasPair = Boolean(bestArtist && bestTrack && bestArtist.el !== bestTrack.el);
    const hasCombined = Boolean(bestCombined && bestCombined.score >= 55);

    if (hasPair || hasCombined) {
      const lca = hasPair
        ? findLCA(bestArtist!.el, bestTrack!.el)
        : bestCombined!.el.parentElement;
      const playerEl =
        (searchScope !== document.body ? searchScope : null) ||
        lca?.closest('[id*="player" i], [class*="player" i], [class*="now-playing" i], footer, header') ||
        lca;
      const playerSelector = buildUniqueSelector(playerEl);
      const extras = detectPlaybackAndExtras(playerEl || searchScope);

      let confidence = hasPair ? 64 : 60;
      if (playerSelector) confidence += 12;
      if (extras.pauseButtonSelector || extras.playButtonSelector || extras.playingStateSelector) {
        confidence += 12;
      } else if (hasActiveAudioElement) {
        confidence += 8;
      }
      if (extras.trackArtSelector) confidence += 4;

      reasons.push(
        hasPair
          ? `Semantic selectors matched artist ("${bestArtist!.text}") and track ("${bestTrack!.text}")`
          : `Semantic combined artist-track matched ("${bestCombined!.text}")`
      );
      if (!playerSelector) reasons.push('Missing stable playerSelector container');
      if (
        !extras.pauseButtonSelector &&
        !extras.playButtonSelector &&
        !extras.playingStateSelector &&
        !hasActiveAudioElement
      ) {
        reasons.push('Could not verify playback state selector or active <audio>');
      }

      return {
        strategy: 'semantic-heuristic',
        confidence: Math.min(confidence, 92),
        reasons,
        playerSelector,
        artistSelector: hasPair ? bestArtist!.sel : undefined,
        trackSelector: hasPair ? bestTrack!.sel : undefined,
        artistTrackSelector: !hasPair && hasCombined ? bestCombined!.sel : undefined,
        pauseButtonSelector: extras.pauseButtonSelector,
        playButtonSelector: extras.playButtonSelector,
        playingStateSelector: extras.playingStateSelector,
        trackArtSelector: extras.trackArtSelector,
        currentTimeSelector: extras.currentTimeSelector,
        durationSelector: extras.durationSelector,
        hasActiveAudioElement,
        sampleArtist: hasPair ? bestArtist!.text : undefined,
        sampleTrack: hasPair ? bestTrack!.text : bestCombined?.text,
      };
    }

    reasons.push('No high-confidence local selector pattern matched');
    return {
      strategy: 'none',
      confidence: 0,
      reasons,
      hasActiveAudioElement,
    };
  }

  function checkVisibility(el: Element): boolean | 'hidden-control' {
    const tag = el.tagName;
    if (tag === 'AUDIO' || tag === 'VIDEO') return true;
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        const hint = String(el.getAttribute('class') || '') + ' ' + String(el.id || '');
        if (
          tag === 'BUTTON' ||
          el.getAttribute('role') === 'button' ||
          /(play|pause|stop|track|artist|player)/i.test(hint)
        ) {
          return 'hidden-control';
        }
        return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  function sanitizeNode(node: Node, depth: number): string {
    if (depth > 22) return '';
    if (node.nodeType === 3) {
      const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
      return txt ? txt.slice(0, 240) : '';
    }
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    const tag = el.tagName;
    if (STRIP_TAGS.has(tag)) return '';
    const vis = checkVisibility(el);
    if (vis === false) return '';

    const lowerTag = tag.toLowerCase();
    const attrs: string[] = [];
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (KEEP_ATTRS.has(name) || name.startsWith('data-') || name.startsWith('aria-')) {
        let val = attr.value || '';
        if (val.startsWith('data:image')) val = '[data-uri]';
        if (val.length > 160) val = val.slice(0, 160) + '…';
        attrs.push(name + '="' + val.replace(/"/g, '&quot;') + '"');
      }
    }
    if (vis === 'hidden-control') attrs.push('data-ws-hidden="true"');
    if (tag === 'AUDIO' || tag === 'VIDEO') {
      const m = el as HTMLMediaElement;
      attrs.push('data-ws-paused="' + String(Boolean(m.paused)) + '"');
      attrs.push('data-ws-time="' + String(Math.floor(m.currentTime || 0)) + '"');
      if (Number.isFinite(m.duration)) {
        attrs.push('data-ws-duration="' + String(Math.floor(m.duration)) + '"');
      }
    }
    if (tag === 'SVG') return '<svg' + (attrs.length ? ' ' + attrs.join(' ') : '') + ' />';

    let inner = '';
    for (const child of Array.from(el.childNodes)) {
      const piece = sanitizeNode(child, depth + 1);
      if (piece) inner += piece;
    }
    if (!inner && attrs.length === 0 && tag !== 'AUDIO' && tag !== 'VIDEO' && tag !== 'IMG') {
      return '';
    }
    const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
    if (!inner) return '<' + lowerTag + attrStr + ' />';
    return '<' + lowerTag + attrStr + '>' + inner + '</' + lowerTag + '>';
  }

  const localAnalysis = runLocalAnalysis();

  let sanitizedHtml = document.body ? sanitizeNode(document.body, 0) : '';
  if (sanitizedHtml.length > MAX_HTML_CHARS) {
    const half = Math.floor(MAX_HTML_CHARS / 2);
    sanitizedHtml =
      sanitizedHtml.slice(0, half) +
      '\n<!-- ...DOM TRUNCATED IN MIDDLE... -->\n' +
      sanitizedHtml.slice(-half);
  }

  return {
    url: window.location.href,
    title: document.title,
    capturedAt: new Date().toISOString(),
    mediaSession,
    mediaElements,
    sanitizedHtml,
    htmlByteLength: sanitizedHtml.length,
    localAnalysis,
  };
}

interface ParsedConnectorSelectors {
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
  isPlayingSelector?: string;
  hasCustomIsPlaying?: boolean;
}

function parseSelectorsFromCode(code: string): ParsedConnectorSelectors {
  const extract = (prop: string): string | undefined => {
    const re = new RegExp("Connector\\." + prop + "\\s*=\\s*(['\\x22\\x60])([^'\\x22\\x60]+)\\1");
    const m = code.match(re);
    return m?.[2];
  };
  return {
    playerSelector: extract('playerSelector'),
    artistSelector: extract('artistSelector'),
    trackSelector: extract('trackSelector'),
    artistTrackSelector: extract('artistTrackSelector'),
    albumSelector: extract('albumSelector'),
    trackArtSelector: extract('trackArtSelector'),
    pauseButtonSelector: extract('pauseButtonSelector'),
    playButtonSelector: extract('playButtonSelector'),
    currentTimeSelector: extract('currentTimeSelector'),
    durationSelector: extract('durationSelector'),
    isPlayingSelector: (() => {
      const m = code.match(
        new RegExp("Connector\\.isPlaying\\s*=\\s*\\(\\)\\s*=>[\\s\\S]*?querySelector(?:<[^>]+>)?\\(\\s*(['\\x22\\x60])([^'\\x22\\x60]+)\\1\\s*\\)")
      );
      return m?.[2] && !/audio|video/i.test(m[2]) ? m[2] : undefined;
    })(),
    hasCustomIsPlaying: /Connector\.isPlaying\s*=/.test(code),
  };
}

function evaluateSelectorsInPage(sels: ParsedConnectorSelectors): LiveSelectorTestResult {
  const warnings: string[] = [];
  const isVis = (el: Element | null): boolean => {
    if (!el) return false;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    } catch {
      return true;
    }
  };
  const getText = (sel?: string): string | null => {
    if (!sel) return null;
    try {
      const el = document.querySelector(sel);
      if (!el) {
        warnings.push(`Selector not found: ${sel}`);
        return null;
      }
      return (el.textContent || '').replace(/\s+/g, ' ').trim() || null;
    } catch {
      warnings.push(`Invalid CSS selector: ${sel}`);
      return null;
    }
  };

  let playerFound = true;
  if (sels.playerSelector) {
    try {
      playerFound = Boolean(document.querySelector(sels.playerSelector));
      if (!playerFound) warnings.push(`playerSelector not found: ${sels.playerSelector}`);
    } catch {
      playerFound = false;
      warnings.push(`Invalid playerSelector: ${sels.playerSelector}`);
    }
  }

  let artist = getText(sels.artistSelector);
  let track = getText(sels.trackSelector);

  if ((!artist || !track) && sels.artistTrackSelector) {
    const combined = getText(sels.artistTrackSelector);
    if (combined) {
      const parts = combined.split(/\s+[-–—]\s+/);
      if (parts.length >= 2) {
        artist = artist || parts[0].trim();
        track = track || parts.slice(1).join(' - ').trim();
      } else {
        track = track || combined;
        warnings.push(`artistTrackSelector matched "${combined}" without a " - " separator`);
      }
    }
  }

  const album = getText(sels.albumSelector);
  const currentTime = getText(sels.currentTimeSelector);
  const duration = getText(sels.durationSelector);

  let trackArt: string | null = null;
  if (sels.trackArtSelector) {
    try {
      const el = document.querySelector(sels.trackArtSelector);
      if (el instanceof HTMLImageElement) {
        trackArt = el.currentSrc || el.src || null;
      } else if (el) {
        const bg = window.getComputedStyle(el).backgroundImage;
        const m = bg.match(/url\(["']?([^"')]+)["']?\)/);
        trackArt = m?.[1] || null;
      }
    } catch {
      warnings.push(`Invalid trackArtSelector: ${sels.trackArtSelector}`);
    }
  }

  let isPlaying: boolean | null = null;
  if (sels.pauseButtonSelector) {
    try {
      isPlaying = isVis(document.querySelector(sels.pauseButtonSelector));
    } catch {
      warnings.push(`Invalid pauseButtonSelector: ${sels.pauseButtonSelector}`);
    }
  } else if (sels.playButtonSelector) {
    try {
      const el = document.querySelector(sels.playButtonSelector);
      isPlaying = el ? !isVis(el) : null;
    } catch {
      warnings.push(`Invalid playButtonSelector: ${sels.playButtonSelector}`);
    }
  } else if (sels.isPlayingSelector) {
    try {
      isPlaying = Boolean(document.querySelector(sels.isPlayingSelector));
    } catch {
      warnings.push(`Invalid isPlaying selector: ${sels.isPlayingSelector}`);
    }
  } else {
    const media = document.querySelector<HTMLMediaElement>('audio, video');
    if (media) isPlaying = !media.paused && !media.ended;
  }

  return {
    url: window.location.href,
    playerFound,
    artist,
    track,
    album,
    trackArt,
    isPlaying,
    currentTime,
    duration,
    warnings,
  };
}

export async function captureWebviewDom(webContentsId: number): Promise<DomCaptureResult> {
  const wc = webContents.fromId(webContentsId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('Target webview is not ready. Please load a site first.');
  }

  const script = `(${capturePageInWebview.toString()})()`;
  const result = (await wc.executeJavaScript(script, true)) as DomCaptureResult;
  if (!result || typeof result.sanitizedHtml !== 'string') {
    throw new Error('Failed to capture DOM snapshot from webview.');
  }
  return result;
}

export async function testConnectorSelectorsInWebview(
  webContentsId: number,
  connectorCode: string
): Promise<LiveSelectorTestResult> {
  const wc = webContents.fromId(webContentsId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('Target webview is not ready.');
  }
  const parsed = parseSelectorsFromCode(connectorCode);
  const script = `(${evaluateSelectorsInPage.toString()})(${JSON.stringify(parsed)})`;
  return (await wc.executeJavaScript(script, true)) as LiveSelectorTestResult;
}
