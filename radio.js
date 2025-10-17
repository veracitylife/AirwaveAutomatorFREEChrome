// radio.js
const $ = (s) => document.querySelector(s);

// Elements
const streamSelect = $('#streamSelect');
const playBtn = $('#playBtn');
const stopBtn = $('#stopBtn');
const volume = $('#volume');
const player = $('#player');
const npTitle = $('#npTitle');
const npArt = $('#npArt');
const viz = $('#viz');
const vctx = viz.getContext('2d');
const rotateToggle = $('#rotateToggle');
const rotateMinutes = $('#rotateMinutes');

// SonicPanel elements
const sonicTitle = $('#sonic_title');
const sonicListeners = $('#sonic_listeners');
const sonicDj = $('#sonic_dj');
const sonicHistory = $('#sonic_history');

let settings = null;
let vizTimer = null;
let currentVizBins = [];
let audioContext = null;
let analyser = null;
let dataArray = null;
// Simple audio persistence for navigation
async function saveAudioState() {
  if (player.src && !player.paused) {
    await chrome.storage.local.set({
      'aa_audio_state': {
        src: player.src,
        volume: player.volume,
        playing: true
      }
    });
  }
}

async function restoreAudioState() {
  const result = await chrome.storage.local.get('aa_audio_state');
  const audioState = result.aa_audio_state;
  
  if (audioState && audioState.playing) {
    player.src = audioState.src;
    player.volume = audioState.volume;
    volume.value = audioState.volume;
    
    try {
      await player.play();
      playBtn.textContent = 'Playing...';
      playBtn.disabled = true;
      stopBtn.disabled = false;
      setupViz();
    } catch (error) {
      console.log('Could not restore audio:', error);
    }
  }
}

// Navigation
$('#toMatrix').addEventListener('click', () => {
  // Save audio state before navigating
  saveAudioState();
  chrome.runtime.sendMessage({ type: 'AA_SET_SIDEPANEL_PATH', path: 'matrix.html' });
});

$('#toOptions').addEventListener('click', () => {
  console.log('Options button clicked');
  // Save audio state before navigating
  saveAudioState();
  chrome.runtime.openOptionsPage();
});

// Settings
async function getSettings() {
  const result = await chrome.storage.sync.get('aa_settings');
  return result.aa_settings || {
    streams: [
      {
        name: "Disruptarian Radio",
        streamUrl: "https://sonic24.instainternet.com/8416/stream",
        sonicHost: "sonic24.instainternet.com",
        port: "8416",
        apiUrl: "https://sonic24.instainternet.com/cp/get_info.php?p=8416",
        volume: 0.8
      }
    ],
    activeIndex: 0,
    rotateEnabled: false,
    rotateMinutes: 10
  };
}

async function updateSettings(newSettings) {
  await chrome.storage.sync.set({ aa_settings: newSettings });
}

// Stream management
async function renderStreams() {
  streamSelect.innerHTML = '';
  settings.streams.forEach((stream, i) => {
    const option = document.createElement('option');
    option.value = i;
    option.textContent = stream.name || `Stream ${i + 1}`;
    streamSelect.appendChild(option);
  });
  streamSelect.value = settings.activeIndex;
}

// Audio visualization
function setupViz() {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    dataArray = new Uint8Array(analyser.frequencyBinCount);
    
    const source = audioContext.createMediaElementSource(player);
    source.connect(analyser);
    analyser.connect(audioContext.destination);
  }
}

function drawViz() {
  if (!analyser) return;
  
  analyser.getByteFrequencyData(dataArray);
  
  vctx.fillStyle = '#1a1a1a';
  vctx.fillRect(0, 0, viz.width, viz.height);
  
  const barWidth = (viz.width / dataArray.length) * 2.5;
  let barHeight;
  let x = 0;
  
  for (let i = 0; i < dataArray.length; i++) {
    barHeight = (dataArray[i] / 255) * viz.height;
    
    const gradient = vctx.createLinearGradient(0, viz.height - barHeight, 0, viz.height);
    gradient.addColorStop(0, '#4a9eff');
    gradient.addColorStop(1, '#1e3a8a');
    
    vctx.fillStyle = gradient;
    vctx.fillRect(x, viz.height - barHeight, barWidth, barHeight);
    
    x += barWidth + 1;
  }
}

// SonicPanel integration
function initSonicWidget(port) {
  // Remove existing widget
  const existingWidget = document.getElementById('sonic_js');
  if (existingWidget) {
    existingWidget.remove();
  }
  
  // Create new widget script using local version
  const script = document.createElement('script');
  script.id = 'sonic_js';
  script.setAttribute('data-port', port);
  script.src = 'third_party/sonic-widget.min.js';
  document.head.appendChild(script);
  
  // Update SonicPanel info elements
  script.onload = () => {
    console.log('SonicPanel widget loaded for port:', port);
  };
}

async function fetchSonicInfo(apiUrl) {
  try {
    const response = await fetch(apiUrl);
    const data = await response.json();
    
    sonicTitle.textContent = data.title || '-';
    sonicListeners.textContent = data.listeners || '-';
    sonicDj.textContent = data.dj || '-';
    sonicHistory.textContent = data.history ? data.history.slice(0, 3).join(', ') : '-';
    
    // Update now playing
    npTitle.textContent = data.title || '-';
    if (data.art) {
      npArt.src = data.art;
      npArt.style.display = 'block';
    } else {
      npArt.style.display = 'none';
    }
  } catch (error) {
    console.error('Failed to fetch SonicPanel info:', error);
  }
}

// Playback controls
playBtn.addEventListener('click', async () => {
  const stream = settings.streams[streamSelect.value];
  if (!stream) return;
  
  try {
    // Simple approach - just use the local player
    player.src = stream.streamUrl;
    player.volume = stream.volume || 0.8;
    player.muted = false; // Make sure it's not muted
    
    // Set up visualization
    setupViz();
    
    // Play the audio
    await player.play();
    
    // Update UI
    playBtn.textContent = 'Playing...';
    playBtn.disabled = true;
    stopBtn.disabled = false;
    
    // Initialize SonicPanel widget
    if (stream.port) {
      initSonicWidget(stream.port);
    }
    
    // Fetch initial metadata
    if (stream.apiUrl) {
      fetchSonicInfo(stream.apiUrl);
    }
    
  } catch (error) {
    console.error('Playback error:', error);
    alert('Failed to play stream: ' + error.message);
  }
});

stopBtn.addEventListener('click', () => {
  // Stop local player
  player.pause();
  player.src = '';
  
  // Update UI
  playBtn.textContent = 'Play';
  playBtn.disabled = false;
  stopBtn.disabled = true;
  
  // Clear visualization
  vctx.fillStyle = '#1a1a1a';
  vctx.fillRect(0, 0, viz.width, viz.height);
});

volume.addEventListener('input', () => {
  // Update local player volume
  player.volume = volume.value;
  
  if (settings.streams[streamSelect.value]) {
    settings.streams[streamSelect.value].volume = volume.value;
    updateSettings(settings);
  }
});

// Stream rotation
rotateToggle.addEventListener('change', async () => {
  settings.rotateEnabled = rotateToggle.checked;
  settings.rotateMinutes = Number(rotateMinutes.value) || 10;
  await updateSettings(settings);
});

rotateMinutes.addEventListener('change', async () => {
  settings.rotateMinutes = Number(rotateMinutes.value) || 10;
  await updateSettings(settings);
});

// Simple message handler for audio restoration
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AA_RESTORE_AUDIO') {
    restoreAudioState();
  }
});

// Initialize
async function load() {
  settings = await getSettings();
  renderStreams();
  
  // Set initial values
  rotateToggle.checked = settings.rotateEnabled;
  rotateMinutes.value = settings.rotateMinutes;
  
  // Start visualizer
  vizTimer = setInterval(drawViz, 60);
  
  // Load SonicPanel info for current stream
  const currentStream = settings.streams[settings.activeIndex];
  if (currentStream && currentStream.apiUrl) {
    fetchSonicInfo(currentStream.apiUrl);
  }
  
  // Restore audio state if it was playing
  await restoreAudioState();
}

load();