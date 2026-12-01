
/* =========================================
   ROBOT SMART TAWAF
   MAIN JAVASCRIPT
   ESP32 + L298N + 5 IR + ESP32-CAM
   DFPLAYER MINI
========================================= */

const $ = id => document.getElementById(id);

const state = {
    socket: null,
    connected: false,
    robotRunning: false,
    mode: "auto",
    speed: 150,
    currentCheckpoint: 1,
    currentTrack: 0,
    audioPlaying: false,
    cameraConnected: false,
    logs: [],
    assignments: {
        1: 1,
        2: 2,
        3: 3,
        4: 4,
        5: 1
    }
};

const tracks = [
    { id: 1, name: "Audio Checkpoint 01", file: "audio/audio1.mp3" },
    { id: 2, name: "Audio Checkpoint 02", file: "audio/audio2.mp3" },
    { id: 3, name: "Audio Checkpoint 03", file: "audio/audio3.mp3" },
    { id: 4, name: "Audio Checkpoint 04", file: "audio/audio4.mp3" }
];

const player = new Audio();
player.preload = "metadata";

/* =========================================
   TOAST
========================================= */

function toast(message) {
    const element = $("toast");
    element.textContent = message;
    element.classList.add("show");

    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => {
        element.classList.remove("show");
    }, 2800);
}

/* =========================================
   ACTIVITY LOGS
========================================= */

function addLog(message, icon = "bi-activity") {
    const entry = {
        message,
        icon,
        time: new Date().toLocaleTimeString()
    };

    state.logs.unshift(entry);
    state.logs = state.logs.slice(0, 100);

    renderLogs();
}

function renderLogs() {
    const html = state.logs.length
        ? state.logs.map(log => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="bi ${log.icon}"></i>
                </div>
                <div>
                    <strong>${escapeHTML(log.message)}</strong>
                    <small>${escapeHTML(log.time)}</small>
                </div>
            </div>
        `).join("")
        : "<p class='empty-message'>No activities recorded yet.</p>";

    $("dashboardLogs").innerHTML = html;
    $("fullLogs").innerHTML = html;
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

/* =========================================
   NAVIGATION
========================================= */

const pageNames = {
    dashboard: "Dashboard",
    control: "Robot Controller",
    camera: "Camera Monitoring",
    audio: "Audio Manager",
    checkpoint: "Checkpoint System",
    logs: "Activity Logs"
};

function openPage(page) {
    if (!$(page)) return;

    document.querySelectorAll(".page").forEach(section => {
        section.classList.remove("active");
    });

    document.querySelectorAll(".nav-link").forEach(link => {
        link.classList.toggle("active", link.dataset.page === page);
    });

    $(page).classList.add("active");
    $("pageTitle").textContent = pageNames[page] || "Dashboard";

    $("sidebar").classList.remove("open");
}

document.querySelectorAll(".nav-link").forEach(link => {
    link.addEventListener("click", () => openPage(link.dataset.page));
});

document.querySelectorAll("[data-goto]").forEach(button => {
    button.addEventListener("click", () => openPage(button.dataset.goto));
});

$("menuToggle").addEventListener("click", () => {
    $("sidebar").classList.toggle("open");
});

/* =========================================
   DARK / LIGHT MODE
========================================= */

$("themeToggle").addEventListener("click", () => {
    document.body.classList.toggle("dark");

    const dark = document.body.classList.contains("dark");

    $("themeToggle").innerHTML = dark
        ? '<i class="bi bi-sun"></i>'
        : '<i class="bi bi-moon-stars"></i>';

    localStorage.setItem("robotTheme", dark ? "dark" : "light");
});

if (localStorage.getItem("robotTheme") === "dark") {
    document.body.classList.add("dark");
    $("themeToggle").innerHTML = '<i class="bi bi-sun"></i>';
}

/* =========================================
   DATE & TIME
========================================= */

function updateDate() {
    $("currentDate").textContent = new Date().toLocaleDateString(
        "en-MY",
        { day: "numeric", month: "short", year: "numeric" }
    );
}

updateDate();

/* =========================================
   ESP32 WEBSOCKET CONNECTION
========================================= */

function updateConnectionUI(connected) {
    state.connected = connected;

    $("sidebarDot").classList.toggle("offline", !connected);

    $("sidebarConnection").textContent =
        connected ? "Connected" : "Disconnected";

    $("connectionStatus").textContent =
        connected ? "ONLINE" : "OFFLINE";

    $("connectBtn").innerHTML = connected
        ? '<i class="bi bi-wifi"></i> Disconnect Robot'
        : '<i class="bi bi-wifi"></i> Connect Robot';

    $("connectBtn").disabled = false;

    if (connected) {
        addLog("ESP32 connected successfully", "bi-wifi");
    } else {
        addLog("ESP32 disconnected", "bi-wifi-off");
    }
}

function connectRobot() {
    if (state.connected) {
        state.socket.close();
        return;
    }

    const address = prompt(
        "Enter ESP32 WebSocket address:",
        "ws://192.168.4.1/ws"
    );

    if (!address) return;

    try {
        const socket = new WebSocket(address);

        state.socket = socket;
        $("connectBtn").disabled = true;

        socket.onopen = () => {
            updateConnectionUI(true);
            toast("Robot connected!");
            sendCommand("GET_STATUS");
        };

        socket.onmessage = event => {
            try {
                const data = JSON.parse(event.data);
                handleESP32Data(data);
            } catch (error) {
                console.error("Invalid ESP32 message:", error);
            }
        };

        socket.onerror = () => {
            toast("Connection error. Check ESP32 address.");
        };

        socket.onclose = () => {
            updateConnectionUI(false);
            toast("Robot disconnected.");
        };

    } catch (error) {
        $("connectBtn").disabled = false;
        toast("Invalid WebSocket address.");
    }
}

$("connectBtn").addEventListener("click", connectRobot);

function sendCommand(command, extra = {}) {
    if (!state.connected || !state.socket ||
        state.socket.readyState !== WebSocket.OPEN) {
        toast("Robot is not connected. Command not sent.");
        return false;
    }

    state.socket.send(JSON.stringify({
        type: "command",
        command,
        ...extra
    }));

    return true;
}

/* =========================================
   RECEIVE ESP32 DATA
   Expected JSON examples:
   {"type":"status","running":true,"mode":"auto"}
   {"type":"checkpoint","id":2}
   {"type":"sensors","values":[1,0,0,1,1]}
   {"type":"audio","playing":true,"track":1}
========================================= */

function handleESP32Data(data) {

    if (data.type === "status") {
        if (typeof data.running === "boolean") {
            state.robotRunning = data.running;
            updateRobotUI();
        }

        if (data.mode) {
            state.mode = data.mode;
            updateModeUI();
        }
    }

    if (data.type === "checkpoint") {
        updateCheckpoint(Number(data.id));
    }

    if (data.type === "sensors") {
        updateSensors(data.values);
    }

    if (data.type === "audio") {
        state.audioPlaying = Boolean(data.playing);
        $("audioStatus").textContent =
            state.audioPlaying ? "PLAYING" : "IDLE";

        $("audioStatusText").textContent =
            state.audioPlaying
                ? `Track ${data.track || state.currentTrack}`
                : "No audio playing";
    }

    if (data.type === "message") {
        toast(data.message || "Robot message received");
    }
}

/* =========================================
   ROBOT STATUS
========================================= */

function updateRobotUI() {
    const running = state.robotRunning;

    $("robotStatus").textContent = running ? "RUNNING" : "STOPPED";

    $("robotModeText").textContent = running
        ? `${state.mode.toUpperCase()} mode`
        : "Standby mode";

    $("modeBadge").textContent = running
        ? state.mode.toUpperCase()
        : "STANDBY";

    $("robotDescription").textContent = running
        ? "Robot is currently operating."
        : "Robot is currently waiting for instructions.";
}

function startRobot() {
    if (!state.connected) {
        toast("Connect the ESP32 before starting the robot.");
        return;
    }

    const command = state.mode === "auto"
        ? "START_AUTO"
        : "START_MANUAL";

    if (sendCommand(command)) {
        state.robotRunning = true;
        updateRobotUI();
        addLog(`${state.mode.toUpperCase()} mode started`, "bi-play-circle");
    }
}

function stopRobot() {
    if (state.connected) {
        sendCommand("STOP");
    }

    state.robotRunning = false;
    updateRobotUI();

    addLog("Robot STOP command issued", "bi-stop-circle");
    toast("Stop command issued.");
}

$("startAuto").addEventListener("click", () => {
    state.mode = "auto";
    updateModeUI();
    startRobot();
});

$("stopRobot").addEventListener("click", stopRobot);
$("controlStart").addEventListener("click", startRobot);
$("controlStop").addEventListener("click", stopRobot);
$("emergencyStop").addEventListener("click", () => {
    if (state.connected) {
        sendCommand("EMERGENCY_STOP");
    }

    state.robotRunning = false;
    updateRobotUI();

    addLog("EMERGENCY STOP activated", "bi-exclamation-triangle");
    toast("Emergency stop command issued.");
});

/* =========================================
   AUTO / MANUAL MODE
========================================= */

document.querySelectorAll(".mode-option").forEach(button => {
    button.addEventListener("click", () => {
        if (state.robotRunning) {
            toast("Stop the robot before changing mode.");
            return;
        }

        const mode = button.dataset.mode;

        state.mode = mode;

        updateModeUI();

        if (state.connected) {
            sendCommand("SET_MODE", { mode });
        }

        addLog(`Operating mode changed to ${mode}`, "bi-gear");
    });
});

function updateModeUI() {
    document.querySelectorAll(".mode-option").forEach(button => {
        button.classList.toggle(
            "selected",
            button.dataset.mode === state.mode
        );
    });

    $("controlMode").textContent = state.mode.toUpperCase();
}

/* =========================================
   MANUAL JOYSTICK
========================================= */

let activeDirection = null;

function movementStart(direction) {
    if (state.mode !== "manual") {
        toast("Select Manual Mode first.");
        return;
    }

    if (!state.robotRunning) {
        toast("Start the robot before using joystick.");
        return;
    }

    if (!state.connected) {
        toast("Robot is not connected.");
        return;
    }

    if (activeDirection) return;

    activeDirection = direction;

    sendCommand("MOVE", {
        direction,
        speed: state.speed
    });

    addLog(`Manual movement: ${direction}`, "bi-controller");
}

function movementStop() {
    if (!activeDirection) return;

    activeDirection = null;

    sendCommand("MOVE_STOP");
}

document.querySelectorAll(".direction[data-direction]").forEach(button => {

    button.addEventListener("pointerdown", event => {
        event.preventDefault();
        movementStart(button.dataset.direction);
    });

    button.addEventListener("pointerup", movementStop);
    button.addEventListener("pointerleave", movementStop);
    button.addEventListener("pointercancel", movementStop);
});

window.addEventListener("blur", movementStop);

$("speedRange").addEventListener("input", event => {
    state.speed = Number(event.target.value);
    $("speedValue").textContent = state.speed;

    if (state.robotRunning && state.mode === "manual" && activeDirection) {
        sendCommand("MOVE", {
            direction: activeDirection,
            speed: state.speed
        });
    }
});

/* =========================================
   CAMERA MONITORING
========================================= */

function loadCamera() {
    const url = $("cameraURL").value.trim();

    if (!url) {
        toast("Enter your ESP32-CAM stream URL.");
        return;
    }

    try {
        const parsed = new URL(url);

        if (!["http:", "https:"].includes(parsed.protocol)) {
            throw new Error("Invalid protocol");
        }

        $("liveCamera").src = url;
        $("dashboardCamera").src = url;

        $("liveCamera").hidden = false;
        $("dashboardCamera").hidden = false;

        $("cameraPlaceholder").style.display = "none";
        document.querySelectorAll(".camera-preview .camera-placeholder")
            .forEach(element => element.style.display = "none");

        state.cameraConnected = true;

        $("cameraStatus").textContent = "STREAM REQUESTED";

        addLog("Camera stream requested", "bi-camera-video");
        toast("Camera stream requested.");

    } catch (error) {
        toast("Invalid camera URL.");
    }
}

$("loadCamera").addEventListener("click", loadCamera);

function stopCamera() {
    $("liveCamera").src = "";
    $("dashboardCamera").src = "";

    $("liveCamera").hidden = true;
    $("dashboardCamera").hidden = true;

    $("cameraPlaceholder").style.display = "block";

    document.querySelectorAll(".camera-preview .camera-placeholder")
        .forEach(element => element.style.display = "flex");

    state.cameraConnected = false;

    $("cameraStatus").textContent = "NOT CONNECTED";
    addLog("Camera disconnected", "bi-camera-video-off");
}

$("stopCamera").addEventListener("click", stopCamera);

$("liveCamera").addEventListener("error", () => {
    $("cameraStatus").textContent = "STREAM ERROR";
    toast("Unable to load camera stream. Check the IP address.");
});

/* =========================================
   AUDIO LIBRARY
========================================= */

function renderTracks() {
    $("trackList").innerHTML = tracks.map((track, index) => `
        <div class="track-item ${index === state.currentTrack ? "active" : ""}">
            <i class="bi bi-file-music"></i>
            <div>
                <strong>${escapeHTML(track.name)}</strong>
                <small>DFPlayer Track ${track.id}</small>
            </div>
            <button data-track="${index}" title="Select track">
                <i class="bi bi-play-circle"></i>
            </button>
        </div>
    `).join("");

    document.querySelectorAll("[data-track]").forEach(button => {
        button.addEventListener("click", () => {
            selectTrack(Number(button.dataset.track));
        });
    });
}

function selectTrack(index) {
    if (!tracks[index]) return;

    state.currentTrack = index;

    const track = tracks[index];

    $("nowPlaying").textContent = track.name;
    $("audioTrackInfo").textContent = `Track ${track.id}`;

    player.pause();
    player.currentTime = 0;

    state.audioPlaying = false;

    renderTracks();
    updatePlayIcon();

    toast(`Selected ${track.name}`);
}

function updatePlayIcon() {
    $("playAudio").innerHTML = state.audioPlaying
        ? '<i class="bi bi-pause-fill"></i>'
        : '<i class="bi bi-play-fill"></i>';

    $("audioStatus").textContent =
        state.audioPlaying ? "PLAYING" : "IDLE";
}

function playAudio() {
    const track = tracks[state.currentTrack];

    if (!track) return;

    if (state.connected) {
        if (!state.robotRunning) {
            toast("Start the robot before sending audio commands.");
            return;
        }

        if (state.audioPlaying) {
            sendCommand("AUDIO_PAUSE");
            state.audioPlaying = false;
        } else {
            sendCommand("PLAY_TRACK", { track: track.id });
            state.audioPlaying = true;
        }

        $("audioStatusText").textContent =
            state.audioPlaying ? track.name : "Audio paused";

    } else {
        // Browser preview when robot is disconnected
        if (player.src.endsWith(encodeURI(track.file)) && !player.paused) {
            player.pause();
            state.audioPlaying = false;
        } else {
            player.src = track.file;

            player.play().then(() => {
                state.audioPlaying = true;
                updatePlayIcon();
            }).catch(() => {
                toast(`Cannot play ${track.file}. Check your audio folder.`);
            });
        }
    }

    updatePlayIcon();
}

$("playAudio").addEventListener("click", playAudio);

$("prevTrack").addEventListener("click", () => {
    selectTrack((state.currentTrack - 1 + tracks.length) % tracks.length);
});

$("nextTrack").addEventListener("click", () => {
    selectTrack((state.currentTrack + 1) % tracks.length);
});

player.addEventListener("play", () => {
    state.audioPlaying = true;
    updatePlayIcon();
});

player.addEventListener("pause", () => {
    state.audioPlaying = false;
    updatePlayIcon();
});

player.addEventListener("ended", () => {
    $("audioProgress").style.width = "0%";
    $("audioCurrentTime").textContent = "0:00";
    state.audioPlaying = false;
    updatePlayIcon();
});

player.addEventListener("timeupdate", () => {
    const duration = player.duration || 0;
    const current = player.currentTime || 0;

    $("audioProgress").style.width =
        duration ? `${current / duration * 100}%` : "0%";

    $("audioCurrentTime").textContent = formatTime(current);
    $("audioDuration").textContent = formatTime(duration);
});

function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "0:00";

    const min = Math.floor(seconds / 60);
    const sec = Math.floor(seconds % 60);

    return `${min}:${String(sec).padStart(2, "0")}`;
}

$("volumeRange").addEventListener("input", event => {
    const volume = Number(event.target.value);

    $("volumeValue").textContent = volume;

    if (state.connected) {
        sendCommand("SET_VOLUME", { volume });
    } else {
        player.volume = volume / 30;
    }
});

/* =========================================
   CHECKPOINT CONFIGURATION
========================================= */

function renderAssignments() {
    $("audioAssignments").innerHTML = [1, 2, 3, 4, 5].map(cp => `
        <div class="assignment-item">
            <strong>Checkpoint ${String(cp).padStart(2, "0")}</strong>
            <select data-assignment="${cp}">
                <option value="0">No Audio</option>
                ${tracks.map(track => `
                    <option value="${track.id}"
                    ${state.assignments[cp] === track.id ? "selected" : ""}>
                        ${escapeHTML(track.name)}
                    </option>
                `).join("")}
            </select>
        </div>
    `).join("");

    $("checkpointList").innerHTML = [1, 2, 3, 4, 5].map(cp => `
        <div class="checkpoint-row">
            <strong>CP ${String(cp).padStart(2, "0")}</strong>
            <span>IR Checkpoint ${cp}</span>
            <span>Audio ${state.assignments[cp] || "None"}</span>
        </div>
    `).join("");
}

$("saveAssignments").addEventListener("click", () => {
    document.querySelectorAll("[data-assignment]").forEach(select => {
        state.assignments[select.dataset.assignment] =
            Number(select.value);
    });

    if (state.connected) {
        sendCommand("SET_AUDIO_ASSIGNMENTS", {
            assignments: state.assignments
        });
    }

    renderAssignments();

    addLog("Checkpoint audio assignments saved", "bi-music-note-list");
    toast(state.connected
        ? "Audio assignments sent to ESP32."
        : "Assignments saved in this browser only.");
});

/* =========================================
   IR SENSOR MONITORING
========================================= */

function renderSensors(values = [0, 0, 0, 0, 0]) {
    $("sensorGrid").innerHTML = values.map((value, index) => `
        <div class="sensor-card ${Number(value) ? "active" : ""}">
            <i class="bi bi-broadcast"></i>
            <strong>IR ${index + 1}</strong>
            <span>${Number(value) ? "ACTIVE" : "INACTIVE"}</span>
        </div>
    `).join("");
}

function updateSensors(values) {
    if (!Array.isArray(values) || values.length !== 5) return;

    renderSensors(values);
}

function updateCheckpoint(id) {
    if (!Number.isInteger(id) || id < 1 || id > 5) return;

    state.currentCheckpoint = id;

    $("currentCheckpoint").textContent =
        `CP ${String(id).padStart(2, "0")}`;

    renderCheckpoints();

    addLog(`Robot reached Checkpoint ${id}`, "bi-geo-alt");

    const trackId = state.assignments[id];

    if (trackId) {
        $("audioStatusText").textContent =
            `Checkpoint ${id} audio assigned`;
    }
}

function renderCheckpoints() {
    const html = [1, 2, 3, 4, 5].map(cp => {
        const done = cp < state.currentCheckpoint;
        const current = cp === state.currentCheckpoint;

        return `
            <div class="progress-item ${done ? "done" : ""} ${current ? "current" : ""}">
                <div class="point">
                    <i class="bi ${done ? "bi-check-lg" : "bi-geo-alt"}"></i>
                </div>
                <strong>CP ${String(cp).padStart(2, "0")}</strong>
                <small>${done ? "Completed" : current ? "Current" : "Pending"}</small>
            </div>
        `;
    }).join("");

    $("dashboardCheckpoints").innerHTML = html;
}

/* =========================================
   CLEAR LOGS
========================================= */

$("clearLogs").addEventListener("click", () => {
    if (!confirm("Clear all activity logs?")) return;

    state.logs = [];
    renderLogs();

    toast("Activity logs cleared.");
});

/* =========================================
   INITIALIZATION
========================================= */

renderTracks();
renderAssignments();
renderSensors();
renderCheckpoints();
renderLogs();
updateRobotUI();
updateModeUI();
updateConnectionUI(false);

addLog("Robot Smart Tawaf dashboard initialized", "bi-check-circle");

console.log("ROBOT SMART TAWAF SYSTEM READY");
