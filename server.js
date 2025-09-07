// server.js
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

/*
 Simple room management:
 rooms = {
   roomId: {
     users: { wsId: {name, ws} },
     state: { url, type, playing, time, updatedAt }
   }
 }
*/
const MAX_USERS_PER_ROOM = 8;
const rooms = {};

function broadcast(roomId, msg, exceptWs = null) {
  const room = rooms[roomId];
  if (!room) return;
  Object.values(room.users).forEach(u => {
    if (u.ws && u.ws.readyState === WebSocket.OPEN && u.ws !== exceptWs) {
      u.ws.send(JSON.stringify(msg));
    }
  });
}

wss.on('connection', (ws) => {
  ws.id = uuidv4();
  ws.roomId = null;
  ws.name = null;

  ws.on('message', (raw) => {
    let data;
    try { data = JSON.parse(raw); } catch(e) { return; }
    const { type, payload } = data;

    if (type === 'join') {
      const { roomId, name } = payload;
      if (!rooms[roomId]) {
        rooms[roomId] = { users: {}, state: { url: null, mediaType: null, playing: false, time: 0, updatedAt: Date.now() } };
      }
      const room = rooms[roomId];

      if (Object.keys(room.users).length >= MAX_USERS_PER_ROOM) {
        ws.send(JSON.stringify({ type: 'room_full' }));
        return;
      }

      ws.roomId = roomId;
      ws.name = name || 'Invitado';
      room.users[ws.id] = { ws, name: ws.name, id: ws.id };

      // send current room state and user list to the joining client
      ws.send(JSON.stringify({ type: 'joined', payload: { id: ws.id, roomId, state: room.state, users: Object.values(room.users).map(u=>({id:u.id,name:u.name})) } }));

      // notify others
      broadcast(roomId, { type: 'user_joined', payload: { id: ws.id, name: ws.name } }, ws);

      return;
    }

    if (type === 'set_media') {
      // payload: { url, mediaType } mediaType: 'youtube'|'vimeo'|'mp4'|'iframe'
      const room = rooms[ws.roomId];
      if (!room) return;
      room.state.url = payload.url;
      room.state.mediaType = payload.mediaType || 'iframe';
      room.state.playing = false;
      room.state.time = 0;
      room.state.updatedAt = Date.now();
      broadcast(ws.roomId, { type: 'media_changed', payload: room.state });
      return;
    }

    if (type === 'play') {
      const room = rooms[ws.roomId]; if(!room) return;
      room.state.playing = true;
      room.state.updatedAt = Date.now();
      broadcast(ws.roomId, { type: 'play', payload: { by: ws.id, time: payload?.time || room.state.time } }, ws);
      return;
    }
    if (type === 'pause') {
      const room = rooms[ws.roomId]; if(!room) return;
      room.state.playing = false;
      room.state.time = payload?.time || room.state.time;
      room.state.updatedAt = Date.now();
      broadcast(ws.roomId, { type: 'pause', payload: { by: ws.id, time: room.state.time } }, ws);
      return;
    }
    if (type === 'seek') {
      const room = rooms[ws.roomId]; if(!room) return;
      room.state.time = payload.time;
      room.state.updatedAt = Date.now();
      broadcast(ws.roomId, { type: 'seek', payload: { by: ws.id, time: payload.time } }, ws);
      return;
    }
    if (type === 'chat') {
      // payload: { text }
      if (!ws.roomId) return;
      broadcast(ws.roomId, { type: 'chat', payload: { id: ws.id, name: ws.name, text: payload.text, time: Date.now() } }, null);
      return;
    }
  });

  ws.on('close', () => {
    if (ws.roomId && rooms[ws.roomId]) {
      const room = rooms[ws.roomId];
      delete room.users[ws.id];
      broadcast(ws.roomId, { type: 'user_left', payload: { id: ws.id } });
      // remove empty room
      if (Object.keys(room.users).length === 0) {
        delete rooms[ws.roomId];
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=>console.log(`Server running on http://localhost:${PORT}`));
