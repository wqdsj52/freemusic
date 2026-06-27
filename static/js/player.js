// ── 音乐播放器 ─────────────────────────────────────────

if (!audioObj) { audioObj = new Audio(); audioObj.crossOrigin = "anonymous"; }
let volume = 0.7;
audioObj.volume = volume;

// 音频错误处理
audioObj.addEventListener("error", function() {
    var err = audioObj.error;
    var msg = err ? ("code=" + err.code + " " + (err.message || "")) : "unknown";
    window.__LOG && window.__LOG("Audio error: " + msg);
    if (err && err.code === 4) {
        showToast("音频加载失败，可能版权受限", "warn");
    }
});
audioObj.addEventListener("stalled", function() {
    window.__LOG && window.__LOG("Audio stalled - buffering");
});
audioObj.addEventListener("waiting", function() {
    window.__LOG && window.__LOG("Audio waiting for data");
});
audioObj.addEventListener("canplay", function() {
    window.__LOG && window.__LOG("Audio can play");
});

// 淡入淡出
function fadeOutAudio(duration) {
    return new Promise(function(resolve) {
        if (!audioObj || audioObj.paused) return resolve();
        var startVol = volume;
        var startTime = performance.now();
        function step() {
            var elapsed = (performance.now() - startTime) / 1000;
            var progress = Math.min(elapsed / duration, 1);
            audioObj.volume = startVol * (1 - progress);
            if (progress < 1) {
                requestAnimationFrame(step);
            } else {
                audioObj.pause();
                audioObj.volume = 0;
                resolve();
            }
        }
        requestAnimationFrame(step);
    });
}

function fadeInAudio(duration) {
    if (!audioObj) return;
    var startTime = performance.now();
    audioObj.volume = 0;
    function step() {
        var elapsed = (performance.now() - startTime) / 1000;
        var progress = Math.min(elapsed / duration, 1);
        audioObj.volume = volume * progress;
        if (progress < 1) {
            requestAnimationFrame(step);
        }
    }
    requestAnimationFrame(step);
}

// ── 音频可视化 ─────────────────────────────────────

let audioCtx = null;
let analyser = null;
let visAnimId = null;
let visDataArray = null;

function initVisualizer() {
    if (!audioCtx) {
        try {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 128;
            analyser.smoothingTimeConstant = 0.7;
            var source = audioCtx.createMediaElementSource(audioObj);
            source.connect(analyser);
            analyser.connect(audioCtx.destination);
            visDataArray = new Uint8Array(analyser.frequencyBinCount);
        } catch (e) { return; }
    }
    startVisLoop();
}

function startVisLoop() {
    if (visAnimId) return;
    var canvas = document.getElementById("visualizer");
    if (!canvas) return;
    var ctx = canvas.getContext("2d");

    function draw() {
        visAnimId = requestAnimationFrame(draw);
        if (!analyser || !visDataArray) return;
        analyser.getByteFrequencyData(visDataArray);

        var w = canvas.width;
        var h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        var barCount = 40;
        var barWidth = (w / barCount) * 0.8;
        var gap = (w / barCount) * 0.2;
        var barsToShow = Math.min(visDataArray.length, barCount);

        for (var i = 0; i < barsToShow; i++) {
            var value = visDataArray[i] / 255;
            // 两边低中间高的弧形效果
            var midFactor = 1 - Math.abs(i - barsToShow / 2) / (barsToShow / 2) * 0.4;
            var barHeight = value * h * 0.9 * midFactor;
            var x = i * (barWidth + gap);
            var y = h - barHeight;

            // 渐变色：从绿色到白色
            var gradient = ctx.createLinearGradient(x, y, x, h);
            gradient.addColorStop(0, "rgba(29,185,84," + (0.6 + value * 0.4) + ")");
            gradient.addColorStop(1, "rgba(29,185,84,0.15)");
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.roundRect(x, y, barWidth, barHeight, [2, 2, 0, 0]);
            ctx.fill();
        }
    }

    draw();
    var vis = document.getElementById("visualizer");
    if (vis) vis.classList.add("active");
}

function stopVisLoop() {
    if (visAnimId) { cancelAnimationFrame(visAnimId); visAnimId = null; }
    var vis = document.getElementById("visualizer");
    if (vis) {
        vis.classList.remove("active");
        var ctx = vis.getContext("2d");
        if (ctx) ctx.clearRect(0, 0, vis.width, vis.height);
    }
}

function resumeAudioCtx() {
    if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume();
    }
}

// Initialize on first user play
var _origTogglePlay = togglePlay;
togglePlay = function() {
    if (!audioCtx) initVisualizer();
    else resumeAudioCtx();
    if (isPlaying) stopVisLoop();
    else startVisLoop();
    _origTogglePlay();
};

// Also hook into playSong
var _origPlaySong = playSong;
playSong = async function(index) {
    await _origPlaySong(index);
    initVisualizer();
};

// 播放歌曲（自动跳过不可播放 / 自动记录最近播放 / 无缝切歌）
let crossfadeDuration = 0.8; // 淡入淡出秒数

async function playSong(index, fadeIn) {
    window.__LOG && __LOG("playSong called, index=" + index);
    if (index < 0 || index >= songList.length) return;

    const song = songList[index];

    // Crossfade: 先淡出当前歌曲
    if (audioObj && !audioObj.paused && currentSong && fadeIn !== false) {
        await fadeOutAudio(crossfadeDuration);
    }

    document.getElementById("player-cover").src = song.cover + "?param=100y100";
    document.getElementById("player-song").textContent = song.name;
    document.getElementById("player-artist").textContent = "加载中...";
    document.getElementById("player-alt").textContent = "";
    document.getElementById("player-alt").classList.remove("show");

    document.getElementById("player-cover").onerror = function() {
        this.src = "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%22100%22%3E%3Crect fill=%22%23252525%22 width=%22100%22 height=%22100%22/%3E%3Ctext x=%2250%22 y=%2260%22 text-anchor=%22middle%22 fill=%22%23666%22 font-size=%2218%22%3E🎵%3C/text%3E%3C/svg%3E";
    };

    document.querySelectorAll(".song-card").forEach(c => c.classList.remove("playing"));

    try {
        window.__LOG && __LOG("fetching song url for id=" + song.id);
        const res = await fetch(API + "/song/url/" + song.id, { headers: getHeaders() });
        window.__LOG && __LOG("fetch song url status=" + res.status);
        const data = await res.json();

        if (data.available && data.url) {
            // Quality selection: prefer higher quality if available
            var qualityUrl = data.url;
            if (data.urls && data.urls.length > 1) {
                // Select best available quality
                qualityUrl = data.urls[data.urls.length - 1].url || data.url;
            }
            currentSong = song;
            currentSong.matchedId = data.matched_id || data.id;
            currentSong.altInfo = data.alt_info || null;
            currentIndex = index;
            document.getElementById("player-artist").textContent = song.artists;
            const altEl = document.getElementById("player-alt");
            if (song.altInfo && song.altInfo.name) {
                altEl.textContent = "替代版本: " + song.altInfo.name + " - " + (song.altInfo.artists || "");
                altEl.classList.add("show");
            } else {
                altEl.textContent = "";
                altEl.classList.remove("show");
            }
            document.getElementById("player-song").textContent = song.name;

            const card = document.querySelector(`.song-card[data-index="${index}"]`);
            if (card) card.classList.add("playing");

            audioObj.src = "/api/stream/" + song.id + "?token=" + encodeURIComponent(currentToken);
            audioObj.load();
            try {
                try {
                await audioObj.play();
            } catch (playErr) {
                window.__LOG && __LOG("play() error: " + playErr.name + " - " + playErr.message);
                if (playErr.name === "NotAllowedError") {
                    isPlaying = false;
                    updatePlayButton();
                    document.getElementById("player-artist").textContent = "点击播放按钮开始";
                    return;
                }
                throw playErr;
            }
            } catch (playErr) {
                if (playErr.name === "NotAllowedError") {
                    isPlaying = false;
                    updatePlayButton();
                    document.getElementById("player-artist").textContent = "点击播放按钮开始";
                    return;
                }
                throw playErr;
            }
            // 淡入
            if (fadeIn !== false) fadeInAudio(crossfadeDuration);
            else audioObj.volume = volume;
            isPlaying = true;
            updatePlayButton();
            updateFavButton();
            updateVinylSpin();
            setupMediaSession(song);
            updatePageTitle(song);
            if (data.available) showSongNotification(song);

            addToRecent(song);
            renderQueuePanel();
        } else {
            // Try fallback: search for alternative version
            var fallbackFound = await tryFallbackSong(song, index);
            if (!fallbackFound) {
                markSongUnavailable(index);
                showToast("「" + song.name + "」版权限制，已跳过", "warn");
                skipToNextAvailable(index + 1);
            }
        }
    } catch (err) {
        var fallbackFound2 = await tryFallbackSong(song, index);
        if (!fallbackFound2) {
            markSongUnavailable(index);
            showToast("「" + song.name + "」获取失败，已跳过", "warn");
            skipToNextAvailable(index + 1);
        }
    }
}

async function tryFallbackSong(song, originalIndex) {
    // Try searching the song by name + first artist for alternative versions
    try {
        var artist = song.artists ? song.artists.split(",")[0].trim() : "";
        var res = await fetch(API + "/search?q=" + encodeURIComponent(song.name + " " + artist), { headers: getHeaders() });
        var data = await res.json();
        var candidates = (data.songs || []).filter(function(s) { return s.id !== song.id; });
        if (candidates.length === 0) return false;

        // Try each candidate until one works
        for (var ci = 0; ci < Math.min(candidates.length, 3); ci++) {
            var c = candidates[ci];
            var urlRes = await fetch(API + "/song/url/" + c.id, { headers: getHeaders() });
            var urlData = await urlRes.json();
            if (urlData.available && urlData.url) {
                // Found an alternative!
                currentSong = c;
                currentSong.altInfo = { name: song.name, artists: song.artists || "" };
                currentSong.matchedId = urlData.matched_id || c.id;
                currentIndex = originalIndex;
                document.getElementById("player-artist").textContent = c.artists;
                var altEl = document.getElementById("player-alt");
                altEl.textContent = "替代版本: " + c.name + " - " + c.artists;
                altEl.classList.add("show");
                document.getElementById("player-song").textContent = song.name;

                var card = document.querySelector('.song-card[data-index="' + originalIndex + '"]');
                if (card) card.classList.add("playing");

                audioObj.src = "/api/stream/" + c.id + "?token=" + encodeURIComponent(currentToken);
                audioObj.load();
                await audioObj.play();
                isPlaying = true;
                updatePlayButton();
                updateFavButton();
                updateVinylSpin();
                setupMediaSession(song);
                updatePageTitle(song);
                addToRecent(song);
                renderQueuePanel();
                showToast("已切换至替代版本", "info");
                return true;
            }
        }
    } catch(e) {}
    return false;
}

function skipToNextAvailable(startIdx) {
    let idx = startIdx, attempts = 0;
    while (attempts < songList.length) {
        idx = idx % songList.length;
        const card = document.querySelector(`.song-card[data-index="${idx}"]`);
        if (!card || !card.classList.contains("unavailable")) { playSong(idx); return; }
        idx++; attempts++;
    }
    showToast("当前列表无可播放歌曲", "warn");
}

function togglePlay() {
    if (!currentSong) return;
    if (isPlaying) { window.__LOG && __LOG("togglePlay: pausing"); audioObj.pause(); } else { window.__LOG && __LOG("togglePlay: calling play()"); audioObj.play().then(function() { window.__LOG && __LOG("togglePlay play() succeeded"); }).catch(function(e) { window.__LOG && __LOG("togglePlay play() FAILED: " + e.name + " - " + e.message); }); }
    isPlaying = !isPlaying;
    updatePlayButton();
    updateVinylSpin();
    updateMediaSessionState();
    if (currentSong) updatePageTitle(currentSong);
}

// ── 系统媒体控制 (Media Session API) ─────────────────

function setupMediaSession(song) {
    if (!("mediaSession" in navigator)) return;

    navigator.mediaSession.metadata = new MediaMetadata({
        title: song.name,
        artist: song.artists,
        album: song.album || "FreeMusic",
        artwork: [
            { src: (song.cover || "") + "?param=96y96", sizes: "96x96", type: "image/jpeg" },
            { src: (song.cover || "") + "?param=256y256", sizes: "256x256", type: "image/jpeg" },
        ]
    });

    navigator.mediaSession.setActionHandler("play", () => { if (!isPlaying) togglePlay(); });
    navigator.mediaSession.setActionHandler("pause", () => { if (isPlaying) togglePlay(); });
    navigator.mediaSession.setActionHandler("previoustrack", () => prevSong());
    navigator.mediaSession.setActionHandler("nexttrack", () => nextSong());
    navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (audioObj && details.seekTime !== undefined) {
            audioObj.currentTime = details.seekTime;
        }
    });

    // 更新播放状态
    updateMediaSessionState();
}

function updateMediaSessionState() {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
}

// 页面标题
function updatePageTitle(song) {
    document.title = (isPlaying ? "▶ " : "") + song.name + " - " + song.artists + " | FreeMusic";
}

// 桌面通知
let notifyPermission = "default";
function requestNotifyPermission() {
    if (!("Notification" in window)) return;
    if (Notification.permission === "granted") notifyPermission = "granted";
    else if (Notification.permission !== "denied") {
        Notification.requestPermission().then(p => { notifyPermission = p; });
    }
}

function showSongNotification(song) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
        var n = new Notification(song.name, {
            body: song.artists + (song.album ? " · " + song.album : ""),
            icon: (song.cover || "") + "?param=128y128",
            silent: true,
        });
        setTimeout(() => n.close(), 4000);
    } catch (e) {}
}

// 请求通知权限（用户首次交互时）
document.addEventListener("click", requestNotifyPermission, { once: true });

function updatePlayButton() {
    document.getElementById("play-btn").textContent = isPlaying ? "⏸" : "▶";
    var lp = document.getElementById("lyrics-play-btn");
    if (lp) lp.textContent = isPlaying ? "⏸" : "▶";
}

function prevSong() {
    if (songList.length === 0) return;
    skipToSafe(currentIndex - 1, -1);
}
function nextSong() {
    if (songList.length === 0) return;
    skipToSafe(currentIndex + 1, 1);
}

function skipToSafe(startIdx, direction) {
    let idx = startIdx, attempts = 0;
    while (attempts < songList.length) {
        idx = ((idx % songList.length) + songList.length) % songList.length;
        const card = document.querySelector(`.song-card[data-index="${idx}"]`);
        if (!card || !card.classList.contains("unavailable")) { playSong(idx); return; }
        idx += direction; attempts++;
    }
    showToast("无可播放歌曲", "warn");
}

// 进度条
// ── 断点续播 ───────────────────────────────────────

const RESUME_KEY = "music_resume";
let resumeSaveInterval = null;

function saveResumeState() {
    if (!currentSong) return;
    var state = {
        song: { id: currentSong.id, name: currentSong.name, artists: currentSong.artists, cover: currentSong.cover, album: currentSong.album, duration: currentSong.duration, artist_id: currentSong.artist_id, album_id: currentSong.album_id, matchedId: currentSong.matchedId, altInfo: currentSong.altInfo },
        index: currentIndex,
        time: audioObj ? audioObj.currentTime : 0,
        volume: volume,
        playlistId: activePlaylistId,
    };
    localStorage.setItem(RESUME_KEY, JSON.stringify(state));
}

function loadResumeState() {
    try {
        var raw = localStorage.getItem(RESUME_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch (e) { return null; }
}

function clearResumeState() {
    localStorage.removeItem(RESUME_KEY);
}

// 每5秒保存播放状态
function startResumeSaver() {
    stopResumeSaver();
    resumeSaveInterval = setInterval(saveResumeState, 5000);
}

function stopResumeSaver() {
    if (resumeSaveInterval) { clearInterval(resumeSaveInterval); resumeSaveInterval = null; }
}

// 在播放和暂停时管理saver
var _origPlaySong2 = playSong;
playSong = async function(index) {
    await _origPlaySong2(index);
    saveResumeState();
    startResumeSaver();
};

var _origTogglePlay2 = togglePlay;
togglePlay = function() {
    _origTogglePlay2();
    if (isPlaying) startResumeSaver();
    else { saveResumeState(); stopResumeSaver(); }
};

// 恢复上次播放
async function resumeLastPlay() {
    var state = loadResumeState();
    if (!state || !state.song) return false;

    // Restore volume
    if (state.volume !== undefined) {
        volume = state.volume;
        if (audioObj) audioObj.volume = volume;
        var vs = document.getElementById("vol-slider");
        if (vs) vs.value = Math.round(volume * 100);
    }

    // Check if song is in current songList
    var foundIdx = songList.findIndex(s => s.id === state.song.id);
    if (foundIdx >= 0) {
        currentSong = state.song;
        currentIndex = foundIdx;
        await playSong(foundIdx, false); // no fade for resume
        // Seek to saved position
        setTimeout(function() {
            if (audioObj && state.time > 0) {
                audioObj.currentTime = state.time;
            }
            // Pause after loading (don't auto-play)
            if (audioObj) {
                audioObj.pause();
                isPlaying = false;
                updatePlayButton();
                updateVinylSpin();
            }
            saveResumeState();
        }, 500);
        return true;
    }
    return false;
}

audioObj.addEventListener("timeupdate", () => {
    if (!audioObj.duration) return;
    document.getElementById("progress-fill").style.width = (audioObj.currentTime / audioObj.duration * 100) + "%";
    document.getElementById("current-time").textContent = formatTime(audioObj.currentTime);
    // Sync lyrics overlay progress
    const lp = document.getElementById("lyrics-progress-fill");
    if (lp) lp.style.width = (audioObj.currentTime / audioObj.duration * 100) + "%";
    const lct = document.getElementById("lyrics-cur-time");
    if (lct) lct.textContent = formatTime(audioObj.currentTime);
});
audioObj.addEventListener("loadedmetadata", () => {
    document.getElementById("total-time").textContent = formatTime(audioObj.duration);
    var ltt = document.getElementById("lyrics-total-time");
    if (ltt) ltt.textContent = formatTime(audioObj.duration);
});
// ended listener moved to after play mode setup

let isDragging = false;

function seek(e) {
    updateProgressFromEvent(e);
}

function updateProgressFromEvent(e) {
    if (!audioObj.duration) return;
    const bar = document.getElementById("progress-bar");
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioObj.currentTime = pct * audioObj.duration;
}

// Drag support
const progressBar = document.getElementById("progress-bar");
if (progressBar) {
    progressBar.addEventListener("mousedown", (e) => {
        isDragging = true;
        updateProgressFromEvent(e);
    });
    document.addEventListener("mousemove", (e) => {
        if (isDragging) updateProgressFromEvent(e);
    });
    document.addEventListener("mouseup", () => {
        isDragging = false;
    });
    // Touch support
    progressBar.addEventListener("touchstart", (e) => {
        isDragging = true;
        updateProgressFromEvent(e.touches[0]);
    });
    document.addEventListener("touchmove", (e) => {
        if (isDragging) updateProgressFromEvent(e.touches[0]);
    });
    document.addEventListener("touchend", () => {
        isDragging = false;
    });
}

function formatTime(seconds) {
    if (isNaN(seconds)) return "0:00";
    const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
    return m + ":" + (s < 10 ? "0" : "") + s;
}

function changeVolume(val) { volume = val / 100; audioObj.volume = volume; updateVolIcon(); }
function toggleMute() {
    if (audioObj.volume > 0) { audioObj.volume = 0; document.getElementById("vol-slider").value = 0; }
    else { audioObj.volume = volume; document.getElementById("vol-slider").value = volume * 100; }
    updateVolIcon();
}
function updateVolIcon() {
    const v = audioObj.volume;
    let icon = "🔊";
    if (v === 0) icon = "🔇"; else if (v < 0.3) icon = "🔈"; else if (v < 0.7) icon = "🔉";
    document.querySelector(".vol-icon").textContent = icon;
}

document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && document.activeElement.tagName !== "INPUT") {
        e.preventDefault(); togglePlay();
    }
});


// ── 播放模式 ─────────────────────────────────────────

let playMode = 0; // 0=顺序 1=单曲循环 2=随机
let shuffleOrder = [];

const MODE_ICONS = {
    0: '<span class="mode-icon">↻</span>',
    1: '<span class="mode-icon">↺</span>',
    2: '<span class="mode-icon">⇄</span>'
};
const MODE_TITLES = { 0: "顺序播放", 1: "单曲循环", 2: "随机播放" };

function cyclePlayMode() {
    playMode = (playMode + 1) % 3;
    const btn = document.getElementById("mode-btn");
    btn.innerHTML = MODE_ICONS[playMode];
    btn.title = MODE_TITLES[playMode];
    btn.classList.toggle("active", playMode !== 0);
    var lmb = document.getElementById("lyrics-mode-btn");
    if (lmb) { lmb.innerHTML = MODE_ICONS[playMode]; lmb.title = MODE_TITLES[playMode]; lmb.classList.toggle("active", playMode !== 0); }
    audioObj.loop = (playMode === 1);
    
    if (playMode === 2) {
        buildShuffleOrder();
    }
    if (playMode === 1) {
        showToast("单曲循环");
    } else if (playMode === 2) {
        showToast("随机播放");
    }
}

function buildShuffleOrder() {
    shuffleOrder = [];
    for (let i = 0; i < songList.length; i++) {
        if (i !== currentIndex) shuffleOrder.push(i);
    }
    // Fisher-Yates shuffle
    for (let i = shuffleOrder.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffleOrder[i], shuffleOrder[j]] = [shuffleOrder[j], shuffleOrder[i]];
    }
}

// Override nextSong to respect play mode
const _originalNextSong = nextSong;
nextSong = function() {
    if (playMode === 1) {
        // Repeat one: replay current
        playSong(currentIndex);
    } else if (playMode === 2) {
        // Shuffle
        if (shuffleOrder.length === 0) buildShuffleOrder();
        if (shuffleOrder.length > 0) {
            playSong(shuffleOrder.shift());
        }
    } else {
        _originalNextSong();
    }
};

// Override prevSong for shuffle too
const _originalPrevSong = prevSong;
prevSong = function() {
    if (playMode === 2) {
        // In shuffle, go back to current song
        playSong(currentIndex);
    } else {
        _originalPrevSong();
    }
};

audioObj.addEventListener("ended", function() { nextSong(); });


let lyricsDragging = false;
function lyricsSeekStart(e) {
    lyricsDragging = true;
    lyricsSeek(e);
    document.addEventListener("mousemove", lyricsSeekMove);
    document.addEventListener("mouseup", lyricsSeekEnd);
}
function lyricsSeekMove(e) {
    if (lyricsDragging && audioObj.duration) {
        const bar = document.getElementById("lyrics-progress-bar");
        const rect = bar.getBoundingClientRect();
        const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        audioObj.currentTime = pct * audioObj.duration;
    }
}
function lyricsSeekEnd() {
    lyricsDragging = false;
    document.removeEventListener("mousemove", lyricsSeekMove);
    document.removeEventListener("mouseup", lyricsSeekEnd);
}
function lyricsSeek(e) {
    if (!audioObj.duration) return;
    const bar = document.getElementById("lyrics-progress-bar");
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audioObj.currentTime = pct * audioObj.duration;
}

// ── 沉浸式歌词 (卡拉OK逐字推进) ──────────────────────

let lyricsData = [];
let lyricsTlyric = [];
let lyricsRAF = null;
let lyricsActiveIdx = -1;

async function openLyrics() {
    if (!currentSong) return;

    const overlay = document.getElementById("lyrics-overlay");
    document.getElementById("lyrics-song-name").textContent = currentSong.name;
    document.getElementById("lyrics-song-artist").textContent = currentSong.artists;
    document.getElementById("lyrics-lines").innerHTML = '<div class="lyrics-empty">加载歌词中...</div>';
    overlay.classList.add("open");
    document.getElementById("vinyl-cover").src = (currentSong.cover || "") + "?param=300y300";
    updateVinylSpin();

    try {
        const res = await fetch(API + "/song/lyric/" + (currentSong.matchedId || currentSong.id), { headers: getHeaders() });
        const data = await res.json();
        lyricsData = parseLRCEnhanced(data.lyric || "");
        lyricsTlyric = parseLRCEnhanced(data.tlyric || "");

        if (lyricsData.length === 0) {
            document.getElementById("lyrics-lines").innerHTML =
                '<div class="lyrics-empty">暂无歌词</div>';
        } else {
            // 补充时长信息
            for (let i = 0; i < lyricsData.length; i++) {
                lyricsData[i].duration = (i < lyricsData.length - 1)
                    ? lyricsData[i + 1].time - lyricsData[i].time
                    : 4; // 最后一句默认4秒
            }
            // Cache lyrics
            try {
                var cacheKey = "lyrics_" + (currentSong.matchedId || currentSong.id);
                localStorage.setItem(cacheKey, JSON.stringify({ lyric: data.lyric, tlyric: data.tlyric, ts: Date.now() }));
            } catch(e) {}
            renderLyricsLinesEnhanced();
            startLyricsRAF();
            initLyricsScrollListeners();
        }
    } catch (e) {
        // Try cached lyrics
        try {
            var cacheKey2 = "lyrics_" + (currentSong.matchedId || currentSong.id);
            var cached = JSON.parse(localStorage.getItem(cacheKey2));
            if (cached && cached.lyric) {
                lyricsData = parseLRCEnhanced(cached.lyric || "");
                lyricsTlyric = parseLRCEnhanced(cached.tlyric || "");
                if (lyricsData.length > 0) {
                    for (var ci = 0; ci < lyricsData.length; ci++) {
                        lyricsData[ci].duration = (ci < lyricsData.length - 1) ? lyricsData[ci + 1].time - lyricsData[ci].time : 4;
                    }
                    renderLyricsLinesEnhanced();
                    startLyricsRAF();
                    initLyricsScrollListeners();
                    if (typeof showToast === "function") showToast("已加载缓存歌词", "info");
                    return;
                }
            }
        } catch(e2) {}
        document.getElementById("lyrics-lines").innerHTML =
            '<div class="lyrics-empty">歌词加载失败</div>';
    }
}

function closeLyrics(e) {
    if (e && e.target !== document.getElementById("lyrics-overlay")) return;
    document.getElementById("lyrics-overlay").classList.remove("open");
    stopLyricsRAF();
}

function updateVinylSpin() {
    const disc = document.getElementById("vinyl-disc");
    if (disc) disc.classList.toggle("spinning", isPlaying);
}

function parseLRCEnhanced(lrcText) {
    const lines = [];
    const regex = /\[(\d+):(\d+)(?:[\.:](\d+))?\](.*)/g;
    let match;
    while ((match = regex.exec(lrcText)) !== null) {
        const mins = parseInt(match[1]);
        const secs = parseInt(match[2]);
        const ms = match[3] ? parseInt(match[3].padEnd(3, "0").substring(0, 3)) : 0;
        const time = mins * 60 + secs + ms / 1000;
        const text = match[4].trim();
        if (text) lines.push({ time, text, duration: 3 });
    }
    lines.sort((a, b) => a.time - b.time);
    return lines;
}

function renderLyricsLinesEnhanced() {
    const container = document.getElementById("lyrics-lines");
    let html = "";
    for (let i = 0; i < lyricsData.length; i++) {
        const l = lyricsData[i];
        const tlyric = lyricsTlyric[i] ? lyricsTlyric[i].text : "";
        html += '<div class="lyrics-line" data-index="' + i + '" data-time="' + l.time + '" data-dur="' + l.duration + '">';
        html += '<span class="lrc-main">' + l.text + '</span>';
        if (tlyric) html += '<span class="lrc-sub">' + tlyric + '</span>';
        html += '</div>';
    }
    container.innerHTML = html;
}

function startLyricsRAF() {
    stopLyricsRAF();
    lyricsActiveIdx = -1;
    function loop() {
        updateLyricsKaraoke();
        lyricsRAF = requestAnimationFrame(loop);
    }
    lyricsRAF = requestAnimationFrame(loop);
}

function stopLyricsRAF() {
    if (lyricsRAF) { cancelAnimationFrame(lyricsRAF); lyricsRAF = null; }
}

let lyricsUserScrolling = false;
let lyricsUserScrollTimer = null;

function initLyricsScrollListeners() {
    const scrollEl = document.getElementById("lyrics-scroll");
    if (!scrollEl || scrollEl._listenersReady) return;
    scrollEl._listenersReady = true;
    scrollEl.addEventListener("wheel", () => {
        lyricsUserScrolling = true;
        clearTimeout(lyricsUserScrollTimer);
        lyricsUserScrollTimer = setTimeout(() => { lyricsUserScrolling = false; }, 3000);
    }, { passive: true });
    scrollEl.addEventListener("touchstart", () => {
        lyricsUserScrolling = true;
        clearTimeout(lyricsUserScrollTimer);
    }, { passive: true });
    scrollEl.addEventListener("touchend", () => {
        lyricsUserScrollTimer = setTimeout(() => { lyricsUserScrolling = false; }, 3000);
    });
}

function updateLyricsKaraoke() {
    if (!audioObj || !audioObj.duration || lyricsData.length === 0) return;
    const currentTime = audioObj.currentTime;

    // Find current line
    let activeIdx = -1;
    for (let i = 0; i < lyricsData.length; i++) {
        if (lyricsData[i].time <= currentTime) activeIdx = i;
        else break;
    }
    if (activeIdx < 0) return;

    const lineData = lyricsData[activeIdx];
    const elapsed = currentTime - lineData.time;
    const dur = lineData.duration || 3;
    const progress = Math.min(elapsed / dur, 1);

    const lines = document.querySelectorAll(".lyrics-line");

    // 只在active行变化时批量更新class（减少DOM操作）
    if (activeIdx !== lyricsActiveIdx || activeIdx === lyricsActiveIdx) {
        lines.forEach((el, i) => {
            const wasActive = el.classList.contains("active");
            const wasPast = el.classList.contains("past");
            if (i < activeIdx && !wasPast) el.classList.add("past");
            else if (i >= activeIdx && wasPast) el.classList.remove("past");
            if (i === activeIdx && !wasActive) el.classList.add("active");
            else if (i !== activeIdx && wasActive) el.classList.remove("active");
        });
    }

    // 更新当前行的卡拉OK进度
    if (lines[activeIdx]) {
        const mainSpan = lines[activeIdx].querySelector(".lrc-main");
        if (mainSpan) {
            mainSpan.style.setProperty("--lrc-progress", (progress * 100).toFixed(1) + "%");
        }
    }

    // 修正：之前已过的行也要保持past但重置进度
    if (activeIdx !== lyricsActiveIdx && lyricsActiveIdx >= 0 && lines[lyricsActiveIdx]) {
        const oldMain = lines[lyricsActiveIdx].querySelector(".lrc-main");
        if (oldMain) oldMain.style.setProperty("--lrc-progress", "100%");
    }

    lyricsActiveIdx = activeIdx;

    // Auto-scroll
    if (!lyricsUserScrolling && lines[activeIdx]) {
        lines[activeIdx].scrollIntoView({ behavior: "smooth", block: "center" });
    }
}

// ── 均衡器 ─────────────────────────────────────────

const EQ_FREQS = [60, 250, 1000, 4000, 12000];
let eqFilters = [];
let eqActive = false;

const EQ_PRESETS = {
    flat:   [0, 0, 0, 0, 0],
    pop:    [3, 1, -1, 2, 3],
    rock:   [5, 3, -2, 2, 4],
    jazz:   [2, 3, 0, 1, 2],
    classical: [4, 2, 0, 1, 3],
    bass:   [8, 4, 0, -1, -2],
    vocal:  [-2, -1, 3, 2, 1],
};

function initEQ() {
    if (!audioCtx) return;
    if (eqFilters.length > 0) return; // already initialized

    var prevNode = null;
    // Find the source node connected to analyser
    // We need to disconnect and re-route
    try {
        for (var i = 0; i < EQ_FREQS.length; i++) {
            var filter = audioCtx.createBiquadFilter();
            filter.type = "peaking";
            filter.frequency.value = EQ_FREQS[i];
            filter.Q.value = 1.0;
            filter.gain.value = 0;
            eqFilters.push(filter);

            if (i === 0) {
                // Disconnect source from analyser and route through filters
                try { analyser.disconnect(); } catch (e) {}
                // We need access to the source node. Let's recreate the chain.
                // Since we can't easily get the source, let's rebuild the audio graph.
            }
        }
        rebuildAudioGraph();
    } catch (e) {
        console.log("EQ init error:", e);
    }
}

function rebuildAudioGraph() {
    if (!audioCtx || !audioObj) return;
    try {
        // Try to create a new MediaElementSource (may fail if already connected)
        var source;
        try {
            source = audioCtx.createMediaElementSource(audioObj);
        } catch (e) {
            // Already connected, can't re-create source. EQ won't work perfectly.
            return;
        }

        // Chain: source -> EQ filters -> analyser -> destination
        var prev = source;
        for (var i = 0; i < eqFilters.length; i++) {
            prev.connect(eqFilters[i]);
            prev = eqFilters[i];
        }
        if (analyser) {
            prev.connect(analyser);
            analyser.connect(audioCtx.destination);
        } else {
            prev.connect(audioCtx.destination);
        }
    } catch (e) {}
}

function toggleEQ() {
    var popup = document.getElementById("eq-popup");
    var isVisible = popup.style.display === "block";
    popup.style.display = isVisible ? "none" : "block";

    if (!isVisible) {
        if (!audioCtx) initVisualizer();
        if (eqFilters.length === 0) initEQ();
        // Close on outside click
        setTimeout(() => {
            document.addEventListener("click", function closeEQ(e) {
                if (!popup.contains(e.target) && e.target.id !== "eq-btn") {
                    popup.style.display = "none";
                    document.removeEventListener("click", closeEQ);
                }
            });
        }, 10);
    }
}

function updateEQBand(index, value) {
    value = parseInt(value);
    if (eqFilters[index]) {
        eqFilters[index].gain.value = value;
    }
    document.querySelectorAll(".eq-band-val")[index].textContent = (value >= 0 ? "+" : "") + value;
    // Deselect presets when manually adjusting
    document.querySelectorAll(".eq-preset").forEach(b => b.classList.remove("active"));
}

function setEQPreset(name) {
    var values = EQ_PRESETS[name] || EQ_PRESETS.flat;
    for (var i = 0; i < values.length; i++) {
        if (eqFilters[i]) eqFilters[i].gain.value = values[i];
        var slider = document.getElementById("eq-" + ["60", "250", "1k", "4k", "12k"][i]);
        if (slider) slider.value = values[i];
        var valEl = document.querySelectorAll(".eq-band-val")[i];
        if (valEl) valEl.textContent = (values[i] >= 0 ? "+" : "") + values[i];
    }
    document.querySelectorAll(".eq-preset").forEach(b => b.classList.remove("active"));
    var btn = document.querySelector('.eq-preset[onclick*="' + name + '"]');
    if (btn) btn.classList.add("active");
}

// ── 音质选择 ───────────────────────────────────────

var qualityLevel = 0; // 0=标准, 1=高, 2=极高
var qualityLabels = ["标准", "HQ", "SQ"];
var qualityShort = ["STD", "HQ", "SQ"];

function cycleQuality() {
    qualityLevel = (qualityLevel + 1) % 3;
    var btn = document.getElementById("quality-btn");
    if (btn) {
        btn.textContent = qualityShort[qualityLevel];
        btn.title = "音质: " + qualityLabels[qualityLevel];
        btn.classList.toggle("active", qualityLevel > 0);
    }
    showToast("音质: " + qualityLabels[qualityLevel], "info");
    // Re-fetch current song URL with new quality if playing
    if (currentSong && isPlaying) {
        var idx = currentIndex;
        playSong(idx, false);
    }
}

// ── 睡眠定时器 ──────────────────────────────────────

let sleepTimerId = null;
let sleepEndTime = null;

function toggleSleepTimer() {
    const popup = document.getElementById("sleep-popup");
    const isVisible = popup.style.display === "block";
    popup.style.display = isVisible ? "none" : "block";
    if (!isVisible) updateSleepStatus();
    // Close on outside click
    if (!isVisible) {
        setTimeout(() => {
            document.addEventListener("click", function closeSleep(e) {
                if (!popup.contains(e.target) && e.target.id !== "sleep-btn") {
                    popup.style.display = "none";
                    document.removeEventListener("click", closeSleep);
                }
            });
        }, 10);
    }
}

function setSleepTimer(minutes) {
    clearTimeout(sleepTimerId);
    sleepTimerId = null;
    sleepEndTime = null;

    const popup = document.getElementById("sleep-popup");
    const btn = document.getElementById("sleep-btn");

    if (minutes <= 0) {
        btn.classList.remove("active");
        popup.style.display = "none";
        showToast("睡眠定时已关闭");
        return;
    }

    sleepEndTime = Date.now() + minutes * 60000;
    sleepTimerId = setTimeout(() => {
        if (audioObj && isPlaying) {
            audioObj.pause();
            isPlaying = false;
            updatePlayButton();
            updateVinylSpin();
            showToast("⏰ 睡眠定时结束，播放已停止", "info");
        }
        sleepEndTime = null;
        btn.classList.remove("active");
    }, minutes * 60000);

    btn.classList.add("active");
    updateSleepStatus();
    setTimeout(() => { popup.style.display = "none"; }, 500);
    showToast("睡眠定时 " + minutes + " 分钟");
}

function updateSleepStatus() {
    const status = document.getElementById("sleep-status");
    if (!status) return;
    if (sleepEndTime) {
        const remaining = Math.max(0, Math.ceil((sleepEndTime - Date.now()) / 60000));
        status.textContent = "将在 " + remaining + " 分钟后停止播放";
    } else {
        status.textContent = "未设置定时";
    }
}

// ── 全局快捷键 ────────────────────────────────────────

document.addEventListener("keydown", (e) => {
    // 不拦截输入框中的按键
    const tag = document.activeElement ? document.activeElement.tagName : "";
    const isInput = tag === "INPUT" || tag === "TEXTAREA" || document.activeElement.isContentEditable;

    // Esc - 关闭歌词/详情
    if (e.code === "Escape") {
        const lyricsOverlay = document.getElementById("lyrics-overlay");
        const detailOverlay = document.getElementById("detail-overlay");
        const queuePanel = document.getElementById("queue-panel");
        const profilePanel = document.getElementById("profile-panel");
        if (lyricsOverlay && lyricsOverlay.classList.contains("open")) {
            closeLyrics();
        } else if (detailOverlay && detailOverlay.classList.contains("open")) {
            if (typeof closeDetail === "function") closeDetail();
        } else if (queuePanel && queuePanel.classList.contains("open")) {
            if (typeof toggleQueuePanel === "function") toggleQueuePanel();
        } else if (profilePanel && profilePanel.classList.contains("open")) {
            if (typeof toggleProfile === "function") toggleProfile();
        }
    }

    // 输入框中不处理以下快捷键
    if (isInput) return;

    // Space - 播放/暂停
    if (e.code === "Space") {
        e.preventDefault();
        if (typeof togglePlay === "function") togglePlay();
    }

    // Left Arrow - 后退5秒
    if (e.code === "ArrowLeft") {
        e.preventDefault();
        if (audioObj && audioObj.duration) {
            audioObj.currentTime = Math.max(0, audioObj.currentTime - 5);
        }
    }

    // Right Arrow - 前进5秒
    if (e.code === "ArrowRight") {
        e.preventDefault();
        if (audioObj && audioObj.duration) {
            audioObj.currentTime = Math.min(audioObj.duration, audioObj.currentTime + 5);
        }
    }

    // Ctrl+Left - 上一首
    if (e.code === "ArrowLeft" && e.ctrlKey) {
        e.preventDefault();
        if (typeof prevSong === "function") prevSong();
    }

    // Ctrl+Right - 下一首
    if (e.code === "ArrowRight" && e.ctrlKey) {
        e.preventDefault();
        if (typeof nextSong === "function") nextSong();
    }

    // Up Arrow - 音量+
    if (e.code === "ArrowUp") {
        e.preventDefault();
        volume = Math.min(1, volume + 0.05);
        if (audioObj) audioObj.volume = volume;
        var vs = document.getElementById("vol-slider");
        if (vs) vs.value = Math.round(volume * 100);
    }

    // Down Arrow - 音量-
    if (e.code === "ArrowDown") {
        e.preventDefault();
        volume = Math.max(0, volume - 0.05);
        if (audioObj) audioObj.volume = volume;
        var vs2 = document.getElementById("vol-slider");
        if (vs2) vs2.value = Math.round(volume * 100);
    }

    // M - 静音
    if (e.code === "KeyM" && !e.ctrlKey) {
        if (typeof toggleMute === "function") toggleMute();
    }

    // Ctrl+S - 收藏当前歌曲
    if (e.code === "KeyS" && e.ctrlKey) {
        e.preventDefault();
        if (typeof toggleFavoriteCurrent === "function") toggleFavoriteCurrent();
    }

    // L - 歌词
    if (e.code === "KeyL" && !e.ctrlKey) {
        if (typeof openLyrics === "function") openLyrics();
    }

    // ? - 快捷键帮助
    if (e.code === "Slash" && e.shiftKey) {
        e.preventDefault();
        toggleShortcuts();
    }

    // 数字键 1-9 切换分类
    if (e.code >= "Digit1" && e.code <= "Digit9" && !e.ctrlKey && !e.altKey) {
        var idx = parseInt(e.code.replace("Digit", "")) - 1;
        var tabs = document.querySelectorAll(".cat-tab");
        if (tabs[idx]) {
            e.preventDefault();
            var slug = tabs[idx].getAttribute("data-slug");
            if (slug && typeof switchCategory === "function") {
                document.getElementById("search-filters").style.display = "none";
                switchCategory(slug);
            }
        }
    }
});

// ── 网络状态检测 ──────────────────────────────────

window.addEventListener("online", function() {
    if (typeof showToast === "function") showToast("网络已恢复", "info");
});
window.addEventListener("offline", function() {
    if (typeof showToast === "function") showToast("网络已断开", "warn");
});

// 请求失败自动重试
function fetchWithRetry(url, options, retries) {
    if (retries === undefined) retries = 2;
    return fetch(url, options).catch(function(err) {
        if (retries > 0) {
            return new Promise(function(resolve) {
                setTimeout(function() {
                    resolve(fetchWithRetry(url, options, retries - 1));
                }, 1000);
            });
        }
        throw err;
    });
}

function toggleShortcuts() {
    var panel = document.getElementById("shortcut-panel");
    var overlay = document.getElementById("shortcut-overlay");
    var isOpen = panel.classList.contains("open");
    if (isOpen) {
        panel.classList.remove("open");
        overlay.classList.remove("open");
    } else {
        // Dynamically populate number key shortcuts
        var catTabs = document.querySelectorAll(".cat-tab");
        var catShortcuts = document.getElementById("cat-shortcuts");
        if (catShortcuts && catTabs.length > 0) {
            var html = "";
            for (var i = 0; i < Math.min(catTabs.length, 9); i++) {
                html += '<div class="shortcut-row"><kbd>' + (i + 1) + '</kbd><span>' + catTabs[i].textContent.trim() + '</span></div>';
            }
            catShortcuts.innerHTML = html;
        }
        panel.classList.add("open");
        overlay.classList.add("open");
    }
}

function closeShortcuts() {
    var panel = document.getElementById("shortcut-panel");
    var overlay = document.getElementById("shortcut-overlay");
    if (panel) panel.classList.remove("open");
    if (overlay) overlay.classList.remove("open");
}