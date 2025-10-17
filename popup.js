// popup.js
const $ = (s) => document.querySelector(s);
const openRadio = $('#openRadio');
const openMatrix = $('#openMatrix');
const openOptions = $('#openOptions');
const status = $('#status');

openRadio.addEventListener('click', async () => {
  try {
    await chrome.sidePanel.setOptions({ path: 'radio.html' });
    await chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id });
    status.textContent = 'Radio player opened';
  } catch (e) {
    chrome.windows.create({
      url: 'radio.html',
      type: 'popup',
      width: 400,
      height: 600,
      focused: true
    });
    status.textContent = 'Radio player opened in popup';
  }
});

openMatrix.addEventListener('click', async () => {
  try {
    await chrome.sidePanel.setOptions({ path: 'matrix.html' });
    await chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id });
            status.textContent = 'Chat opened';
  } catch (e) {
    chrome.windows.create({
      url: 'matrix.html',
      type: 'popup',
      width: 500,
      height: 700,
      focused: true
    });
            status.textContent = 'Chat opened in popup';
  }
});

openOptions.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.sendMessage({ type: 'aa_request_settings' }, (response) => {
  if (response?.settings?.streams?.length > 0) {
    status.textContent = `${response.settings.streams.length} streams configured`;
  } else {
    status.textContent = 'No streams configured';
  }
});