// matrix.js
const $ = (s) => document.querySelector(s);

// Elements
const roomsEl = $('#rooms'), timelineEl = $('#timeline');
const msg = $('#msg'), sendBtn = $('#sendBtn');
const matrixStatus = $('#matrixStatus');
const currentRoomEl = $('#currentRoom');

// Global audio element
const globalAudio = $('#globalAudio');

// Matrix client variables
let matrixAuthed = null;
let currentRoomId = null;
let refreshTimer = null;
let refreshInterval = 1; // Default 1 second for faster updates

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

// Navigation
$('#toRadio').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'AA_SET_SIDEPANEL_PATH', path: 'radio.html' });
});

$('#toOptions').addEventListener('click', () => {
  console.log('Options button clicked from matrix page');
  chrome.runtime.openOptionsPage();
});

// Load Matrix settings and connect
async function loadMatrixSettings() {
  try {
    const result = await chrome.storage.sync.get('aa_matrix_settings');
    const settings = result.aa_matrix_settings;
    
    console.log('Matrix settings loaded:', settings);
    
    if (!settings || !settings.loggedIn) {
      matrixStatus.textContent = 'Please configure Matrix settings in Options page';
      matrixStatus.className = 'status warning';
      matrixStatus.style.display = 'block';
      return;
    }
    
    // Load refresh interval setting
    refreshInterval = settings.refreshInterval || 3;
    
    // Load Matrix SDK
    if (!window.matrixcs) {
      console.log('Loading Matrix SDK...');
      const script = document.createElement('script');
      script.src = 'third_party/matrix/browser-matrix.min.js';
      script.onerror = (error) => {
        console.error('Failed to load Matrix SDK:', error);
        throw new Error('Failed to load Matrix SDK');
      };
      document.head.appendChild(script);
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = reject;
      });
      console.log('Matrix SDK loaded');
      
      // Verify SDK loaded correctly
      if (!window.matrixcs || !window.matrixcs.createClient) {
        throw new Error('Matrix SDK did not load correctly');
      }
    }
    
    // Create authenticated client
    console.log('Creating Matrix client with:', {
      baseUrl: settings.homeserver,
      userId: settings.userId,
      deviceId: settings.deviceId
    });
    
    matrixAuthed = window.matrixcs.createClient({
      baseUrl: settings.homeserver,
      accessToken: settings.accessToken,
      userId: settings.userId,
      deviceId: settings.deviceId
    });
    
    console.log('Matrix client created, wiring handlers...');
    wireMatrixHandlers(matrixAuthed);
    await matrixAuthed.startClient({ initialSyncLimit: 20, lazyLoadMembers: true });
    
    console.log('Matrix client started successfully');
    matrixStatus.textContent = `Connected as ${settings.user}`;
    matrixStatus.className = 'status success';
    matrixStatus.style.display = 'block';
    
    // Start refresh timer
    startRefreshTimer();
    
  } catch (error) {
    console.error('Failed to load Matrix settings:', error);
    matrixStatus.textContent = `Failed to connect to Matrix: ${error.message}`;
    matrixStatus.className = 'status error';
    matrixStatus.style.display = 'block';
  }
}

// Matrix event handlers
function wireMatrixHandlers(c) {
  c.once("sync", (state) => { 
    console.log("Sync completed, state:", state);
    console.log("Getting rooms from client...");
    const rooms = c.getRooms();
    console.log("Retrieved rooms:", rooms);
    renderMatrixRooms(rooms); 
  });
  
  c.on("Room.timeline", (event, room) => {
    console.log("Room.timeline event received:", {
      eventType: event.getType(),
      sender: event.getSender(),
      roomId: room.roomId,
      currentRoomId: currentRoomId,
      body: event.getContent()?.body
    });
    
    if (!room || room.roomId !== currentRoomId) {
      console.log("Event ignored - room mismatch or no current room");
      return;
    }
    if (event.getType() !== "m.room.message") {
      console.log("Event ignored - not a message event");
      return;
    }
    console.log("Adding message to timeline");
    appendMatrixEvent(event); 
    scrollTimelineToBottom();
  });
}

// Render rooms list
function renderMatrixRooms(rooms) {
  console.log('renderMatrixRooms called with:', rooms);
  console.log('Number of rooms:', rooms.length);
  console.log('Room details:', rooms.map(r => ({ id: r.roomId, name: r.name })));
  
  roomsEl.innerHTML = "";
  
  // Always add the "Join Room" option first
  const joinDiv = document.createElement("div");
  joinDiv.className = "list-item";
  joinDiv.style.backgroundColor = "var(--surface-light)";
  joinDiv.style.border = "1px solid var(--primary)";
  joinDiv.style.fontWeight = "bold";
  joinDiv.textContent = "+ Join a room";
  joinDiv.addEventListener("click", () => joinRoom());
  roomsEl.appendChild(joinDiv);
  
  console.log('Join room button added');
  
  // Add recommended rooms as clickable options
  const recommendedRooms = [
    { id: '#matrix:matrix.org', name: 'Official Matrix Room' },
    { id: '#general:matrix.org', name: 'General Discussion' },
    { id: '#help:matrix.org', name: 'Help & Support' },
    { id: '#airwavesupport:matrix.org', name: 'Airwave Support' },
    { id: '#disruptiverequests:matrix.org', name: 'Disruptive Requests' }
  ];
  
  console.log('Adding recommended rooms...');
  recommendedRooms.forEach(room => {
    const roomDiv = document.createElement("div");
    roomDiv.className = "list-item";
    roomDiv.style.backgroundColor = "var(--surface)";
    roomDiv.style.border = "1px solid var(--border)";
    roomDiv.style.cursor = "pointer";
    roomDiv.style.marginTop = "4px";
    roomDiv.innerHTML = `
      <div style="font-weight: bold; color: var(--primary);">${room.name}</div>
      <div style="font-size: 11px; color: var(--text-muted);">${room.id}</div>
    `;
    roomDiv.addEventListener("click", () => {
      console.log('Joining recommended room:', room.id);
      joinRecommendedRoom(room.id);
    });
    roomsEl.appendChild(roomDiv);
  });
  
  // Filter out unwanted room IDs (internal Matrix rooms)
  const unwantedRooms = [
    '!BCSdvxeSxRJlOgORQv:matrix.org',
    '!hGPSHMtZBUHBQXsQFx:matrix.org', 
    '!iennxzXqzBbvZBpSkY:matrix.org',
    '!SpgysYQtjpUXBRidqz:matrix.org',
    '!TUceENEXYkWQqbZjFM:matrix.org'
  ];
  
  const filteredRooms = rooms.filter(room => 
    !unwantedRooms.includes(room.roomId) && 
    !room.roomId.startsWith('!') // Filter out all internal room IDs
  );
  
  console.log('Filtered rooms:', filteredRooms.length);
  console.log('Filtered room details:', filteredRooms.map(r => ({ id: r.roomId, name: r.name })));
  
  if (filteredRooms.length === 0) {
    const noRoomsDiv = document.createElement("div");
    noRoomsDiv.className = "list-item";
    noRoomsDiv.style.color = "var(--text-muted)";
    noRoomsDiv.style.fontStyle = "italic";
    noRoomsDiv.textContent = "No joined rooms - join one above";
    roomsEl.appendChild(noRoomsDiv);
  } else {
    filteredRooms.sort((a,b) => (a.name||"").localeCompare(b.name||""));
    for (const room of filteredRooms) {
      const div = document.createElement("div"); 
      div.className = "list-item";
      div.textContent = room.name || room.roomId;
      div.setAttribute('data-room-id', room.roomId);
      div.addEventListener("click", () => openMatrixRoom(room.roomId));
      roomsEl.appendChild(div);
    }
    
    if (filteredRooms[0]) {
      console.log('Auto-opening first room:', filteredRooms[0].roomId);
      openMatrixRoom(filteredRooms[0].roomId);
    }
  }
}

// Join recommended room functionality
async function joinRecommendedRoom(roomId) {
  if (!matrixAuthed) {
    alert('Please login to Matrix first in the Options page');
    return;
  }
  
  try {
    console.log('Attempting to join recommended room:', roomId);
    await matrixAuthed.joinRoom(roomId);
    
    // Update current room display immediately
    const roomName = roomId.replace('#', '').replace(':matrix.org', '');
    currentRoomEl.textContent = `Current room: ${roomName}`;
    currentRoomEl.style.color = 'var(--text-primary)';
    
    // Set current room ID
    currentRoomId = roomId;
    
    // Refresh rooms list
    const rooms = matrixAuthed.getRooms();
    renderMatrixRooms(rooms);
    
    // Open the room immediately
    openMatrixRoom(roomId);
    
    console.log('Successfully joined recommended room:', roomId);
    
  } catch (error) {
    console.error('Failed to join recommended room:', error);
    alert(`Failed to join room: ${error.message}`);
  }
}

// Join room functionality
async function joinRoom() {
  const roomId = prompt("Enter room ID (e.g., #general:matrix.org):\n\nPopular rooms to try:\n• #matrix:matrix.org\n• #general:matrix.org\n• #help:matrix.org");
  if (!roomId) return;
  
  try {
    console.log('Attempting to join room:', roomId);
    await matrixAuthed.joinRoom(roomId);
    
    // Update current room display immediately
    const roomName = roomId.replace('#', '').replace(':matrix.org', '');
    currentRoomEl.textContent = `Current room: ${roomName}`;
    currentRoomEl.style.color = 'var(--text-primary)';
    
    // Set current room ID
    currentRoomId = roomId;
    
    // Refresh rooms list
    const rooms = matrixAuthed.getRooms();
    renderMatrixRooms(rooms);
    
    // Open the room immediately
    openMatrixRoom(roomId);
    
    alert(`Successfully joined room: ${roomId}`);
    
  } catch (error) {
    console.error('Failed to join room:', error);
    
    // Provide helpful suggestions based on error
    let suggestion = '';
    if (error.message.includes('404')) {
      suggestion = '\n\nSuggestions:\n• Try #matrix:matrix.org (official Matrix room)\n• Try #general:matrix.org (general discussion)\n• Check if the room name is correct\n• The room might be private and require an invitation';
    } else if (error.message.includes('403')) {
      suggestion = '\n\nThis room requires an invitation. Try a public room instead.';
    }
    
    alert(`Failed to join room: ${error.message}${suggestion}`);
  }
}

// Open room
function openMatrixRoom(roomId) {
  console.log('Opening room:', roomId);
  currentRoomId = roomId; 
  
  // Clear timeline and show loading
  timelineEl.innerHTML = "<div style='color: var(--text-muted); text-align: center; padding: 20px;'>Loading messages...</div>";
  
  // Update current room display
  const roomName = roomId.replace('#', '').replace(':matrix.org', '');
  currentRoomEl.textContent = `Current room: ${roomName}`;
  currentRoomEl.style.color = 'var(--text-primary)';
  
  // Update selected room visual
  roomsEl.querySelectorAll('.list-item').forEach(item => {
    item.style.backgroundColor = '';
  });
  roomsEl.querySelector(`[data-room-id="${roomId}"]`)?.style.setProperty('background-color', 'var(--primary)');
  
  const room = matrixAuthed.getRoom(roomId); 
  if (!room) {
    console.error('Room not found:', roomId);
    timelineEl.innerHTML = "<div style='color: var(--error); padding: 16px; text-align: center;'>Room not found. Please refresh and try again.</div>";
    return;
  }
  
  console.log('Room found:', room.name || room.roomId);
  console.log('Room members:', room.getMembers().length);
  console.log('Room state:', room.getMyMembership());
  
  // Load existing messages from room timeline
  const events = room.timeline.events || [];
  console.log('Room events count:', events.length);
  console.log('Room events:', events);
  console.log('Room ID comparison:', {
    requestedRoomId: roomId,
    roomObjectId: room.roomId,
    currentRoomId: currentRoomId
  });
  
  // Clear timeline and add existing messages
  timelineEl.innerHTML = '';
  
  if (events.length === 0) {
    timelineEl.innerHTML = "<div style='color: var(--text-muted); text-align: center; padding: 20px;'>No messages yet. Start the conversation!</div>";
  } else {
    // Sort events by timestamp
    const sortedEvents = events.sort((a, b) => (a.getTs() || 0) - (b.getTs() || 0));
    
    // Display all existing messages
    sortedEvents.forEach(event => {
      if (event.getType() === "m.room.message") {
        appendMatrixEvent(event);
      }
    });
  }
  
  // Scroll to bottom
  scrollTimelineToBottom();
}

// Append message to timeline
function appendMatrixEvent(ev) {
  console.log("appendMatrixEvent called:", {
    content: ev.getContent(),
    sender: ev.getSender(),
    timestamp: ev.getTs(),
    type: ev.getType()
  });
  
  const c = ev.getContent(); 
  const body = c?.body || ""; 
  const from = ev.getSender();
  const timestamp = new Date(ev.getTs() || Date.now());
  
  console.log("Creating message element for:", { body, from, timestamp });
  
  // Create message container
  const div = document.createElement("div"); 
  div.className = "message";
  div.style.cssText = `
    margin-bottom: 8px;
    padding: 8px;
    border-radius: 8px;
    background: var(--surface-light);
    border-left: 3px solid var(--primary);
  `;
  
  // Format sender name (remove @domain if present)
  const senderName = from.split(':')[0].replace('@', '');
  
  // Format timestamp
  const timeStr = timestamp.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
  
  div.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
      <div class="sender" style="font-weight: bold; color: var(--primary);">${esc(senderName)}</div>
      <div class="timestamp" style="font-size: 11px; color: var(--text-muted);">${timeStr}</div>
    </div>
    <div class="message-body" style="color: var(--text-primary); word-wrap: break-word;">${esc(body)}</div>
  `;
  
  console.log("Appending message to timeline:", div);
  timelineEl.appendChild(div);
  
  // Scroll to bottom
  timelineEl.scrollTop = timelineEl.scrollHeight;
  console.log("Timeline scroll height:", timelineEl.scrollHeight);
}

// Send message
sendBtn.addEventListener("click", async () => {
  const text = msg.value.trim(); 
  if (!text || !currentRoomId || !matrixAuthed) {
    alert("Please select a room and enter a message.");
    return;
  }
  
  try { 
    console.log('Attempting to send message to room:', currentRoomId);
    console.log('Message text:', text);
    
    // Check if we have permission to send messages
    console.log('Looking for room with ID:', currentRoomId);
    console.log('Available rooms:', matrixAuthed.getRooms().map(r => r.roomId));
    
    const room = matrixAuthed.getRoom(currentRoomId);
    if (!room) {
      console.error('Room not found:', currentRoomId);
      alert("Room not found. Please refresh and try again.");
      return;
    }
    
    console.log('Found room:', room.roomId);
    
    // Try to send the message
    const result = await matrixAuthed.sendTextMessage(currentRoomId, text);
    console.log('Message sent successfully:', result);
    
    // Clear input
    msg.value = ""; 
    
    // Force a sync to get any new messages
    console.log('Performing sync to get latest messages...');
    await matrixAuthed.performSync(10); 
    
  } catch (e) { 
    console.error('Send message error:', e);
    
    if (e.message && e.message.includes('403')) {
      alert(`Send failed: You don't have permission to send messages to this room.\n\nRoom: ${currentRoomId}\n\nTry joining the room first or check if you have write permissions.`);
    } else if (e.message && e.message.includes('404')) {
      alert(`Send failed: Room not found.\n\nRoom: ${currentRoomId}\n\nPlease refresh the room list and try again.`);
    } else {
      alert(`Send failed: ${e?.message || e}`);
    }
  }
});

// Send message with Enter key
msg.addEventListener("keypress", (e) => {
  if (e.key === "Enter") {
    sendBtn.click();
  }
});

// Utility functions
function scrollTimelineToBottom() { 
  timelineEl.scrollTop = timelineEl.scrollHeight; 
}

function esc(s) { 
  return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[m])); 
}

// Test function to add a dummy message to timeline
function addTestMessage() {
  console.log('Adding test message to timeline');
  const testDiv = document.createElement("div");
  testDiv.className = "message";
  testDiv.style.cssText = `
    margin-bottom: 8px;
    padding: 8px;
    border-radius: 8px;
    background: var(--surface-light);
    border-left: 3px solid var(--primary);
  `;
  testDiv.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
      <div class="sender" style="font-weight: bold; color: var(--primary);">Test User</div>
      <div class="timestamp" style="font-size: 11px; color: var(--text-muted);">${new Date().toLocaleTimeString()}</div>
    </div>
    <div class="message-body" style="color: var(--text-primary); word-wrap: break-word;">This is a test message to verify timeline display works</div>
  `;
  
  timelineEl.appendChild(testDiv);
  timelineEl.scrollTop = timelineEl.scrollHeight;
  console.log('Test message added to timeline');
}

// Debug function to check timeline state
function debugTimeline() {
  console.log('=== TIMELINE DEBUG ===');
  console.log('Timeline element:', timelineEl);
  console.log('Timeline children count:', timelineEl.children.length);
  console.log('Timeline innerHTML length:', timelineEl.innerHTML.length);
  console.log('Timeline scroll height:', timelineEl.scrollHeight);
  console.log('Timeline client height:', timelineEl.clientHeight);
  console.log('Current room ID:', currentRoomId);
  console.log('Matrix client:', matrixAuthed);
  
  if (currentRoomId && matrixAuthed) {
    const room = matrixAuthed.getRoom(currentRoomId);
    console.log('Current room:', room);
    if (room) {
      console.log('Room timeline events:', room.timeline.events.length);
      console.log('Room timeline events:', room.timeline.events);
    }
  }
  console.log('=== END DEBUG ===');
}

// Add force fresh sync button
document.addEventListener('DOMContentLoaded', () => {
  const forceSyncBtn = document.createElement('button');
  forceSyncBtn.textContent = 'Force Fresh Sync';
  forceSyncBtn.style.cssText = 'margin-left: 8px; padding: 4px 8px; font-size: 12px; background: var(--error); color: white;';
  forceSyncBtn.onclick = async () => {
    console.log('Force fresh sync triggered');
    if (matrixAuthed) {
      console.log('Resetting sync token and performing fresh sync...');
      matrixAuthed.resetSyncToken();
      await matrixAuthed.performSync(50); // Get more messages
      
      if (currentRoomId) {
        console.log('Re-opening current room after fresh sync');
        openMatrixRoom(currentRoomId);
      }
    } else {
      console.log('No Matrix client available');
    }
  };
  
  const controls = document.querySelector('.controls');
  if (controls) {
    controls.appendChild(forceSyncBtn);
  }
});

// Refresh timer functions
function startRefreshTimer() {
  stopRefreshTimer(); // Clear any existing timer
  if (refreshInterval > 0 && matrixAuthed) {
    console.log(`Starting refresh timer with ${refreshInterval} second interval`);
    refreshTimer = setInterval(async () => {
      try {
        console.log('Performing scheduled sync...');
        await matrixAuthed.performSync(10); // Sync recent messages
        
        // After sync, refresh the current room if we have one
        if (currentRoomId) {
          console.log('Refreshing current room after sync:', currentRoomId);
          const room = matrixAuthed.getRoom(currentRoomId);
          if (room) {
            // Re-render the room to show new messages
            openMatrixRoom(currentRoomId);
          }
        }
        
        console.log('Matrix chat refreshed');
      } catch (error) {
        console.error('Refresh error:', error);
        // Don't stop the timer on error, just log it
      }
    }, refreshInterval * 1000);
  }
}

function stopRefreshTimer() {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

// Listen for storage changes to update refresh interval
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'sync' && changes.aa_matrix_settings) {
    const newSettings = changes.aa_matrix_settings.newValue;
    if (newSettings && newSettings.refreshInterval !== refreshInterval) {
      refreshInterval = newSettings.refreshInterval || 3;
      startRefreshTimer(); // Restart timer with new interval
    }
  }
});

// Initialize room list with join button
function initializeRoomList() {
  console.log('Initializing room list...');
  renderMatrixRooms([]); // Start with empty room list but show join button
}

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  try {
    // Initialize room list first
    initializeRoomList();
    
    await loadMatrixSettings();
    await restoreAudioState();
  } catch (error) {
    console.error('Initialization error:', error);
    matrixStatus.textContent = `Initialization error: ${error.message}`;
    matrixStatus.className = 'status error';
    matrixStatus.style.display = 'block';
  }
});