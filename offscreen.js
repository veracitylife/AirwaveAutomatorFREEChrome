const audio = document.getElementById('player');
const audio2 = document.getElementById('player2');
let current = null;
let metaTimer = null;

let audioCtx = null, analyser = null, gainNode = null, vizTimer = null, freqBins = 64;
let lastProgressTime = 0;

// Dual audio crossfade system
let primaryAudio = audio;
let secondaryAudio = audio2;
let primaryGain = null;
let secondaryGain = null;
let isCrossfading = false;
let stallTimer = null;
let urlList = [];
let urlIndex = 0;

// Audio quality settings
const AUDIO_SETTINGS = {
  bufferSize: 4096,        // Larger buffer for smoother playback
  sampleRate: 44100,       // Standard sample rate
  channels: 2,             // Stereo
  bitRate: 128,            // Target bitrate
  preloadSeconds: 2,       // Reduced to 2-second buffer for faster start
  maxCacheSize: 10,        // Cache up to 10 streams
  reconnectDelay: 2000,   // 2 second delay between reconnects
  maxRetries: 3,           // Maximum retry attempts
  bufferThreshold: 0.01,  // Much lower threshold - start playing sooner
  maxBufferWait: 5000,   // Reduced timeout to 5 seconds
  crossfadeDuration: 0.4,  // Crossfade duration in seconds
  stallTimeout: 3000      // Increased stall timeout to 3 seconds
};

chrome.runtime.onMessage.addListener((msg) => {
  if (msg._target && msg._target !== 'offscreen') return;
  if (msg.type === 'aa_play') playStream(msg.stream, msg.index);
  else if (msg.type === 'aa_stop') stopAll();
  else if (msg.type === 'aa_test_stream') testStream(msg.stream).catch(()=>{});
  else if (msg.type === 'aa_test_metadata') testMetadata(msg.stream).catch(()=>{});
  else if (msg.type === 'aa_update_volume') updateVolume(msg.volume);
  else if (msg.type === 'aa_force_unmute') forceUnmute();
});

function updateVolume(volume) {
  const vol = Number(volume || 0.8);
  if (primaryGain) primaryGain.gain.value = vol;
  if (secondaryGain) secondaryGain.gain.value = vol;
  console.log('[Airwave] Volume updated to:', vol);
}

function forceUnmute() {
  console.log('[Airwave] Force unmute requested');
  
  // Unmute both audio elements
  primaryAudio.muted = false;
  secondaryAudio.muted = false;
  
  // Try to play if paused
  if (primaryAudio.paused && primaryAudio.src) {
    primaryAudio.play().then(() => {
      console.log('[Airwave] Force unmute: audio playing');
      send({ type: 'aa_buffering', buffering: false, message: 'Playing (force unmuted)' });
    }).catch((error) => {
      console.error('[Airwave] Force unmute play failed:', error);
    });
  }
  
  // Disable WebAudio gain nodes temporarily
  if (primaryGain) primaryGain.gain.value = 1.0;
  if (secondaryGain) secondaryGain.gain.value = 1.0;
  
  console.log('[Airwave] Force unmute completed');
}

// Initialize audio configuration
configureAudioElement();
audio.addEventListener('timeupdate', () => { lastProgressTime = Date.now(); });

// Configure audio elements for optimal streaming
function configureAudioElement() {
  // Configure primary audio
  primaryAudio.preload = 'auto';
  primaryAudio.crossOrigin = 'anonymous';
  primaryAudio.volume = 0.8;
  
  // Configure secondary audio
  secondaryAudio.preload = 'auto';
  secondaryAudio.crossOrigin = 'anonymous';
  secondaryAudio.volume = 0.8;
  
  // Add event listeners for better buffering control
  const addAudioListeners = (audioEl, name) => {
    audioEl.addEventListener('loadstart', () => {
      console.log(`[Airwave] ${name} load started`);
      send({ type: 'aa_buffering', buffering: true, message: 'Loading stream...' });
    });
    
    audioEl.addEventListener('canplay', () => {
      console.log(`[Airwave] ${name} can start playing`);
      send({ type: 'aa_buffering', buffering: true, message: 'Buffering...' });
    });
    
    audioEl.addEventListener('canplaythrough', () => {
      console.log(`[Airwave] ${name} fully buffered`);
      send({ type: 'aa_buffering', buffering: false, message: 'Ready to play' });
    });
    
    audioEl.addEventListener('waiting', () => {
      console.log(`[Airwave] ${name} buffering...`);
      send({ type: 'aa_buffering', buffering: true, message: 'Buffering...' });
    });
    
    audioEl.addEventListener('playing', () => {
      console.log(`[Airwave] ${name} playing`);
      send({ type: 'aa_buffering', buffering: false, message: 'Playing' });
    });
    
    audioEl.addEventListener('stalled', () => {
      console.warn(`[Airwave] ${name} stalled, attempting recovery`);
      send({ type: 'aa_buffering', buffering: true, message: 'Connection stalled, recovering...' });
    });
    
    audioEl.addEventListener('error', (e) => {
      console.error(`[Airwave] ${name} error:`, e);
      send({ type: 'aa_play_error', message: 'Audio playback error', error: e.type });
    });
    
    // Add progress tracking for buffering
    audioEl.addEventListener('progress', () => {
      if (audioEl.buffered.length > 0) {
        const bufferedEnd = audioEl.buffered.end(audioEl.buffered.length - 1);
        const duration = audioEl.duration || 0;
        const bufferPercent = duration > 0 ? (bufferedEnd / duration) * 100 : 0;
        
        console.log(`[Airwave] ${name} buffer progress: ${bufferPercent.toFixed(1)}%`);
        
        if (bufferPercent < 10) {
          send({ type: 'aa_buffering', buffering: true, message: `Buffering... ${bufferPercent.toFixed(0)}%` });
        }
      }
    });
  };
  
  addAudioListeners(primaryAudio, 'Primary');
  addAudioListeners(secondaryAudio, 'Secondary');
}

// Handle audio stall with reconnection - replaced with crossfade system

function stopAll() {
  clearInterval(metaTimer); metaTimer = null;
  clearInterval(vizTimer); vizTimer = null;
  clearTimeout(stallTimer); stallTimer = null;
  
  try { if (audioCtx && audioCtx.state !== 'closed') audioCtx.suspend(); } catch {}
  
  // Stop both audio elements
  primaryAudio.pause(); primaryAudio.removeAttribute('src');
  secondaryAudio.pause(); secondaryAudio.removeAttribute('src');
  
  // Reset crossfade state
  isCrossfading = false;
  urlList = [];
  urlIndex = 0;
  
  current = null;
  send({ type: 'aa_viz', bins: [] });
}

async function playStream(stream, index) {
  current = { stream, index };
  clearInterval(metaTimer); clearInterval(vizTimer);
  clearTimeout(stallTimer);
  
  try {
    await ensureAudioGraph(stream.volume);
    
    // Mute both audio elements initially for WebAudio
    primaryAudio.muted = true;
    secondaryAudio.muted = true;
    
    console.log('[Airwave] WebAudio graph ready');
  } catch (error) {
    console.warn('[Airwave] WebAudio failed, using fallback audio:', error);
    // Fallback to unmuted audio elements
    primaryAudio.muted = false;
    secondaryAudio.muted = false;
  }
  
  // Build candidate URLs
  urlList = buildCandidates(stream);
  urlIndex = 0;
  
  console.log('[Airwave] Starting stream with crossfade system, URLs:', urlList);
  
  // Start with primary audio
  try {
    await startPrimaryAudio(urlList[urlIndex], stream);
    setupStallDetection();
    send({ type: 'aa_buffering', buffering: false, message: 'Playing' });
    
    // Set up watchdog to unmute if stuck
    setTimeout(() => {
      if (primaryAudio.muted && primaryAudio.readyState >= 2) {
        console.log('[Airwave] Watchdog: unmuting audio (stuck at muted)');
        primaryAudio.muted = false;
        send({ type: 'aa_buffering', buffering: false, message: 'Playing (unmuted)' });
      }
    }, 3000); // Check after 3 seconds
    
  } catch (error) {
    console.error('[Airwave] Failed to start primary audio:', error);
    // Try fallback - unmute and try again
    console.log('[Airwave] Trying fallback audio (unmuted)');
    primaryAudio.muted = false;
    try {
      await startPrimaryAudio(urlList[urlIndex], stream);
      send({ type: 'aa_buffering', buffering: false, message: 'Playing (fallback)' });
    } catch (fallbackError) {
      console.error('[Airwave] Fallback also failed:', fallbackError);
      tryNextUrl();
    }
  }
  
  metaTimer = setInterval(()=>pollMeta(stream).catch(()=>{}), 5000);
  pollMeta(stream).catch(()=>{});
}

function setupStallDetection() {
  // Clear any existing stall timer
  clearTimeout(stallTimer);
  
  // Set up stall detection on primary audio - less aggressive
  const stallEvents = ['stalled', 'error', 'emptied'];
  stallEvents.forEach(event => {
    primaryAudio.addEventListener(event, onStall, { once: true });
  });
  
  // Track time updates
  let lastTime = 0;
  primaryAudio.addEventListener('timeupdate', () => { lastTime = Date.now(); });
  
  function onStall() {
    console.log('[Airwave] Stall detected, waiting before attempting recovery');
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (Date.now() - lastTime > AUDIO_SETTINGS.stallTimeout) {
        console.log('[Airwave] Stall timeout reached, attempting crossfade recovery');
        tryNextUrl();
      }
    }, 2000); // Wait 2 seconds before checking
  }
}

function tryNextUrl() {
  if (isCrossfading) {
    console.log('[Airwave] Crossfade already in progress, skipping');
    return;
  }
  
  urlIndex = (urlIndex + 1) % urlList.length;
  const nextUrl = urlList[urlIndex];
  
  console.log(`[Airwave] Trying next URL (${urlIndex + 1}/${urlList.length}):`, nextUrl);
  
  isCrossfading = true;
  
  // Start secondary audio
  secondaryAudio.src = nextUrl;
  secondaryAudio.crossOrigin = 'anonymous';
  
  secondaryAudio.play().then(() => {
    console.log('[Airwave] Secondary audio started, beginning crossfade');
    performCrossfade();
  }).catch((error) => {
    console.error('[Airwave] Secondary audio failed:', error);
    isCrossfading = false;
    // Try next URL after delay
    setTimeout(() => tryNextUrl(), 1000);
  });
}

function performCrossfade() {
  if (!audioCtx || !primaryGain || !secondaryGain) {
    console.error('[Airwave] Audio context not ready for crossfade');
    isCrossfading = false;
    return;
  }
  
  const now = audioCtx.currentTime;
  const duration = AUDIO_SETTINGS.crossfadeDuration;
  
  console.log('[Airwave] Performing crossfade over', duration, 'seconds');
  
  // Fade out primary, fade in secondary
  primaryGain.gain.setValueAtTime(primaryGain.gain.value, now);
  primaryGain.gain.linearRampToValueAtTime(0, now + duration);
  
  secondaryGain.gain.setValueAtTime(secondaryGain.gain.value, now);
  secondaryGain.gain.linearRampToValueAtTime(1, now + duration);
  
  // After crossfade completes, swap roles
  setTimeout(() => {
    // Stop old primary
    primaryAudio.pause();
    primaryAudio.removeAttribute('src');
    
    // Swap audio elements
    [primaryAudio, secondaryAudio] = [secondaryAudio, primaryAudio];
    [primaryGain, secondaryGain] = [secondaryGain, primaryGain];
    
    // Reset gain values
    primaryGain.gain.value = 1.0;
    secondaryGain.gain.value = 0.0;
    
    isCrossfading = false;
    
    console.log('[Airwave] Crossfade completed, roles swapped');
    send({ type: 'aa_buffering', buffering: false, message: 'Recovered via crossfade' });
    
    // Set up stall detection on new primary
    setupStallDetection();
  }, duration * 1000 + 50);
}

async function startPrimaryAudio(url, stream) {
  return new Promise((resolve, reject) => {
    console.log('[Airwave] Starting primary audio:', url);
    
    primaryAudio.src = url;
    primaryAudio.crossOrigin = 'anonymous';
    primaryAudio.preload = 'auto';
    
    const onCanPlay = () => {
      console.log('[Airwave] Primary audio can play - starting immediately');
      // Start playing as soon as it can play, don't wait for buffer
      primaryAudio.play().then(() => {
        console.log('[Airwave] Primary audio playing');
        cleanup();
        resolve();
      }).catch((error) => {
        console.error('[Airwave] Primary audio play failed:', error);
        cleanup();
        reject(error);
      });
    };
    
    const onPlaying = () => {
      console.log('[Airwave] Primary audio playing');
      cleanup();
      resolve();
    };
    
    const onError = (e) => {
      console.error('[Airwave] Primary audio error:', e);
      cleanup();
      reject(e);
    };
    
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Primary audio timeout'));
    }, AUDIO_SETTINGS.maxBufferWait);
    
    function cleanup() {
      primaryAudio.removeEventListener('canplay', onCanPlay);
      primaryAudio.removeEventListener('playing', onPlaying);
      primaryAudio.removeEventListener('error', onError);
      clearTimeout(timeout);
    }
    
    primaryAudio.addEventListener('canplay', onCanPlay);
    primaryAudio.addEventListener('playing', onPlaying);
    primaryAudio.addEventListener('error', onError);
    
    // Start loading
    console.log('[Airwave] Loading audio source:', url);
  });
}

// Watchdog function removed - replaced with crossfade system

async function testMetadata(stream) {
  console.log('[Airwave] Testing metadata for stream:', stream.name || stream.streamUrl);
  
  try {
    const np = await getNowPlaying(stream);
    console.log('[Airwave] Metadata test result:', np);
    
    if (np) {
      let artUrl = np.artUrl || '';
      if (!artUrl) {
        const guess = parseArtistTitle(np.title);
        if (guess) {
          artUrl = await tryItunesArt(`${guess.artist} ${guess.title}`) || '';
        }
      }
      
      send({ 
        type: 'aa_test_metadata_result', 
        success: true, 
        title: np.title, 
        artUrl: artUrl,
        streamName: stream.name || stream.streamUrl
      });
    } else {
      send({ 
        type: 'aa_test_metadata_result', 
        success: false, 
        message: 'No metadata found',
        streamName: stream.name || stream.streamUrl
      });
    }
  } catch (error) {
    console.error('[Airwave] Metadata test error:', error);
    send({ 
      type: 'aa_test_metadata_result', 
      success: false, 
      message: error.message,
      streamName: stream.name || stream.streamUrl
    });
  }
}

async function testStream(stream) {
  await ensureAudioGraph(stream.volume);
  
  // Test with primary audio only for testing
  primaryAudio.muted = true;
  secondaryAudio.muted = true;
  
  const tried = [];
  let chosen = '';
  let meta = null;
  
  try { meta = await fetchMeta(stream); } catch {}
  
  try {
    const urls = buildCandidates(stream); 
    tried.push(...urls);
    
    for (const u of urls) { 
      try {
        primaryAudio.src = u;
        primaryAudio.crossOrigin = 'anonymous';
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Timeout')), 5000);
          primaryAudio.addEventListener('canplay', () => {
            clearTimeout(timeout);
            resolve();
          }, { once: true });
          primaryAudio.addEventListener('error', () => {
            clearTimeout(timeout);
            reject(new Error('Audio error'));
          }, { once: true });
        });
        chosen = u; 
        break;
      } catch (e) {
        console.log('[Airwave] Test failed for URL:', u, e.message);
      }
    }
  } catch {}
  
  const ok = !!chosen || !!meta;
  send({ type: 'aa_test_result', ok, chosen, tried, meta });
}

async function ensureAudioGraph(volume = 0.8) {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({
        sampleRate: AUDIO_SETTINGS.sampleRate,
        latencyHint: 'playback'  // Optimize for playback, not interactive
      });
    }
    
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    
    if (!primaryGain || !secondaryGain || !analyser) {
      // Create sources for both audio elements
      const src1 = audioCtx.createMediaElementSource(primaryAudio);
      const src2 = audioCtx.createMediaElementSource(secondaryAudio);
      
      // Create gain nodes for crossfading
      primaryGain = audioCtx.createGain();
      secondaryGain = audioCtx.createGain();
      
      // Set initial gain values
      primaryGain.gain.value = 1.0;
      secondaryGain.gain.value = 0.0;
      
      // Create analyser for visualizer
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = AUDIO_SETTINGS.bufferSize;
      analyser.smoothingTimeConstant = 0.8;
      analyser.minDecibels = -90;
      analyser.maxDecibels = -10;
      
      // Connect the audio graph
      src1.connect(primaryGain);
      src2.connect(secondaryGain);
      primaryGain.connect(analyser);
      secondaryGain.connect(analyser);
      analyser.connect(audioCtx.destination);
      
      // Create frequency buffer for visualizer
      const buf = new Uint8Array(analyser.frequencyBinCount);
      
      clearInterval(vizTimer);
      vizTimer = setInterval(() => {
        try {
          analyser.getByteFrequencyData(buf);
          const step = Math.floor(buf.length / freqBins);
          const bins = [];
          
          // Process frequency data with smoothing
          for (let i = 0; i < freqBins; i++) {
            const start = i * step; 
            let sum = 0;
            for (let j = 0; j < step; j++) sum += buf[start + j] || 0;
            bins.push(Math.round(sum / step));
          }
          
          send({ type: 'aa_viz', bins });
        } catch (error) {
          console.error('[Airwave] Visualizer error:', error);
          clearInterval(vizTimer);
        }
      }, 60); // 60ms for smooth 16fps visualizer
      
    } else {
      // Update volume on existing gain nodes
      if (primaryGain) primaryGain.gain.value = Number(volume || 0.8);
      if (audioCtx.state === 'suspended') await audioCtx.resume();
    }
  } catch (e) {
    console.warn('[Airwave] AudioContext failed, falling back to element audio:', e);
    primaryAudio.muted = false;
    secondaryAudio.muted = false;
  }
}

// Old startAudioOnce function removed - replaced with dual audio crossfade system

function buildCandidates(stream) {
  const list = [];
  const given = (stream.streamUrl || '').trim();
  if (given) list.push(given);
  try {
    const u = new URL(given);
    const host = `${u.protocol}//${u.hostname}`;
    const portInPath = (u.pathname.match(/\/(\d{3,5})(?:\/|$)/) || [])[1];
    if (portInPath) {
      list.push(`${host}/stream/${portInPath}/`);
      list.push(`${host}/stream/${portInPath}`);
      list.push(`${host}:${portInPath}/;stream.mp3`);
      list.push(`${host}:${portInPath}/stream`);
      list.push(`http://${u.hostname}:${portInPath}/;stream.mp3`);
    }
  } catch {}
  
  // Add cache-busting timestamps to prevent stale connections
  const timestamp = Date.now();
  return [...new Set(list)].map(url => 
    url.includes('?') ? `${url}&t=${timestamp}` : `${url}?t=${timestamp}`
  );
}

async function pollMeta(stream) {
  console.log('[Airwave] Polling metadata for stream:', stream.name || stream.streamUrl);
  const np = await getNowPlaying(stream);
  console.log('[Airwave] Metadata result:', np);
  if (!np) return;
  let artUrl = np.artUrl || '';
  if (!artUrl) {
    const guess = parseArtistTitle(np.title);
    if (guess) artUrl = await tryItunesArt(`${guess.artist} ${guess.title}`) || '';
  }
  console.log('[Airwave] Sending now playing update:', { title: np.title, artUrl });
  send({ type: 'aa_nowplaying_update', streamId: stream.id, index: current?.index ?? 0, title: np.title, artUrl });
}

async function fetchMeta(stream) {
  const url = stream.metaUrl || inferMetaUrl(stream);
  console.log('[Airwave] Fetching metadata from URL:', url);
  if (!url) {
    console.log('[Airwave] No metadata URL available');
    return null;
  }
  try {
    const res = await fetch(url, { cache: 'no-store' });
    console.log('[Airwave] Metadata response status:', res.status);
    const data = await res.json().catch(()=>null);
    console.log('[Airwave] Metadata data:', data);
    return data;
  } catch (error) {
    console.error('[Airwave] Metadata fetch error:', error);
    return null;
  }
}

async function getNowPlaying(stream) {
  const data = await fetchMeta(stream); 
  if (!data) {
    console.log('[Airwave] No metadata data received');
    return null;
  }
  
  console.log('[Airwave] Processing metadata for stream type:', stream.type);
  console.log('[Airwave] Raw metadata data:', JSON.stringify(data, null, 2));
  
  let title = '';
  let artUrl = '';
  
  if (stream.type === 'sonicpanel') {
    // SonicPanel API formats
    title = data.song || data.nowplaying || data?.current?.song || data.title || data.track || '';
    artUrl = data.art || data.image || data.cover || data?.current?.art || data.artwork || data.albumart || '';
    
    // Try nested structures
    if (!title && data.current) {
      title = data.current.song || data.current.title || data.current.track || '';
      artUrl = data.current.art || data.current.image || data.current.cover || '';
    }
    
    // Try array format
    if (!title && Array.isArray(data)) {
      const first = data[0];
      if (first) {
        title = first.song || first.title || first.track || '';
        artUrl = first.art || first.image || first.cover || '';
      }
    }
  }
  else if (stream.type === 'shoutcast') {
    // Shoutcast API formats
    title = data.songtitle || data.title || data.track || '';
    
    // Try streams array
    if (!title && Array.isArray(data.streams)) {
      const first = data.streams[0];
      if (first) {
        title = first.songtitle || first.title || first.track || '';
      }
    }
    
    // Try server info
    if (!title && data.server) {
      title = data.server.songtitle || data.server.title || data.server.track || '';
    }
  }
  else if (stream.type === 'icecast') {
    // Icecast API formats
    const src = data?.icestats?.source;
    if (Array.isArray(src)) {
      const s = src.find(x => x.title || x.artist) || src[0];
      if (s) {
        title = s.artist && s.title ? `${s.artist} - ${s.title}` : (s.title || s.artist || '');
        artUrl = s.artwork || s.image || s.cover || '';
      }
    } else if (src) {
      title = src.artist && src.title ? `${src.artist} - ${src.title}` : (src.title || src.artist || '');
      artUrl = src.artwork || src.image || src.cover || '';
    }
  }
  else {
    // Generic format - try common field names
    title = data.title || data.song || data.track || data.nowplaying || data.now_playing || data.currentsong || '';
    artUrl = data.art || data.image || data.cover || data.artwork || data.albumart || '';
  }
  
  // Clean up title
  if (title) {
    title = String(title).trim();
    // Remove common prefixes/suffixes
    title = title.replace(/^Now Playing:\s*/i, '');
    title = title.replace(/^Currently Playing:\s*/i, '');
    title = title.replace(/\s*\[.*?\]\s*$/g, ''); // Remove [tags]
  }
  
  // Clean up art URL
  if (artUrl) {
    artUrl = String(artUrl).trim();
    // Ensure it's a valid URL
    if (!artUrl.startsWith('http')) {
      artUrl = '';
    }
  }
  
  console.log('[Airwave] Extracted title:', title);
  console.log('[Airwave] Extracted art URL:', artUrl);
  
  return title ? { title, artUrl } : null;
}

function inferMetaUrl(stream) {
  try {
    const u = new URL(stream.streamUrl);
    const origin = `${u.protocol}//${u.hostname}:${u.port || (u.protocol==='https:'?443:80)}`;
    if (stream.type === 'shoutcast') return `${origin}/stats?sid=${stream.sid||1}&json=1`;
    if (stream.type === 'icecast')   return `${origin}/status-json.xsl`;
  } catch {}
  return '';
}

function parseArtistTitle(s) {
  if (!s || typeof s !== 'string') return null;
  const sep = s.includes(' - ') ? ' - ' : (s.includes(' – ') ? ' – ' : null);
  if (!sep) return null;
  const [artist, title] = s.split(sep);
  if (!artist || !title) return null;
  return { artist: artist.trim(), title: title.trim() };
}

async function tryItunesArt(term) {
  try {
    console.log('[Airwave] Searching iTunes for artwork:', term);
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=1`;
    const res = await fetch(url, { cache: 'no-store' });
    
    if (!res.ok) {
      console.log('[Airwave] iTunes API error:', res.status);
      return '';
    }
    
    const j = await res.json();
    console.log('[Airwave] iTunes response:', j);
    
    let art = j?.results?.[0]?.artworkUrl100 || '';
    if (art) {
      // Upgrade to higher resolution
      art = art.replace('100x100bb', '300x300bb');
      console.log('[Airwave] Found iTunes artwork:', art);
    } else {
      console.log('[Airwave] No iTunes artwork found');
    }
    
    return art;
  } catch (error) {
    console.error('[Airwave] iTunes artwork search failed:', error);
    return '';
  }
}

function send(payload) { chrome.runtime.sendMessage(payload); }
