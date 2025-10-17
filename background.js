// background.js
let globalAudioPlayer = null;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.action.onClicked.addListener(async (tab) => {
  try { 
    await chrome.sidePanel.open({ windowId: tab.windowId }); 
  } catch (e) {
    console.log('Side panel not available, opening popup');
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "AA_SET_SIDEPANEL_PATH" && msg.path) {
    chrome.sidePanel.setOptions({ path: msg.path }).catch(() => {});
  }
  
  // Global audio control
  if (msg.type === "AA_PLAY_AUDIO") {
    playGlobalAudio(msg.streamUrl, msg.volume);
  } else if (msg.type === "AA_STOP_AUDIO") {
    stopGlobalAudio();
  } else if (msg.type === "AA_SET_VOLUME") {
    setGlobalVolume(msg.volume);
  }
});

function playGlobalAudio(streamUrl, volume) {
  if (!globalAudioPlayer) {
    globalAudioPlayer = new Audio();
    globalAudioPlayer.preload = 'none';
    globalAudioPlayer.crossOrigin = 'anonymous';
  }
  
  globalAudioPlayer.src = streamUrl;
  globalAudioPlayer.volume = volume || 0.8;
  globalAudioPlayer.play().catch(console.error);
  
  // Notify all pages that audio is playing
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, {
        type: 'AA_AUDIO_PLAYING',
        streamUrl: streamUrl,
        volume: volume
      }).catch(() => {}); // Ignore errors for tabs that don't have our extension
    });
  });
}

function stopGlobalAudio() {
  if (globalAudioPlayer) {
    globalAudioPlayer.pause();
    globalAudioPlayer.src = '';
  }
  
  // Notify all pages that audio stopped
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, {
        type: 'AA_AUDIO_STOPPED'
      }).catch(() => {}); // Ignore errors for tabs that don't have our extension
    });
  });
}

function setGlobalVolume(volume) {
  if (globalAudioPlayer) {
    globalAudioPlayer.volume = volume;
  }
  
  // Notify all pages of volume change
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, {
        type: 'AA_VOLUME_CHANGED',
        volume: volume
      }).catch(() => {}); // Ignore errors for tabs that don't have our extension
    });
  });
}