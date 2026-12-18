const CHUNK_SIZE = 64 * 1024; // 64 KB chunks
const RTC_CONFIG = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
};

const watchMatch = location.pathname.match(/^\/watch\/([A-Za-z0-9]+)$/);
const isViewer = Boolean(watchMatch);
const initialRoomId = watchMatch ? watchMatch[1].toUpperCase() : null;

// DOM
const navbar = document.getElementById('navbar');
const playerFrame = document.getElementById('playerFrame');
const player = document.getElementById('player');
const videoOverlay = document.getElementById('videoOverlay');
const vTitle = document.getElementById('vTitle');
const emptyStage = document.getElementById('emptyStage');
const emptyTitle = document.getElementById('emptyTitle');
const emptyMsg = document.getElementById('emptyMsg');
const connDot = document.getElementById('connDot');
const connText = document.getElementById('connText');
const roleBadge = document.getElementById('roleBadge');
const heroTitle = document.getElementById('heroTitle');
const heroDesc = document.getElementById('heroDesc');
const heroRoom = document.getElementById('heroRoom');
const heroSize = document.getElementById('heroSize');
const formatBadge = document.getElementById('formatBadge');
const ccBadge = document.getElementById('ccBadge');
const playHeroBtn = document.getElementById('playHeroBtn');
const statusEl = document.getElementById('status');
const selectedVideoName = document.getElementById('selectedVideoName');
const selectedSubName = document.getElementById('selectedSubName');
const selectedFileInfo = document.getElementById('selectedFileInfo');

// Host inputs & buttons
const videoInput = document.getElementById('videoInput');
const subInput = document.getElementById('subInput');
const chooseVideoBtn = document.getElementById('chooseVideo');
const chooseSubBtn = document.getElementById('chooseSubtitle');
const clearSubBtn = document.getElementById('clearSubtitle');
const stopSharingBtn = document.getElementById('stopSharingBtn');

// Custom player elements
const playPauseBtn = document.getElementById('playPauseBtn');
const centerPlayBtn = document.getElementById('centerPlayBtn');
const playIcon = document.getElementById('playIcon');
const pauseIcon = document.getElementById('pauseIcon');
const rewindBtn = document.getElementById('rewindBtn');
const forwardBtn = document.getElementById('forwardBtn');
const muteBtn = document.getElementById('muteBtn');
const volIcon = document.getElementById('volIcon');
const muteIcon = document.getElementById('muteIcon');
const volumeSlider = document.getElementById('volumeSlider');
const progressWrap = document.getElementById('progressWrap');
const hoverTimeEl = document.getElementById('hoverTime');
const playedBar = document.getElementById('playedBar');
const bufferedBar = document.getElementById('bufferedBar');
const currentTimeEl = document.getElementById('currentTime');
const durationTimeEl = document.getElementById('durationTime');
const ccToggleBtn = document.getElementById('ccToggleBtn');
const subSyncWrap = document.getElementById('subSyncWrap');
const subBackBtn = document.getElementById('subBackBtn');
const subFwdBtn = document.getElementById('subFwdBtn');
const subOffsetVal = document.getElementById('subOffsetVal');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const fsEnterIcon = document.getElementById('fsEnterIcon');
const fsExitIcon = document.getElementById('fsExitIcon');
const speedBtn = document.getElementById('speedBtn');
const downloadBtn = document.getElementById('downloadBtn');

// QR modal
const openQrBtn = document.getElementById('openQrBtn');
const closeQrBtn = document.getElementById('closeQrBtn');
const qrModal = document.getElementById('qrModal');
const qrBackdrop = document.getElementById('qrBackdrop');
const qrImage = document.getElementById('qrImage');
const qrUrlText = document.getElementById('qrUrlText');
const copyQrUrlBtn = document.getElementById('copyQrUrlBtn');

// State
let ws = null;
let roomId = initialRoomId;
let hostFile = null;
let hostSubText = null;
let hostSubName = null;
let activeVideoUrl = null;
let activeSubUrl = null;
let hostMeta = null;

// WebRTC peers
const hostPeers = new Map(); // viewerId -> { pc, dc, cancelled }
let viewerPc = null;

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
let speedIndex = 2;
let subOffset = 0;
let hideTimer = null;
let wakeLock = null;

if (isViewer) {
  document.querySelectorAll('.host-only').forEach((el) => el.classList.add('hidden'));
  roleBadge.textContent = 'Viewer Only';
  heroDesc.textContent = 'Connected to a live room. You can watch, adjust speed/subtitles, and download.';
  emptyTitle.textContent = 'Connecting to Host…';
  emptyMsg.textContent = 'Waiting for the laptop to share a video.';
}

// ---- Helpers ----
function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function formatTitle(filename) {
  return filename.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' ').trim();
}

function srtToVtt(srt) {
  return 'WEBVTT\n\n' + srt.replace(/^\uFEFF/, '').replace(/\r/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

function setConn(online, text) {
  connDot.classList.toggle('offline', !online);
  connText.textContent = text;
}

function sendSignal(payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

// ---- Wake Lock ----
async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch {}
}
function releaseWakeLock() {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

// ---- Custom Player UI ----
window.addEventListener('scroll', () => navbar.classList.toggle('scrolled', window.scrollY > 24));
playHeroBtn.addEventListener('click', () => {
  document.getElementById('playerSection').scrollIntoView({ behavior: 'smooth' });
  player.play().catch(() => {});
});

function syncPlayState() {
  const paused = player.paused || player.ended;
  playerFrame.classList.toggle('paused', paused);
  playIcon.classList.toggle('hidden', !paused);
  pauseIcon.classList.toggle('hidden', paused);
}

function togglePlay() {
  if (!player.src) return;
  player.paused || player.ended ? player.play().catch(() => {}) : player.pause();
}

function revealControls() {
  playerFrame.classList.add('show-controls');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!player.paused) playerFrame.classList.remove('show-controls'); }, 2400);
}

function seekBy(sec) {
  if (!Number.isFinite(player.duration)) return;
  player.currentTime = Math.max(0, Math.min(player.duration, player.currentTime + sec));
  revealControls();
}

function syncVolumeIcons() {
  const muted = player.muted || player.volume === 0;
  volIcon.classList.toggle('hidden', muted);
  muteIcon.classList.toggle('hidden', !muted);
}

function toggleSubtitles() {
  const track = player.textTracks?.[0];
  if (!track) return;
  const showing = track.mode === 'showing';
  track.mode = showing ? 'hidden' : 'showing';
  ccToggleBtn.classList.toggle('active', !showing);
}

function toggleFullscreen() {
  if (!document.fullscreenElement) playerFrame.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
}

function shiftSubtitles(delta) {
  const track = player.textTracks?.[0];
  if (!track || !track.cues) return;
  for (let i = 0; i < track.cues.length; i++) {
    const cue = track.cues[i];
    cue.startTime = Math.max(0, cue.startTime + delta);
    cue.endTime = Math.max(cue.startTime + 0.1, cue.endTime + delta);
  }
  subOffset = Math.round((subOffset + delta) * 10) / 10;
  subOffsetVal.textContent = `${subOffset > 0 ? '+' : ''}${subOffset.toFixed(1)}s`;
  revealControls();
}

player.addEventListener('click', togglePlay);
playPauseBtn.addEventListener('click', togglePlay);
centerPlayBtn.addEventListener('click', togglePlay);
rewindBtn.addEventListener('click', () => seekBy(-10));
forwardBtn.addEventListener('click', () => seekBy(10));
ccToggleBtn.addEventListener('click', toggleSubtitles);
subBackBtn.addEventListener('click', () => shiftSubtitles(-0.5));
subFwdBtn.addEventListener('click', () => shiftSubtitles(0.5));
fullscreenBtn.addEventListener('click', toggleFullscreen);
speedBtn.addEventListener('click', () => {
  speedIndex = (speedIndex + 1) % speeds.length;
  player.playbackRate = speeds[speedIndex];
  speedBtn.textContent = `${speeds[speedIndex]}x`;
  revealControls();
});

player.addEventListener('play', () => { syncPlayState(); revealControls(); requestWakeLock(); });
player.addEventListener('pause', () => { syncPlayState(); releaseWakeLock(); });
player.addEventListener('ended', () => { syncPlayState(); releaseWakeLock(); });
player.addEventListener('loadedmetadata', () => { durationTimeEl.textContent = formatTime(player.duration); });
player.addEventListener('timeupdate', () => {
  currentTimeEl.textContent = formatTime(player.currentTime);
  if (player.duration > 0) playedBar.style.width = `${(player.currentTime / player.duration) * 100}%`;
});
player.addEventListener('progress', () => {
  if (player.duration > 0 && player.buffered.length > 0) {
    bufferedBar.style.width = `${(player.buffered.end(player.buffered.length - 1) / player.duration) * 100}%`;
  }
});

muteBtn.addEventListener('click', () => {
  player.muted = !player.muted;
  volumeSlider.value = player.muted ? 0 : player.volume;
  syncVolumeIcons();
});
volumeSlider.addEventListener('input', () => {
  player.volume = Number(volumeSlider.value);
  player.muted = player.volume === 0;
  syncVolumeIcons();
});
progressWrap.addEventListener('click', (e) => {
  if (!Number.isFinite(player.duration)) return;
  const rect = progressWrap.getBoundingClientRect();
  player.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * player.duration;
});
progressWrap.addEventListener('mousemove', (e) => {
  if (!Number.isFinite(player.duration)) return;
  const rect = progressWrap.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  hoverTimeEl.textContent = formatTime(ratio * player.duration);
  hoverTimeEl.style.left = `${ratio * 100}%`;
  hoverTimeEl.classList.remove('hidden');
});
progressWrap.addEventListener('mouseleave', () => hoverTimeEl.classList.add('hidden'));
playerFrame.addEventListener('mousemove', revealControls);
playerFrame.addEventListener('touchstart', revealControls, { passive: true });
playerFrame.addEventListener('mouseleave', () => { if (!player.paused) playerFrame.classList.remove('show-controls'); });
document.addEventListener('fullscreenchange', () => {
  const isFs = Boolean(document.fullscreenElement);
  fsEnterIcon.classList.toggle('hidden', isFs);
  fsExitIcon.classList.toggle('hidden', !isFs);
});
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) || !player.src) return;
  const k = e.key.toLowerCase();
  if (k === ' ' || k === 'k') { e.preventDefault(); togglePlay(); }
  else if (k === 'arrowleft') seekBy(-10);
  else if (k === 'arrowright') seekBy(10);
  else if (k === 'm') muteBtn.click();
  else if (k === 'f') toggleFullscreen();
  else if (k === 'c') toggleSubtitles();
});

function applyMetaUI(meta, vttText) {
  if (!meta) return;
  const cleanTitle = formatTitle(meta.name);
  heroTitle.textContent = cleanTitle;
  vTitle.textContent = cleanTitle;
  formatBadge.textContent = (meta.name.split('.').pop() || 'VIDEO').toUpperCase();
  heroSize.textContent = formatBytes(meta.size);
  selectedVideoName.textContent = meta.name;
  playHeroBtn.classList.remove('hidden');

  if (vttText) {
    if (activeSubUrl) URL.revokeObjectURL(activeSubUrl);
    activeSubUrl = URL.createObjectURL(new Blob([vttText], { type: 'text/vtt' }));
    player.querySelectorAll('track').forEach((t) => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Subtitles';
    track.srclang = 'en';
    track.src = activeSubUrl;
    track.default = true;
    player.appendChild(track);

    selectedSubName.textContent = meta.subName || 'Loaded (.srt)';
    ccBadge.textContent = 'CC ON';
    ccBadge.classList.add('on');
    ccToggleBtn.classList.remove('hidden');
    ccToggleBtn.classList.add('active');
    subSyncWrap.classList.remove('hidden');
  }
}

// ---- Apply Media to Player ----
function loadVideoIntoPlayer(url, meta, vttText) {
  if (activeVideoUrl && activeVideoUrl !== url) URL.revokeObjectURL(activeVideoUrl);
  if (activeSubUrl) { URL.revokeObjectURL(activeSubUrl); activeSubUrl = null; }
  activeVideoUrl = url;

  player.pause();
  player.removeAttribute('src');
  player.querySelectorAll('track').forEach((t) => t.remove());

  const cleanTitle = formatTitle(meta.name);
  heroTitle.textContent = cleanTitle;
  vTitle.textContent = cleanTitle;
  formatBadge.textContent = (meta.name.split('.').pop() || 'VIDEO').toUpperCase();
  heroSize.textContent = formatBytes(meta.size);
  selectedVideoName.textContent = meta.name;
  selectedFileInfo.textContent = [formatBadge.textContent, formatBytes(meta.size)].filter(Boolean).join(' • ');
  playHeroBtn.classList.remove('hidden');

  speedIndex = 2;
  speedBtn.textContent = '1x';
  player.playbackRate = 1;
  subOffset = 0;
  subOffsetVal.textContent = '0.0s';

  player.src = url;
  downloadBtn.href = url;
  downloadBtn.setAttribute('download', meta.name);
  downloadBtn.classList.remove('hidden');

  if (vttText) {
    const subBlob = new Blob([vttText], { type: 'text/vtt' });
    activeSubUrl = URL.createObjectURL(subBlob);
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Subtitles';
    track.srclang = 'en';
    track.src = activeSubUrl;
    track.default = true;
    player.appendChild(track);

    selectedSubName.textContent = meta.subName || 'Loaded (.srt)';
    ccBadge.textContent = 'CC ON';
    ccBadge.classList.add('on');
    ccToggleBtn.classList.remove('hidden');
    ccToggleBtn.classList.add('active');
    subSyncWrap.classList.remove('hidden');
  } else {
    selectedSubName.textContent = 'None attached';
    ccBadge.textContent = 'CC OFF';
    ccBadge.classList.remove('on');
    ccToggleBtn.classList.add('hidden');
    subSyncWrap.classList.add('hidden');
  }

  emptyStage.classList.add('hidden');
  player.classList.remove('hidden');
  videoOverlay.classList.remove('hidden');
  player.load();
  syncPlayState();
}

function clearPlayer() {
  player.pause();
  player.removeAttribute('src');
  player.querySelectorAll('track').forEach((t) => t.remove());
  if (activeVideoUrl) { URL.revokeObjectURL(activeVideoUrl); activeVideoUrl = null; }
  if (activeSubUrl) { URL.revokeObjectURL(activeSubUrl); activeSubUrl = null; }
  player.classList.add('hidden');
  videoOverlay.classList.add('hidden');
  emptyStage.classList.remove('hidden');
  playHeroBtn.classList.add('hidden');
  downloadBtn.classList.add('hidden');
  ccToggleBtn.classList.add('hidden');
  subSyncWrap.classList.add('hidden');
  heroTitle.textContent = 'Your Personal Cinema';
  selectedVideoName.textContent = 'No video selected';
  selectedSubName.textContent = 'None attached';
  selectedFileInfo.textContent = '—';
}

// ---- Host File Transfer over DataChannel ----
function buildMeta() {
  if (!hostFile) return null;
  return {
    name: hostFile.name,
    size: hostFile.size,
    type: hostFile.type || 'video/mp4',
    subName: hostSubName || null
  };
}

async function sendFileToViewer(peer) {
  const { dc } = peer;
  if (!hostFile || dc.readyState !== 'open') return;
  peer.cancelled = false;

  const meta = buildMeta();
  dc.send(JSON.stringify({ type: 'start', meta, vtt: hostSubText ? srtToVtt(hostSubText) : null }));

  let offset = 0;
  dc.bufferedAmountLowThreshold = 512 * 1024;

  while (offset < hostFile.size && !peer.cancelled && dc.readyState === 'open') {
    if (dc.bufferedAmount > 4 * 1024 * 1024) {
      await new Promise((resolve) => {
        dc.onbufferedamountlow = () => { dc.onbufferedamountlow = null; resolve(); };
      });
    }
    const slice = hostFile.slice(offset, offset + CHUNK_SIZE);
    const buf = await slice.arrayBuffer();
    if (dc.readyState !== 'open' || peer.cancelled) break;
    dc.send(buf);
    offset += buf.byteLength;
  }

  if (!peer.cancelled && dc.readyState === 'open') {
    dc.send(JSON.stringify({ type: 'done' }));
  }
}

async function createHostPeer(viewerId) {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const dc = pc.createDataChannel('media', { ordered: true });
  const peer = { pc, dc, cancelled: false };
  hostPeers.set(viewerId, peer);

  // Attach live video/audio stream so viewer plays immediately
  dc.onmessage = async (e) => {
    if (typeof e.data !== 'string' || !hostFile) return;
    const msg = JSON.parse(e.data);

    if (msg.type === 'range-req') {
      const m = /^bytes=(\d*)-(\d*)$/.exec(msg.range || '');
      const start = m && m[1] ? Number(m[1]) : 0;
      const chunkMax = 64 * 1024; // 64 KB — safe WebRTC DataChannel limit on mobile
      const requestedEnd = m && m[2] ? Number(m[2]) : start + chunkMax - 1;
      const end = Math.min(requestedEnd, hostFile.size - 1, start + chunkMax - 1);

      const slice = hostFile.slice(start, end + 1);
      const buf = await slice.arrayBuffer();

      // Send header first, then binary chunk
      dc.send(JSON.stringify({
        type: 'range-res',
        reqId: msg.reqId,
        start,
        end,
        total: hostFile.size,
        mime: hostFile.type || 'video/mp4'
      }));
      dc.send(buf);
    }
  };

  pc.onicecandidate = (e) => {
    if (e.candidate) sendSignal({ type: 'signal', targetId: viewerId, data: { candidate: e.candidate } });
  };

  dc.onopen = () => {
    statusEl.textContent = `Viewer connected (${hostPeers.size} active). Live streaming over Wi-Fi…`;
    if (hostFile) {
      dc.send(JSON.stringify({ type: 'meta-only', meta: buildMeta(), vtt: hostSubText ? srtToVtt(hostSubText) : null }));
      sendFileToViewer(peer); // background copy for Download button
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  sendSignal({ type: 'signal', targetId: viewerId, data: { sdp: pc.localDescription } });
}

function broadcastNewFile() {
  const meta = buildMeta();
  sendSignal({ type: 'host-meta', meta });
  for (const peer of hostPeers.values()) {
    peer.cancelled = true;
    setTimeout(() => sendFileToViewer(peer), 120);
  }
}

// ---- Host Buttons ----
chooseVideoBtn?.addEventListener('click', () => videoInput.click());
chooseSubBtn?.addEventListener('click', () => subInput.click());

videoInput?.addEventListener('change', () => {
  const file = videoInput.files?.[0];
  if (!file) return;
  hostFile = file;
  hostMeta = buildMeta();
  stopSharingBtn.classList.remove('hidden');
  loadVideoIntoPlayer(URL.createObjectURL(file), hostMeta, hostSubText ? srtToVtt(hostSubText) : null);
  statusEl.textContent = `Sharing "${file.name}". Click QR Code to watch on your phone.`;
  broadcastNewFile();
  videoInput.value = '';
});

subInput?.addEventListener('change', async () => {
  const file = subInput.files?.[0];
  if (!file) return;
  hostSubText = await file.text();
  hostSubName = file.name;
  clearSubBtn.classList.remove('hidden');
  if (hostFile) {
    hostMeta = buildMeta();
    loadVideoIntoPlayer(URL.createObjectURL(hostFile), hostMeta, srtToVtt(hostSubText));
    broadcastNewFile();
  }
  statusEl.textContent = `Subtitles attached: ${file.name}`;
  subInput.value = '';
});

clearSubBtn?.addEventListener('click', () => {
  hostSubText = null;
  hostSubName = null;
  clearSubBtn.classList.add('hidden');
  if (hostFile) {
    hostMeta = buildMeta();
    loadVideoIntoPlayer(URL.createObjectURL(hostFile), hostMeta, null);
    broadcastNewFile();
  }
  statusEl.textContent = 'Subtitles removed.';
});

stopSharingBtn?.addEventListener('click', () => {
  hostFile = null;
  hostSubText = null;
  hostSubName = null;
  for (const peer of hostPeers.values()) {
    peer.cancelled = true;
    peer.pc.close();
  }
  hostPeers.clear();
  clearPlayer();
  clearSubBtn.classList.add('hidden');
  stopSharingBtn.classList.add('hidden');
  sendSignal({ type: 'host-meta', meta: null });
  statusEl.textContent = 'Stopped sharing. Select a new video anytime.';
});

// ---- Viewer Receiver ----
async function setupViewerPeer() {
  if (viewerPc) viewerPc.close();
  viewerPc = new RTCPeerConnection(RTC_CONFIG);

  // Instant playback from incoming live stream
  viewerPc.ontrack = (event) => {
    const [remoteStream] = event.streams;
    if (!remoteStream) return;
    player.srcObject = remoteStream;
    player.classList.remove('hidden');
    videoOverlay.classList.remove('hidden');
    emptyStage.classList.add('hidden');
    player.play().catch(() => {});
    syncPlayState();
    statusEl.textContent = 'Live streaming directly over Wi-Fi!';
  };

  viewerPc.onicecandidate = (e) => {
    if (e.candidate) sendSignal({ type: 'signal', data: { candidate: e.candidate } });
  };

  viewerPc.ondatachannel = (event) => {
    const dc = event.channel;
    viewerDc = dc;

    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const msg = JSON.parse(e.data);
        if (msg.type === 'meta-only') {
          applyMetaUI(msg.meta, msg.vtt);
          // Point <video> at the Service Worker virtual URL
          player.src = `/p2p-stream/${encodeURIComponent(msg.meta.name)}`;
          player.classList.remove('hidden');
          videoOverlay.classList.remove('hidden');
          emptyStage.classList.add('hidden');
          statusEl.textContent = 'Ready — seek anywhere on demand!';
        } else if (msg.type === 'range-res') {
          currentRangeHeader = msg;
        }
      } else if (currentRangeHeader) {
        const h = currentRangeHeader;
        currentRangeHeader = null;
        const port = pendingRanges.get(h.reqId);
        if (port) {
          pendingRanges.delete(h.reqId);
          port.postMessage({
            status: 206,
            headers: {
              'Content-Type': h.mime,
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${h.start}-${h.end}/${h.total}`,
              'Content-Length': String(h.end - h.start + 1)
            },
            body: e.data
          });
        }
      }
    };
  };
}

// ---- WebSocket Signaling ----
function connectSignaling() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);

  ws.onopen = () => {
    setConn(true, 'Live');
    if (isViewer) {
      sendSignal({ type: 'join-room', roomId: initialRoomId });
    } else {
      sendSignal({ type: 'create-room' });
    }
  };

  ws.onmessage = async (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === 'room-created') {
      roomId = msg.roomId;
      heroRoom.textContent = `Room ${roomId}`;
      setConn(true, `Live • ${roomId}`);
    } else if (msg.type === 'joined') {
      heroRoom.textContent = `Room ${roomId}`;
      setConn(true, `Connected • ${roomId}`);
      await setupViewerPeer();
      if (!msg.meta) {
        emptyTitle.textContent = 'Waiting for Host…';
        emptyMsg.textContent = 'The laptop has not selected a video yet.';
      }
    } else if (msg.type === 'viewer-joined' && !isViewer) {
      await createHostPeer(msg.viewerId);
    } else if (msg.type === 'viewer-left' && !isViewer) {
      const peer = hostPeers.get(msg.viewerId);
      if (peer) { peer.cancelled = true; peer.pc.close(); hostPeers.delete(msg.viewerId); }
      statusEl.textContent = `Viewer left (${hostPeers.size} active).`;
    } else if (msg.type === 'signal') {
      if (!isViewer) {
        const peer = hostPeers.get(msg.fromId);
        if (!peer) return;
        if (msg.data.sdp) await peer.pc.setRemoteDescription(msg.data.sdp);
        else if (msg.data.candidate) await peer.pc.addIceCandidate(msg.data.candidate);
      } else {
        if (!viewerPc) await setupViewerPeer();
        if (msg.data.sdp) {
          await viewerPc.setRemoteDescription(msg.data.sdp);
          if (msg.data.sdp.type === 'offer') {
            const answer = await viewerPc.createAnswer();
            await viewerPc.setLocalDescription(answer);
            sendSignal({ type: 'signal', data: { sdp: viewerPc.localDescription } });
          }
        } else if (msg.data.candidate) {
          await viewerPc.addIceCandidate(msg.data.candidate);
        }
      }
    } else if (msg.type === 'room-closed' || msg.type === 'room-error') {
      setConn(false, 'Ended');
      clearPlayer();
      emptyTitle.textContent = 'Stream Ended';
      emptyMsg.textContent = msg.message || 'The host closed the tab or stopped sharing.';
      statusEl.textContent = 'Host disconnected.';
    }
  };

  ws.onclose = () => {
    setConn(false, 'Offline');
  };
}

// ---- QR Modal ----
async function openQrModal() {
  if (!roomId) return;
  let origin = location.origin;

  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    try {
      const r = await fetch('/api/network');
      const net = await r.json();
      if (net.ip) origin = `http://${net.ip}:${net.port}`;
    } catch {}
  }

  const watchUrl = `${origin}/watch/${roomId}`;
  qrUrlText.textContent = watchUrl;
  qrImage.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=0&data=${encodeURIComponent(watchUrl)}`;
  qrModal.classList.remove('hidden');
}
function closeQrModal() { qrModal.classList.add('hidden'); }

openQrBtn?.addEventListener('click', openQrModal);
closeQrBtn?.addEventListener('click', closeQrModal);
qrBackdrop?.addEventListener('click', closeQrModal);
copyQrUrlBtn?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(qrUrlText.textContent);
    copyQrUrlBtn.textContent = 'Copied!';
    setTimeout(() => { copyQrUrlBtn.textContent = 'Copy'; }, 1400);
  } catch {
    copyQrUrlBtn.textContent = 'Failed';
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !qrModal.classList.contains('hidden')) closeQrModal();
});

let pendingRanges = new Map();
let rangeCounter = 0;
let currentRangeHeader = null;
let viewerDc = null;

if (isViewer && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'p2p-range-request') return;
    const port = event.ports[0];
    if (!viewerDc || viewerDc.readyState !== 'open') {
      return port.postMessage({ error: 'Host not connected yet' });
    }
    const reqId = ++rangeCounter;
    pendingRanges.set(reqId, port);
    viewerDc.send(JSON.stringify({
      type: 'range-req',
      reqId,
      range: event.data.range
    }));
  });
}

connectSignaling();