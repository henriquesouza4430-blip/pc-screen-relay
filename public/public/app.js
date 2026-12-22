
const $ = (id) => document.getElementById(id);

const params = new URLSearchParams(window.location.search);
const roomFromUrl = params.get("room");
const roleFromUrl = params.get("role");

const isSender = roleFromUrl === "sender" && !!roomFromUrl;

const receiverPanel = $("receiverPanel");
const senderPanel = $("senderPanel");
const remoteVideo = $("remoteVideo");

let room = null;
let role = null;
let socket = null;
let peer = null;
let localStream = null;
let remoteDescriptionReady = false;
let pendingCandidates = [];
let connected = false;

const rtcConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" }
  ]
};

function setStatus(message) {
  const status = $("status");
  if (status) status.textContent = message;
}

function setSenderStatus(message) {
  const status = $("senderStatus");
  if (status) status.textContent = message;
}

function makeRoomCode() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function connectSocket() {
  return new Promise((resolve, reject) => {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${location.host}/signal`);

    socket.onopen = () => {
      socket.send(JSON.stringify({
        type: "join",
        room,
        role
      }));
      resolve();
    };

    socket.onerror = () => {
      reject(new Error("Não foi possível conectar ao servidor."));
    };

    socket.onmessage = async (event) => {
      let msg;

      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      await handleSignal(msg);
    };

    socket.onclose = () => {
      connected = false;

      if (isSender) {
        setSenderStatus("Conexão com o servidor encerrada.");
      } else {
        setStatus("Conexão com o servidor encerrada.");
      }
    };
  });
}

function sendSignal(data) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(data));
  }
}

function createPeer() {
  if (peer) return peer;

  peer = new RTCPeerConnection(rtcConfig);

  peer.onicecandidate = (event) => {
    if (event.candidate) {
      sendSignal({
        type: "candidate",
        candidate: event.candidate
      });
    }
  };

  peer.ontrack = (event) => {
    remoteVideo.srcObject = event.streams[0];
    $("fullscreen").disabled = false;
    setStatus("Transmissão recebida com sucesso!");
  };

  peer.onconnectionstatechange = () => {
    const state = peer.connectionState;

    if (state === "connected") {
      setStatus("Computador conectado e transmitindo.");
      setSenderStatus("Transmissão conectada!");
    } else if (state === "connecting") {
      setStatus("Estabelecendo conexão...");
      setSenderStatus("Conectando ao receptor...");
    } else if (state === "disconnected") {
      setStatus("Conexão interrompida. Tentando recuperar...");
    } else if (state === "failed") {
      setStatus("Falha na conexão. Pode ser necessário configurar TURN.");
      setSenderStatus("Falha na conexão. Verifique a rede ou TURN.");
    }
  };

  return peer;
}

async function addPendingCandidates() {
  if (!peer || !peer.remoteDescription) return;

  const candidates = pendingCandidates;
  pendingCandidates = [];

  for (const candidate of candidates) {
    try {
      await peer.addIceCandidate(candidate);
    } catch (error) {
      console.error("Erro ao adicionar candidato ICE:", error);
    }
  }
}

async function handleSignal(msg) {
  if (msg.type === "error") {
    const message = msg.message || "Erro na conexão.";

    if (isSender) setSenderStatus(message);
    else setStatus(message);

    return;
  }

  if (msg.type === "joined") {
    connected = true;

    if (isSender) {
      setSenderStatus("Aguardando o receptor...");
    } else {
      setStatus("Link criado. Aguardando o outro computador...");
    }

    return;
  }

  if (msg.type === "peer-joined") {
    if (msg.role === "sender" && !isSender) {
      setStatus("Computador transmissor conectado. Aguardando compartilhamento...");
    }

    if (msg.role === "viewer" && isSender) {
      setSenderStatus("Receptor conectado. Já pode compartilhar a tela.");
    }

    return;
  }

  if (msg.type === "offer" && !isSender) {
    try {
      const connection = createPeer();

      await connection.setRemoteDescription(
        new RTCSessionDescription(msg.offer)
      );

      remoteDescriptionReady = true;
      await addPendingCandidates();

      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);

      sendSignal({
        type: "answer",
        answer: connection.localDescription
      });

      setStatus("Recebendo transmissão...");
    } catch (error) {
      console.error(error);
      setStatus("Erro ao receber a transmissão.");
    }

    return;
  }

  if (msg.type === "answer" && isSender) {
    try {
      await peer.setRemoteDescription(
        new RTCSessionDescription(msg.answer)
      );

      remoteDescriptionReady = true;
      await addPendingCandidates();

      setSenderStatus("Resposta recebida. Conectando...");
    } catch (error) {
      console.error(error);
      setSenderStatus("Erro ao estabelecer conexão.");
    }

    return;
  }

  if (msg.type === "candidate") {
    if (!peer || !peer.remoteDescription) {
      pendingCandidates.push(msg.candidate);
      return;
    }

    try {
      await peer.addIceCandidate(
        new RTCIceCandidate(msg.candidate)
      );
    } catch (error) {
      console.error("Erro ICE:", error);
    }

    return;
  }

  if (msg.type === "hangup") {
    setStatus("O transmissor encerrou o compartilhamento.");
  }

  if (msg.type === "peer-left") {
    if (isSender) {
      setSenderStatus("O receptor saiu da sessão.");
    } else {
      setStatus("O computador transmissor desconectou.");
    }
  }
}

async function startSharing() {
  try {
    setSenderStatus("Solicitando permissão para compartilhar...");

    localStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 }
      },
      audio: true
    });

    const connection = createPeer();

    localStream.getTracks().forEach((track) => {
      connection.addTrack(track, localStream);
    });

    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);

    sendSignal({
      type: "offer",
      offer: connection.localDescription
    });

    $("start").disabled = true;
    $("stop").disabled = false;

    setSenderStatus("Tela compartilhada. Aguardando conexão...");

    localStream.getVideoTracks()[0].addEventListener("ended", stopSharing);

  } catch (error) {
    console.error(error);
    setSenderStatus("Compartilhamento cancelado ou não permitido.");
  }
}

function stopSharing() {
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
    localStream = null;
  }

  if (peer) {
    peer.close();
    peer = null;
  }

  remoteDescriptionReady = false;
  pendingCandidates = [];

  sendSignal({ type: "hangup" });

  $("start").disabled = false;
  $("stop").disabled = true;

  setSenderStatus("Transmissão encerrada. Pode compartilhar novamente.");
}

async function createReceiverLink() {
  try {
    $("createLink").disabled = true;
    setStatus("Criando sessão...");

    room = makeRoomCode();
    role = "viewer";

    await connectSocket();

    const link = `${location.origin}/?room=${room}&role=sender`;

    $("shareLink").value = link;
    $("linkArea").classList.remove("hidden");

    setStatus("Link criado! Aguardando o computador transmissor...");

  } catch (error) {
    console.error(error);
    setStatus(error.message);
    $("createLink").disabled = false;
  }
}

async function copyLink() {
  const link = $("shareLink").value;

  try {
    await navigator.clipboard.writeText(link);
    $("copyLink").textContent = "COPIADO!";
  } catch {
    $("shareLink").select();
    document.execCommand("copy");
    $("copyLink").textContent = "COPIADO!";
  }
}

async function startSender() {
  try {
    room = roomFromUrl;
    role = "sender";

    await connectSocket();

    setSenderStatus("Conectado ao servidor. Aguardando receptor...");
  } catch (error) {
    console.error(error);
    setSenderStatus(error.message);
  }
}

function setupPage() {
  if (isSender) {
    receiverPanel.classList.add("hidden");
    senderPanel.classList.remove("hidden");

    $("start").addEventListener("click", startSharing);
    $("stop").addEventListener("click", stopSharing);

    startSender();
  } else {
    senderPanel.classList.add("hidden");
    receiverPanel.classList.remove("hidden");

    $("createLink").addEventListener("click", createReceiverLink);
    $("copyLink").addEventListener("click", copyLink);
  }

  $("fullscreen").addEventListener("click", () => {
    if (remoteVideo.requestFullscreen) {
      remoteVideo.requestFullscreen();
    }
  });
}

setupPage();
