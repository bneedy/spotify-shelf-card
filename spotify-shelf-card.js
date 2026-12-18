class SpotifyShelfCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tab = "all";
    this._q = "";
    this._drawer = false;
    this._move = false;
    this._sig = "";
    this._toast = null;
    this._mounted = false;
    this._drag = new Set();
    this._liveItems = null;
    this._loadingLib = false;
    this._libLoaded = false;
    this._searchTimer = null;
    this._searching = false;
    this._searchRes = null;
    this._searchSeq = 0;
    this._lastActiveAt = 0;
    this._holdTimer = null;
    this._lastHero = null;
    this._lastVolSpks = [];
  }

  setConfig(config) {
    this._config = {
      config_entry_id: "",
      target_helper: "input_select.media_target_speaker",
      quiet_sensor: "binary_sensor.media_quiet_hours_active",
      shuffle_helper: "input_boolean.media_living_room_shuffle",
      repeat_helper: "input_select.media_living_room_repeat",
      recent_entities: [
        "input_text.media_recent_1",
        "input_text.media_recent_2",
        "input_text.media_recent_3",
        "input_text.media_recent_4",
      ],
      play_script: "play_living_room_playlist",
      speakers: [],
      items: [],
      ...(config || {}),
    };
    this._rebuildIndex();
    if (this._mounted) this._renderAll();
  }

  _allItems() {
    return this._liveItems && this._liveItems.length
      ? this._liveItems
      : this._config.items || [];
  }

  _rebuildIndex() {
    this._byId = new Map(this._allItems().map((i) => [i.id, i]));
  }

  _categorize(name) {
    if (/\bradio\b/i.test(name)) return "radios";
    if (
      /\b(mix|hits|random|recently|infinite|favorited|top\s+\d+|all out|dj)\b/i.test(
        name
      )
    )
      return "mixes";
    return "playlists";
  }

  _gradFor(name) {
    const grads = [
      "linear-gradient(135deg,#2b3a4d,#121822)",
      "linear-gradient(135deg,#1f3d3b,#101c1c)",
      "linear-gradient(135deg,#3b2554,#151226)",
      "linear-gradient(135deg,#4a2536,#1b1219)",
      "linear-gradient(135deg,#2c3e2d,#121a13)",
    ];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return grads[h % grads.length];
  }

  async _loadLibrary() {
    if (!this._hass || !this._config.config_entry_id || this._loadingLib) return;
    this._loadingLib = true;
    try {
      const res = await this._hass.callWS({
        type: "call_service",
        domain: "music_assistant",
        service: "get_library",
        service_data: {
          config_entry_id: this._config.config_entry_id,
          media_type: "playlist",
          order_by: "last_played_desc",
          limit: 150,
        },
        return_response: true,
      });
      const raw =
        (res && res.response && res.response.items) ||
        (res && res.items) ||
        [];
      if (Array.isArray(raw) && raw.length) {
        const mapped = [];
        for (const it of raw) {
          const name = (it.name || "").trim();
          const id = it.uri || "";
          if (!name || !id) continue;
          const img = it.image && !it.image.startsWith("http://192.168.") ? it.image : "";
          mapped.push({
            id,
            name,
            category: this._categorize(name),
            image: img,
            grad: this._gradFor(name),
          });
        }
        if (mapped.length) {
          this._liveItems = mapped;
          this._libLoaded = true;
          this._rebuildIndex();
          this._renderList();
        }
      }
    } catch (_e) {
      // Fallback to static config items
    } finally {
      this._loadingLib = false;
    }
  }

  _scheduleSearch(q) {
    clearTimeout(this._searchTimer);
    const trimmed = q.trim();
    if (trimmed.length < 3) {
      this._searching = false;
      this._searchRes = null;
      this._renderList();
      return;
    }
    this._searching = true;
    this._renderList();
    this._searchTimer = setTimeout(() => this._runSearch(trimmed), 380);
  }

  async _runSearch(q) {
    if (!this._hass || !this._config.config_entry_id) return;
    const seq = ++this._searchSeq;
    try {
      const res = await this._hass.callWS({
        type: "call_service",
        domain: "music_assistant",
        service: "search",
        service_data: {
          config_entry_id: this._config.config_entry_id,
          name: q,
          media_type: ["track", "album", "artist", "playlist"],
          limit: 6,
        },
        return_response: true,
      });
      if (seq !== this._searchSeq) return;
      const r = (res && res.response) || res || {};
      this._searchRes = {
        tracks: r.tracks || [],
        albums: r.albums || [],
        artists: r.artists || [],
        playlists: r.playlists || [],
      };
    } catch (_e) {
      if (seq !== this._searchSeq) return;
      this._searchRes = null;
    } finally {
      if (seq === this._searchSeq) {
        this._searching = false;
        this._renderList();
      }
    }
  }

  getCardSize() {
    return 10;
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) this.setConfig({});
    if (!this._mounted) {
      this._mount();
      this._mounted = true;
    }
    if (!this._libLoaded && !this._loadingLib) {
      this._loadLibrary();
    }
    const sig = this._calcSig();
    if (sig !== this._sig) {
      this._sig = sig;
      this._renderAll();
    }
  }

  _o(id) {
    return this._hass && this._hass.states ? this._hass.states[id] : null;
  }

  _s(id) {
    const o = this._o(id);
    return o ? o.state : "";
  }

  _isActiveState(st) {
    return st === "playing" || st === "paused" || st === "buffering";
  }

  _inHoldWindow() {
    return Date.now() - this._lastActiveAt < 5000;
  }

  _bumpHold() {
    this._lastActiveAt = Date.now();
    clearTimeout(this._holdTimer);
    this._holdTimer = setTimeout(() => this._renderAll(), 5100);
  }

  _clearHold() {
    this._lastActiveAt = 0;
    this._lastHero = null;
    this._lastVolSpks = [];
    clearTimeout(this._holdTimer);
  }

  _calcSig() {
    const c = this._config;
    const p = [
      this._s(c.target_helper),
      this._s(c.quiet_sensor),
      this._s(c.shuffle_helper),
      this._s(c.repeat_helper),
    ];
    for (const e of c.recent_entities) p.push(this._s(e));
    for (const s of c.speakers) {
      const o = this._o(s.entity);
      const a = (o && o.attributes) || {};
      const v = a.volume_level != null ? Math.round(a.volume_level * 100) : "";
      p.push(
        (o ? o.state : "") +
          ":" +
          v +
          ":" +
          (a.is_volume_muted ? 1 : 0) +
          ":" +
          (a.media_title || "") +
          ":" +
          (a.media_artist || "") +
          ":" +
          (a.entity_picture_local || "") +
          ":" +
          (s.quiet_toggle ? this._s(s.quiet_toggle) : "")
      );
    }
    return p.join("|");
  }

  _avail() {
    const quiet = this._s(this._config.quiet_sensor) === "on";
    const all = this._config.speakers || [];
    const vis = all.filter(
      (s) => !(quiet && s.quiet_toggle && this._s(s.quiet_toggle) === "on")
    );
    return {
      vis: vis.length ? vis : all.slice(0, 1),
      hidden: all.length - vis.length,
      quiet,
    };
  }

  _sel() {
    const { vis } = this._avail();
    const n = this._s(this._config.target_helper);
    return (
      vis.find((s) => s.name === n) ||
      vis[0] || { name: "Living Room", entity: "media_player.living_room_2" }
    );
  }

  _active() {
    const sel = this._sel();
    const st = this._s(sel.entity);
    if (this._isActiveState(st)) return sel;
    const pl = (this._config.speakers || []).find((s) => {
      const x = this._s(s.entity);
      return x === "playing" || x === "buffering";
    });
    if (pl) return pl;
    const pa = (this._config.speakers || []).find(
      (s) => this._s(s.entity) === "paused"
    );
    return pa || sel;
  }

  _esc(v) {
    return String(v == null ? "" : v).replace(
      /[&<>"']/g,
      (m) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
          m
        ])
    );
  }

  _say(msg) {
    const el = this.shadowRoot.querySelector(".toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(this._toast);
    this._toast = setTimeout(() => el.classList.remove("show"), 2200);
  }

  _play(id, name, mediaType) {
    const mtype = mediaType || "playlist";
    const spk = this._sel();
    this._bumpHold();
    this._say("Playing " + name + " on " + spk.name + "...");
    if (mtype === "playlist" && this._liveItems) {
      const idx = this._liveItems.findIndex((x) => x.id === id);
      if (idx > 0) {
        const [item] = this._liveItems.splice(idx, 1);
        this._liveItems.unshift(item);
        this._renderList();
      }
    }
    this._hass.callService("script", this._config.play_script, {
      media_id: id,
      media_name: name,
      media_type: mtype,
      target_entity: spk.entity,
    });
    if (mtype === "playlist") setTimeout(() => this._loadLibrary(), 3000);
  }

  _pickSpk(name) {
    this._drawer = false;
    this._hass.callService("input_select", "select_option", {
      entity_id: this._config.target_helper,
      option: name,
    });
    this._renderAll();
  }

  _moveTo(spk) {
    this._move = false;
    this._bumpHold();
    this._say("Moving music to " + spk.name + "...");
    this._hass.callService("music_assistant", "transfer_queue", {
      entity_id: spk.entity,
      auto_play: true,
    });
    this._hass.callService("input_select", "select_option", {
      entity_id: this._config.target_helper,
      option: spk.name,
    });
    this._renderAll();
  }

  _eq(cls) {
    return '<span class="' + (cls || "eq") + '"><i></i><i></i><i></i></span>';
  }

  _svg(k) {
    const m = {
      prev: '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
      next: '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
      play: '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
      pause: '<svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>',
      stop: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 6h12v12H6z"/></svg>',
      spot: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.75.75 0 0 1-1 .25c-2.8-1.7-6.3-2.1-10.5-1.15a.75.75 0 0 1-.33-1.46c4.6-1.05 8.5-.6 11.6 1.3a.75.75 0 0 1 .23 1.06zm1.2-2.7a.94.94 0 0 1-1.3.3c-3.2-1.95-8-2.5-11.8-1.37a.94.94 0 1 1-.54-1.8c4.3-1.3 9.6-.67 13.3 1.6a.94.94 0 0 1 .34 1.27zm.1-2.8C14.1 8.6 7.8 8.4 4.2 9.5a1.12 1.12 0 1 1-.65-2.15c4.2-1.27 11.2-1.02 15.6 1.6a1.12 1.12 0 0 1-1.25 1.95z"/></svg>',
      shuf: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>',
      rep: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>',
      rep1: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z"/></svg>',
      vol: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>',
      mute: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>',
      cast: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M21 3H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm0-4v2c4.97 0 9 4.03 9 9h2c0-6.08-4.93-11-11-11z"/></svg>',
      chev: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg>',
      mus: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>',
    };
    return m[k] || "";
  }

  _mount() {
    this.shadowRoot.innerHTML = `<style>
:host{display:block}
ha-card{background:rgba(18,20,26,.62);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,.09);border-radius:22px;padding:14px;color:var(--primary-text-color,#fff);position:relative;overflow:hidden}
.hero{position:relative;border-radius:16px;padding:12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);overflow:hidden;margin-bottom:10px;min-height:148px;box-sizing:border-box}
.hero-bg{position:absolute;inset:-12px;background-size:cover;background-position:center;filter:blur(18px) brightness(.42) saturate(1.2);opacity:0;transition:opacity .35s ease;pointer-events:none}
.hero-bg.on{opacity:1}.hero-in{position:relative;z-index:1}
.htop{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
.hbadge{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--secondary-text-color,#c4c7cc)}
.hact{display:flex;gap:6px}
.mbtn{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:rgba(0,0,0,.3);color:#fff;font-size:11px;font-weight:600;cursor:pointer;text-decoration:none}
.mbtn:active{transform:scale(.95)}.mbtn.sp{border-color:rgba(29,185,84,.45);color:#1DB954}
.trow{display:flex;align-items:center;gap:12px;min-height:76px}
.cov{width:76px;height:76px;border-radius:14px;background-size:cover;background-position:center;background-color:rgba(255,255,255,.08);display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.4);flex-shrink:0;box-shadow:0 4px 14px rgba(0,0,0,.35)}
.tmeta{flex:1;min-width:0}
.ttitle{font-size:15px;font-weight:700;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tart{font-size:12px;line-height:16px;color:rgba(255,255,255,.75);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.tr{display:flex;align-items:center;gap:4px;flex-shrink:0}
.tb{width:34px;height:34px;border-radius:50%;border:none;background:rgba(255,255,255,.1);color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.tb:active{transform:scale(.92)}.tb.pl{width:40px;height:40px;background:#1DB954;color:#0b0e11;box-shadow:0 3px 12px rgba(29,185,84,.4)}
.modes{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:10px}
.md{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;border-radius:999px;border:none;background:rgba(255,255,255,.09);color:rgba(255,255,255,.75);font-size:12px;font-weight:600;cursor:pointer}
.md:active{transform:scale(.96)}.md.on{background:rgba(29,185,84,.24);color:#1DB954}
.vols{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
.vrow{display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:6px 10px}
.vmute{background:none;border:none;color:var(--secondary-text-color,#bbb);cursor:pointer;padding:4px;display:inline-flex;flex-shrink:0}.vmute.m{color:#ff5252}
.vname{font-size:12px;font-weight:600;width:90px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0}
.vsl{flex:1;accent-color:#1DB954;height:6px;cursor:pointer;min-width:60px}
.vpct{font-size:11px;font-weight:600;width:32px;text-align:right;color:var(--secondary-text-color,#bbb);font-variant-numeric:tabular-nums;flex-shrink:0}
.mbar{width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;height:38px;padding:0 12px;border-radius:12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.07);color:var(--primary-text-color,#fff);font-size:12px;font-weight:600;cursor:pointer;margin-bottom:10px}
.mbar.open{border-color:rgba(29,185,84,.5);background:rgba(29,185,84,.12)}
.mleft{display:inline-flex;align-items:center;gap:8px}.chev{display:inline-flex;transition:transform .22s ease;opacity:.75}.open .chev{transform:rotate(180deg)}
.div{height:1px;background:rgba(255,255,255,.08);margin:10px 0}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
.sbtn{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.1);color:var(--primary-text-color,#fff);border-radius:999px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;max-width:56%;min-width:0}
.sbtn.open{border-color:rgba(29,185,84,.65);background:rgba(29,185,84,.14)}
.slbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ssub{color:var(--secondary-text-color,#aaa);font-weight:500}
.dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;background:#777}
.dot.pl{background:#1DB954;box-shadow:0 0 8px #1DB954;animation:pu 1.8s infinite}.dot.pa{background:#ffb300}
.sw{position:relative;flex:1;max-width:165px;min-width:95px}
.si{width:100%;box-sizing:border-box;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:999px;padding:6px 24px 6px 10px;color:var(--primary-text-color,#fff);font-size:12px;outline:none}
.si:focus{border-color:#1DB954;background:rgba(255,255,255,.11)}.si::placeholder{color:var(--secondary-text-color,#9aa0a6)}
.clr{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--secondary-text-color,#aaa);font-size:14px;cursor:pointer;display:none;line-height:1}.clr.v{display:block}
.dw{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .24s ease,opacity .2s ease,margin .2s ease;margin-bottom:0}
.dw.open{grid-template-rows:1fr;opacity:1;margin-bottom:10px}.di{overflow:hidden}
.db{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:9px}
.sg{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;font-size:12px;font-weight:600;background:rgba(255,255,255,.08);border:1px solid transparent;color:var(--primary-text-color,#fff);cursor:pointer}
.chip:active{transform:scale(.95)}.chip.sel{background:rgba(29,185,84,.22);border-color:#1DB954;color:#1DB954}
.qn{margin-top:7px;font-size:11px;color:var(--secondary-text-color,#aaa)}
.tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin-bottom:10px;touch-action:pan-x pan-y}.tabs::-webkit-scrollbar{display:none}
.tab{padding:6px 13px;border-radius:999px;font-size:12px;font-weight:600;border:none;background:rgba(255,255,255,.08);color:var(--primary-text-color,#fff);cursor:pointer;white-space:nowrap;flex-shrink:0}
.tab.on{background:#1DB954;color:#0b0e11}
.sh{display:flex;align-items:center;justify-content:space-between;margin:12px 0 8px}.sh:first-child{margin-top:2px}
.st{font-size:13px;font-weight:700}.shi{font-size:11px;color:var(--secondary-text-color,#9aa0a6)}
.rg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.rt{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.06);border-radius:12px;padding:0 10px 0 0;height:52px;overflow:hidden;cursor:pointer;text-align:left;color:var(--primary-text-color,#fff)}
.rt:active{transform:scale(.97)}.rt.now{border-color:rgba(29,185,84,.65);background:rgba(29,185,84,.13)}
.rth{width:52px;height:52px;flex-shrink:0;background-size:cover;background-position:center;background-color:#242b38}
.rn{font-size:12px;font-weight:600;line-height:1.2;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;flex:1}
.shelf{display:flex;gap:10px;overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch;touch-action:pan-x pan-y;overscroll-behavior-x:contain;scrollbar-width:none;padding:2px 2px 6px;will-change:scroll-position}.shelf::-webkit-scrollbar{display:none}
.sc{width:104px;flex-shrink:0;background:none;border:none;padding:0;text-align:left;color:var(--primary-text-color,#fff);cursor:pointer;transition:transform .14s ease}.sc:active{transform:scale(.95)}
.cg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.cg .sc{width:100%}
.art{width:100%;aspect-ratio:1/1;border-radius:14px;background-size:cover;background-position:center;background-color:#1f2733;position:relative;overflow:hidden;box-shadow:0 4px 12px rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.08)}
.art.now{border:2px solid #1DB954}
.pb{position:absolute;right:6px;bottom:6px;width:28px;height:28px;border-radius:50%;background:#1DB954;color:#0b0e11;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.45)}
.ct{margin-top:6px;font-size:12px;font-weight:600;line-height:1.2;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.tlist{display:flex;flex-direction:column;gap:6px;margin-bottom:8px}
.srow{display:flex;align-items:center;gap:10px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:6px 10px 6px 6px;cursor:pointer;text-align:left;color:var(--primary-text-color,#fff)}
.srow:active{transform:scale(.98)}
.sth{width:42px;height:42px;border-radius:9px;background-size:cover;background-position:center;background-color:#242b38;flex-shrink:0}
.smeta{flex:1;min-width:0}
.snm{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ssb{font-size:11px;color:var(--secondary-text-color,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.emp{text-align:center;padding:18px 8px;font-size:12px;color:var(--secondary-text-color,#9aa0a6)}
.eq{display:inline-flex;align-items:flex-end;gap:2px;height:12px;flex-shrink:0}
.eq i{width:2.5px;background:#1DB954;border-radius:2px;animation:eq .9s ease-in-out infinite}.eq.d i{background:#0b0e11}
.eq i:nth-child(1){height:5px}.eq i:nth-child(2){height:11px;animation-delay:.2s}.eq i:nth-child(3){height:7px;animation-delay:.4s}
@keyframes eq{0%,100%{transform:scaleY(.4)}50%{transform:scaleY(1)}}
@keyframes pu{0%,100%{opacity:1}50%{opacity:.45}}
.toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%) translateY(16px);background:rgba(20,24,30,.95);border:1px solid rgba(29,185,84,.55);color:#fff;padding:8px 14px;border-radius:999px;font-size:12px;font-weight:600;box-shadow:0 6px 20px rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .2s ease,transform .2s ease;z-index:9999;white-space:nowrap}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
</style><ha-card>
<div id="hero"></div><div id="vols"></div><div id="move"></div><div class="div"></div>
<div class="top">
  <button class="sbtn" id="sbtn" type="button"><span class="dot" id="sdot"></span><span class="slbl"><span class="ssub">Play on: </span><span id="snam">Living Room</span></span><span class="chev">${this._svg("chev")}</span></button>
  <div class="sw"><input class="si" id="q" type="text" placeholder="Search Spotify..." autocomplete="off" /><button class="clr" id="clr" type="button">&times;</button></div>
</div>
<div class="dw" id="dw"><div class="di"><div class="db"><div class="sg" id="sg"></div><div class="qn" id="qn" style="display:none"></div></div></div></div>
<div class="tabs" id="tabs"></div><div id="cnt"></div><div class="toast"></div>
</ha-card>`;
    const r = this.shadowRoot;
    r.getElementById("sbtn").addEventListener("click", () => {
      this._drawer = !this._drawer;
      this._renderAll();
    });
    const q = r.getElementById("q"),
      clr = r.getElementById("clr");
    q.addEventListener("input", (e) => {
      this._q = e.target.value || "";
      clr.classList.toggle("v", this._q.length > 0);
      this._scheduleSearch(this._q);
    });
    clr.addEventListener("click", () => {
      this._q = "";
      q.value = "";
      clr.classList.remove("v");
      this._searching = false;
      this._searchRes = null;
      this._renderList();
    });
  }

  _renderHero() {
    const el = this.shadowRoot.getElementById("hero");
    const spk = this._active(),
      o = this._o(spk.entity),
      st = o ? o.state : "off",
      a = (o && o.attributes) || {};
    const liveAct = this._isActiveState(st);
    if (liveAct) this._bumpHold();
    const hold = !liveAct && this._inHoldWindow() && this._lastHero;

    let pl, act, art, title, artist, dispSpk;
    if (liveAct) {
      pl = st === "playing" || st === "buffering";
      act = true;
      art = a.entity_picture_local || a.entity_picture || (this._lastHero && this._lastHero.art) || "";
      title = a.media_title || (this._lastHero && this._lastHero.title) || "Playing";
      artist = a.media_artist || (this._lastHero && this._lastHero.artist) || spk.name;
      dispSpk = spk;
      this._lastHero = { pl, art, title, artist, spk };
    } else if (hold) {
      pl = this._lastHero.pl;
      act = true;
      art = this._lastHero.art;
      title = this._lastHero.title;
      artist = this._lastHero.artist;
      dispSpk = this._lastHero.spk;
    } else {
      pl = false;
      act = false;
      art = "";
      title = "Nothing Playing";
      artist = spk.name;
      dispSpk = spk;
      this._lastHero = null;
    }

    const shuf = this._s(this._config.shuffle_helper) === "on",
      rep = this._s(this._config.repeat_helper) || "all";
    el.innerHTML = `<div class="hero"><div class="hero-bg ${art && act ? "on" : ""}" style="${art && act ? "background-image:url('" + this._esc(art) + "')" : ""}"></div><div class="hero-in">
      <div class="htop"><span class="hbadge"><span class="dot ${pl ? "pl" : act ? "pa" : ""}"></span><span>${this._esc(dispSpk.name)}</span></span>
      <div class="hact">${act ? '<button type="button" class="mbtn" id="hstop">' + this._svg("stop") + "<span>Stop</span></button>" : ""}<a class="mbtn sp" href="spotify://">${this._svg("spot")}<span>Spotify</span></a></div></div>
      <div class="trow"><div class="cov" style="${art && act ? "background-image:url('" + this._esc(art) + "')" : ""}">${art && act ? "" : this._svg("mus")}</div>
      <div class="tmeta"><div class="ttitle">${this._esc(title)}</div><div class="tart">${this._esc(artist)}</div></div>
      <div class="tr"><button type="button" class="tb" id="hpr">${this._svg("prev")}</button><button type="button" class="tb pl" id="hpl">${pl ? this._svg("pause") : this._svg("play")}</button><button type="button" class="tb" id="hnx">${this._svg("next")}</button></div></div>
      <div class="modes"><button type="button" class="md ${shuf ? "on" : ""}" id="msh">${this._svg("shuf")}<span>Shuffle</span></button><button type="button" class="md ${rep === "all" ? "on" : ""}" id="mal">${this._svg("rep")}<span>Loop All</span></button><button type="button" class="md ${rep === "one" ? "on" : ""}" id="mon">${this._svg("rep1")}<span>Loop 1</span></button></div>
    </div></div>`;
    const b = (id, fn) => {
      const n = el.querySelector("#" + id);
      if (n) n.addEventListener("click", fn);
    };
    b("hstop", () => {
      this._clearHold();
      this._hass.callService("media_player", "media_stop", {
        entity_id: dispSpk.entity,
      });
      this._renderAll();
    });
    b("hpr", () => {
      this._bumpHold();
      this._hass.callService("media_player", "media_previous_track", {
        entity_id: dispSpk.entity,
      });
    });
    b("hpl", () =>
      this._hass.callService("media_player", "media_play_pause", {
        entity_id: dispSpk.entity,
      })
    );
    b("hnx", () => {
      this._bumpHold();
      this._hass.callService("media_player", "media_next_track", {
        entity_id: dispSpk.entity,
      });
    });
    b("msh", () =>
      this._hass.callService("script", "toggle_living_room_shuffle", {})
    );
    b("mal", () =>
      this._hass.callService("script", "set_living_room_repeat_mode", {
        mode: "all",
      })
    );
    b("mon", () =>
      this._hass.callService("script", "set_living_room_repeat_mode", {
        mode: "one",
      })
    );
  }

  _renderVols() {
    const el = this.shadowRoot.getElementById("vols");
    if (this._drag.size > 0) return;
    let act = (this._config.speakers || []).filter((s) =>
      this._isActiveState(this._s(s.entity))
    );
    if (act.length) {
      this._lastVolSpks = act;
    } else if (this._inHoldWindow() && this._lastVolSpks.length) {
      act = this._lastVolSpks;
    } else {
      this._lastVolSpks = [];
    }
    if (!act.length) {
      el.innerHTML = "";
      return;
    }
    el.innerHTML =
      '<div class="vols">' +
      act
        .map((s) => {
          const o = this._o(s.entity),
            a = (o && o.attributes) || {};
          const pct =
              a.volume_level != null ? Math.round(a.volume_level * 100) : 0,
            mut = !!a.is_volume_muted;
          return `<div class="vrow"><button type="button" class="vmute ${mut ? "m" : ""}" data-m="${this._esc(s.entity)}" data-v="${mut ? 1 : 0}">${mut ? this._svg("mute") : this._svg("vol")}</button><span class="vname">${this._esc(s.name)}</span><input type="range" class="vsl" min="0" max="100" value="${pct}" data-s="${this._esc(s.entity)}" /><span class="vpct" data-p="${this._esc(s.entity)}">${pct}%</span></div>`;
        })
        .join("") +
      "</div>";
    el.querySelectorAll("[data-m]").forEach((btn) =>
      btn.addEventListener("click", () =>
        this._hass.callService("media_player", "volume_mute", {
          entity_id: btn.dataset.m,
          is_volume_muted: btn.dataset.v !== "1",
        })
      )
    );
    el.querySelectorAll("[data-s]").forEach((inp) => {
      const ent = inp.dataset.s,
        pEl = el.querySelector('[data-p="' + ent + '"]');
      inp.addEventListener("pointerdown", () => this._drag.add(ent));
      inp.addEventListener("pointerup", () => this._drag.delete(ent));
      inp.addEventListener("input", () => {
        if (pEl) pEl.textContent = inp.value + "%";
      });
      inp.addEventListener("change", () => {
        this._drag.delete(ent);
        this._hass.callService("media_player", "volume_set", {
          entity_id: ent,
          volume_level: Number(inp.value) / 100,
        });
      });
    });
  }

  _renderMove() {
    const el = this.shadowRoot.getElementById("move");
    const anyLive = (this._config.speakers || []).some((s) =>
      this._isActiveState(this._s(s.entity))
    );
    const any = anyLive || this._inHoldWindow();
    if (!any) {
      el.innerHTML = "";
      return;
    }
    const { vis, hidden, quiet } = this._avail();
    el.innerHTML = `<button type="button" class="mbar ${this._move ? "open" : ""}" id="mtog"><span class="mleft">${this._svg("cast")}<span>Move Music To</span></span><span class="chev">${this._svg("chev")}</span></button>
    <div class="dw ${this._move ? "open" : ""}"><div class="di"><div class="db"><div class="sg">${vis.map((s) => `<button type="button" class="chip" data-mv="${this._esc(s.name)}">${this._s(s.entity) === "playing" ? this._eq() : ""}<span>${this._esc(s.name)}</span></button>`).join("")}</div>${quiet && hidden > 0 ? '<div class="qn">Quiet hours active - ' + hidden + " hidden</div>" : ""}</div></div></div>`;
    el.querySelector("#mtog").addEventListener("click", () => {
      this._move = !this._move;
      this._renderMove();
    });
    el.querySelectorAll("[data-mv]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const s = vis.find((x) => x.name === btn.dataset.mv);
        if (s) this._moveTo(s);
      })
    );
  }

  _renderAll() {
    this._renderHero();
    this._renderVols();
    this._renderMove();
    const r = this.shadowRoot,
      spk = this._sel(),
      st = this._s(spk.entity),
      { vis, hidden, quiet } = this._avail();
    r.getElementById("sbtn").classList.toggle("open", this._drawer);
    r.getElementById("snam").textContent = spk.name;
    r.getElementById("sdot").className =
      "dot" + (st === "playing" || st === "buffering" ? " pl" : st === "paused" ? " pa" : "");
    r.getElementById("dw").classList.toggle("open", this._drawer);
    const sg = r.getElementById("sg");
    sg.innerHTML = vis
      .map(
        (s) =>
          `<button type="button" class="chip ${s.name === spk.name ? "sel" : ""}" data-sp="${this._esc(s.name)}">${this._s(s.entity) === "playing" ? this._eq() : ""}<span>${this._esc(s.name)}</span></button>`
      )
      .join("");
    sg.querySelectorAll("[data-sp]").forEach((b) =>
      b.addEventListener("click", () => this._pickSpk(b.dataset.sp))
    );
    const qn = r.getElementById("qn");
    if (quiet && hidden > 0) {
      qn.style.display = "block";
      qn.textContent = "Quiet hours active - " + hidden + " hidden";
    } else qn.style.display = "none";
    const tabs = r.getElementById("tabs");
    tabs.innerHTML = [
      ["all", "All"],
      ["playlists", "Playlists"],
      ["radios", "Radios"],
      ["mixes", "Mixes"],
    ]
      .map(
        ([k, l]) =>
          `<button type="button" class="tab ${this._tab === k ? "on" : ""}" data-t="${k}">${l}</button>`
      )
      .join("");
    tabs.querySelectorAll("[data-t]").forEach((b) =>
      b.addEventListener("click", () => {
        this._tab = b.dataset.t;
        this._renderAll();
      })
    );
    this._renderList();
  }

  _card(i, now, mtype) {
    const bg = i.image
      ? "background-image:linear-gradient(to top,rgba(0,0,0,.42),transparent 55%),url('" +
        this._esc(i.image) +
        "')"
      : "background:" + (i.grad || "linear-gradient(135deg,#253042,#141a24)");
    return `<button type="button" class="sc" data-id="${this._esc(i.id || i.uri)}" data-nm="${this._esc(i.name)}" data-mt="${this._esc(mtype || "playlist")}"><div class="art ${now ? "now" : ""}" style="${bg}"><span class="pb">${now ? this._eq("eq d") : this._svg("play")}</span></div><div class="ct">${this._esc(i.name)}</div></button>`;
  }

  _renderList() {
    const c = this.shadowRoot.getElementById("cnt"),
      q = this._q.trim().toLowerCase(),
      spk = this._sel(),
      pl = this._s(spk.entity) === "playing",
      all = this._allItems();

    const rec =
      this._liveItems && this._liveItems.length >= 4
        ? this._liveItems.slice(0, 4)
        : this._config.recent_entities
            .map((e) => this._s(e))
            .filter((v) => v && v.includes("|"))
            .map((v) => {
              const [id, nm] = v.split("|"),
                f = this._byId.get(id);
              return {
                id,
                name: nm || (f ? f.name : "Recent"),
                image: f ? f.image : "",
                grad: f ? f.grad : "",
              };
            });

    const actId = pl && rec.length ? rec[0].id : "";
    let h = "";
    if (this._tab === "all" && !q) {
      if (rec.length) {
        h +=
          '<div class="sh"><span class="st">Recently Played</span></div><div class="rg">' +
          rec
            .map((r) => {
              const n = r.id === actId,
                th = r.image
                  ? "background-image:url('" + this._esc(r.image) + "')"
                  : "background:" + (r.grad || "linear-gradient(135deg,#253042,#141a24)");
              return `<button type="button" class="rt ${n ? "now" : ""}" data-id="${this._esc(r.id)}" data-nm="${this._esc(r.name)}" data-mt="playlist"><div class="rth" style="${th}"></div><span class="rn">${this._esc(r.name)}</span>${n ? this._eq() : ""}</button>`;
            })
            .join("") +
          "</div>";
      }
      for (const [k, t] of [
        ["playlists", "Playlists"],
        ["radios", "Radios"],
        ["mixes", "Mixes & Smart"],
      ]) {
        const list = all.filter((i) => i.category === k);
        if (!list.length) continue;
        h += `<div class="sh"><span class="st">${t}</span><span class="shi">${list.length} &middot; Swipe &rarr;</span></div><div class="shelf">${list.map((i) => this._card(i, i.id === actId, "playlist")).join("")}</div>`;
      }
    } else if (!q) {
      const fl = all.filter((i) => i.category === this._tab);
      h = fl.length
        ? '<div class="cg">' +
          fl.map((i) => this._card(i, i.id === actId, "playlist")).join("") +
          "</div>"
        : '<div class="emp">No items in this category</div>';
    } else {
      const fl = all.filter(
        (i) =>
          (this._tab === "all" || i.category === this._tab) &&
          i.name.toLowerCase().includes(q)
      );
      if (fl.length) {
        h +=
          '<div class="sh"><span class="st">Your Library</span></div><div class="shelf">' +
          fl.map((i) => this._card(i, i.id === actId, "playlist")).join("") +
          "</div>";
      }
      if (this._searching) {
        h += '<div class="emp">Searching Spotify &amp; Music Assistant...</div>';
      } else if (this._searchRes) {
        const { tracks, albums, artists } = this._searchRes;
        if (tracks.length) {
          h += '<div class="sh"><span class="st">Songs</span></div><div class="tlist">' + tracks.map((t) => {
            const art = (t.artists && t.artists[0] && t.artists[0].name) || (t.album && t.album.name) || "Song";
            const img = t.image && !t.image.startsWith("http://192.168.") ? t.image : "";
            const th = img ? "background-image:url('" + this._esc(img) + "')" : "background:linear-gradient(135deg,#253042,#141a24)";
            return `<button type="button" class="srow" data-id="${this._esc(t.uri)}" data-nm="${this._esc(t.name)}" data-mt="track"><div class="sth" style="${th}"></div><div class="smeta"><div class="snm">${this._esc(t.name)}</div><div class="ssb">${this._esc(art)}</div></div><span class="pb" style="position:static;flex-shrink:0;">${this._svg("play")}</span></button>`;
          }).join("") + "</div>";
        }
        if (albums.length) {
          h += '<div class="sh"><span class="st">Albums</span><span class="shi">Swipe &rarr;</span></div><div class="shelf">' + albums.map((al) => this._card({ id: al.uri, name: al.name, image: al.image && !al.image.startsWith("http://192.168.") ? al.image : "" }, false, "album")).join("") + "</div>";
        }
        if (artists.length) {
          h += '<div class="sh"><span class="st">Artists</span><span class="shi">Swipe &rarr;</span></div><div class="shelf">' + artists.map((ar) => this._card({ id: ar.uri, name: ar.name, image: ar.image && !ar.image.startsWith("http://192.168.") ? ar.image : "" }, false, "artist")).join("") + "</div>";
        }
        if (!fl.length && !tracks.length && !albums.length && !artists.length) {
          h += '<div class="emp">No results for "' + this._esc(this._q) + '"</div>';
        }
      } else if (!fl.length) {
        h += '<div class="emp">Type at least 3 letters to search Spotify</div>';
      }
    }
    c.innerHTML = h;
    c.querySelectorAll("[data-id]").forEach((el) =>
      el.addEventListener("click", () =>
        this._play(el.dataset.id, el.dataset.nm, el.dataset.mt)
      )
    );
  }
}

if (!customElements.get("spotify-shelf-card")) {
  customElements.define("spotify-shelf-card", SpotifyShelfCard);
}
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "spotify-shelf-card")) {
  window.customCards.push({
    type: "spotify-shelf-card",
    name: "Spotify Shelf Card",
    description:
      "All-in-one Spotify-style Media Hub with live Spotify search, Music Assistant library, Now Playing, active volumes, and Move Music To",
  });
}
