// sidepanel.js
const $ = (s) => document.querySelector(s);

// Tab elements
const playerTab = $('#playerTab');
const matrixTab = $('#matrixTab');
const playerContent = $('#playerContent');
const matrixContent = $('#matrixContent');

// Player elements
const streamSelect = $('#streamSelect');
const playBtn = $('#playBtn');
const stopBtn = $('#stopBtn');
const testBtn = $('#testBtn');
const testMetaBtn = $('#testMetaBtn');
const forceUnmuteBtn = $('#forceUnmuteBtn');
const rotateToggle = $('#rotateToggle');
const rotateMinutes = $('#rotateMinutes');
const addStreamBtn = $('#addStreamBtn');
const debugToggle = $('#debugToggle');
const debugSection = $('#debugSection');
const debugAudio = $('#debugAudio');

// Display elements
const npTitle = $('#sonic_title');
const npArt = $('#sonic_art');
const npHistory = $('#sonic_history');
const currentStream = $('#current_stream');
const bufferingStatus = $('#bufferingStatus');
const bufferingText = $('#bufferingText');
const viz = $('#viz');
const vctx = viz.getContext('2d');

// Matrix elements
const hsSelect = $('#hsSelect'), hs = $('#hs'), user = $('#user'), pass = $('#pass');
const roomsEl = $('#rooms'), timelineEl = $('#timeline');
const msg = $('#msg'), sendBtn = $('#sendBtn'), loginBtn = $('#loginBtn'), logoutBtn = $('#logoutBtn');

let settings = null;
let vizTimer = null;
let currentVizBins = [];

// Matrix client variables
let matrixClient = null;
let matrixAuthed = null;
let currentRoomId = null;

async function getSettings() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'aa_request_settings' }, (response) => {
      resolve(response?.settings || { streams: [], activeIndex: 0, rotateEnabled: false, rotateMinutes: 10 });
    });
  });
}

async function updateSettings(newSettings) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'aa_update_settings', settings: newSettings }, (response) => {
      resolve(response?.ok || false);
    });
  });
}

function renderStreams() {
  streamSelect.innerHTML = '';
  (settings.streams || []).forEach((st, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = st.name || st.streamUrl || `Stream ${i+1}`;
    if (i === settings.activeIndex) opt.selected = true;
    streamSelect.appendChild(opt);
  });
  rotateToggle.checked = !!settings.rotateEnabled;
  rotateMinutes.value = settings.rotateMinutes || 10;
}

function drawViz() {
  if (!currentVizBins.length) return;
  
  const dpr = devicePixelRatio || 1;
  const cssW = viz.clientWidth || 720, cssH = viz.clientHeight || 160;
  if (viz.width !== Math.floor(cssW*dpr)) viz.width = Math.floor(cssW*dpr);
  if (viz.height !== Math.floor(cssH*dpr)) viz.height = Math.floor(cssH*dpr);
  vctx.clearRect(0,0,viz.width,viz.height);

  const bins = currentVizBins.length, gap=2*dpr;
  const barW = Math.max(2*dpr, Math.floor((viz.width - gap*(bins-1)) / bins));
  
  for (let i=0; i<bins; i++) {
    const v = currentVizBins[i] / 255;
    const h = Math.max(2*dpr, Math.floor(v*viz.height));
    const x = i*(barW+gap), y = viz.height-h;
    const g = vctx.createLinearGradient(0,y,0,viz.height); 
    g.addColorStop(0,'#9ad0ff'); 
    g.addColorStop(1,'#3aa0ff');
    vctx.fillStyle = g; 
    vctx.fillRect(x,y,barW,h);
  }
}

function drawBrand() {
  const canvas = document.getElementById('brandCanvas');
  if (!canvas) {
    console.error('Brand canvas not found');
    return;
  }
  
  const ctx = canvas.getContext('2d');
  const img = new Image(); 
  img.crossOrigin = 'anonymous';
  
  img.onload = () => {
    console.log('Logo loaded successfully');
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const scale = Math.min(canvas.width/img.width, canvas.height/img.height);
    const dw = Math.round(img.width*scale), dh = Math.round(img.height*scale);
    const dx = Math.floor((canvas.width-dw)/2), dy = Math.floor((canvas.height-dh)/2);
    ctx.drawImage(img, dx, dy, dw, dh);
    const im = ctx.getImageData(0,0,canvas.width,canvas.height); 
    const d = im.data;
    for (let i=0; i<d.length; i+=4) { 
      const r=d[i], g=d[i+1], b=d[i+2]; 
      if(r>=245 && g>=245 && b>=245) d[i+3]=0; 
    }
    ctx.putImageData(im,0,0);
  };
  
  img.onerror = (error) => {
    console.error('Failed to load logo:', error);
    // Draw a placeholder if logo fails to load
    ctx.fillStyle = '#3aa0ff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('AA', canvas.width/2, canvas.height/2 + 4);
  };
  
  img.src = 'assets/logo.png';
}

// Tab switching
function switchTab(tab) {
  if (tab === 'player') {
    playerTab.classList.remove('secondary');
    playerTab.classList.add('active');
    matrixTab.classList.remove('active');
    matrixTab.classList.add('secondary');
    playerContent.style.display = 'block';
    matrixContent.style.display = 'none';
  } else {
    matrixTab.classList.remove('secondary');
    matrixTab.classList.add('active');
    playerTab.classList.remove('active');
    playerTab.classList.add('secondary');
    playerContent.style.display = 'none';
    matrixContent.style.display = 'block';
  }
}

// Player event listeners
playBtn.addEventListener('click', () => {
  const idx = parseInt(streamSelect.value, 10) || 0;
  chrome.runtime.sendMessage({ type: 'aa_play', index: idx });
});

stopBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'aa_stop' });
});

forceUnmuteBtn.addEventListener('click', () => {
  console.log('Force unmute button clicked');
  chrome.runtime.sendMessage({ type: 'aa_force_unmute' });
  alert('Force unmute command sent - check console for results');
});

testMetaBtn.addEventListener('click', () => {
  const idx = parseInt(streamSelect.value, 10) || 0;
  const stream = settings.streams[idx];
  if (stream) {
    console.log('Testing metadata for stream:', stream);
    
    // Show loading message
    const statusDiv = document.getElementById('connectionStatus');
    if (statusDiv) {
      statusDiv.textContent = 'Testing metadata...';
      statusDiv.classList.remove('success', 'error');
      statusDiv.classList.add('loading');
    }
    
    // Send test metadata request
    chrome.runtime.sendMessage({ 
      type: 'aa_test_metadata', 
      stream: stream, 
      index: idx 
    }, (response) => {
      if (response?.ok) {
        console.log('Metadata test initiated');
        if (statusDiv) {
          statusDiv.textContent = 'Metadata test sent - check console for results';
          statusDiv.classList.remove('loading', 'error');
          statusDiv.classList.add('success');
        }
      } else {
        console.error('Metadata test failed');
        if (statusDiv) {
          statusDiv.textContent = 'Metadata test failed';
          statusDiv.classList.remove('loading', 'success');
          statusDiv.classList.add('error');
        }
      }
    });
  } else {
    alert('No stream selected');
  }
});

addStreamBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

rotateToggle.addEventListener('change', async () => {
  settings.rotateEnabled = rotateToggle.checked;
  settings.rotateMinutes = Number(rotateMinutes.value) || 10;
  await updateSettings(settings);
});

debugToggle.addEventListener('click', () => {
  const isVisible = debugSection.style.display !== 'none';
  debugSection.style.display = isVisible ? 'none' : 'block';
  debugToggle.textContent = isVisible ? 'Debug Audio' : 'Hide Debug';
});

// Matrix event listeners
hsSelect.addEventListener("change", (e) => {
  if (e.target.value) {
    hs.value = e.target.value;
  }
});

loginBtn.addEventListener("click", async () => {
  resetMatrixUi();
  const baseUrl = hs.value.trim() || hsSelect.value.trim(), mxid = user.value.trim(), password = pass.value;
  if (!baseUrl || !mxid || !password) return alert("Enter homeserver, user, password.");
  
  try {
    loginBtn.textContent = "Logging in...";
    loginBtn.disabled = true;
    
    matrixClient = window.matrixcs.createClient({ baseUrl });
    const r = await matrixClient.login("m.login.password", { user: mxid, password });
    matrixAuthed = window.matrixcs.createClient({ baseUrl, accessToken: r.access_token, userId: r.user_id, deviceId: r.device_id });
    
    wireMatrixHandlers(matrixAuthed);
    await matrixAuthed.startClient({ initialSyncLimit: 20, lazyLoadMembers: true });
    
    loginBtn.style.display = "none";
    logoutBtn.style.display = "inline-block";
    hs.disabled = true;
    user.disabled = true;
    pass.disabled = true;
    hsSelect.disabled = true;
    
  } catch (e) { 
    console.error(e); 
    alert("Login failed: " + (e?.message || e)); 
    loginBtn.textContent = "Login";
    loginBtn.disabled = false;
  }
});

logoutBtn.addEventListener("click", () => {
  if (matrixAuthed) {
    matrixAuthed.stopClient();
    matrixAuthed = null;
    matrixClient = null;
    resetMatrixUi();
    loginBtn.style.display = "inline-block";
    logoutBtn.style.display = "none";
    hs.disabled = false;
    user.disabled = false;
    pass.disabled = false;
    hsSelect.disabled = false;
    loginBtn.textContent = "Login";
    loginBtn.disabled = false;
  }
});

function wireMatrixHandlers(c) {
  c.once("sync", (state) => { 
    console.log("Sync completed, rendering rooms");
    renderMatrixRooms(c.getRooms()); 
  });
  
  c.on("Room.timeline", (event, room) => {
    if (!room || room.roomId !== currentRoomId) return;
    if (event.getType() !== "m.room.message") return;
    appendMatrixEvent(event); 
    scrollTimelineToBottom();
  });
}

function renderMatrixRooms(rooms) {
  roomsEl.innerHTML = "";
  if (rooms.length === 0) {
    roomsEl.innerHTML = "<div class='list-item' style='color: var(--muted);'>No rooms found</div>";
                  return;
                }
                
  rooms.sort((a,b)=> (a.name||"").localeCompare(b.name||""));
  for (const room of rooms) {
    const div = document.createElement("div"); 
    div.className = "list-item";
    div.textContent = room.name || room.roomId;
    div.addEventListener("click", () => openMatrixRoom(room.roomId));
    roomsEl.appendChild(div);
  }
  if (rooms[0]) openMatrixRoom(rooms[0].roomId);
}

function openMatrixRoom(roomId) {
  currentRoomId = roomId; 
  timelineEl.innerHTML = "";
  
  // Update selected room visual
  roomsEl.querySelectorAll('.list-item').forEach(item => {
    item.style.backgroundColor = '';
  });
  roomsEl.querySelector(`[data-room-id="${roomId}"]`)?.style.setProperty('background-color', 'var(--line)');
  
  const room = matrixAuthed.getRoom(roomId); 
  if (!room) return;
  
  const live = room.getLiveTimeline(); 
  const events = live.getEvents();
  for (const ev of events) { 
    if (ev.getType() === "m.room.message") appendMatrixEvent(ev); 
  }
  scrollTimelineToBottom();
}

function appendMatrixEvent(ev) {
  const c = ev.getContent(); 
  const body = c?.body || ""; 
  const from = ev.getSender();
  const div = document.createElement("div"); 
  div.className = "msg";
  div.innerHTML = `<div class="from">${esc(from)}</div><div class="body">${esc(body)}</div>`;
  timelineEl.appendChild(div);
}

sendBtn.addEventListener("click", async () => {
  const text = msg.value.trim(); 
  if (!text || !currentRoomId || !matrixAuthed) return;
  
  try { 
    await matrixAuthed.sendTextMessage(currentRoomId, text); 
    msg.value = ""; 
  } catch (e) { 
    console.error(e); 
    alert("Send failed: " + (e?.message || e)); 
  }
});

// Allow sending messages with Enter key
msg.addEventListener("keypress", (e) => {
  if (e.key === "Enter") {
    sendBtn.click();
  }
});

function scrollTimelineToBottom(){ 
  timelineEl.scrollTop = timelineEl.scrollHeight; 
}

function esc(s){ 
  return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[m])); 
}

function resetMatrixUi(){ 
  roomsEl.innerHTML = ""; 
  timelineEl.innerHTML = ""; 
  currentRoomId = null; 
}

// Tab event listeners
playerTab.addEventListener('click', () => switchTab('player'));
matrixTab.addEventListener('click', () => switchTab('matrix'));

// Message listener for updates from background/offscreen
chrome.runtime.onMessage.addListener((msg) => {
  console.log('[Sidepanel] Received message:', msg.type, msg);
  switch (msg.type) {
    case 'aa_viz':
      currentVizBins = msg.bins || [];
      console.log('[Sidepanel] Updated visualizer bins:', currentVizBins.length);
      // Update debug info
      const debugVizBins = document.getElementById('debugVizBins');
      if (debugVizBins) debugVizBins.textContent = currentVizBins.length;
      break;
    case 'aa_nowplaying_update':
      console.log('[Sidepanel] Updating now playing:', msg.title, msg.artUrl);
      npTitle.textContent = msg.title || '—';
      currentStream.textContent = settings.streams[msg.index]?.name || '—';
      if (msg.artUrl) {
        npArt.src = msg.artUrl;
        npArt.style.display = 'block';
        console.log('[Sidepanel] Set album art:', msg.artUrl);
      } else {
        npArt.style.display = 'none';
      }
      // Update debug info
      const debugNowPlaying = document.getElementById('debugNowPlaying');
      const debugAlbumArt = document.getElementById('debugAlbumArt');
      const debugCurrentStream = document.getElementById('debugCurrentStream');
      if (debugNowPlaying) debugNowPlaying.textContent = msg.title || '—';
      if (debugAlbumArt) debugAlbumArt.textContent = msg.artUrl || '—';
      if (debugCurrentStream) debugCurrentStream.textContent = settings.streams[msg.index]?.name || '—';
      break;
    case 'aa_buffering':
      console.log('[Sidepanel] Buffering status:', msg.buffering, msg.message);
      if (msg.buffering) {
        bufferingStatus.style.display = 'block';
        bufferingText.textContent = msg.message || 'Buffering...';
        bufferingStatus.style.color = 'var(--accent)';
      } else {
        bufferingStatus.style.display = 'none';
      }
      break;
    case 'aa_play_error':
      console.error('Playback error:', msg.message);
      bufferingStatus.style.display = 'block';
      bufferingText.textContent = `Error: ${msg.message}`;
      bufferingStatus.style.color = 'var(--muted)';
      break;
    case 'aa_test_result':
      console.log('Test result:', msg);
      break;
    case 'aa_test_metadata_result':
      console.log('Metadata test result:', msg);
      if (msg.success) {
        alert(`Metadata Test Successful!\n\nStream: ${msg.streamName}\nTitle: ${msg.title}\nArt URL: ${msg.artUrl || 'None'}`);
      } else {
        alert(`Metadata Test Failed!\n\nStream: ${msg.streamName}\nError: ${msg.message}`);
      }
      break;
  }
});

// Listen for storage changes to update settings
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'sync' && changes.aa_settings) {
    settings = changes.aa_settings.newValue;
    renderStreams();
    
    // Update Matrix settings if they changed
    const matrixSettings = settings.matrix || {};
    hs.value = matrixSettings.homeserver || '';
    user.value = matrixSettings.user || '';
    pass.value = matrixSettings.password || '';
    
    // Try to match homeserver with dropdown
    if (hs.value) {
      const option = Array.from(hsSelect.options).find(opt => opt.value === hs.value);
      if (option) hsSelect.value = hs.value;
    }
  }
});

// Initialize
async function load() {
  drawBrand();
  settings = await getSettings();
  renderStreams();
  
  // Start visualizer
  vizTimer = setInterval(drawViz, 60);
  
  // Initialize Matrix with default values
  const matrixSettings = settings.matrix || {};
  hs.value = matrixSettings.homeserver || '';
  user.value = matrixSettings.user || '';
  pass.value = matrixSettings.password || '';
  
  // Try to match homeserver with dropdown
  if (hs.value) {
    const option = Array.from(hsSelect.options).find(opt => opt.value === hs.value);
    if (option) hsSelect.value = hs.value;
  }
}

load();
