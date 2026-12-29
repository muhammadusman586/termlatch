import {
  FIXED_TEXT_AGENT,
  FIXED_TEXT_BROWSER,
  FRAME_COUNT,
  FRAME_SIZE,
  frameBytes,
  frameMatches,
} from "/frames.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

window.runCheck = async function runCheck(timeoutMs, holdMs) {
  const result = {
    gathered: false,
    gatherMs: null,
    offerCandidates: [],
    answerCandidates: [],
    opened: false,
    openMs: null,
    textReceived: false,
    framesReceived: 0,
    framesInOrder: true,
    framesIntact: true,
    framesSent: 0,
    error: null,
  };
  const started = performance.now();
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel("check", { ordered: true });
  channel.binaryType = "arraybuffer";
  let nextIndex = 0;
  const finished = new Promise((resolve) => {
    const check = () => {
      if (result.textReceived && result.framesReceived === FRAME_COUNT) resolve();
    };
    channel.onmessage = (event) => {
      if (typeof event.data === "string") {
        if (event.data === FIXED_TEXT_AGENT) result.textReceived = true;
        else result.error = "unexpected text";
      } else {
        const data = new Uint8Array(event.data);
        const index = data.length >= 4 ? new DataView(data.buffer).getUint32(0) : -1;
        if (data.length !== FRAME_SIZE) result.framesIntact = false;
        if (index !== nextIndex) result.framesInOrder = false;
        if (!frameMatches(1, index, data)) result.framesIntact = false;
        nextIndex = index + 1;
        result.framesReceived++;
      }
      check();
    };
  });
  const opened = new Promise((resolve) => {
    channel.onopen = () => {
      result.opened = true;
      result.openMs = Math.round(performance.now() - started);
      resolve();
    };
  });
  const gathered = new Promise((resolve) => {
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") resolve();
    };
  });
  const deadline = (label) =>
    sleep(timeoutMs).then(() => {
      throw new Error("timeout waiting for " + label);
    });
  try {
    await pc.setLocalDescription(await pc.createOffer());
    await Promise.race([gathered, deadline("gathering")]);
    result.gathered = true;
    result.gatherMs = Math.round(performance.now() - started);
    const offerSdp = pc.localDescription.sdp;
    result.offerCandidates = offerSdp
      .split("\r\n")
      .filter((line) => line.startsWith("a=candidate:"));
    const response = await fetch("/offer", { method: "POST", body: offerSdp });
    if (!response.ok) throw new Error("offer rejected: " + response.status);
    const answerSdp = await response.text();
    result.answerCandidates = answerSdp
      .split("\r\n")
      .filter((line) => line.startsWith("a=candidate:"));
    await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    await Promise.race([opened, deadline("data channel open")]);
    channel.send(FIXED_TEXT_BROWSER);
    for (let index = 0; index < FRAME_COUNT; index++) {
      while (channel.bufferedAmount > FRAME_SIZE * 8) await sleep(2);
      channel.send(frameBytes(0, index));
      result.framesSent++;
    }
    await Promise.race([finished, deadline("agent frames")]);
    await window.captureSockets?.();
    if (holdMs) await sleep(holdMs);
  } catch (error) {
    result.error = String(error && error.message ? error.message : error);
  }
  channel.close();
  pc.close();
  return result;
};
