// public/app.js
(() => {
  const wsUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  let ws;
  let myId = null;
  let currentRoom = null;
  let users = {};
  let state = { url: null, mediaType: null, playing: false, time: 0 };

  // DOM
  const roomIdInput = document.getElementById('roomIdInput');
  const nameInput = document.getElementById('nameInput');
  const joinBtn = document.getElementById('joinBtn');
  const usersList = document.getElementById('usersList');
  const chatBox = document.getElementById('chatBox');
  const chatInput = document.getElementById('chatInput');
  const chatSend = document.getElementById('chatSend');
  const mediaUrl = document.getElementById('mediaUrl');
  const mediaType = document.getElementById('mediaType');
  const setMediaBtn = document.getElementById('setMediaBtn');

  const playerContainer = document.getElementById('playerContainer');
  const placeholder = document.getElementById('placeholder');
  const playBtn = document.getElementById('playBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const seekInput = document.getElementById('seekInput');
  const timeLabel = document.getElementById('timeLabel');

  function connectWS() {
    ws = new WebSocket(wsUrl);
    ws.addEventListener('open', ()=>console.log('ws open'));
    ws.addEventListener('message', (ev)=>{
      let msg;
      try{ msg = JSON.parse(ev.data); }catch(e){return}
      handleMessage(msg);
    });
    ws.addEventListener('close', ()=>console.log('ws closed'));
  }

  function handleMessage(msg) {
    const { type, payload } = msg;
    if (type === 'joined') {
      myId = payload.id;
      currentRoom = payload.roomId;
      users = {};
      payload.users.forEach(u => users[u.id] = u);
      state = payload.state;
      renderUsers();
      renderState();
      appendSystem(`Conectado a ${currentRoom}`);
    }
    if (type === 'room_full') {
      alert('La sala está llena (8 usuarios).');
    }
    if (type === 'user_joined') {
      users[payload.id] = { id: payload.id, name: payload.name };
      renderUsers();
      appendSystem(`${payload.name} se unió`);
    }
    if (type === 'user_left') {
      delete users[payload.id];
      renderUsers();
      appendSystem(`Alguien se fue`);
    }
    if (type === 'media_changed') {
      state = { ...state, ...payload };
      renderState();
      appendSystem('Medio actualizado');
    }
    if (type === 'play') {
      // payload: { by, time }
      state.playing = true;
      state.time = payload.time || 0;
      syncPlay(payload.time || 0);
    }
    if (type === 'pause') {
      state.playing = false;
      state.time = payload.time || 0;
      syncPause(payload.time || 0);
    }
    if (type === 'seek') {
      state.time = payload.time;
      syncSeek(payload.time);
    }
    if (type === 'chat') {
      appendChat(payload.name, payload.text);
    }
  }

  function joinRoom() {
    const roomId = (roomIdInput.value || 'sala-1').trim();
    const name = (nameInput.value || 'Invitado').trim();
    if (!roomId) return alert('Introduce un ID de sala');
    if (!ws || ws.readyState !== WebSocket.OPEN) connectWS();
    ws.addEventListener('open', ()=> {
      ws.send(JSON.stringify({ type: 'join', payload: { roomId, name } }));
    }, { once: true });
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'join', payload: { roomId, name } }));
    }
  }

  // Render helpers
  function renderUsers() {
    usersList.innerHTML = '';
    Object.values(users).forEach(u => {
      const li = document.createElement('li');
      li.textContent = u.name + (u.id === myId ? ' (tú)' : '');
      usersList.appendChild(li);
    });
  }
  function appendSystem(text) {
    const d = document.createElement('div');
    d.style.opacity = 0.7; d.style.fontSize = '13px'; d.textContent = text;
    chatBox.appendChild(d); chatBox.scrollTop = chatBox.scrollHeight;
  }
  function appendChat(name, text) {
    const d = document.createElement('div');
    d.innerHTML = `<strong>${escapeHtml(name)}:</strong> ${escapeHtml(text)}`;
    chatBox.appendChild(d); chatBox.scrollTop = chatBox.scrollHeight;
  }

  function escapeHtml(s){ return String(s).replace(/[&<>"]/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' })[c]); }

  // Media handling
  let activeElement = null; // either video element or iframe
  function renderState() {
    // remove previous
    while (playerContainer.firstChild) playerContainer.removeChild(playerContainer.firstChild);
    if (!state.url) {
      playerContainer.appendChild(placeholder);
      return;
    }
    const type = detectType(state.url, state.mediaType);
    if (type === 'mp4') {
      const v = document.createElement('video');
      v.src = state.url;
      v.controls = false;
      v.preload = 'metadata';
      v.style.background = '#000';
      playerContainer.appendChild(v);
      activeElement = v;
      // sync events
      v.addEventListener('play', ()=> ws.send(JSON.stringify({ type:'play', payload:{ time: Math.floor(v.currentTime) } })));
      v.addEventListener('pause', ()=> ws.send(JSON.stringify({ type:'pause', payload:{ time: Math.floor(v.currentTime) } })));
      v.addEventListener('seeked', ()=> ws.send(JSON.stringify({ type:'seek', payload:{ time: Math.floor(v.currentTime) } })));
      // update UI
      v.currentTime = state.time || 0;
      if (state.playing) v.play().catch(()=>{});
    } else {
      // iframe embed (YouTube / Vimeo / generic)
      const iframe = document.createElement('iframe');
      iframe.src = buildEmbedUrl(state.url, type);
      iframe.allow = 'autoplay; fullscreen; picture-in-picture';
      iframe.setAttribute('allowfullscreen', 'true');
      playerContainer.appendChild(iframe);
      activeElement = iframe;
      // Note: controlling third-party iframes requires postMessage APIs (YouTube/Vimeo). For simplicity, play/pause from others will reload iframe with time params when possible.
    }
  }

  // detect type from URL or selection
  function detectType(url, prefer) {
    if (prefer && prefer !== 'auto') return prefer;
    if (!url) return null;
    if (url.match(/youtube\.com|youtu\.be/)) return 'youtube';
    if (url.match(/vimeo\.com/)) return 'vimeo';
    if (url.match(/\.(mp4)(\?.*)?$/i)) return 'mp4';
    return 'iframe';
  }

  function buildEmbedUrl(raw, type) {
    try {
      if (type === 'youtube') {
        const idMatch = raw.match(/(?:v=|youtu\.be\/|\/embed\/)([A-Za-z0-9_-]{6,})/);
        const id = idMatch ? idMatch[1] : raw;
        return `https://www.youtube.com/embed/${id}?enablejsapi=1&rel=0&autoplay=${state.playing?1:0}&start=${Math.floor(state.time||0)}`;
      }
      if (type === 'vimeo') {
        const idMatch = raw.match(/vimeo\.com\/(\d+)/);
        const id = idMatch ? idMatch[1] : raw;
        return `https://player.vimeo.com/video/${id}#t=${Math.floor(state.time||0)}s`;
      }
    } catch(e){}
    return raw;
  }

  // Sync actions
  function syncPlay(time) {
    if (!activeElement) return;
    if (activeElement.tagName === 'VIDEO') {
      activeElement.currentTime = time || 0;
      activeElement.play().catch(()=>{});
    } else {
      // reload iframe with start param if possible (YouTube/Vimeo)
      if (state.mediaType === 'youtube' || detectType(state.url) === 'youtube') {
        activeElement.src = buildEmbedUrl(state.url, 'youtube');
      } else if (state.mediaType === 'vimeo' || detectType(state.url) === 'vimeo') {
        activeElement.src = buildEmbedUrl(state.url, 'vimeo');
      }
    }
  }
  function syncPause(time) {
    if (!activeElement) return;
    if (activeElement.tagName === 'VIDEO') {
      activeElement.currentTime = time || activeElement.currentTime;
      activeElement.pause();
    } else {
      // cannot directly pause third-party iframe without API; reload with autoplay=0
      if (state.mediaType === 'youtube') {
        activeElement.src = buildEmbedUrl(state.url, 'youtube').replace('&autoplay=1','&autoplay=0');
      }
    }
  }
  function syncSeek(time) {
    if (!activeElement) return;
    if (activeElement.tagName === 'VIDEO') {
      activeElement.currentTime = time;
    } else {
      if (state.mediaType === 'youtube') {
        activeElement.src = buildEmbedUrl(state.url, 'youtube');
      } else if (state.mediaType === 'vimeo') {
        activeElement.src = buildEmbedUrl(state.url, 'vimeo');
      }
    }
  }

  // UI events
  joinBtn.addEventListener('click', joinRoom);
  chatSend.addEventListener('click', ()=> {
    const text = chatInput.value.trim(); if (!text) return;
    ws.send(JSON.stringify({ type: 'chat', payload: { text } }));
    chatInput.value = '';
  });
  setMediaBtn.addEventListener('click', ()=> {
    const url = mediaUrl.value.trim(); if (!url) return alert('Introduce una URL válida');
    const mtype = mediaType.value === 'auto' ? 'auto' : mediaType.value;
    ws.send(JSON.stringify({ type: 'set_media', payload: { url, mediaType: mtype } }));
    mediaUrl.value = '';
  });
  playBtn.addEventListener('click', ()=> {
    // if video local, capture time
    let t = 0;
    if (activeElement && activeElement.tagName === 'VIDEO') t = Math.floor(activeElement.currentTime);
    ws.send(JSON.stringify({ type: 'play', payload: { time: t } }));
  });
  pauseBtn.addEventListener('click', ()=> {
    let t = 0;
    if (activeElement && activeElement.tagName === 'VIDEO') t = Math.floor(activeElement.currentTime);
    ws.send(JSON.stringify({ type: 'pause', payload: { time: t } }));
  });

  // seek via input (simple)
  seekInput.addEventListener('input', ()=> {
    // note: this is approximate — for mp4 we could map percent to duration, but we lack duration metadata here
    const v = parseInt(seekInput.value,10);
    // broadcast a seek in seconds (assume input range maps 0-100 to 0-1000s -> naive)
    const seconds = Math.floor(v * 10);
    ws.send(JSON.stringify({ type: 'seek', payload: { time: seconds } }));
  });

  // initial connect
  connectWS();

})();
