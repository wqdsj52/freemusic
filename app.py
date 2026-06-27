# -*- coding: utf-8 -*-
import os, json, hashlib, datetime, sqlite3
import requests, jwt
from functools import wraps
from flask import Flask, request, jsonify, send_from_directory, g

app = Flask(__name__)
app.config["SECRET_KEY"] = "music-app-secret-key-2026"
DATABASE = os.path.join(os.path.dirname(__file__), "music.db")

def get_db():
    db = getattr(g, "_database", None)
    if db is None:
        db = g._database = sqlite3.connect(DATABASE, check_same_thread=False)
        db.row_factory = sqlite3.Row
    return db

def init_db():
    db = sqlite3.connect(DATABASE)
    db.execute("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)")
    db.commit()
    db.close()

@app.teardown_appcontext
def close_db(exception):
    db = getattr(g, "_database", None)
    if db is not None: db.close()

def create_token(user_id, username):
    payload = {"user_id": user_id, "username": username, "exp": datetime.datetime.utcnow() + datetime.timedelta(days=7)}
    return jwt.encode(payload, app.config["SECRET_KEY"], algorithm="HS256")

def token_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get("Authorization", "").replace("Bearer ", "")
        if not token: return jsonify({"error": "请先登录"}), 401
        try:
            data = jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])
            db = get_db()
            user = db.execute("SELECT * FROM users WHERE id=?", (data["user_id"],)).fetchone()
            if not user: return jsonify({"error": "用户不存在"}), 401
            g.current_user = user
        except jwt.ExpiredSignatureError: return jsonify({"error": "登录已过期"}), 401
        except jwt.InvalidTokenError: return jsonify({"error": "无效令牌"}), 401
        return f(*args, **kwargs)
    return decorated

def hash_password(password):
    return hashlib.sha256(password.encode()).hexdigest()

MUSIC_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
    "Referer": "https://music.163.com/",
}
MUSIC_API = "https://music.163.com/api"

def parse_tracks(tracks, limit=50):
    songs = []
    for track in tracks[:limit]:
        # Cover: playlist API uses album.picUrl, v3/song/detail uses al.picUrl
        cover = track.get("album", {}).get("picUrl", "") or track.get("al", {}).get("picUrl", "")
        artists_list = track.get("artists", []) or track.get("ar", [])
        album_data = track.get("album", {}) or track.get("al", {})
        songs.append({
            "id": track["id"],
            "name": track["name"],
            "artists": ", ".join(a["name"] for a in artists_list),
            "artist_id": artists_list[0]["id"] if artists_list else 0,
            "album": album_data.get("name", ""),
            "album_id": album_data.get("id", 0),
            "cover": cover,
            "duration": track.get("duration", 0) or track.get("dt", 0),
        })
    return songs

def get_playlist_tracks(playlist_id):
    resp = requests.get(f"{MUSIC_API}/playlist/detail?id={playlist_id}", headers=MUSIC_HEADERS, timeout=10)
    return resp.json().get("result", {}).get("tracks", [])

def resolve_song_url(song_id):
    """Try to get a playable URL. Returns (url, matched_id, alt_info, free). alt_info={'name','artists'} or None."""
    # Try primary URL
    url, ok = _try_song_url(song_id)
    if url:
        return url, song_id, None, True

    # Try to find alternative version via search
    try:
        info_resp = requests.get(
            f"https://music.163.com/api/v3/song/detail?c=[{{id:{song_id}}}]",
            headers=MUSIC_HEADERS, timeout=5
        )
        info_data = info_resp.json()
        songs = info_data.get("songs", [])
        if songs:
            name = songs[0].get("name", "")
            artist = ""
            ar = songs[0].get("ar", [])
            if ar:
                artist = ar[0].get("name", "")
            if name:
                query = name + " " + artist if artist else name
                search_resp = requests.get(
                    f"{MUSIC_API}/search/get?s={query}&type=1&limit=10",
                    headers=MUSIC_HEADERS, timeout=8
                )
                search_data = search_resp.json()
                results = search_data.get("result", {}).get("songs", [])
                for alt in results[:5]:
                    if alt["id"] == song_id:
                        continue
                    alt_url, _ = _try_song_url(alt["id"])
                    if alt_url:
                        alt_info = {
                            "name": alt.get("name", ""),
                            "artists": ", ".join(a["name"] for a in alt.get("artists", [])),
                            "cover": alt.get("album", {}).get("picUrl", "") or ""
                        }
                        return alt_url, alt["id"], alt_info, True
    except Exception:
        pass

    return None, song_id, None, False

def _try_song_url(song_id):
    """Try to get a playable URL for a single song ID."""
    try:
        resp = requests.get(
            f"{MUSIC_API}/song/enhance/player/url?id={song_id}&ids=[{song_id}]&br=320000",
            headers=MUSIC_HEADERS, timeout=8
        )
        data = resp.json()
        info = data.get("data", [{}])[0]
        if info.get("code") == 200 and info.get("url"):
            return info["url"], True
    except Exception:
        pass
    return None, False

# ── 认证 API ─────────────────────────────────────────────

@app.route("/api/register", methods=["POST"])
def register():
    data = request.get_json()
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    if len(username) < 2 or len(username) > 20:
        return jsonify({"error": "用户名需 2-20 个字符"}), 400
    if len(password) < 6:
        return jsonify({"error": "密码至少 6 位"}), 400
    db = get_db()
    exists = db.execute("SELECT id FROM users WHERE username=?", (username,)).fetchone()
    if exists: return jsonify({"error": "用户名已被注册"}), 400
    db.execute("INSERT INTO users (username, password) VALUES (?, ?)", (username, hash_password(password)))
    db.commit()
    return jsonify({"message": "注册成功"}), 201

@app.route("/api/login", methods=["POST"])
def login():
    data = request.get_json()
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    db = get_db()
    user = db.execute("SELECT * FROM users WHERE username=? AND password=?", (username, hash_password(password))).fetchone()
    if not user: return jsonify({"error": "用户名或密码错误"}), 400
    token = create_token(user["id"], user["username"])
    return jsonify({"token": token, "username": user["username"]})

@app.route("/api/user/info", methods=["GET"])
@token_required
def user_info():
    return jsonify({"username": g.current_user["username"], "created_at": g.current_user["created_at"]})

# ── 音乐 API ─────────────────────────────────────────────

@app.route("/api/hot-songs", methods=["GET"])
@token_required
def hot_songs():
    try:
        tracks = get_playlist_tracks(3778678)
        songs = parse_tracks(tracks, 30)
        return jsonify({"songs": songs})
    except Exception as e:
        return jsonify({"error": f"获取热门音乐失败: {str(e)}"}), 500

@app.route("/api/song/url/<int:song_id>", methods=["GET"])
@token_required
def song_url(song_id):
    url, matched_id, alt_info, is_free = resolve_song_url(song_id)
    if url:
        return jsonify({"url": url, "id": song_id, "matched_id": matched_id, "alt_info": alt_info, "available": True, "free": is_free})
    return jsonify({"url": None, "id": song_id, "matched_id": song_id, "alt_info": None, "available": False, "reason": "版权限制，暂不可播放"})


@app.route("/api/stream/<int:song_id>", methods=["GET"])
def stream_audio(song_id):
    """代理音频流，绕过网易云 Referer 检查。支持 ?token= 查询参数认证。"""
    token = request.args.get("token", "")
    if not token:
        return jsonify({"error": "请先登录"}), 401
    try:
        data = jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])
        db = get_db()
        user = db.execute("SELECT * FROM users WHERE id=?", (data["user_id"],)).fetchone()
        if not user:
            return jsonify({"error": "用户不存在"}), 401
    except Exception:
        return jsonify({"error": "无效令牌"}), 401

    url, matched_id, alt_info, is_free = resolve_song_url(song_id)
    if not url:
        return jsonify({"error": "无法获取播放地址"}), 404
    try:
        stream_headers = dict(MUSIC_HEADERS)
        stream_headers["Accept"] = "*/*"
        audio_resp = requests.get(url, headers=stream_headers, stream=True, timeout=30)
        if audio_resp.status_code != 200:
            return jsonify({"error": "音频资源不可用"}), 404
        content_type = audio_resp.headers.get("Content-Type", "audio/mpeg")
        content_length = audio_resp.headers.get("Content-Length", "0")
        def generate():
            for chunk in audio_resp.iter_content(chunk_size=8192):
                if chunk:
                    yield chunk
        resp = app.response_class(generate(), status=200, mimetype=content_type,
            headers={"Content-Length": content_length, "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600"})
        return resp
    except Exception as e:
        return jsonify({"error": f"音频流加载失败: {str(e)}"}), 500

@app.route("/api/search", methods=["GET"])
@token_required
def search():
    query = request.args.get("q", "").strip()
    if not query: return jsonify({"songs": []})
    try:
        resp = requests.get(f"{MUSIC_API}/search/get?s={query}&type=1&limit=20", headers=MUSIC_HEADERS, timeout=10)
        results = resp.json().get("result", {}).get("songs", [])
        songs = parse_tracks(results, 20)
        if songs:
            ids_str = ",".join("{" + "id:" + str(s["id"]) + "}" for s in songs)
            detail_resp = requests.get(
                "https://music.163.com/api/v3/song/detail?c=[" + ids_str + "]",
                headers=MUSIC_HEADERS, timeout=8
            )
            detail_songs = detail_resp.json().get("songs", [])
            for ds in detail_songs:
                al = ds.get("al", {})
                if al.get("picUrl"):
                    for s in songs:
                        if s["id"] == ds["id"]:
                            s["cover"] = al["picUrl"]
        return jsonify({"songs": songs})
    except Exception as e:
        return jsonify({"error": f"搜索失败: {str(e)}"}), 500

# ── 音乐大全 / 分类 API ─────────────────────────────────

CATEGORIES = {
    "hot":       {"name": "热门",   "icon": "🔥", "kw": None},
    "huayu":     {"name": "华语",   "icon": "🇨🇳", "kw": "华语经典"},
    "oumei":     {"name": "欧美",   "icon": "���", "kw": "欧美流行"},
    "rihan":     {"name": "日韩",   "icon": "🎌", "kw": "日韩流行"},
    "liuxing":   {"name": "流行",   "icon": "🎤", "kw": "华语流行"},
    "yaogun":    {"name": "摇滚",   "icon": "🎸", "kw": "摇滚乐队"},
    "minyao":    {"name": "民谣",   "icon": "🎻", "kw": "民谣"},
    "dianzi":    {"name": "电子",   "icon": "🎛", "kw": "电子音乐"},
    "shuochang": {"name": "说唱",   "icon": "🎙", "kw": "说唱"},
    "gufeng":    {"name": "古风",   "icon": "🏮", "kw": "古风"},
    "rnb":       {"name": "R&B",    "icon": "🎷", "kw": "R&B"},
    "qingyin":   {"name": "轻音乐", "icon": "🎧", "kw": "纯音乐"},
}

@app.route("/api/recommend", methods=["GET"])
@token_required
def recommend():
    """日推 - 获取精选推荐歌曲"""
    try:
        offset = request.args.get("offset", 0, type=int)
        tracks = get_playlist_tracks(3778678)
        songs_all = parse_tracks(tracks, 80)
        songs = songs_all[offset:offset + 20]
        return jsonify({"category": "🎯 每日推荐", "songs": songs})
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/toplist", methods=["GET"])
@token_required
def toplist():
    """排行榜 - 获取多个榜单"""
    try:
        # 获取官方榜
        resp = requests.get(
            "https://music.163.com/api/toplist/detail",
            headers=MUSIC_HEADERS, timeout=10
        )
        data = resp.json()
        lists = data.get("list", [])[:8]  # 取前8个榜单
        result = []
        for tl in lists:
            tracks = tl.get("tracks", [])[:15]
            if tracks:
                result.append({
                    "id": tl.get("id"),
                    "name": tl.get("name"),
                    "cover": tl.get("coverImgUrl", ""),
                    "songs": parse_tracks(tracks, 15)
                })
        return jsonify({"toplists": result})
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/playlists/hot", methods=["GET"])
@token_required
def hot_playlists():
    """获取精选歌单"""
    try:
        resp = requests.get(
            "https://music.163.com/api/playlist/hot",
            headers=MUSIC_HEADERS, timeout=10
        )
        data = resp.json()
        tags = data.get("tags", [])[:20]
        all_playlists = []
        for tag in tags[:3]:
            try:
                pl_resp = requests.get(
                    f"https://music.163.com/api/top/playlist?cat={tag.get('name', '')}&limit=6&offset=0",
                    headers=MUSIC_HEADERS, timeout=10
                )
                pl_data = pl_resp.json()
                for pl in pl_data.get("playlists", [])[:6]:
                    all_playlists.append({
                        "id": pl.get("id"),
                        "name": pl.get("name", ""),
                        "cover": pl.get("coverImgUrl", ""),
                        "trackCount": pl.get("trackCount", 0),
                        "playCount": pl.get("playCount", 0),
                        "creator": pl.get("creator", {}).get("nickname", ""),
                    })
            except: pass
        # Deduplicate
        seen = set()
        unique = []
        for pl in all_playlists:
            if pl["id"] not in seen:
                seen.add(pl["id"])
                unique.append(pl)
        return jsonify({"playlists": unique[:20]})
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/playlist/<int:pl_id>", methods=["GET"])
@token_required
def playlist_detail(pl_id):
    """获取歌单详情"""
    try:
        tracks = get_playlist_tracks(pl_id)
        resp = requests.get(
            f"https://music.163.com/api/playlist/detail?id={pl_id}",
            headers=MUSIC_HEADERS, timeout=8
        )
        data = resp.json()
        pl = data.get("playlist", {})
        return jsonify({
            "playlist": {
                "id": pl.get("id"),
                "name": pl.get("name", ""),
                "cover": pl.get("coverImgUrl", ""),
                "creator": pl.get("creator", {}).get("nickname", ""),
                "trackCount": pl.get("trackCount", 0),
                "description": pl.get("description", "")[:200],
            },
            "songs": parse_tracks(tracks, 50)
        })
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/categories", methods=["GET"])
@token_required
def categories():
    return jsonify({"categories": [{"slug": k, "name": v["name"], "icon": v["icon"]} for k, v in CATEGORIES.items()]})

@app.route("/api/category/<slug>", methods=["GET"])
@token_required
def category_songs(slug):
    cat = CATEGORIES.get(slug)
    if not cat: return jsonify({"error": "分类不存在"}), 404
    offset = request.args.get("offset", 0, type=int)
    kw = cat.get("kw")
    if kw is None:
        tracks = get_playlist_tracks(3778678)
        songs_all = parse_tracks(tracks, 100)
        return jsonify({"category": cat["name"], "songs": songs_all[offset:offset + 30]})
    try:
        limit = 30
        resp = requests.get(f"{MUSIC_API}/search/get?s={kw}&type=1&limit={limit + offset}", headers=MUSIC_HEADERS, timeout=10)
        results = resp.json().get("result", {}).get("songs", [])
        songs = parse_tracks(results, limit + offset)
        songs = songs[offset:offset + limit]
        if songs:
            ids_str = ",".join("{" + "id:" + str(s["id"]) + "}" for s in songs)
            detail_resp = requests.get(
                "https://music.163.com/api/v3/song/detail?c=[" + ids_str + "]",
                headers=MUSIC_HEADERS, timeout=8
            )
            detail_songs = detail_resp.json().get("songs", [])
            for ds in detail_songs:
                al = ds.get("al", {})
                if al.get("picUrl"):
                    for s in songs:
                        if s["id"] == ds["id"]:
                            s["cover"] = al["picUrl"]
        return jsonify({"category": cat["name"], "songs": songs})
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500


@app.route("/api/artist/<int:artist_id>", methods=["GET"])
@token_required
def artist_songs(artist_id):
    """获取艺术家热门歌曲"""
    try:
        resp = requests.get(
            f"{MUSIC_API}/artist/{artist_id}",
            headers=MUSIC_HEADERS, timeout=10
        )
        data = resp.json()
        hot_songs = data.get("hotSongs", [])
        artist_info = data.get("artist", {})
        return jsonify({
            "artist": {
                "id": artist_info.get("id"),
                "name": artist_info.get("name"),
                "picUrl": artist_info.get("picUrl", ""),
                "albumSize": artist_info.get("albumSize", 0)
            },
            "songs": parse_tracks(hot_songs, 20)
        })
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/album/<int:album_id>", methods=["GET"])
@token_required
def album_detail(album_id):
    """获取专辑详情及歌曲"""
    try:
        resp = requests.get(
            f"{MUSIC_API}/album/{album_id}",
            headers=MUSIC_HEADERS, timeout=10
        )
        data = resp.json()
        album = data.get("album", {})
        songs_data = album.get("songs", [])
        return jsonify({
            "album": {
                "id": album.get("id"),
                "name": album.get("name"),
                "picUrl": album.get("picUrl", ""),
                "artist": album.get("artist", {}).get("name", ""),
                "publishTime": album.get("publishTime", 0)
            },
            "songs": parse_tracks(songs_data, 30)
        })
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/song/mv/<int:song_id>", methods=["GET"])
@token_required
def song_mv(song_id):
    """获取歌曲MV"""
    try:
        # First get song detail to find mv id
        resp = requests.get(
            f"https://music.163.com/api/v3/song/detail?c=[{{'id':{song_id}}}]",
            headers=MUSIC_HEADERS, timeout=8
        )
        songs = resp.json().get("songs", [])
        if not songs:
            return jsonify({"error": "歌曲不存在"}), 404
        
        mv_id = songs[0].get("mv", 0)
        if not mv_id:
            return jsonify({"error": "该歌曲暂无MV"}), 404

        # Get MV detail
        mv_resp = requests.get(
            f"https://music.163.com/api/mv/detail?id={mv_id}",
            headers=MUSIC_HEADERS, timeout=8
        )
        mv_data = mv_resp.json().get("data", {})
        
        # Get MV URL
        url_resp = requests.get(
            f"https://music.163.com/api/song/enhance/play/mv/url?id={mv_id}&r=1080",
            headers=MUSIC_HEADERS, timeout=8
        )
        url_data = url_resp.json().get("data", {})
        
        return jsonify({
            "mv_id": mv_id,
            "name": mv_data.get("name", ""),
            "artist": mv_data.get("artistName", ""),
            "cover": mv_data.get("cover", ""),
            "url": url_data.get("url", ""),
            "duration": mv_data.get("duration", 0),
        })
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/song/similar/<int:song_id>", methods=["GET"])
@token_required
def similar_songs(song_id):
    """获取相似歌曲"""
    try:
        resp = requests.get(
            f"https://music.163.com/api/v1/discovery/simiSong?songid={song_id}",
            headers=MUSIC_HEADERS, timeout=8
        )
        data = resp.json()
        songs_data = data.get("songs", [])
        songs = []
        for s in songs_data[:10]:
            songs.append({
                "id": s.get("id"),
                "name": s.get("name", ""),
                "artists": ", ".join(a.get("name", "") for a in s.get("artists", [])),
                "album": s.get("album", {}).get("name", ""),
                "cover": s.get("album", {}).get("picUrl", ""),
                "duration": s.get("duration", 0),
            })
        return jsonify({"songs": songs})
    except Exception as e:
        return jsonify({"error": f"加载失败: {str(e)}"}), 500

@app.route("/api/song/comments/<int:song_id>", methods=["GET"])
@token_required
def song_comments(song_id):
    """获取歌曲热门评论"""
    try:
        resp = requests.get(
            f"https://music.163.com/api/v1/resource/comments/R_SO_4_{song_id}?limit=20&offset=0",
            headers=MUSIC_HEADERS, timeout=10
        )
        data = resp.json()
        hot_comments = data.get("hotComments", [])
        comments = data.get("comments", [])
        
        def format_comment(c):
            user = c.get("user", {})
            return {
                "id": c.get("commentId"),
                "nickname": user.get("nickname", "匿名"),
                "avatar": user.get("avatarUrl", ""),
                "content": c.get("content", ""),
                "likedCount": c.get("likedCount", 0),
                "time": c.get("time", 0),
            }
        
        return jsonify({
            "hotComments": [format_comment(c) for c in hot_comments],
            "comments": [format_comment(c) for c in comments[:15]],
            "total": data.get("total", 0)
        })
    except Exception as e:
        return jsonify({"error": f"加载评论失败: {str(e)}"}), 500

@app.route("/api/song/lyric/<int:song_id>", methods=["GET"])
@token_required
def song_lyric(song_id):
    try:
        resp = requests.get(
            f"{MUSIC_API}/song/lyric?id={song_id}&lv=1&kv=1&tv=-1",
            headers=MUSIC_HEADERS, timeout=8
        )
        data = resp.json()
        lrc = data.get("lrc", {}).get("lyric", "")
        tlyric = data.get("tlyric", {}).get("lyric", "")  # translated lyric
        return jsonify({"id": song_id, "lyric": lrc, "tlyric": tlyric})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ── 页面路由 ─────────────────────────────────────────────

@app.route("/")
def index():
    return send_from_directory("templates", "login.html")

@app.route("/login")
def login_page():
    return send_from_directory("templates", "login.html")

@app.route("/home")
def home():
    return send_from_directory("templates", "index.html")

@app.route("/static/<path:path>")
def static_files(path):
    return send_from_directory("static", path)

if __name__ == "__main__":
    init_db()
    print("Music App: http://127.0.0.1:5000")
    app.run(host="0.0.0.0", port=5000, debug=True)

