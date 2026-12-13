(() => {
  "use strict";

  // Known UART-over-BLE services (HM-10, AT-09, MLT-BT05, JDY-08/18/23/31/33, Nordic, ISSC, Telink, Espressif)
  const KNOWN_BLE_SERVICES = [
    "0000ffe0-0000-1000-8000-00805f9b34fb",
    "0000ffe5-0000-1000-8000-00805f9b34fb",
    "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
    "0000fff0-0000-1000-8000-00805f9b34fb",
    "0000ae00-0000-1000-8000-00805f9b34fb",
    "0000ae30-0000-1000-8000-00805f9b34fb",
    "0000ff00-0000-1000-8000-00805f9b34fb",
    "0000ffb0-0000-1000-8000-00805f9b34fb",
    "0000abf0-0000-1000-8000-00805f9b34fb",
    "49535343-fe7d-4ae5-8fa9-9fafd205e455",
    "0003cdd0-0000-1000-8000-00805f9b0131",
    "00001800-0000-1000-8000-00805f9b34fb",
    "00001801-0000-1000-8000-00805f9b34fb",
  ];

  const KNOWN_WRITE_CHARS = [
    "0000ffe1-0000-1000-8000-00805f9b34fb",
    "0000ffe2-0000-1000-8000-00805f9b34fb",
    "0000ffe9-0000-1000-8000-00805f9b34fb",
    "6e400002-b5a3-f393-e0a9-e50e24dcca9e",
    "0000fff2-0000-1000-8000-00805f9b34fb",
    "0000fff1-0000-1000-8000-00805f9b34fb",
    "0000ae01-0000-1000-8000-00805f9b34fb",
    "0000ae02-0000-1000-8000-00805f9b34fb",
    "0000ae3a-0000-1000-8000-00805f9b34fb",
    "0000ff02-0000-1000-8000-00805f9b34fb",
    "0000ff01-0000-1000-8000-00805f9b34fb",
    "0000abf1-0000-1000-8000-00805f9b34fb",
    "49535343-8841-43f4-a8d4-ecbe34729bb3",
    "0003cdd2-0000-1000-8000-00805f9b0131",
  ];

  const BT_SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";
  const STANDARD_GAP_GATT = new Set([
    "00001800-0000-1000-8000-00805f9b34fb",
    "00001801-0000-1000-8000-00805f9b34fb",
  ]);

  const COMMAND_DESCRIPTIONS = {
    "1": "Fan ON (P2.0 = LOW)",
    "2": "Fan OFF (P2.0 = HIGH)",
    "3": "Light ON (P2.1 = LOW)",
    "4": "Light OFF (P2.1 = HIGH)",
    "5": "LED 1 Blink START (P2.2)",
    "6": "LED 1 Blink STOP / OFF (P2.2 = HIGH)",
    "7": "Buzzer ON (P2.3 = LOW)",
    "8": "Buzzer OFF (P2.3 = HIGH)",
  };

  const state = {
    mode: "none", // "none" | "ble" | "serial" | "demo"
    connectAttemptId: 0,
    manualDisconnect: false,
    bleDevice: null,
    bleWriteChar: null,
    bleNotifyChars: [],
    blePreferWithResponse: false,
    bleReconnectAttempts: 0,
    bleReconnectPromise: null,
    bleDisconnectListener: null,
    serialPort: null,
    serialWriter: null,
    serialReader: null,
    devices: {
      fan: "off",
      light: "off",
      led1: "off",
      buzzer: "off",
    },
    sendQueue: Promise.resolve(),
  };

  // Elements
  const connectionBadge = document.getElementById("connectionBadge");
  const connectionText = document.getElementById("connectionText");
  const deviceMeta = document.getElementById("deviceMeta");
  const browserNotice = document.getElementById("browserNotice");
  const baudSelect = document.getElementById("baudSelect");
  const connectBleBtn = document.getElementById("connectBleBtn");
  const connectSerialBtn = document.getElementById("connectSerialBtn");
  const disconnectBtn = document.getElementById("disconnectBtn");
  const demoToggleBtn = document.getElementById("demoToggleBtn");
  const enableBleNotify = document.getElementById("enableBleNotify");
  const customServiceUuid = document.getElementById("customServiceUuid");
  const customCharUuid = document.getElementById("customCharUuid");
  const allOnBtn = document.getElementById("allOnBtn");
  const allOffBtn = document.getElementById("allOffBtn");
  const rawSendForm = document.getElementById("rawSendForm");
  const rawInput = document.getElementById("rawInput");
  const clearLogBtn = document.getElementById("clearLogBtn");
  const logBox = document.getElementById("logBox");
  const p2Hex = document.getElementById("p2Hex");

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function formatTime() {
    const now = new Date();
    return now.toTimeString().slice(0, 8);
  }

  function appendLog(kind, message) {
    const line = document.createElement("div");
    line.className = `log-line log-${kind}`;

    const timeSpan = document.createElement("span");
    timeSpan.className = "log-time";
    timeSpan.textContent = `[${formatTime()}]`;

    const msgSpan = document.createElement("span");
    msgSpan.textContent = message;

    line.appendChild(timeSpan);
    line.appendChild(msgSpan);
    logBox.appendChild(line);
    logBox.scrollTop = logBox.scrollHeight;
  }

  function showNotice(text, action = null) {
    browserNotice.innerHTML = "";
    if (!text) {
      browserNotice.hidden = true;
      return;
    }
    const span = document.createElement("span");
    span.textContent = text;
    browserNotice.appendChild(span);

    if (action?.label && typeof action.onClick === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-outline btn-sm";
      btn.textContent = action.label;
      btn.addEventListener("click", action.onClick);
      browserNotice.appendChild(btn);
    }
    browserNotice.hidden = false;
  }

  async function isBraveBrowser() {
    try {
      if (navigator.brave && typeof navigator.brave.isBrave === "function") {
        return await navigator.brave.isBrave();
      }
    } catch {}
    return false;
  }

  function isIOSDevice() {
    return (
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    );
  }

  async function checkBrowserCapabilities() {
    const warnings = [];
    const brave = await isBraveBrowser();

    if (!window.isSecureContext) {
      warnings.push("Bluetooth APIs require HTTPS (such as GitHub Pages) or localhost.");
    }

    if (!("bluetooth" in navigator)) {
      connectBleBtn.disabled = true;
      if (isIOSDevice()) {
        warnings.push(
          "iPhone/iPad browsers (Safari, Chrome, Brave on iOS) block Web Bluetooth. Use Chrome on Android (or the Bluefy browser on iOS), or Chrome/Edge on PC."
        );
      } else {
        warnings.push("Web Bluetooth (HM-10/BLE) is not supported in this browser; try Chrome or Edge.");
      }
    } else if (typeof navigator.bluetooth.getAvailability === "function") {
      try {
        const available = await navigator.bluetooth.getAvailability();
        if (!available) {
          if (brave) {
            warnings.push(
              "Brave disables Web Bluetooth by default. Open brave://flags/#brave-web-bluetooth-api → Enabled → Relaunch (or use Chrome/Edge)."
            );
          } else {
            warnings.push("Bluetooth is unavailable or turned off on this device.");
          }
        }
      } catch {}
    }

    if (!("serial" in navigator)) {
      connectSerialBtn.disabled = true;
      if (brave) {
        warnings.push(
          "Brave also disables Web Serial by default (brave://flags/#brave-web-serial-api)."
        );
      } else if (!isIOSDevice()) {
        warnings.push("Web Serial (HC-05/HC-06 SPP/COM) requires desktop Chrome or Edge.");
      }
    }

    if (warnings.length > 0) {
      const msg = warnings.join(" ");
      showNotice(msg);
      appendLog("sys", msg);
    }
  }

  function updateConnectionUI() {
    connectionBadge.className = "badge";
    if (state.mode === "ble") {
      connectionBadge.classList.add("badge-online");
      connectionText.textContent = `BLE: ${state.bleDevice?.name || "Connected"}`;
      deviceMeta.textContent = `Connected via Web Bluetooth (${state.bleDevice?.name || "BLE UART"}).`;
      disconnectBtn.disabled = false;
      demoToggleBtn.textContent = "Demo Mode: Off";
    } else if (state.mode === "serial") {
      connectionBadge.classList.add("badge-online");
      connectionText.textContent = `Serial: ${baudSelect.value} baud`;
      deviceMeta.textContent = `Connected via Bluetooth/USB COM Port at ${baudSelect.value} baud (8N1).`;
      disconnectBtn.disabled = false;
      demoToggleBtn.textContent = "Demo Mode: Off";
    } else if (state.mode === "demo") {
      connectionBadge.classList.add("badge-demo");
      connectionText.textContent = "Demo Mode";
      deviceMeta.textContent = "Simulated mode active — buttons preview 8051 Port 2 states without hardware.";
      disconnectBtn.disabled = true;
      demoToggleBtn.textContent = "Demo Mode: On";
    } else {
      connectionBadge.classList.add("badge-offline");
      connectionText.textContent = "Disconnected";
      deviceMeta.textContent =
        "Supports BLE UART modules (HM-10 / AT-09 / BLE HC-05) and Classic HC-05 / HC-06 via Bluetooth SPP / COM.";
      disconnectBtn.disabled = true;
      demoToggleBtn.textContent = "Demo Mode: Off";
    }
  }

  function updateDeviceCardsAndPins() {
    const labels = {
      fan: { on: "ON", off: "OFF" },
      light: { on: "ON", off: "OFF" },
      led1: { blink: "BLINKING", off: "OFF" },
      buzzer: { on: "ON", off: "OFF" },
    };

    for (const [key, val] of Object.entries(state.devices)) {
      const card = document.getElementById(`card-${key}`);
      const pill = document.getElementById(`pill-${key}`);
      if (card && pill) {
        card.dataset.state = val;
        pill.textContent = labels[key][val] || val.toUpperCase();
      }
    }

    // Update Port 2 active-LOW pin visualizer (P2.4..P2.7 remain 1)
    let p2Value = 0xff;
    const pinMap = [
      { bit: 0, key: "fan", id: "pin-p20" },
      { bit: 1, key: "light", id: "pin-p21" },
      { bit: 2, key: "led1", id: "pin-p22" },
      { bit: 3, key: "buzzer", id: "pin-p23" },
    ];

    for (const pin of pinMap) {
      const box = document.getElementById(pin.id);
      const valEl = box?.querySelector(".pin-val");
      const devState = state.devices[pin.key];

      box?.classList.remove("active", "blinking");
      if (devState === "on") {
        p2Value &= ~(1 << pin.bit);
        box?.classList.add("active");
        if (valEl) valEl.textContent = "0 (LOW / ON)";
      } else if (devState === "blink") {
        p2Value &= ~(1 << pin.bit);
        box?.classList.add("blinking");
        if (valEl) valEl.textContent = "0 ↔ 1 (BLINK)";
      } else {
        if (valEl) valEl.textContent = "1 (HIGH / OFF)";
      }
    }

    p2Hex.textContent = `P2 = 0x${p2Value.toString(16).toUpperCase().padStart(2, "0")}`;
  }

  function applyCommandToLocalState(cmd) {
    switch (cmd) {
      case "1":
        state.devices.fan = "on";
        break;
      case "2":
        state.devices.fan = "off";
        break;
      case "3":
        state.devices.light = "on";
        break;
      case "4":
        state.devices.light = "off";
        break;
      case "5":
        state.devices.led1 = "blink";
        break;
      case "6":
        state.devices.led1 = "off";
        break;
      case "7":
        state.devices.buzzer = "on";
        break;
      case "8":
        state.devices.buzzer = "off";
        break;
      default:
        break;
    }
    updateDeviceCardsAndPins();
  }

  function withTimeout(promise, ms, label) {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`${label} timed out after ${ms}ms`));
      }, ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  async function writeBleWithMethod(char, chunk, useWithResponse) {
    if (useWithResponse) {
      if (typeof char.writeValueWithResponse === "function") {
        await withTimeout(char.writeValueWithResponse(chunk), 4000, "BLE write (with response)");
      } else {
        await withTimeout(char.writeValue(chunk), 4000, "BLE write");
      }
      return;
    }
    await withTimeout(char.writeValueWithoutResponse(chunk), 4000, "BLE write (no response)");
  }

  async function writeBleBytes(char, bytes) {
    const canNoResp = Boolean(char.properties.writeWithoutResponse);
    const canWithResp = Boolean(char.properties.write);
    const useWithRespFirst = (state.blePreferWithResponse && canWithResp) || !canNoResp;

    for (let offset = 0; offset < bytes.length; offset += 20) {
      const chunk = bytes.slice(offset, offset + 20);
      try {
        await writeBleWithMethod(char, chunk, useWithRespFirst);
      } catch (err) {
        if (!useWithRespFirst && canWithResp) {
          state.blePreferWithResponse = true;
          appendLog("sys", "Switching BLE writes to writeWithResponse mode...");
          await writeBleWithMethod(char, chunk, true);
        } else if (useWithRespFirst && canNoResp) {
          state.blePreferWithResponse = false;
          appendLog("sys", "Switching BLE writes to writeWithoutResponse mode...");
          await writeBleWithMethod(char, chunk, false);
        } else {
          throw err;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  async function transmitRaw(text) {
    if (state.mode === "none") {
      appendLog("err", `Blocked TX '${text}': connect Bluetooth or enable Demo Mode first.`);
      showNotice("Not connected yet. Click one of the Bluetooth connect buttons or toggle Demo Mode.");
      return false;
    }

    if (state.mode === "demo") {
      const desc = COMMAND_DESCRIPTIONS[text] ? ` — ${COMMAND_DESCRIPTIONS[text]}` : "";
      appendLog("tx", `DEMO TX '${text}'${desc}`);
      for (const ch of text) {
        applyCommandToLocalState(ch);
      }
      return true;
    }

    const bytes = encoder.encode(text);

    if (state.mode === "ble") {
      if (state.bleDevice && !state.bleDevice.gatt?.connected) {
        appendLog("sys", "BLE link dropped — reconnecting before send...");
        await withTimeout(
          reconnectBle(state.bleDevice, state.connectAttemptId),
          7000,
          "BLE reconnect"
        );
      }
      if (!state.bleWriteChar) {
        appendLog("err", "No writable BLE characteristic available.");
        return false;
      }
      await writeBleBytes(state.bleWriteChar, bytes);
    } else if (state.mode === "serial") {
      if (!state.serialWriter) {
        appendLog("err", "Serial port writer is not open.");
        return false;
      }
      await state.serialWriter.write(bytes);
    }

    const desc = COMMAND_DESCRIPTIONS[text] ? ` — ${COMMAND_DESCRIPTIONS[text]}` : "";
    appendLog("tx", `TX '${text}'${desc}`);
    for (const ch of text) {
      applyCommandToLocalState(ch);
    }
    return true;
  }

  function queueCommand(text, delayAfterMs = 0) {
    const next = state.sendQueue
      .catch(() => {})
      .then(async () => {
        const sent = await transmitRaw(text);
        if (sent && delayAfterMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayAfterMs));
        }
      })
      .catch((err) => {
        appendLog("err", `Send failed: ${err.message || err}`);
      });
    state.sendQueue = next;
    return next;
  }

  function normalizeUuidInput(raw) {
    const cleaned = raw.trim().toLowerCase().replace(/^0x/, "");
    if (!cleaned) return null;
    if (/^[0-9a-f]{4}$/.test(cleaned)) {
      return `0000${cleaned}-0000-1000-8000-00805f9b34fb`;
    }
    return cleaned;
  }

  async function connectGattWithRetry(device) {
    try {
      return await device.gatt.connect();
    } catch (firstErr) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        return await device.gatt.connect();
      } catch {
        throw firstErr;
      }
    }
  }

  function reconnectBle(device, attemptId) {
    if (state.bleReconnectPromise) return state.bleReconnectPromise;
    state.bleReconnectPromise = establishBleGatt(device, attemptId, true).finally(() => {
      state.bleReconnectPromise = null;
    });
    return state.bleReconnectPromise;
  }

  function detachBleDisconnectListener() {
    if (state.bleDevice && state.bleDisconnectListener) {
      state.bleDevice.removeEventListener("gattserverdisconnected", state.bleDisconnectListener);
    }
    state.bleDisconnectListener = null;
  }

  async function establishBleGatt(device, attemptId, isReconnect = false) {
    const server = await connectGattWithRetry(device);
    if (attemptId !== state.connectAttemptId) {
      try {
        device.gatt.disconnect();
      } catch {}
      return false;
    }

    let services = [];
    try {
      services = await server.getPrimaryServices();
    } catch (svcErr) {
      if (svcErr?.name === "NotFoundError") {
        services = [];
      } else {
        throw svcErr;
      }
    }

    if (attemptId !== state.connectAttemptId) return false;

    let writeChar = null;
    const notifyChars = [];
    const preferredCharUuid = normalizeUuidInput(customCharUuid.value);

    for (const service of services) {
      const svcUuid = service.uuid.toLowerCase();
      const chars = await service.getCharacteristics();
      if (attemptId !== state.connectAttemptId) return false;

      if (!isReconnect) {
        const charNames = chars.map((c) => {
          const flags = [];
          if (c.properties.write) flags.push("write-resp");
          if (c.properties.writeWithoutResponse) flags.push("write-no-resp");
          if (c.properties.notify || c.properties.indicate) flags.push("notify");
          if (c.properties.read) flags.push("read");
          return `${c.uuid} [${flags.join("/") || "none"}]`;
        });
        appendLog("sys", `BLE service ${svcUuid}: ${charNames.join(", ") || "no chars"}`);
      }

      if (STANDARD_GAP_GATT.has(svcUuid)) continue;

      for (const ch of chars) {
        const uuid = ch.uuid.toLowerCase();
        if (ch.properties.notify || ch.properties.indicate) {
          notifyChars.push(ch);
        }
        if (ch.properties.write || ch.properties.writeWithoutResponse) {
          if (preferredCharUuid && uuid === preferredCharUuid) {
            writeChar = ch;
          } else if (!writeChar && KNOWN_WRITE_CHARS.includes(uuid)) {
            writeChar = ch;
          } else if (!writeChar) {
            writeChar = ch;
          }
        }
      }
    }

    if (!writeChar) {
      throw new Error(`No writable BLE UART service matched "${device.name || "device"}".`);
    }

    if (enableBleNotify?.checked) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      for (const ch of notifyChars) {
        try {
          await ch.startNotifications();
          ch.addEventListener("characteristicvaluechanged", (event) => {
            const text = decoder.decode(event.target.value);
            if (text) appendLog("rx", `RX: ${text.trimEnd()}`);
          });
        } catch {
          // Ignore non-subscribable characteristics
        }
      }
    }

    if (attemptId !== state.connectAttemptId) return false;

    detachBleDisconnectListener();
    const onDisconnected = () => {
      if (state.manualDisconnect || state.bleDevice !== device) return;
      state.bleWriteChar = null;
      state.bleNotifyChars = [];

      if (state.mode === "ble" && state.bleReconnectAttempts < 2) {
        state.bleReconnectAttempts += 1;
        const retryNum = state.bleReconnectAttempts;
        appendLog("sys", `BLE disconnected (${device.name || "device"}) — auto-reconnecting (${retryNum}/2)...`);
        setTimeout(async () => {
          if (state.manualDisconnect || state.bleDevice !== device || attemptId !== state.connectAttemptId) {
            return;
          }
          try {
            await reconnectBle(device, attemptId);
          } catch (reErr) {
            if (retryNum >= 2) {
              state.mode = "none";
              state.bleDevice = null;
              detachBleDisconnectListener();
              updateConnectionUI();
              appendLog("err", `BLE lost connection (${reErr.message || reErr}).`);
              showNotice(
                `"${device.name || "BLE device"}" connected then dropped repeatedly. On Windows, remove "${device.name || "HC-05"}" from Windows Bluetooth Settings if paired there, check 5V/3.3V power to the module, or try Classic SPP/COM.`,
                "serial" in navigator
                  ? { label: "Try Classic HC-05 (SPP / COM)", onClick: connectSerial }
                  : null
              );
            }
          }
        }, 450);
      } else {
        state.mode = "none";
        state.bleDevice = null;
        detachBleDisconnectListener();
        updateConnectionUI();
        appendLog("sys", `BLE disconnected (${device.name || "device"}).`);
      }
    };

    state.bleDisconnectListener = onDisconnected;
    device.addEventListener("gattserverdisconnected", onDisconnected);

    state.mode = "ble";
    state.bleDevice = device;
    state.bleWriteChar = writeChar;
    state.bleNotifyChars = notifyChars;
    if (!isReconnect) {
      state.blePreferWithResponse = false;
      state.bleReconnectAttempts = 0;
    }
    updateConnectionUI();
    appendLog(
      "sys",
      `${isReconnect ? "Reconnected" : "Connected"} BLE: ${device.name || "Unnamed"} (write char ${writeChar.uuid})`
    );
    if (!isReconnect && /Android/i.test(navigator.userAgent)) {
      appendLog(
        "sys",
        "Android tip: if a 'Pair with HC-05?' notification appears, tap Pair so Android doesn't drop the link after 30s."
      );
    }
    return true;
  }

  async function connectBLE() {
    if (!("bluetooth" in navigator)) {
      appendLog("err", "Web Bluetooth is not supported in this browser.");
      return;
    }

    const attemptId = ++state.connectAttemptId;
    state.manualDisconnect = false;
    let selectedDevice = null;
    let stage = "select";
    const scanStartMs = Date.now();

    try {
      showNotice("");

      const optionalServices = [...KNOWN_BLE_SERVICES];
      const customSvc = normalizeUuidInput(customServiceUuid.value);
      if (customSvc && !optionalServices.includes(customSvc)) {
        optionalServices.unshift(customSvc);
      }

      appendLog("sys", "Scanning for BLE UART devices (HM-10 / AT-09 / BLE HC-05)...");
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices,
      });

      if (attemptId !== state.connectAttemptId) {
        return;
      }

      selectedDevice = device;
      await disconnectAll(true);
      state.manualDisconnect = false;

      stage = "gatt";
      appendLog("sys", `Connecting GATT to ${device.name || "selected device"}...`);
      await establishBleGatt(device, attemptId, false);
    } catch (err) {
      if (attemptId !== state.connectAttemptId) return;

      if (err?.name === "NotFoundError" && stage === "select") {
        const rawMsg = String(err?.message || "");
        const elapsedMs = Date.now() - scanStartMs;
        const brave = await isBraveBrowser();
        const blockedByBrowser =
          /disabled|not allowed|unavailable|permission/i.test(rawMsg) ||
          elapsedMs < 200;

        if (blockedByBrowser) {
          const hint = brave
            ? `Brave blocked Web Bluetooth in ${elapsedMs}ms (${rawMsg || "disabled by default"}). Go to brave://flags → search "Web Bluetooth" → Enabled → Relaunch, or open this page in Chrome / Edge.`
            : `Browser blocked Web Bluetooth in ${elapsedMs}ms (${rawMsg || "No picker shown"}). Check Bluetooth & site permissions or open this page in Chrome / Edge.`;
          appendLog("err", hint);
          showNotice(hint);
        } else {
          appendLog("sys", `BLE selection canceled (${rawMsg || "chooser closed"}).`);
        }
        return;
      }

      const devName = selectedDevice?.name || "this device";
      const looksLikeClassicHc = /hc-?0[56]|spp/i.test(devName);
      let userMsg = `Could not connect to "${devName}" over BLE (${err.message || err}).`;

      if (stage === "gatt" || looksLikeClassicHc) {
        userMsg =
          `Could not connect to "${devName}" as BLE (${err.message || err}). ` +
          `Standard HC-05/HC-06 uses Classic Bluetooth SPP (not BLE): pair it in Windows Bluetooth Settings first (PIN 1234/0000), then click "Connect Classic HC-05 / HC-06 (SPP / COM)". ` +
          `If it is a BLE clone, make sure it is NOT paired in Windows Bluetooth Settings and check its power supply.`;
      }

      appendLog("err", `BLE error (${stage}): ${err.message || err}`);
      showNotice(
        userMsg,
        "serial" in navigator
          ? { label: "Try Classic HC-05 (SPP / COM)", onClick: connectSerial }
          : null
      );
    }
  }

  async function startSerialReadLoop(port) {
    let rxBuffer = "";
    let flushTimer = null;

    const flushBuffer = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (rxBuffer.trim()) {
        appendLog("rx", `RX: ${rxBuffer.trimEnd()}`);
      }
      rxBuffer = "";
    };

    try {
      while (port.readable && state.mode === "serial") {
        const reader = port.readable.getReader();
        state.serialReader = reader;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              rxBuffer += decoder.decode(value, { stream: true });
              const lines = rxBuffer.split(/\r?\n/);
              rxBuffer = lines.pop() ?? "";
              for (const line of lines) {
                if (line.trim()) appendLog("rx", `RX: ${line}`);
              }
              if (flushTimer) clearTimeout(flushTimer);
              if (rxBuffer) {
                flushTimer = setTimeout(flushBuffer, 120);
              }
            }
          }
        } finally {
          flushBuffer();
          reader.releaseLock();
          state.serialReader = null;
        }
      }
    } catch (err) {
      if (state.mode === "serial") {
        appendLog("err", `Serial read ended: ${err.message || err}`);
      }
    }
  }

  async function connectSerial() {
    if (!("serial" in navigator)) {
      appendLog("err", "Web Serial is not supported in this browser (use desktop Chrome or Edge).");
      return;
    }

    const attemptId = ++state.connectAttemptId;

    try {
      showNotice("");

      const baudRate = Number(baudSelect.value) || 9600;
      appendLog(
        "sys",
        "Opening serial/Bluetooth SPP picker (for Classic HC-05, pair it in Windows Bluetooth Settings first)..."
      );
      let port;
      try {
        port = await navigator.serial.requestPort({
          allowedBluetoothServiceClassIds: [BT_SPP_UUID],
        });
      } catch (optErr) {
        if (optErr?.name === "TypeError") {
          port = await navigator.serial.requestPort();
        } else {
          throw optErr;
        }
      }

      if (attemptId !== state.connectAttemptId) return;
      await disconnectAll(true);

      await port.open({ baudRate });
      const info = typeof port.getInfo === "function" ? port.getInfo() : {};
      const isBtSpp = Boolean(info?.bluetoothServiceClassId);

      state.mode = "serial";
      state.serialPort = port;
      state.serialWriter = port.writable.getWriter();
      updateConnectionUI();
      appendLog(
        "sys",
        `Connected ${isBtSpp ? "Bluetooth SPP" : "Serial/COM port"} at ${baudRate} baud.`
      );

      port.addEventListener("disconnect", () => {
        if (state.mode === "serial") {
          appendLog("sys", "Serial port disconnected.");
          disconnectAll(true);
        }
      });

      startSerialReadLoop(port);
    } catch (err) {
      if (attemptId !== state.connectAttemptId) return;
      if (err?.name !== "NotFoundError") {
        appendLog("err", `Serial error: ${err.message || err}`);
        showNotice(
          `${err.message || err} — Make sure HC-05 is powered on, paired in Windows Bluetooth Settings (PIN 1234/0000), and if choosing a COM port pick the Outgoing port.`
        );
      } else {
        appendLog("sys", "Serial port selection canceled.");
      }
    }
  }

  async function disconnectAll(silent = false) {
    const prevMode = state.mode;
    state.manualDisconnect = true;
    state.mode = "none";

    if (state.serialReader) {
      try {
        await state.serialReader.cancel();
      } catch {}
      state.serialReader = null;
    }

    if (state.serialWriter) {
      try {
        state.serialWriter.releaseLock();
      } catch {}
      state.serialWriter = null;
    }

    if (state.serialPort) {
      try {
        await state.serialPort.close();
      } catch {}
      state.serialPort = null;
    }

    const oldBle = state.bleDevice;
    detachBleDisconnectListener();
    state.bleDevice = null;
    state.bleWriteChar = null;
    state.bleNotifyChars = [];
    state.bleReconnectAttempts = 0;

    if (oldBle?.gatt?.connected) {
      try {
        oldBle.gatt.disconnect();
      } catch {}
    }

    updateConnectionUI();
    if (!silent && prevMode !== "none" && prevMode !== "demo") {
      appendLog("sys", "Disconnected.");
    }
  }

  // Event listeners
  connectBleBtn.addEventListener("click", connectBLE);
  connectSerialBtn.addEventListener("click", connectSerial);
  disconnectBtn.addEventListener("click", () => disconnectAll(false));

  demoToggleBtn.addEventListener("click", async () => {
    if (state.mode === "demo") {
      state.mode = "none";
      updateConnectionUI();
      appendLog("sys", "Demo Mode disabled.");
    } else {
      await disconnectAll(true);
      showNotice("");
      state.mode = "demo";
      updateConnectionUI();
      appendLog("sys", "Demo Mode enabled — controls simulate 8051 Port 2 states.");
    }
  });

  document.querySelectorAll("[data-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cmd = btn.dataset.cmd;
      if (cmd) queueCommand(cmd);
    });
  });

  // Space burst commands by 250ms so 8051 main loop (which runs a 200ms blink delay) catches every byte
  allOnBtn.addEventListener("click", () => {
    if (state.mode === "none") {
      queueCommand("1");
      return;
    }
    for (const cmd of ["1", "3", "5", "7"]) {
      queueCommand(cmd, 250);
    }
  });

  allOffBtn.addEventListener("click", () => {
    if (state.mode === "none") {
      queueCommand("6");
      return;
    }
    for (const cmd of ["6", "2", "4", "8"]) {
      queueCommand(cmd, 250);
    }
  });

  rawSendForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = rawInput.value.trim();
    if (!text) return;
    queueCommand(text);
    rawInput.value = "";
  });

  clearLogBtn.addEventListener("click", () => {
    logBox.innerHTML = "";
  });

  // Initialize
  checkBrowserCapabilities();
  updateConnectionUI();
  updateDeviceCardsAndPins();
  appendLog("sys", "Ready (v2.3). Connect your Bluetooth module or enable Demo Mode.");
})();
