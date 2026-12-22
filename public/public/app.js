const $ = id => document.getElementById(id);

const roleEl = $("role");
const roomEl = $("room");
const statusEl = $("status");
const remoteVideo = $("remoteVideo");

let ws = null;
let pc = null;
let localStream = null;
let connected = false;
let peerPresent = false;

const setStatus = text => statusEl.textContent = text;

function showRole() {
  $("senderPanel").classList.toggle("hidden", roleEl.value !== "sender");
  $("viewerPanel").classList.toggle("hidden", roleEl.value !== "viewer");
}

roleEl.addEventListener("change", showRole);
showRole();

$("random").onclick = () => {
  roomEl.value = "LIVE" + Math.random().toString(36).slice(2, 7).toUpperCase();
};

function send(data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function iceConfig() {
  const servers = [
    { urls: "stun:stun.l.google.com:19302" }
  ];

  const url = $("turnUrl").value.trim();

  if (url) {
    servers.push({
      urls: url,
      username: $("turnUser").value.trim(),
      credential: $("turnPass").value
    });
  }

  return { iceServers: servers };
}

function addLocalTracks() {
  if (!pc || !localStream) return;

  const existing = new Set(
    pc.getSenders().map(s => s.track).filter(Boolean)
  );

  localStream.getTracks().forEach(track => {
    if (!existing.has(track)) {
      pc.addTrack(track, localStream);
    }
  });
}

function makePeer() {
  if (pc) pc.close();

  pc = new RTCPeerConnection(iceConfig());

  pc.onicecandidate = event => {
    if (event.candidate) {
      send({
        type: "candidate",
        candidate: event.candidate
      });
    }
  };

  pc.onconnectionstatechange = () => {
    setStatus("Conexão: " + pc.connectionState);
  };

  pc.ontrack = event => {
    remoteVideo.srcObject = event.streams[0];
    $("fullscreen").disabled = false;
    remoteVideo.play().catch(() => {});
  };

  pc.onnegotiationneeded = async () => {
    try {
      await pc.setLocalDescription();
      send({
        type: "offer",
        sdp: pc.localDescription
      });
    } catch (error) {
      setStatus("Erro: " + error.message);
    }
  };

  return pc;
}

$("connect").onclick = () => {
  const room = roomEl.value.trim().replace(/[^A-Za-z0-9]/g, "").slice(0, 12);

  if (room.length < 4) {
    return setStatus("Digite um código com pelo menos 4 caracteres.");
  }

  roomEl.value = room;

  const scheme = location.protocol === "https:" ? "wss:" : "ws:";

  ws = new WebSocket(
    `${scheme}//${location.host}/signal`
  );

  ws.onopen = () => {
    send({
      type: "join",
      room,
      role: roleEl.value
    });
  };

  ws.onmessage = async event => {
    const msg = JSON.parse(event.data);

    if (msg.type === "error") {
      return setStatus(msg.message);
    }

    if (msg.type === "joined") {
      connected = true;
      peerPresent = msg.count > 1;

      $("connect").disabled = true;
      $("disconnect").disabled = false;
      $("start").disabled = roleEl.value !== "sender";

      setStatus("Conectado à sala " + room);
      makePeer();
    }

    if (msg.type === "peer-joined") {
      peerPresent = true;
      setStatus("Outro computador conectado.");

      if (roleEl.value === "sender" && localStream) {
        addLocalTracks();
      }
    }

    if (msg.type === "offer") {
      if (!pc) makePeer();

      await pc.setRemoteDescription(msg.sdp);

      const answer = await pc.createAnswer();

      await pc.setLocalDescription(answer);

      send({
        type: "answer",
        sdp: pc.localDescription
      });
    }

    if (msg.type === "answer" && pc) {
      await pc.setRemoteDescription(msg.sdp);
    }

    if (msg.type === "candidate" && pc) {
      try {
        await pc.addIceCandidate(msg.candidate);
      } catch (error) {
        console.warn(error);
      }
    }

    if (msg.type === "peer-left") {
      peerPresent = false;
      setStatus("O outro computador saiu.");
    }
  };

  ws.onerror = () => {
    setStatus("Erro ao conectar ao servidor.");
  };
};

$("start").onclick = async () => {
  try {
    if (!pc) makePeer();

    localStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 }
      },
      audio: true
    });

    localStream.getTracks().forEach(track => {
      if (track.kind === "video") {
        track.onended = stopShare;
      }
    });

    if (peerPresent) addLocalTracks();

    $("start").disabled = true;
    $("stop").disabled = false;

    setStatus("Transmissão iniciada.");
  } catch (error) {
    setStatus("Erro ao capturar tela: " + error.message);
  }
};

function stopShare() {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
  }

  localStream = null;

  if (pc) {
    pc.getSenders().forEach(sender => {
      if (sender.track) pc.removeTrack(sender);
    });
  }

  $("start").disabled = !connected;
  $("stop").disabled = true;

  send({ type: "hangup" });

  setStatus("Transmissão parada.");
}

$("stop").onclick = stopShare;

$("disconnect").onclick = () => {
  stopShare();

  if (ws) ws.close();
  if (pc) pc.close();

  pc = null;
  connected = false;
  peerPresent = false;

  $("connect").disabled = false;
  $("disconnect").disabled = true;
  $("start").disabled = true;
  $("stop").disabled = true;

  remoteVideo.srcObject = null;
  $("fullscreen").disabled = true;

  setStatus("Desconectado.");
};

$("fullscreen").onclick = () => {
  if (remoteVideo.requestFullscreen) {
    remoteVideo.requestFullscreen();
  }
};
