// options.js
const KEY = "aa_streams";
const MATRIX_KEY = "aa_matrix_settings";
const $ = (s) => document.querySelector(s);
const rows = $("#rows");

// Global audio element
const globalAudio = $('#globalAudio');

// Message handler for global audio updates
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AA_AUDIO_PLAYING') {
    // Sync with global audio
    globalAudio.src = msg.streamUrl;
    globalAudio.volume = msg.volume;
    globalAudio.play().catch(console.error);
  } else if (msg.type === 'AA_AUDIO_STOPPED') {
    // Stop global audio
    globalAudio.pause();
    globalAudio.src = '';
  } else if (msg.type === 'AA_VOLUME_CHANGED') {
    // Update volume
    globalAudio.volume = msg.volume;
  } else if (msg.type === 'AA_RESTORE_AUDIO') {
    // Restore audio from storage
    restoreAudioState();
  }
});

// Audio persistence functions
async function restoreAudioState() {
  try {
    const result = await chrome.storage.local.get('aa_audio_state');
    const audioState = result.aa_audio_state;
    
    if (audioState && audioState.playing) {
      globalAudio.src = audioState.src;
      globalAudio.volume = audioState.volume;
      globalAudio.play().catch(console.error);
    }
  } catch (error) {
    console.error('Failed to restore audio state:', error);
  }
}

// Matrix elements
const matrixHsSelect = $('#matrixHsSelect');
const matrixHs = $('#matrixHs');
const matrixUser = $('#matrixUser');
const matrixPass = $('#matrixPass');
const matrixLoginBtn = $('#matrixLoginBtn');
const matrixLogoutBtn = $('#matrixLogoutBtn');
const matrixStatus = $('#matrixStatus');
const matrixRefreshInterval = $('#matrixRefreshInterval');

// Matrix client variables
let matrixClient = null;
let matrixAuthed = null;

function rowHtml(st, i) { 
  return `<div class="card" data-i="${i}" style="display:grid;gap:8px">
    <label>Name <input class="name" value="${st.name||""}" placeholder="Station name"></label>
    <label>Stream URL <input class="url" value="${st.streamUrl||""}" placeholder="https://host:port/stream"></label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <label>Sonic Host <input class="host" value="${st.sonicHost||""}" placeholder="sonic24.instainternet.com"></label>
      <label>Port <input class="port" type="number" value="${st.port||""}" placeholder="8416"></label>
    </div>
    <label>JSON API URL override <input class="api" value="${st.apiUrl||""}" placeholder="https://host/cp/get_info.php?p=PORT"></label>
    <label>Volume <input class="vol" type="range" min="0" max="1" step="0.05" value="${st.volume ?? 0.8}"></label>
    <button class="remove secondary">Remove</button>
  </div>`; 
}

async function getStreams() { 
  const r = await chrome.storage.sync.get(KEY); 
  return r[KEY] || []; 
}

async function getMatrixSettings() {
  const r = await chrome.storage.sync.get(MATRIX_KEY);
  return r[MATRIX_KEY] || {
    homeserver: '',
    user: '',
    password: '',
    loggedIn: false,
    refreshInterval: 1
  };
}

async function saveMatrixSettings(settings) {
  await chrome.storage.sync.set({ [MATRIX_KEY]: settings });
}

function render(s) { 
  rows.innerHTML = s.map(rowHtml).join(""); 
  rows.querySelectorAll(".remove").forEach(b => b.addEventListener("click", async (e) => {
    const i = Number(e.target.closest("[data-i]").dataset.i); 
    const x = await getStreams(); 
    x.splice(i, 1); 
    await chrome.storage.sync.set({[KEY]: x}); 
    render(x);
  })); 
}

// Matrix functionality
async function loadMatrixSettings() {
  const settings = await getMatrixSettings();
  matrixHs.value = settings.homeserver || '';
  matrixUser.value = settings.user || '';
  matrixPass.value = settings.password || '';
  matrixRefreshInterval.value = settings.refreshInterval || 3;
  
  // Try to match homeserver with dropdown
  if (settings.homeserver) {
    const option = Array.from(matrixHsSelect.options).find(opt => opt.value === settings.homeserver);
    if (option) matrixHsSelect.value = settings.homeserver;
  }
  
  if (settings.loggedIn) {
    matrixLoginBtn.style.display = 'none';
    matrixLogoutBtn.style.display = 'inline-block';
    matrixStatus.style.display = 'block';
    matrixStatus.textContent = `Logged in as ${settings.user}`;
    matrixStatus.className = 'status success';
  }
}

// Matrix homeserver selection
matrixHsSelect.addEventListener("change", (e) => {
  if (e.target.value) {
    matrixHs.value = e.target.value;
  }
});

// Matrix refresh interval
matrixRefreshInterval.addEventListener("change", async (e) => {
  const interval = Math.max(1, Math.min(60, parseInt(e.target.value) || 3));
  e.target.value = interval;
  
  const settings = await getMatrixSettings();
  settings.refreshInterval = interval;
  await saveMatrixSettings(settings);
});

// Matrix login
matrixLoginBtn.addEventListener("click", async () => {
  const baseUrl = matrixHs.value.trim() || matrixHsSelect.value.trim();
  const mxid = matrixUser.value.trim();
  const password = matrixPass.value;
  
  if (!baseUrl || !mxid || !password) {
    alert("Enter homeserver, user, password.");
        return;
      }
      
  try {
    matrixLoginBtn.textContent = "Logging in...";
    matrixLoginBtn.disabled = true;
    
    // Load Matrix SDK
    if (!window.matrixcs) {
      const script = document.createElement('script');
      script.src = 'third_party/matrix/browser-matrix.min.js';
      document.head.appendChild(script);
      await new Promise(resolve => script.onload = resolve);
    }
    
    matrixClient = window.matrixcs.createClient({ baseUrl });
    const r = await matrixClient.login("m.login.password", { user: mxid, password });
    matrixAuthed = window.matrixcs.createClient({ 
      baseUrl, 
      accessToken: r.access_token, 
      userId: r.user_id, 
      deviceId: r.device_id 
    });
    
    // Save settings
    await saveMatrixSettings({
      homeserver: baseUrl,
      user: mxid,
      password: password,
      loggedIn: true,
      accessToken: r.access_token,
      userId: r.user_id,
      deviceId: r.device_id
    });
    
    matrixLoginBtn.style.display = "none";
    matrixLogoutBtn.style.display = "inline-block";
    matrixHs.disabled = true;
    matrixUser.disabled = true;
    matrixPass.disabled = true;
    matrixHsSelect.disabled = true;
    
    matrixStatus.style.display = 'block';
    matrixStatus.textContent = `Successfully logged in as ${mxid}`;
    matrixStatus.className = 'status success';
    
  } catch (e) { 
    console.error(e); 
    matrixStatus.style.display = 'block';
    matrixStatus.textContent = `Login failed: ${e?.message || e}`;
    matrixStatus.className = 'status error';
    matrixLoginBtn.textContent = "Login to Matrix";
    matrixLoginBtn.disabled = false;
  }
});

// Matrix logout
matrixLogoutBtn.addEventListener("click", async () => {
  if (matrixAuthed) {
    matrixAuthed.stopClient();
    matrixAuthed = null;
    matrixClient = null;
    
    await saveMatrixSettings({
      homeserver: '',
      user: '',
      password: '',
      loggedIn: false
    });
    
    matrixLoginBtn.style.display = "inline-block";
    matrixLogoutBtn.style.display = "none";
    matrixHs.disabled = false;
    matrixUser.disabled = false;
    matrixPass.disabled = false;
    matrixHsSelect.disabled = false;
    matrixLoginBtn.textContent = "Login to Matrix";
    matrixLoginBtn.disabled = false;
    
    matrixStatus.style.display = 'block';
    matrixStatus.textContent = 'Logged out successfully';
    matrixStatus.className = 'status warning';
  }
});

document.getElementById("add").addEventListener("click", async () => {
  const s = await getStreams(); 
  if (s.length >= 5) return alert("Max 5 streams."); 
  s.push({name: "", streamUrl: "", sonicHost: "", port: "", apiUrl: "", volume: 0.8}); 
  await chrome.storage.sync.set({[KEY]: s}); 
  render(s);
});

document.getElementById("save").addEventListener("click", async () => {
  const s = await getStreams(); 
  rows.querySelectorAll("[data-i]").forEach(div => { 
    const i = Number(div.dataset.i); 
    const st = s[i]; 
    st.name = div.querySelector(".name").value.trim(); 
    st.streamUrl = div.querySelector(".url").value.trim(); 
    st.sonicHost = div.querySelector(".host").value.trim(); 
    st.port = div.querySelector(".port").value.trim(); 
    st.apiUrl = div.querySelector(".api").value.trim(); 
    st.volume = Number(div.querySelector(".vol").value) || 0.8; 
  }); 
  await chrome.storage.sync.set({[KEY]: s}); 
  alert("Saved.");
});

(async () => { 
  render(await getStreams()); 
  await loadMatrixSettings();
  await restoreAudioState();
})();