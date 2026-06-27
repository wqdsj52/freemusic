// ── 认证功能 ─────────────────────────────────────────

const TOKEN_KEY = "music_token";
const USER_KEY = "music_user";
const RECENT_KEY = "music_recent";
const API = "/api";

let currentTab = "login";

// ── 工具函数 ─────────────────────────────────────────

function debounce(fn, delay) {
    var timer = null;
    return function() {
        var ctx = this, args = arguments;
        clearTimeout(timer);
        timer = setTimeout(function() { fn.apply(ctx, args); }, delay);
    };
}

function throttle(fn, delay) {
    var last = 0;
    return function() {
        var now = Date.now();
        if (now - last >= delay) { last = now; fn.apply(this, arguments); }
    };
}

// 存储配额检测
function checkStorageQuota() {
    var total = 0;
    for (var i = 0; i < localStorage.length; i++) {
        total += localStorage.getItem(localStorage.key(i)).length;
    }
    var limitMB = 5; // typical limit
    var usedMB = total / 1048576;
    if (usedMB > limitMB * 0.8) {
        showToast("存储空间已使用 " + usedMB.toFixed(1) + "MB，建议清理旧数据", "warn");
    }
}

// 全量数据备份
function backupAllData() {
    var data = {
        version: "2.0",
        backupDate: new Date().toISOString(),
        playlists: JSON.parse(localStorage.getItem("music_playlists") || "[]"),
        favorites: JSON.parse(localStorage.getItem("music_favorites") || "[]"),
        recent: JSON.parse(localStorage.getItem("music_recent") || "[]"),
        settings: {
            theme: localStorage.getItem("music_theme") || "dark",
            accent: localStorage.getItem("music_accent") || "#1db954",
            volume: localStorage.getItem("music_volume") || "70",
        },
        stats: JSON.parse(localStorage.getItem("music_stats") || "{}"),
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "FreeMusic_backup_" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("数据备份完成", "info");
}

function restoreAllData(input) {
    var file = input.files[0];
    if (!file) return;
    if (!confirm("恢复数据将覆盖当前数据，确定继续？")) { input.value = ""; return; }
    var reader = new FileReader();
    reader.onload = function(e) {
        try {
            var data = JSON.parse(e.target.result);
            if (data.playlists) localStorage.setItem("music_playlists", JSON.stringify(data.playlists));
            if (data.favorites) localStorage.setItem("music_favorites", JSON.stringify(data.favorites));
            if (data.recent) localStorage.setItem("music_recent", JSON.stringify(data.recent));
            if (data.settings) {
                if (data.settings.theme) localStorage.setItem("music_theme", data.settings.theme);
                if (data.settings.accent) localStorage.setItem("music_accent", data.settings.accent);
                if (data.settings.volume) localStorage.setItem("music_volume", data.settings.volume);
            }
            if (data.stats) localStorage.setItem("music_stats", JSON.stringify(data.stats));
            showToast("数据恢复成功，请刷新页面", "info");
            setTimeout(function() { window.location.reload(); }, 1500);
        } catch(err) {
            showToast("备份文件无效", "error");
        }
    };
    reader.readAsText(file);
    input.value = "";
}

// Initialize storage check
setTimeout(checkStorageQuota, 3000);

if (window.location.pathname === "/" || window.location.pathname === "/login") {
    initLoginPage();
}

function initLoginPage() {
    const tabs = document.querySelectorAll(".login-tab");
    const form = document.getElementById("auth-form");
    const submitBtn = document.getElementById("submit-btn");
    const confirmGroup = document.getElementById("confirm-group");
    const errorMsg = document.getElementById("error-msg");

    tabs.forEach(tab => {
        tab.addEventListener("click", () => {
            tabs.forEach(t => t.classList.remove("active"));
            tab.classList.add("active");
            currentTab = tab.dataset.tab;
            submitBtn.textContent = currentTab === "login" ? "登录" : "注册";
            confirmGroup.style.display = currentTab === "register" ? "block" : "none";
            errorMsg.textContent = "";
        });
    });

    form.addEventListener("submit", async (e) => {
        e.preventDefault(); errorMsg.textContent = "";
        const username = document.getElementById("username").value.trim();
        const password = document.getElementById("password").value.trim();
        try {
            if (currentTab === "login") {
                const res = await fetch(API + "/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
                const data = await res.json();
                if (!res.ok) { errorMsg.textContent = data.error; return; }
                localStorage.setItem(TOKEN_KEY, data.token);
                localStorage.setItem(USER_KEY, data.username);
                window.location.href = "/home";
            } else {
                const confirm = document.getElementById("confirm-password").value.trim();
                if (password !== confirm) { errorMsg.textContent = "两次密码不一致"; return; }
                const res = await fetch(API + "/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
                const data = await res.json();
                if (!res.ok) { errorMsg.textContent = data.error; return; }
                // Auto-login after successful registration
                const loginRes = await fetch(API + "/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
                const loginData = await loginRes.json();
                if (loginRes.ok) {
                    localStorage.setItem(TOKEN_KEY, loginData.token);
                    localStorage.setItem(USER_KEY, loginData.username);
                    window.location.href = "/home";
                } else {
                    document.getElementById("error-msg").className = "success-msg";
                    errorMsg.textContent = "注册成功，请登录";
                    tabs.forEach(t => t.classList.remove("active"));
                    tabs[0].classList.add("active");
                    currentTab = "login"; submitBtn.textContent = "登录"; confirmGroup.style.display = "none";
                }
            }
        } catch (err) { errorMsg.textContent = "网络错误"; }
    });
}

// ── 主界面逻辑 ─────────────────────────────────────────

let currentToken, currentUser, songList = [], currentIndex = -1, activeCategory = "hot";
let currentSong = null;
let isPlaying = false;
let audioObj = null;
let playlistQueue = [];  // 播放列表队列


// ── PWA Service Worker ────────────────────────────────────────
if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/static/sw.js").then(function(reg) {
        console.log("SW registered");
    }).catch(function(err) {
        console.log("SW failed:", err);
    });
}

function checkAuth() {
    currentToken = localStorage.getItem(TOKEN_KEY);
    currentUser = localStorage.getItem(USER_KEY);
    if (!currentToken) { window.location.href = "/login"; return false; }
    return true;
}
function getHeaders() {
    return { "Authorization": "Bearer " + currentToken, "Content-Type": "application/json" };
}


// ── 个人中心 ─────────────────────────────────────────

function toggleProfile() {
    const panel = document.getElementById("profile-panel");
    const overlay = document.getElementById("profile-overlay");
    const isOpen = panel.classList.toggle("open");
    overlay.classList.toggle("open");
    if (isOpen) {
        loadPlaylists();  // ensure playlists are loaded
        refreshProfileStats();
        var sv = document.getElementById("setting-volume");
        if (sv) sv.value = Math.round(volume * 100);
        document.getElementById("setting-vol-val").textContent = Math.round(volume * 100) + "%";
    }
}

function queueClick() {
    loadQueue();
    toggleQueuePanel();
}

function refreshProfileStats() {
    document.getElementById("profile-avatar").textContent = currentUser ? currentUser[0].toUpperCase() : "?";
    document.getElementById("profile-name").textContent = currentUser || "";
    document.getElementById("stat-favs").textContent = getFavorites().length;
    document.getElementById("stat-recent").textContent = getRecentSongs().length;
    const pl = playlists.length > 0 ? (playlists.find(p => p.id === activePlaylistId) || playlists[0]) : { songs: [] };
    document.getElementById("stat-queue").textContent = pl.songs ? pl.songs.length : 0;

    // Update listening stats
    updateListeningStats();

    // Render playlist list in profile
    const plContainer = document.getElementById("profile-playlists");
    if (!plContainer) return;
    if (playlists.length === 0) {
        plContainer.innerHTML = '<div class="profile-playlist-empty">暂无歌单</div>';
    } else {
        plContainer.innerHTML = playlists.map(p =>
            `<div class="profile-playlist-item" onclick="toggleProfile();switchPlaylist('${p.id}');toggleQueuePanel()">` +
            '<span class="pp-icon">📋</span>' +
            '<div class="pp-info"><div class="pp-name">' + p.name + '</div><div class="pp-count">' + p.songs.length + ' 首</div></div>' +
            '</div>'
        ).join("");
    }

    // Update play mode display
    updateSettingModeDisplay();
}

function updateSettingModeDisplay() {
    const el = document.getElementById("setting-mode");
    if (!el) return;
    const modes = ["顺序播放", "单曲循环", "随机播放"];
    el.textContent = modes[typeof playMode !== 'undefined' ? playMode : 0] || "顺序播放";
}

function updateDefaultVolume(val) {
    volume = val / 100;
    if (audioObj) audioObj.volume = volume;
    document.getElementById("setting-vol-val").textContent = val + "%";
    document.getElementById("vol-slider").value = val;
    localStorage.setItem("music_volume", val);
}

// Init volume from storage
(function() {
    var savedVol = localStorage.getItem("music_volume");
    if (savedVol) {
        volume = parseInt(savedVol) / 100;
        if (audioObj) audioObj.volume = volume;
        var vs = document.getElementById("vol-slider");
        if (vs) vs.value = savedVol;
    }
})();

// ── 深浅主题 ─────────────────────────────────────────

const THEME_KEY = "music_theme";

function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light") {
        document.body.classList.add("light");
        const toggle = document.getElementById("theme-toggle");
        if (toggle) toggle.checked = false;
    }
}

// ── 主题色自定义 ─────────────────────────────────────

const ACCENT_KEY = "music_accent";
const DEFAULT_ACCENT = "#1db954";

function initAccentColor() {
    var saved = localStorage.getItem(ACCENT_KEY) || DEFAULT_ACCENT;
    applyAccentColor(saved);
    var picker = document.getElementById("accent-picker");
    if (picker) picker.value = saved;
    var label = document.getElementById("accent-picker-label");
    if (label) label.textContent = saved;
}

function updateAccentColor(hex) {
    applyAccentColor(hex);
    localStorage.setItem(ACCENT_KEY, hex);
    var label = document.getElementById("accent-picker-label");
    if (label) label.textContent = hex;
}

function applyAccentColor(hex) {
    var root = document.documentElement;
    root.style.setProperty("--accent", hex);
    var hover = lightenHex(hex, 15);
    root.style.setProperty("--accent-hover", hover);
}

function lightenHex(hex, percent) {
    var num = parseInt(hex.replace("#", ""), 16);
    var r = Math.min(255, (num >> 16) + percent);
    var g = Math.min(255, ((num >> 8) & 0x00FF) + percent);
    var b = Math.min(255, (num & 0x0000FF) + percent);
    return "#" + (0x1000000 + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

// ── 缓存管理 ─────────────────────────────────────────

function clearAllCache() {
    if (!confirm("确定清除所有缓存数据？\n这将移除歌单缓存和歌词缓存，但不影响你的歌单、收藏和设置。")) return;
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.startsWith("cache_") || k.startsWith("lyrics_")) keys.push(k);
    }
    keys.forEach(function(k) { localStorage.removeItem(k); });
    showToast("已清除 " + keys.length + " 项缓存", "info");
}

// ── 首次使用提示 ─────────────────────────────────────

function showWelcomeTip() {
    var seen = localStorage.getItem("welcome_seen");
    if (seen) return;
    var tip = document.getElementById("welcome-tip");
    if (tip) {
        tip.style.display = "flex";
        setTimeout(function() { tip.classList.add("show"); }, 500);
        setTimeout(function() { closeWelcomeTip(); }, 10000);
    }
}

function closeWelcomeTip() {
    var tip = document.getElementById("welcome-tip");
    if (tip) { tip.classList.remove("show"); setTimeout(function() { tip.style.display = "none"; }, 300); }
    localStorage.setItem("welcome_seen", "1");
}

setTimeout(showWelcomeTip, 2000);

initAccentColor();

// ── 听歌统计 ─────────────────────────────────────────

const STATS_KEY = "music_stats";

function getStats() {
    try { return JSON.parse(localStorage.getItem(STATS_KEY) || '{"total":0,"today":0,"todayDate":"","artists":{}}'); }
    catch(e) { return { total: 0, today: 0, todayDate: "", artists: {} }; }
}

function recordPlay() {
    var stats = getStats();
    stats.total++;
    var today = new Date().toDateString();
    if (stats.todayDate !== today) { stats.today = 0; stats.todayDate = today; }
    stats.today++;
    if (currentSong && currentSong.artists) {
        var artist = currentSong.artists.split(",")[0].trim();
        stats.artists[artist] = (stats.artists[artist] || 0) + 1;
    }
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
}

function updateListeningStats() {
    var stats = getStats();
    var total = document.getElementById("psm-total");
    var today = document.getElementById("psm-today");
    var artists = document.getElementById("psm-artists");
    if (total) total.textContent = stats.total || 0;
    if (today) today.textContent = stats.today || 0;
    if (artists) artists.textContent = Object.keys(stats.artists || {}).length;
}

// Record play on successful song load (hook into playSong)
// Already have addToRecent, add recordPlay there

// ── 主题预设 ─────────────────────────────────────────

var THEME_PRESETS = {
    default: "#1db954",
    sunset: "#e67e22",
    ocean: "#3498db",
    rose: "#e91e63",
    forest: "#27ae60",
    violet: "#8e44ad",
};

function applyThemePreset(name) {
    var color = THEME_PRESETS[name] || THEME_PRESETS.default;
    updateAccentColor(color);
    var picker = document.getElementById("accent-picker");
    if (picker) picker.value = color;
    var label = document.getElementById("accent-picker-label");
    if (label) label.textContent = color;
    // Update active button
    document.querySelectorAll(".theme-preset-btn").forEach(function(b) { b.classList.remove("active"); });
    var btns = document.querySelectorAll(".theme-preset-btn");
    var names = Object.keys(THEME_PRESETS);
    for (var i = 0; i < btns.length; i++) {
        if (names[i] === name) btns[i].classList.add("active");
    }
    showToast("主题色: " + color, "info");
}

function toggleTheme() {
    const isLight = document.body.classList.toggle("light");
    localStorage.setItem(THEME_KEY, isLight ? "light" : "dark");
    document.getElementById("theme-toggle").checked = !isLight;
}

initTheme();

if (window.location.pathname === "/home") {
    if (checkAuth()) initMainPage();
}

async function initMainPage() {
    window.__LOG && __LOG("initMainPage start");
    try { document.getElementById("user-name").textContent = currentUser; } catch(e) {}
    try { document.getElementById("user-avatar").textContent = currentUser[0].toUpperCase(); } catch(e) {}
    try { loadQueue(); } catch(e) {}
    try { loadCategories(); } catch(e) {}
    try { loadSongsByCategory("hot"); } catch(e) {}
    try { initWheelScroll(); } catch(e) {}
    // Auto-resume disabled to avoid browser autoplay block
    // setTimeout(function() {
    //     try { if (typeof resumeLastPlay === "function") resumeLastPlay(); } catch(e) {}
    // }, 1500);
}

// Toast 提示
function showToast(msg, type) {
    const container = document.getElementById("toast-container");
    if (!container) return;

    // Limit to 3 toasts
    const existing = container.querySelectorAll(".toast-item");
    if (existing.length >= 3) {
        var oldest = existing[existing.length - 1];
        oldest.classList.add("out");
        setTimeout(() => oldest.remove(), 300);
    }

    const toast = document.createElement("div");
    toast.className = "toast-item " + (type || "");
    toast.textContent = msg;
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add("out");
        setTimeout(() => toast.remove(), 300);
    }, 2500);
}

// ── 分类标签滚轮滚动 ─────────────────────────────────

function initWheelScroll() {
    const tabs = document.getElementById("cat-tabs");
    tabs.addEventListener("wheel", (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            tabs.scrollLeft += e.deltaY;
        }
    }, { passive: false });
}

// ── 分类标签 ──────────────────────────────────────────


async function loadCategories() {
    try {
        const res = await fetch(API + "/categories", { headers: getHeaders() });
        const data = await res.json();

        // 插入本地分类
        const localCats = [
            { slug: "recommend", name: "日推", icon: "🎯" },
            { slug: "toplist", name: "排行榜", icon: "🏆" },
            { slug: "plaza", name: "歌单广场", icon: "🏪" },
            { slug: "recent", name: "最近播放", icon: "🕐" },
            { slug: "favorites", name: "我喜欢", icon: "❤️" }
        ];
        const allCats = [
            ...data.categories.slice(0, 1),  // 热门
            ...localCats,
            ...data.categories.slice(1)       // 其余
        ];

        const tabs = document.getElementById("cat-tabs");
        tabs.innerHTML = allCats.map(c =>
            `<span class="cat-tab${c.slug === activeCategory ? " active" : ""}" data-slug="${c.slug}" onclick="switchCategory('${c.slug}')">${c.icon} ${c.name}</span>`
        ).join("");
        setTimeout(updateCatArrows, 100);
    } catch (e) { /* silent */ }
}

function scrollCats(direction) {
    const tabs = document.getElementById("cat-tabs");
    const scrollAmount = 200;
    tabs.scrollBy({ left: direction * scrollAmount, behavior: "smooth" });
    setTimeout(updateCatArrows, 350);
}

function updateCatArrows() {
    const tabs = document.getElementById("cat-tabs");
    const left = document.getElementById("cat-arrow-left");
    const right = document.getElementById("cat-arrow-right");
    if (!tabs || !left || !right) return;
    const canScrollLeft = tabs.scrollLeft > 2;
    const canScrollRight = tabs.scrollLeft < tabs.scrollWidth - tabs.clientWidth - 2;
    left.style.opacity = canScrollLeft ? "1" : "0.35";
    left.style.pointerEvents = canScrollLeft ? "auto" : "none";
    right.style.opacity = canScrollRight ? "1" : "0.35";
    right.style.pointerEvents = canScrollRight ? "auto" : "none";
}

document.addEventListener("DOMContentLoaded", () => {
    const tabs = document.getElementById("cat-tabs");
    if (tabs) {
        tabs.addEventListener("scroll", updateCatArrows);
        new ResizeObserver(updateCatArrows).observe(tabs);
    }
});

let categoryLoading = false;
var switchCategory = debounce(function _switchCategory(slug) {
    if (categoryLoading) return;
    categoryLoading = true;
    activeCategory = slug;
    document.querySelectorAll(".cat-tab").forEach(t => t.classList.remove("active"));
    const tab = document.querySelector(`.cat-tab[data-slug="${slug}"]`);
    if (tab) {
        tab.classList.add("active");
        tab.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }

    // 隐藏搜索过滤标签
    var sf = document.getElementById("search-filters");
    if (sf) sf.style.display = "none";
    document.getElementById("search-input").value = "";
    document.getElementById("search-clear").style.display = "none";

    try {
        if (slug === "recent") {
            loadRecentSongs();
        } else if (slug === "favorites") {
            loadFavorites();
        } else if (slug === "recommend") {
            loadRecommend();
        } else if (slug === "toplist") {
            loadToplist();
        } else if (slug === "plaza") {
            loadPlaylistPlaza();
        } else {
            loadSongsByCategory(slug);
        }
    } finally {
        setTimeout(() => { categoryLoading = false; }, 300);
    }
}, 200);

function showSkeletons(count = 12) {
    const grid = document.getElementById("song-grid");
    grid.innerHTML = '<div class="skeleton-grid">' + Array(count).fill(0).map(() =>
        '<div class="skeleton-card"><div class="skeleton-cover"></div><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>'
    ).join("") + '</div>';
}

async function refreshHotCache() {
    try {
        var res = await fetch(API + "/hot-songs", { headers: getHeaders() });
        var data = await res.json();
        localStorage.setItem("cache_hot_songs", JSON.stringify({ songs: data.songs || [], ts: Date.now() }));
    } catch(e) {}
}

async function loadRecommend() {
    const grid = document.getElementById("song-grid");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");
    showSkeletons();
    document.getElementById("loading").style.display = "none";
    count.textContent = "";

    try {
        const res = await fetch(API + "/recommend", { headers: getHeaders() });
        if (res.status === 401) { logout(); return; }
        const data = await res.json();
        title.textContent = "🎯 每日推荐";
        songList = data.songs || [];
        count.textContent = songList.length + " 首";
        renderSongGrid(grid, songList);
    } catch (err) {
        grid.innerHTML = '<div class="loading">加载失败，请重试</div>';
    }
}

// ── 歌单广场 ─────────────────────────────────────────

async function loadPlaylistPlaza() {
    const grid = document.getElementById("song-grid");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");
    showSkeletons();
    document.getElementById("loading").style.display = "none";
    count.textContent = "";

    try {
        const res = await fetch(API + "/playlists/hot", { headers: getHeaders() });
        if (res.status === 401) { logout(); return; }
        const data = await res.json();
        const playlists = data.playlists || [];
        title.textContent = "🏪 歌单广场";
        count.textContent = playlists.length + " 个精选歌单";
        grid.innerHTML = playlists.map(pl => `
            <div class="plaza-card" onclick="openPlaylistDetail(${pl.id}, '${(pl.name || "").replace(/'/g, "\'")}')">
                <div class="plaza-cover-wrap">
                    <img class="plaza-cover" src="${pl.cover}?param=200y200" alt="${pl.name}" loading="lazy"
                         onerror="this.style.display='none'">
                    <span class="plaza-count">${pl.trackCount}首 · ${formatPlayCount(pl.playCount)}</span>
                </div>
                <div class="plaza-name">${pl.name}</div>
                <div class="plaza-creator">by ${pl.creator}</div>
            </div>
        `).join("");
    } catch (err) {
        grid.innerHTML = '<div class="loading">加载失败</div>';
    }
}

function formatPlayCount(n) {
    if (n >= 100000000) return (n / 100000000).toFixed(1) + "亿";
    if (n >= 10000) return (n / 10000).toFixed(1) + "万";
    return n.toString();
}

async function openPlaylistDetail(id, name) {
    showSkeletons();
    try {
        const res = await fetch(API + "/playlist/" + id, { headers: getHeaders() });
        const data = await res.json();
        songList = data.songs || [];
        document.getElementById("section-title").textContent = "📋 " + (data.playlist ? data.playlist.name : name);
        document.getElementById("song-count").textContent = songList.length + " 首";
        renderSongGrid(document.getElementById("song-grid"), songList);
        document.querySelectorAll(".cat-tab").forEach(t => t.classList.remove("active"));
    } catch (e) {}
}

async function loadToplist() {
    const grid = document.getElementById("song-grid");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");
    showSkeletons();
    document.getElementById("loading").style.display = "none";
    count.textContent = "";

    try {
        const res = await fetch(API + "/toplist", { headers: getHeaders() });
        if (res.status === 401) { logout(); return; }
        const data = await res.json();
        const lists = data.toplists || [];
        currentToplists = lists;
        title.textContent = "🏆 排行榜";
        count.textContent = lists.length + " 个榜单";

        // Render top list as cards
        grid.innerHTML = lists.map((tl, i) => {
            const songsPreview = tl.songs.slice(0, 3).map(s => s.name).join(" / ");
            return `
                <div class="toplist-card" onclick="openToplist(${i})">
                    <div class="toplist-cover-wrap">
                        <img class="toplist-cover" src="${tl.cover}?param=200y200" alt="${tl.name}" loading="lazy"
                             onerror="this.style.display='none'">
                        <span class="toplist-badge">TOP ${i + 1}</span>
                    </div>
                    <div class="toplist-name">${tl.name}</div>
                    <div class="toplist-preview">${songsPreview}</div>
                </div>
            `;
        }).join("");
    } catch (err) {
        grid.innerHTML = '<div class="loading">加载失败，请重试</div>';
    }
}

// Store current toplist data for sub-view
let currentToplists = [];
function openToplist(index) {
    const tl = currentToplists[index];
    if (!tl) return;
    songList = tl.songs;
    document.getElementById("section-title").textContent = "🏆 " + tl.name;
    document.getElementById("song-count").textContent = songList.length + " 首";
    renderSongGrid(document.getElementById("song-grid"), songList);
    document.querySelectorAll(".cat-tab").forEach(t => t.classList.remove("active"));
}

// Also save toplists data when loading
// Patch loadToplist to save data
function patchToplistSave(data) {
    currentToplists = data.toplists || [];
    return data;
}

// ── 无限滚动分页 ──────────────────────────────────────

let pageState = { offset: 0, limit: 30, hasMore: true, loading: false };

function resetPageState() {
    pageState = { offset: 0, limit: 30, hasMore: true, loading: false };
    document.getElementById("load-more-wrap").style.display = "none";
}

function showLoadMore() {
    const wrap = document.getElementById("load-more-wrap");
    wrap.style.display = "block";
    document.getElementById("load-more-btn").style.display = pageState.hasMore ? "inline-block" : "none";
    document.getElementById("load-more-loading").style.display = "none";
    document.getElementById("load-more-end").style.display = pageState.hasMore ? "none" : "block";
}

async function loadMore() {
    if (pageState.loading || !pageState.hasMore) return;
    pageState.loading = true;
    document.getElementById("load-more-btn").style.display = "none";
    document.getElementById("load-more-loading").style.display = "block";

    const slug = activeCategory;
    pageState.offset += pageState.limit;

    try {
        let endpoint;
        if (slug === "hot") endpoint = API + "/hot-songs?offset=" + pageState.offset;
        else if (slug === "recommend") endpoint = API + "/recommend?offset=" + pageState.offset;
        else if (slug === "toplist") { showLoadMore(); pageState.loading = false; return; }
        else endpoint = API + "/category/" + slug + "?offset=" + pageState.offset;

        const res = await fetch(endpoint, { headers: getHeaders() });
        const data = await res.json();
        const newSongs = data.songs || [];
        
        if (newSongs.length < pageState.limit) pageState.hasMore = false;
        
        songList = [...songList, ...newSongs];
        const grid = document.getElementById("song-grid");
        renderSongGrid(grid, songList);
        document.getElementById("song-count").textContent = songList.length + " 首";
    } catch (e) {
        pageState.offset -= pageState.limit;
    }
    
    pageState.loading = false;
    showLoadMore();
}

// 滚动自动加载
let scrollDebounce = null;
document.addEventListener("scroll", () => {
    clearTimeout(scrollDebounce);
    scrollDebounce = setTimeout(() => {
        if (!pageState.hasMore || pageState.loading) return;
        const wrap = document.getElementById("load-more-wrap");
        if (!wrap || wrap.style.display === "none") return;
        const rect = wrap.getBoundingClientRect();
        if (rect.top < window.innerHeight + 200) {
            loadMore();
        }
    }, 200);
}, { passive: true });

async function loadSongsByCategory(slug) {
    window.__LOG && __LOG("loadSongsByCategory: " + slug);
    const grid = document.getElementById("song-grid");
    const loading = document.getElementById("loading");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");

    showSkeletons();
    loading.style.display = "none";
    count.textContent = "";

    resetPageState();
    
    // Check cache for hot songs (30min TTL)
    if (slug === "hot") {
        try {
            var cached = JSON.parse(localStorage.getItem("cache_hot_songs"));
            if (cached && cached.ts && (Date.now() - cached.ts < 1800000) && cached.songs && cached.songs.length > 0) {
                songList = cached.songs;
                pageState.hasMore = songList.length >= pageState.limit;
                title.textContent = "🔥 热门音乐";
                count.textContent = songList.length + " 首";
                loading.style.display = "none";
                renderSongGrid(grid, songList);
                if (slug !== "toplist") showLoadMore();
                // Refresh in background
                refreshHotCache();
                return;
            }
        } catch(e) {}
    }
    
    try {
        let endpoint;
        if (slug === "hot") endpoint = API + "/hot-songs";
        else if (slug === "recommend") endpoint = API + "/recommend";
        else if (slug === "toplist") endpoint = API + "/toplist";
        else endpoint = API + "/category/" + slug;
        const res = await fetch(endpoint, { headers: getHeaders() });
        if (res.status === 401) { logout(); return; }
        const data = await res.json();

        if (data.category) title.textContent = data.category;
        else if (slug === "hot") title.textContent = "🔥 热门音乐";
        songList = data.songs || [];
        if (songList.length >= pageState.limit) pageState.hasMore = true;
        else pageState.hasMore = false;
        count.textContent = songList.length + " 首";
        loading.style.display = "none";
        renderSongGrid(grid, songList);
        if (slug !== "toplist") showLoadMore();
    } catch (err) {
        loading.textContent = "";
        grid.innerHTML = '<div class="empty-results"><div class="empty-icon">😞</div><p>加载失败</p><button class="retry-btn" onclick="loadSongsByCategory(activeCategory)">重试</button></div>';
    }
}

// ── 最近播放 ──────────────────────────────────────────

function getRecentSongs() {
    try {
        const raw = localStorage.getItem(RECENT_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch (e) { return []; }
}

function saveRecentSongs(list) {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 30)));
}

function addToRecent(song) {
    let recent = getRecentSongs();
    recent = recent.filter(s => s.id !== song.id);
    recent.unshift({ id: song.id, name: song.name, artists: song.artists, cover: song.cover, album: song.album, duration: song.duration });
    saveRecentSongs(recent);
}

function loadRecentSongs() {
    const grid = document.getElementById("song-grid");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");
    const loading = document.getElementById("loading");

    loading.style.display = "none";
    var recents = getRecentSongs();
    songList = recents;
    title.textContent = "🕐 最近播放";
    count.innerHTML = recents.length + " 首" +
        (recents.length > 0 ? ' <button class="recent-clear-all" onclick="clearAllRecent()" title="清空记录">清空</button>' : "");

    // Date grouping
    var today = new Date().toDateString();
    var yesterday = new Date(Date.now() - 86400000).toDateString();
    var groups = { today: [], yesterday: [], earlier: [] };
    recents.forEach(function(s) {
        var d = s.playedAt ? new Date(s.playedAt).toDateString() : "";
        if (d === today) groups.today.push(s);
        else if (d === yesterday) groups.yesterday.push(s);
        else groups.earlier.push(s);
    });

    var html = "";
    if (groups.today.length > 0) {
        html += '<div class="recent-group-header">今天</div>';
        html += '<div class="song-grid" style="padding:0 0 16px">';
        groups.today.forEach(function(s, i) { html += renderSongCardHTML(s, songList.indexOf(s)); });
        html += '</div>';
    }
    if (groups.yesterday.length > 0) {
        html += '<div class="recent-group-header">昨天</div>';
        html += '<div class="song-grid" style="padding:0 0 16px">';
        groups.yesterday.forEach(function(s, i) { html += renderSongCardHTML(s, songList.indexOf(s)); });
        html += '</div>';
    }
    if (groups.earlier.length > 0) {
        html += '<div class="recent-group-header">更早</div>';
        html += '<div class="song-grid" style="padding:0 0 16px">';
        groups.earlier.forEach(function(s, i) { html += renderSongCardHTML(s, songList.indexOf(s)); });
        html += '</div>';
    }
    if (!html) html = '<div class="loading">暂无播放记录</div>';
    grid.innerHTML = html;
}

function renderSongCardHTML(s, i) {
    var isPlaying = (currentSong && currentSong.id === s.id);
    return '<div class="song-card' + (isPlaying ? ' playing' : '') + '" data-index="' + i + '" data-id="' + s.id + '" oncontextmenu="showContextMenu(event, ' + i + ')" ondblclick="playSong(' + i + ')">' +
        '<div class="card-actions">' +
        '<button class="card-action-btn fav-card-btn' + (isFavorite(s.id) ? ' liked' : '') + '" onclick="event.stopPropagation();toggleFavorite(songList[' + i + ']);updateFavButton();renderSongGrid(document.getElementById("song-grid"),songList)" title="喜欢">' + (isFavorite(s.id) ? '♥' : '♡') + '</button>' +
        '<button class="card-action-btn" onclick="event.stopPropagation();addToQueue(songList[' + i + '])" title="添加到播放列表">+</button>' +
        '</div>' +
        '<img class="song-cover" src="' + s.cover + '?param=200y200" alt="' + s.name + '" loading="lazy" onerror="this.src=\'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22200%22%3E%3Crect fill=%22%23252525%22 width=%22200%22 height=%22200%22/%3E%3Ctext x=%22100%22 y=%22110%22 text-anchor=%22middle%22 fill=%22%23666%22 font-size=%2236%22%3E🎵%3C/text%3E%3C/svg%3E\'" ' +
        ' onclick="playSong(' + i + ')">' +
        '<div class="song-name" onclick="event.stopPropagation();openDetail(songList[' + i + '])">' + s.name + '</div>' +
        '<div class="song-artist" onclick="event.stopPropagation();openDetail(songList[' + i + '])">' + s.artists + '</div>' +
        '</div>';
}

function clearAllRecent() {
    if (!confirm("确定清空所有播放记录？")) return;
    localStorage.setItem(RECENT_KEY, "[]");
    loadRecentSongs();
    showToast("播放记录已清空", "info");
}

// ── 播放列表 / 队列 ───────────────────────────────────

// ── 多歌单管理 ────────────────────────────────────────

const PLAYLISTS_KEY = "music_playlists";
let playlists = [];        // [{id, name, songs: [...]}]
let activePlaylistId = null;

function loadPlaylists() {
    try {
        const raw = localStorage.getItem(PLAYLISTS_KEY);
        playlists = raw ? JSON.parse(raw) : [];
    } catch (e) { playlists = []; }
    if (playlists.length === 0) {
        playlists = [{ id: "default", name: "默认歌单", songs: [], color: PLAYLIST_COLORS[0] }];
        savePlaylists();
    }
    // Assign colors to playlists missing them
    var changed = false;
    for (var i = 0; i < playlists.length; i++) {
        if (!playlists[i].color) { playlists[i].color = getPlaylistColor(playlists[i].id); changed = true; }
    }
    if (changed) savePlaylists();
    activePlaylistId = playlists[0].id;
}

function savePlaylists() {
    localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(playlists));
}

function getActivePlaylist() {
    return playlists.find(p => p.id === activePlaylistId) || playlists[0];
}

function loadQueue() {
    loadPlaylists();
    renderPlaylistTabs();
    renderQueuePanel();
}

function saveQueue() {
    savePlaylists();
}

function addToQueue(song) {
    const pl = getActivePlaylist();
    pl.songs = pl.songs.filter(s => s.id !== song.id);
    pl.songs.push({ id: song.id, name: song.name, artists: song.artists, cover: song.cover, album: song.album, duration: song.duration });
    savePlaylists();
    renderQueuePanel();
    showToast("已添加到「" + pl.name + "」", "info");
}

function removeFromQueue(index) {
    const pl = getActivePlaylist();
    pl.songs.splice(index, 1);
    savePlaylists();
    renderQueuePanel();
}

function clearCurrentPlaylist() {
    const pl = getActivePlaylist();
    pl.songs = [];
    savePlaylists();
    renderQueuePanel();
    showToast("歌单已清空");
}

function playFromQueue(index) {
    const pl = getActivePlaylist();
    songList = [...pl.songs];
    document.getElementById("section-title").textContent = "📋 " + pl.name;
    document.getElementById("song-count").textContent = songList.length + " 首";
    renderSongGrid(document.getElementById("song-grid"), songList);
    document.querySelectorAll(".cat-tab").forEach(t => t.classList.remove("active"));
    toggleQueuePanel();
    playSong(index);
}

// 歌单排序
let playlistSortMode = 0; // 0=手动, 1=歌名A-Z, 2=最近添加

function cyclePlaylistSort() {
    playlistSortMode = (playlistSortMode + 1) % 3;
    var modes = ["手动排序", "歌名 A-Z", "最近添加"];
    var btn = document.getElementById("queue-sort-btn");
    if (btn) btn.title = modes[playlistSortMode];
    sortAndRenderPlaylist();
}

function sortAndRenderPlaylist() {
    var pl = getActivePlaylist();
    if (!pl) return;
    if (playlistSortMode === 1) {
        pl.songs.sort(function(a, b) { return (a.name || "").localeCompare(b.name || ""); });
    } else if (playlistSortMode === 2) {
        pl.songs.reverse(); // most recently added first
    }
    savePlaylists();
    renderQueuePanel();
}

// 歌单颜色
var PLAYLIST_COLORS = ["#1db954", "#e74c3c", "#3498db", "#f39c12", "#9b59b6", "#1abc9c", "#e67e22", "#2ecc71"];

function getPlaylistColor(id) {
    var idx = 0;
    for (var i = 0; i < id.length; i++) idx = (idx * 31 + id.charCodeAt(i)) & 0x7fffffff;
    return PLAYLIST_COLORS[idx % PLAYLIST_COLORS.length];
}

function createPlaylist() {
    const name = prompt("歌单名称：", "新歌单");
    if (!name || !name.trim()) return;
    const newPl = { id: "pl_" + Date.now(), name: name.trim(), songs: [], color: getPlaylistColor("pl_" + Date.now()) };
    playlists.push(newPl);
    activePlaylistId = newPl.id;
    savePlaylists();
    renderPlaylistTabs();
    renderQueuePanel();
}

function deleteCurrentPlaylist() {
    if (playlists.length <= 1) { showToast("至少保留一个歌单", "warn"); return; }
    if (!confirm("确定删除当前歌单？")) return;
    playlists = playlists.filter(p => p.id !== activePlaylistId);
    activePlaylistId = playlists[0].id;
    savePlaylists();
    renderPlaylistTabs();
    renderQueuePanel();
}

function switchPlaylist(id) {
    activePlaylistId = id;
    savePlaylists();
    renderPlaylistTabs();
    renderQueuePanel();
}

function renderPlaylistTabs() {
    const container = document.getElementById("playlist-tabs");
    if (!container) return;
    container.innerHTML = playlists.map(p =>
        `<span class="playlist-tab-item${p.id === activePlaylistId ? " active" : ""}" onclick="switchPlaylist('${p.id}')" ondblclick="renamePlaylist('${p.id}')" title="双击重命名" style="--pl-color:${p.color || '#1db954'}"><span class="pl-color-dot" style="background:${p.color || '#1db954'}"></span>${p.name} (${p.songs.length})</span>`
    ).join("");
    document.getElementById("btn-delete-list").style.display = playlists.length > 1 ? "inline-block" : "none";
}

function renamePlaylist(id) {
    const pl = playlists.find(p => p.id === id);
    if (!pl) return;
    const name = prompt("重命名歌单：", pl.name);
    if (!name || !name.trim()) return;
    pl.name = name.trim();
    savePlaylists();
    renderPlaylistTabs();
    renderQueuePanel();
}

function renderQueuePanel() {
    const list = document.getElementById("queue-list");
    const summary = document.getElementById("queue-summary");
    const pl = getActivePlaylist();

    if (!pl || pl.songs.length === 0) {
        list.innerHTML = '<div class="empty-state" style="padding:40px 20px"><p>歌单为空</p><span style="font-size:12px">点击歌曲的 + 按钮添加</span></div>';
        summary.textContent = "";
        return;
    }

    let totalDur = 0;
    list.innerHTML = pl.songs.map((s, i) => {
        totalDur += s.duration || 0;
        const isPlaying = (typeof currentSong !== "undefined" && currentSong && currentSong.id === s.id);
        return `
            <div class="queue-item${isPlaying ? " playing" : ""}" draggable="true" data-qi="${i}"
                 oncontextmenu="queueContextMenu(event, ${i})"
                 ondragstart="queueDragStart(event, ${i})"
                 ondragover="queueDragOver(event)"
                 ondragenter="queueDragEnter(event)"
                 ondragleave="queueDragLeave(event)"
                 ondrop="queueDrop(event, ${i})"
                 ondragend="queueDragEnd(event)"
                 ondblclick="playFromQueue(${i})">
                <span class="qi-drag-handle" title="拖拽排序">⠿</span>
                <img class="qi-cover" src="${s.cover}?param=80y80" loading="lazy" onerror="this.style.display='none'">
                <div class="qi-info">
                    <div class="qi-name">${isPlaying ? '<span class="playing-indicator">▶ </span>' : ''}${s.name}</div>
                    <div class="qi-artist">${s.artists}</div>
                </div>
                <button class="qi-remove" onclick="event.stopPropagation();removeFromQueue(${i})" title="移除">✕</button>
            </div>
        `;
    }).join("");

    const mins = Math.floor(totalDur / 60000);
    summary.textContent = mins > 0 ? `共 ${mins} 分钟 · ${pl.songs.length} 首` : `${pl.songs.length} 首`;
}

// ── 拖拽排序 ──────────────────────────────────────────

let dragSrcIndex = null;

function queueDragStart(e, index) {
    dragSrcIndex = index;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", index);
    e.currentTarget.classList.add("dragging");
    // 设置拖拽图像
    var img = e.currentTarget.querySelector(".qi-cover");
    if (img) {
        var ghost = img.cloneNode(true);
        ghost.style.width = "48px";
        ghost.style.height = "48px";
        ghost.style.position = "absolute";
        ghost.style.top = "-1000px";
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 24, 24);
        setTimeout(() => ghost.remove(), 0);
    }
}

function queueDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
}

function queueDragEnter(e) {
    e.preventDefault();
    e.currentTarget.classList.add("drag-over");
}

function queueDragLeave(e) {
    e.currentTarget.classList.remove("drag-over");
}

function queueDrop(e, targetIndex) {
    e.preventDefault();
    e.currentTarget.classList.remove("drag-over");
    if (dragSrcIndex === null || dragSrcIndex === targetIndex) return;

    const pl = getActivePlaylist();
    const item = pl.songs.splice(dragSrcIndex, 1)[0];
    pl.songs.splice(targetIndex, 0, item);
    savePlaylists();
    renderQueuePanel();
    dragSrcIndex = null;
}

function queueDragEnd(e) {
    e.currentTarget.classList.remove("dragging");
    document.querySelectorAll(".queue-item.drag-over").forEach(el => el.classList.remove("drag-over"));
    dragSrcIndex = null;
}

// ── 导入导出 ─────────────────────────────────────────

function exportPlaylist() {
    var pl = getActivePlaylist();
    if (!pl || pl.songs.length === 0) { showToast("歌单为空，无法导出", "warn"); return; }
    var data = JSON.stringify({ name: pl.name, songs: pl.songs, exportedAt: new Date().toISOString() }, null, 2);
    var blob = new Blob([data], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = (pl.name || "歌单") + ".json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("歌单已导出", "info");
}

function importPlaylist(input) {
    var file = input.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function(e) {
        try {
            var data = JSON.parse(e.target.result);
            if (!data.songs || !Array.isArray(data.songs)) { showToast("无效的歌单文件", "error"); return; }
            var name = data.name || "导入的歌单";
            var newPl = { id: "pl_" + Date.now(), name: name, songs: data.songs, color: getPlaylistColor("pl_" + Date.now()) };
            playlists.push(newPl);
            activePlaylistId = newPl.id;
            savePlaylists();
            renderPlaylistTabs();
            renderQueuePanel();
            showToast("已导入 " + data.songs.length + " 首歌曲", "info");
        } catch(err) {
            showToast("文件解析失败", "error");
        }
    };
    reader.readAsText(file);
    input.value = "";
}

// 歌单内搜索
function filterPlaylistItems() {
    var query = document.getElementById("playlist-search").value.toLowerCase().trim();
    var items = document.querySelectorAll(".queue-item");
    items.forEach(function(item) {
        var name = (item.querySelector(".qi-name") || {}).textContent || "";
        var artist = (item.querySelector(".qi-artist") || {}).textContent || "";
        if (!query || name.toLowerCase().includes(query) || artist.toLowerCase().includes(query)) {
            item.style.display = "";
        } else {
            item.style.display = "none";
        }
    });
}

function toggleQueuePanel() {
    const panel = document.getElementById("queue-panel");
    const overlay = document.getElementById("queue-overlay");
    const btn = document.getElementById("queue-btn");
    const isOpen = panel.classList.toggle("open");
    overlay.classList.toggle("open");
    if (isOpen) {
        btn.classList.add("active");
        renderPlaylistTabs();
        renderQueuePanel();
        var ps = document.getElementById("playlist-search");
        if (ps) { ps.style.display = "block"; ps.value = ""; }
    } else {
        btn.classList.remove("active");
        var ps2 = document.getElementById("playlist-search");
        if (ps2) ps2.style.display = "none";
    }
}


// ── 我喜欢 / 收藏 ─────────────────────────────────────

const FAV_KEY = "music_favorites";

function getFavorites() {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); }
    catch (e) { return []; }
}

function saveFavorites(list) {
    localStorage.setItem(FAV_KEY, JSON.stringify(list));
}

function isFavorite(songId) {
    return getFavorites().some(f => f.id === songId);
}

function toggleFavorite(song) {
    let favs = getFavorites();
    const idx = favs.findIndex(f => f.id === song.id);
    if (idx >= 0) {
        favs.splice(idx, 1);
    } else {
        favs.unshift({ id: song.id, name: song.name, artists: song.artists, cover: song.cover, album: song.album, duration: song.duration });
    }
    saveFavorites(favs);
    updateFavButton();
    // Refresh grid heart icons
    const grid = document.getElementById("song-grid");
    if (grid.innerHTML) renderSongGrid(grid, songList);
    return idx < 0; // true=added
}

function toggleFavoriteCurrent() {
    if (!currentSong) return;
    const added = toggleFavorite(currentSong);
    showToast(added ? "已添加到我" + "喜欢" : "已取消喜欢", "info");
}

function updateFavButton() {
    const btn = document.getElementById("fav-btn");
    if (!btn || !currentSong) return;
    const liked = isFavorite(currentSong.id);
    btn.classList.toggle("liked", liked);
    btn.title = liked ? "取消喜欢" : "添加到我喜欢";
    const icon = btn.querySelector(".fav-icon");
    if (icon) icon.textContent = liked ? "♥" : "♡";
}

function loadFavorites() {
    const grid = document.getElementById("song-grid");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");
    document.getElementById("loading").style.display = "none";
    songList = getFavorites();
    title.textContent = "❤️ 我喜欢";
    count.textContent = songList.length + " 首";
    renderSongGrid(grid, songList);
}

// ── 歌曲卡片渲染 ──────────────────────────────────────

function renderSongGrid(container, songs) {
    if (!songs || songs.length === 0) {
        container.innerHTML = '<div class="empty-results"><div class="empty-icon">🎵</div><p>暂无歌曲</p><span>试试搜索其他关键词或切换分类</span></div>';
        return;
    }
    container.innerHTML = songs.map((s, i) => {
        const isPlaying = (currentSong && currentSong.id === s.id);
        const escaped = JSON.stringify(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
        return `
            <div class="song-card${isPlaying ? " playing" : ""}" data-index="${i}" data-id="${s.id}" oncontextmenu="showContextMenu(event, ${i})" ondblclick="playSong(${i})">
                <div class="card-actions">
                    <button class="card-action-btn fav-card-btn${isFavorite(s.id) ? " liked" : ""}" onclick="event.stopPropagation();toggleFavorite(songList[${i}]);updateFavButton();renderSongGrid(document.getElementById('song-grid'),songList)" title="喜欢">${isFavorite(s.id) ? "♥" : "♡"}</button>
                    <button class="card-action-btn" onclick="event.stopPropagation();addToQueue(songList[${i}])" title="添加到播放列表">+</button>
                </div>
                <img class="song-cover" src="${s.cover}?param=200y200" alt="${s.name}" loading="lazy"
                     onerror="this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22200%22%3E%3Crect fill=%22%23252525%22 width=%22200%22 height=%22200%22/%3E%3Ctext x=%22100%22 y=%22110%22 text-anchor=%22middle%22 fill=%22%23666%22 font-size=%2236%22%3E🎵%3C/text%3E%3C/svg%3E'"
                     onclick="playSong(${i})">
                <div class="song-name" onclick="event.stopPropagation();openDetail(songList[${i}])">${s.name}</div>
                <div class="song-artist" onclick="event.stopPropagation();openDetail(songList[${i}])">${s.artists}</div>
            </div>
        `;
    }).join("");
}

function markSongUnavailable(index) {
    const card = document.querySelector(`.song-card[data-index="${index}"]`);
    if (card && !card.classList.contains("unavailable")) {
        card.classList.add("unavailable");
        const badge = document.createElement("span");
        badge.className = "unavailable-badge";
        badge.textContent = "无版权";
        card.appendChild(badge);
    }
}

// ── 搜索 ──────────────────────────────────────────────

const SEARCH_HISTORY_KEY = "music_search_history";
const MAX_SEARCH_HISTORY = 10;

function getSearchHistory() {
    try { return JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || "[]"); }
    catch (e) { return []; }
}

function saveSearchHistory(history) {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history.slice(0, MAX_SEARCH_HISTORY)));
}

function addSearchHistory(query) {
    let history = getSearchHistory();
    history = history.filter(h => h !== query);
    history.unshift(query);
    saveSearchHistory(history);
}

function showSearchHistory() {
    const dropdown = document.getElementById("search-dropdown");
    const historySection = document.getElementById("search-history-section");
    const suggestionsSection = document.getElementById("search-suggestions-section");
    const history = getSearchHistory();
    const input = document.getElementById("search-input");

    if (!input.value.trim() && history.length > 0) {
        const list = document.getElementById("search-history-list");
        list.innerHTML = history.map((q, i) => `
            <div class="search-dropdown-item" onclick="selectSearchHistory('${q.replace(/'/g, "\'")}')">
                <span class="sd-icon">🕐</span>
                <span class="sd-text">${q}</span>
                <span class="sd-remove" onclick="event.stopPropagation();removeSearchHistory(${i})">✕</span>
            </div>
        `).join("");
        historySection.style.display = "block";
        dropdown.style.display = "block";
    } else if (input.value.trim()) {
        historySection.style.display = "none";
        showSearchSuggestions();
    } else {
        dropdown.style.display = "none";
    }
}

function selectSearchHistory(query) {
    document.getElementById("search-input").value = query;
    hideSearchDropdown();
    searchSongs();
}

function removeSearchHistory(index) {
    let history = getSearchHistory();
    history.splice(index, 1);
    saveSearchHistory(history);
    showSearchHistory();
}

function clearSearchHistory(e) {
    e.stopPropagation();
    saveSearchHistory([]);
    document.getElementById("search-dropdown").style.display = "none";
}

function hideSearchDropdown() {
    document.getElementById("search-dropdown").style.display = "none";
}

let searchSuggestTimeout = null;
function showSearchSuggestions() {
    clearTimeout(searchSuggestTimeout);
    const query = document.getElementById("search-input").value.trim();
    const clearBtn = document.getElementById("search-clear");
    clearBtn.style.display = query ? "flex" : "none";
    
    if (!query) {
        showSearchHistory();
        return;
    }

    searchSuggestTimeout = setTimeout(async () => {
        try {
            const res = await fetch(API + "/search?q=" + encodeURIComponent(query) + "&limit=6", { headers: getHeaders() });
            const data = await res.json();
            const songs = data.songs || [];
            const dropdown = document.getElementById("search-dropdown");
            const suggestionsSection = document.getElementById("search-suggestions-section");
            const historySection = document.getElementById("search-history-section");

            if (songs.length > 0) {
                const list = document.getElementById("search-suggestions-list");
                list.innerHTML = songs.slice(0, 6).map(s => `
                    <div class="search-dropdown-item" onclick="selectSearchSuggestion('${s.name.replace(/'/g, "\'")}', '${(s.artists || "").replace(/'/g, "\'")}')">
                        <span class="sd-icon">🎵</span>
                        <span class="sd-text">${s.name} — ${s.artists || ""}</span>
                    </div>
                `).join("");
                suggestionsSection.style.display = "block";
            } else {
                suggestionsSection.style.display = "none";
            }
            historySection.style.display = "none";
            dropdown.style.display = "block";
        } catch (e) {
            // silent
        }
    }, 300);
}

function selectSearchSuggestion(name, artists) {
    document.getElementById("search-input").value = name;
    hideSearchDropdown();
    searchSongs();
}

function clearSearchInput() {
    const input = document.getElementById("search-input");
    input.value = "";
    document.getElementById("search-clear").style.display = "none";
    hideSearchDropdown();
    input.focus();
}

let currentSearchQuery = "";
let currentSearchType = 1;

async function searchSongs() {
    const query = document.getElementById("search-input").value.trim();
    if (!query) return;
    currentSearchQuery = query;
    currentSearchType = 1;
    addSearchHistory(query);
    hideSearchDropdown();
    document.querySelectorAll(".cat-tab").forEach(t => t.classList.remove("active"));

    // Show filter tabs
    document.getElementById("search-filters").style.display = "flex";
    document.querySelectorAll(".search-filter").forEach(f => f.classList.remove("active"));
    document.querySelector('.search-filter[data-type="1"]').classList.add("active");

    await performSearch(query, 1);
}

async function performSearch(query, type) {
    const grid = document.getElementById("song-grid");
    const title = document.getElementById("section-title");
    const count = document.getElementById("song-count");
    const loading = document.getElementById("loading");
    showSkeletons();
    loading.style.display = "none";
    count.textContent = "";
    title.textContent = "🔍 搜索: " + query;

    resetPageState();
    try {
        const res = await fetch(API + "/search?q=" + encodeURIComponent(query) + "&type=" + type, { headers: getHeaders() });
        const data = await res.json();

        if (type === 1) {
            // Songs
            songList = data.songs || [];
            count.textContent = songList.length + " 首";
            renderSongGrid(grid, songList);
        } else if (type === 100) {
            // Artists
            const artists = data.artists || [];
            count.textContent = artists.length + " 位艺术家";
            grid.innerHTML = artists.map(a => `
                <div class="artist-card" onclick="searchArtistSongs('${a.name.replace(/'/g, "\'")}', ${a.id})">
                    <img class="artist-cover" src="${a.picUrl}?param=200y200" alt="${a.name}" loading="lazy"
                         onerror="this.style.display='none'">
                    <div class="artist-name">${a.name}</div>
                    <div class="artist-meta">${a.albumSize || 0} 张专辑</div>
                </div>
            `).join("");
        } else if (type === 10) {
            // Albums
            const albums = data.albums || [];
            count.textContent = albums.length + " 张专辑";
            grid.innerHTML = albums.map(a => `
                <div class="album-card" onclick="searchAlbumSongs(${a.id}, '${(a.name || "").replace(/'/g, "\'")}')">
                    <img class="album-cover" src="${a.picUrl}?param=200y200" alt="${a.name}" loading="lazy"
                         onerror="this.style.display='none'">
                    <div class="album-card-name">${a.name}</div>
                    <div class="album-card-artist">${a.artist ? a.artist.name : ""}</div>
                </div>
            `).join("");
        }
    } catch (err) {
        grid.innerHTML = '<div class="loading">搜索失败 <button class="retry-btn" style="margin-left:8px" onclick="searchSongs()">重试</button></div>';
    }
}

function filterSearch(type, btn) {
    if (currentSearchType === type) return;
    currentSearchType = type;
    document.querySelectorAll(".search-filter").forEach(f => f.classList.remove("active"));
    btn.classList.add("active");
    if (currentSearchQuery) performSearch(currentSearchQuery, type);
}

async function searchArtistSongs(name, artistId) {
    document.getElementById("search-input").value = name;
    document.getElementById("search-filters").style.display = "none";
    try {
        const res = await fetch(API + "/artist/" + artistId, { headers: getHeaders() });
        const data = await res.json();
        songList = data.songs || [];
        document.getElementById("section-title").textContent = "👤 " + (data.artist ? data.artist.name : name);
        document.getElementById("song-count").textContent = songList.length + " 首";
        renderSongGrid(document.getElementById("song-grid"), songList);
    } catch (e) {}
}

async function searchAlbumSongs(albumId, name) {
    document.getElementById("search-filters").style.display = "none";
    try {
        const res = await fetch(API + "/album/" + albumId, { headers: getHeaders() });
        const data = await res.json();
        songList = data.songs || [];
        document.getElementById("section-title").textContent = "💿 " + (data.album ? data.album.name : name);
        document.getElementById("song-count").textContent = songList.length + " 首";
        renderSongGrid(document.getElementById("song-grid"), songList);
    } catch (e) {}
}

async function searchSongs_deprecated() { /* placeholder, not used */ }

// ── 歌曲详情面板 ─────────────────────────────────────

let detailSong = null;

function openDetail(song) {
    detailSong = song;
    document.getElementById("detail-overlay").classList.add("open");
    document.getElementById("detail-panel").classList.add("open");
    document.getElementById("detail-cover").src = (song.cover || "") + "?param=400y400";
    document.getElementById("detail-name").textContent = song.name;
    document.getElementById("detail-artist").textContent = song.artists;
    document.getElementById("detail-album").textContent = song.album || "未知专辑";
    document.getElementById("detail-duration").textContent = formatTime(song.duration || 0);

    const favBtn = document.getElementById("detail-fav-btn");
    const liked = isFavorite(song.id);
    favBtn.textContent = liked ? "♥" : "♡";
    favBtn.classList.toggle("liked", liked);

    // Show/hide MV button
    var mvBtn = document.getElementById("detail-mv-btn");
    if (mvBtn) mvBtn.style.display = "inline-flex";

    // Load related songs and comments
    loadRelatedSongs(song);
    loadComments(song);
}

function closeDetail() {
    document.getElementById("detail-overlay").classList.remove("open");
    document.getElementById("detail-panel").classList.remove("open");
}

async function loadComments(song) {
    const list = document.getElementById("detail-comments-list");
    list.innerHTML = '<div class="loading" style="padding:20px">加载中...</div>';

    try {
        const songId = song.matchedId || song.id;
        const res = await fetch(API + "/song/comments/" + songId, { headers: getHeaders() });
        const data = await res.json();

        const hotComments = data.hotComments || [];
        const comments = data.comments || [];
        const all = [...hotComments, ...comments];

        if (all.length === 0) {
            list.innerHTML = '<div class="loading" style="padding:20px;color:var(--text-dim)">暂无评论</div>';
            return;
        }

        list.innerHTML = all.map(c => `
            <div class="comment-item">
                <img class="comment-avatar" src="${c.avatar}?param=64y64" alt="" loading="lazy"
                     onerror="this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22%3E%3Ccircle cx=%2216%22 cy=%2216%22 r=%2216%22 fill=%22%23333%22/%3E%3C/svg%3E'">
                <div class="comment-body">
                    <div class="comment-nick">${c.nickname}</div>
                    <div class="comment-text">${c.content}</div>
                    <div class="comment-meta">
                        ${c.likedCount > 0 ? '<span class="comment-likes">👍 ' + c.likedCount + '</span>' : ''}
                        <span class="comment-time">${timeAgo(c.time)}</span>
                    </div>
                </div>
            </div>
        `).join("");
    } catch (e) {
        list.innerHTML = '<div class="loading" style="padding:20px;color:var(--text-dim)">评论加载失败</div>';
    }
}

function timeAgo(timestamp) {
    const diff = Date.now() - timestamp;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "刚刚";
    if (mins < 60) return mins + " 分钟前";
    const hours = Math.floor(mins / 60);
    if (hours < 24) return hours + " 小时前";
    const days = Math.floor(hours / 24);
    if (days < 30) return days + " 天前";
    const months = Math.floor(days / 30);
    return months + " 个月前";
}

async function loadRelatedSongs(song) {
    const list = document.getElementById("detail-related-list");
    const title = document.querySelector("#detail-related-section .detail-section-title");
    list.innerHTML = '<div class="loading" style="padding:20px">加载中...</div>';

    // Try similar songs endpoint first
    try {
        const songId = song.matchedId || song.id;
        const simRes = await fetch(API + "/song/similar/" + songId, { headers: getHeaders() });
        const simData = await simRes.json();
        if (simData.songs && simData.songs.length > 0) {
            if (title) title.textContent = "🎧 相似歌曲";
            renderRelatedSongs(simData.songs.slice(0, 8));
            return;
        }
    } catch (e) {}

    // Fallback: artist songs
    if (!song.artist_id || song.artist_id === 0) {
        try {
            const res = await fetch(API + "/search?q=" + encodeURIComponent(song.artists.split(",")[0].trim()) + "&limit=10", { headers: getHeaders() });
            const data = await res.json();
            const songs = (data.songs || []).filter(s => s.id !== song.id).slice(0, 8);
            if (title) title.textContent = "👤 同艺术家";
            renderRelatedSongs(songs);
        } catch (e) {
            list.innerHTML = '<div class="loading">暂无相关歌曲</div>';
        }
        return;
    }

    try {
        const res = await fetch(API + "/artist/" + song.artist_id, { headers: getHeaders() });
        const data = await res.json();
        const songs = (data.songs || []).filter(s => s.id !== song.id).slice(0, 8);
        if (title) title.textContent = "👤 同艺术家";
        renderRelatedSongs(songs);
    } catch (e) {
        list.innerHTML = '<div class="loading">暂无相关歌曲</div>';
    }
}

function renderRelatedSongs(songs) {
    const list = document.getElementById("detail-related-list");
    if (songs.length === 0) {
        list.innerHTML = '<div class="loading" style="padding:20px">暂无相关歌曲</div>';
        return;
    }
    list.innerHTML = songs.map(s => `
        <div class="detail-related-item" onclick="playDetailRelated(${s.id})">
            <img src="${s.cover}?param=80y80" alt="" loading="lazy" onerror="this.style.display='none'">
            <div class="detail-related-info">
                <div class="detail-related-name">${s.name}</div>
                <div class="detail-related-artist">${s.artists}</div>
            </div>
            <span style="color:var(--text-dim);font-size:11px">${formatTime(s.duration||0)}</span>
        </div>
    `).join("");
}

async function playDetailRelated(songId) {
    // Find the song in the current list or load it
    const existing = songList.find(s => s.id === songId);
    if (existing) {
        const idx = songList.indexOf(existing);
        closeDetail();
        playSong(idx);
    } else {
        try {
            const res = await fetch(API + "/search?q=" + encodeURIComponent(songId) + "&limit=1", { headers: getHeaders() });
            // Actually, we need the song URL. Let's try to play it directly.
            // Just add to songList and play
            showToast("正在加载...", "info");
        } catch (e) {}
    }
}

function playDetailSong() {
    if (!detailSong) return;
    const existing = songList.find(s => s.id === detailSong.id);
    if (existing) {
        closeDetail();
        playSong(songList.indexOf(existing));
    } else {
        songList.unshift(detailSong);
        closeDetail();
        playSong(0);
    }
}

function toggleDetailFavorite() {
    if (!detailSong) return;
    const added = toggleFavorite(detailSong);
    const btn = document.getElementById("detail-fav-btn");
    btn.textContent = added ? "♥" : "♡";
    btn.classList.toggle("liked", added);
    showToast(added ? "已添加到我喜欢" : "已取消喜欢", "info");
}

function addDetailToQueue() {
    if (!detailSong) return;
    addToQueue(detailSong);
}

// ── MV 播放 ─────────────────────────────────────────

async function openMV() {
    if (!detailSong) return;
    const songId = detailSong.matchedId || detailSong.id;
    const overlay = document.getElementById("mv-overlay");
    const video = document.getElementById("mv-video");
    const loading = document.getElementById("mv-loading");
    const error = document.getElementById("mv-error");

    overlay.classList.add("open");
    loading.style.display = "flex";
    error.style.display = "none";
    video.style.display = "none";
    document.getElementById("mv-name").textContent = detailSong.name;
    document.getElementById("mv-artist").textContent = detailSong.artists;

    try {
        const res = await fetch(API + "/song/mv/" + songId, { headers: getHeaders() });
        const data = await res.json();
        if (data.url) {
            video.src = data.url;
            video.style.display = "block";
            loading.style.display = "none";
            video.play();
            // Pause audio while MV is playing
            if (audioObj && isPlaying) {
                audioObj.pause();
                isPlaying = false;
                updatePlayButton();
            }
        } else {
            loading.style.display = "none";
            error.style.display = "flex";
        }
    } catch (e) {
        loading.style.display = "none";
        error.style.display = "flex";
    }
}

function closeMV(e) {
    if (e && e.target !== document.getElementById("mv-overlay")) return;
    var overlay = document.getElementById("mv-overlay");
    var video = document.getElementById("mv-video");
    overlay.classList.remove("open");
    video.pause();
    video.src = "";
    video.style.display = "none";
}

function shareCurrentSong() {
    if (!detailSong) return;
    const text = "正在听: " + detailSong.name + " - " + detailSong.artists;
    if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => showToast("已复制到剪贴板", "info"));
    } else {
        showToast(text, "info");
    }
}

function openArtistPage() {
    if (!detailSong || !detailSong.artist_id) return;
    closeDetail();
    // Search by artist name
    document.getElementById("search-input").value = detailSong.artists.split(",")[0].trim();
    searchSongs();
}

function openAlbumPage() {
    if (!detailSong || !detailSong.album_id) return;
    closeDetail();
    document.getElementById("search-input").value = detailSong.album || "";
    searchSongs();
}

// ── 右键菜单 ──────────────────────────────────────────

let contextMenuTarget = null;

function showContextMenu(e, songIndex) {
    e.preventDefault();
    contextMenuTarget = songIndex;
    // Remove existing menu
    var old = document.getElementById("ctx-menu");
    if (old) old.remove();

    const song = songList[songIndex];
    const menu = document.createElement("div");
    menu.id = "ctx-menu";
    menu.className = "ctx-menu";
    menu.innerHTML = `
        <div class="ctx-item" onclick="ctxPlay()">▶ 播放</div>
        <div class="ctx-item" onclick="ctxDetail()">ℹ 查看详情</div>
        <div class="ctx-sep"></div>
        <div class="ctx-item" onclick="ctxAddQueue()">+ 添加到歌单</div>
        <div class="ctx-item" onclick="ctxToggleFav()">${isFavorite(song.id) ? "♥" : "♡"} ${isFavorite(song.id) ? "取消喜欢" : "我喜欢"}</div>
        <div class="ctx-sep"></div>
        <div class="ctx-item" onclick="ctxSearchArtist()">👤 搜索艺术家</div>
    `;

    // Position menu
    menu.style.left = Math.min(e.clientX, window.innerWidth - 180) + "px";
    menu.style.top = Math.min(e.clientY, window.innerHeight - 280) + "px";
    document.body.appendChild(menu);

    // Close on outside click
    setTimeout(() => {
        document.addEventListener("click", closeContextMenu, { once: true });
        document.addEventListener("contextmenu", closeContextMenu, { once: true });
    }, 10);
}

function queueContextMenu(e, qi) {
    e.preventDefault();
    e.stopPropagation();
    var old = document.getElementById("ctx-menu");
    if (old) old.remove();

    var menu = document.createElement("div");
    menu.id = "ctx-menu";
    menu.className = "ctx-menu";
    menu.innerHTML = '<div class="ctx-item" onclick="playFromQueue(' + qi + ');closeContextMenu()">▶ 播放</div>' +
        '<div class="ctx-item" onclick="ctxToggleFav()">♡ 我喜欢</div>' +
        '<div class="ctx-sep"></div>' +
        '<div class="ctx-item" onclick="removeFromQueue(' + qi + ');closeContextMenu()">✕ 从歌单移除</div>';

    // Set favorite state
    var pl = getActivePlaylist();
    if (pl && pl.songs[qi]) {
        var song = pl.songs[qi];
        var item = menu.querySelector('.ctx-item:nth-child(2)');
        if (item && isFavorite(song.id)) {
            item.textContent = '♥ 取消喜欢';
            item.style.color = '#e74c3c';
        }
    }

    menu.style.left = Math.min(e.clientX, window.innerWidth - 180) + "px";
    menu.style.top = Math.min(e.clientY, window.innerHeight - 200) + "px";
    document.body.appendChild(menu);

    setTimeout(function() {
        document.addEventListener("click", closeContextMenu, { once: true });
        document.addEventListener("contextmenu", closeContextMenu, { once: true });
    }, 10);
}

function closeContextMenu() {
    var m = document.getElementById("ctx-menu");
    if (m) m.remove();
    contextMenuTarget = null;
}

function ctxPlay() {
    closeContextMenu();
    if (contextMenuTarget !== null) playSong(contextMenuTarget);
}
function ctxDetail() {
    closeContextMenu();
    if (contextMenuTarget !== null) openDetail(songList[contextMenuTarget]);
}
function ctxAddQueue() {
    closeContextMenu();
    if (contextMenuTarget !== null) addToQueue(songList[contextMenuTarget]);
}
function ctxToggleFav() {
    if (contextMenuTarget !== null) toggleFavorite(songList[contextMenuTarget]);
    closeContextMenu();
}
function ctxSearchArtist() {
    closeContextMenu();
    if (contextMenuTarget !== null) {
        const song = songList[contextMenuTarget];
        document.getElementById("search-input").value = song.artists.split(",")[0].trim();
        searchSongs();
    }
}

// ── 登出 ──────────────────────────────────────────────

function logout() {
    if (!confirm("确定要退出登录吗？")) return;
    clearResumeState();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    window.location.href = "/login";
}

// 返回顶部按钮显示/隐藏
var _backTopHandler = function() {
    var btn = document.getElementById("back-to-top");
    if (!btn) return;
    if (window.scrollY > 400) btn.classList.add("visible");
    else btn.classList.remove("visible");
};
window.addEventListener("scroll", _backTopHandler, { passive: true });
