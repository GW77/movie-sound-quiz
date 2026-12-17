/**
 * 《經典電影：聽聲辨影》多軌音訊引擎（支援 YouTube 隱藏音軌 + 本機 MP3 + 內建合成備援）
 * 優先順序：
 * 1. 主持人手動上傳的本機音檔（Blob URL）
 * 2. 本機路徑 assets/audio/question-XX.mp3
 * 3. YouTube 公開影片隱藏音軌（僅在主持人端播放，觀眾投影畫面 0% 爆雷；支援精準起訖秒數）
 * 4. 內建 15 段 Web Audio API 電影氛圍致敬合成音效（斷網或嵌入受限時自動降級備援）
 */
(function (global) {
  const YT_OVERRIDE_STORAGE = "movie-sound-quiz-yt-overrides-v1";

  let ytApiPromise = null;
  function loadYouTubeAPI() {
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve, reject) => {
      if (window.YT && window.YT.Player) {
        resolve(window.YT);
        return;
      }
      if (!navigator.onLine) {
        reject(new Error("目前處於離線狀態"));
        return;
      }
      const timeout = setTimeout(() => reject(new Error("YouTube API 載入逾時")), 8000);
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timeout);
        if (typeof prev === "function") prev();
        resolve(window.YT);
      };
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("無法連線至 YouTube API"));
      };
      document.head.appendChild(tag);
    });
    return ytApiPromise;
  }

  function parseYouTubeId(input) {
    if (!input) return "";
    const trimmed = input.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    const m = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    return m ? m[1] : "";
  }

  class MovieAudioEngine {
    constructor(callbacks = {}) {
      this.callbacks = callbacks; // { onStateChange, onError, onEnded }
      this.audioEl = new Audio();
      this.audioEl.preload = "auto";

      this.customFiles = new Map(); // questionId -> { url, name }
      this.ytOverrides = this._loadYtOverrides();
      this.preferYouTube = true; // 預設優先使用 YouTube 公開影片音軌（線上版）
      this.currentQuestion = null;
      this.mode = "synth"; // "custom" | "file" | "youtube" | "synth"
      this.volume = 0.85;
      this.isPlaying = false;

      // YouTube Player 狀態
      this.ytPlayer = null;
      this.ytReady = false;
      this.ytTimer = null;
      this.ytClipStart = 0;
      this.ytClipEnd = 30;
      this.ytHostEl = null;

      // Web Audio Synth 狀態
      this.ctx = null;
      this.masterGain = null;
      this.synthTimer = null;
      this.synthNodes = [];
      this.synthDuration = 14;
      this.synthStartAt = 0;
      this.synthOffset = 0;

      this._bindHtmlAudio();
    }

    _loadYtOverrides() {
      try {
        return JSON.parse(localStorage.getItem(YT_OVERRIDE_STORAGE) || "{}");
      } catch (_) {
        return {};
      }
    }

    _saveYtOverrides() {
      try {
        localStorage.setItem(YT_OVERRIDE_STORAGE, JSON.stringify(this.ytOverrides));
      } catch (_) {}
    }

    getYouTubeConfig(question) {
      if (!question) return null;
      const base = question.youtube || {};
      const ov = this.ytOverrides[String(question.id)] || {};
      const videoId = ov.videoId || base.videoId || "";
      if (!videoId) return null;
      return {
        videoId,
        start: typeof ov.start === "number" ? ov.start : (base.start || 0),
        end: typeof ov.end === "number" ? ov.end : (base.end || 30),
        title: ov.videoId ? `自訂 YouTube (${videoId})` : (base.title || videoId)
      };
    }

    setYouTubeOverride(question, urlOrId, startSec, endSec) {
      const vid = parseYouTubeId(urlOrId);
      if (!vid) return { ok: false, error: "無效的 YouTube 網址或影片 ID" };
      const s = Math.max(0, Number(startSec) || 0);
      const e = Math.max(s + 5, Number(endSec) || s + 30);
      this.ytOverrides[String(question.id)] = { videoId: vid, start: s, end: e };
      this._saveYtOverrides();
      this.preferYouTube = true;
      if (this.currentQuestion && this.currentQuestion.id === question.id) {
        this.loadQuestion(question);
      }
      return { ok: true, videoId: vid, start: s, end: e };
    }

    setPreferYouTube(flag) {
      this.preferYouTube = Boolean(flag);
      if (this.currentQuestion) {
        this.loadQuestion(this.currentQuestion);
      }
    }

    _bindHtmlAudio() {
      this.audioEl.addEventListener("timeupdate", () => {
        if (this.mode === "custom" || this.mode === "file") this._emitState();
      });
      this.audioEl.addEventListener("loadedmetadata", () => {
        if (this.mode === "custom" || this.mode === "file") this._emitState();
      });
      this.audioEl.addEventListener("ended", () => {
        if (this.mode === "custom" || this.mode === "file") {
          this.isPlaying = false;
          this._emitState();
          if (this.callbacks.onEnded) this.callbacks.onEnded();
        }
      });
      this.audioEl.addEventListener("error", () => {
        if (this.mode === "custom") {
          this.isPlaying = false;
          if (this.callbacks.onError) {
            this.callbacks.onError("自訂音檔格式無法解碼或載入失敗，請改用 MP3 / WAV / M4A 檔案。");
          }
          this._emitState("error", "自訂音檔載入失敗");
        }
      });
    }

    async _ensureYouTubePlayer(videoId, startSec) {
      const YT = await loadYouTubeAPI();
      if (!this.ytHostEl) {
        // 1x1 隱藏容器，確保絕不影響畫面且不外洩影片縮圖
        this.ytHostEl = document.createElement("div");
        this.ytHostEl.id = "hiddenYtAudioHost";
        this.ytHostEl.style.cssText = "position:fixed;width:1px;height:1px;opacity:0.001;pointer-events:none;left:-9999px;top:-9999px;overflow:hidden;";
        const inner = document.createElement("div");
        inner.id = "hiddenYtPlayerMount";
        this.ytHostEl.appendChild(inner);
        document.body.appendChild(this.ytHostEl);
      }

      if (this.ytPlayer && this.ytReady) {
        this.ytPlayer.cueVideoById({ videoId, startSeconds: startSec });
        return;
      }

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("YouTube 播放器初始化逾時")), 8000);
        this.ytPlayer = new YT.Player("hiddenYtPlayerMount", {
          height: "1",
          width: "1",
          videoId,
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            rel: 0,
            playsinline: 1,
            start: startSec,
            origin: window.location.origin.startsWith("http") ? window.location.origin : undefined
          },
          events: {
            onReady: () => {
              clearTimeout(timer);
              this.ytReady = true;
              this.ytPlayer.setVolume(Math.round(this.volume * 100));
              resolve();
            },
            onStateChange: (ev) => {
              if (this.mode !== "youtube") return;
              if (ev.data === YT.PlayerState.PLAYING) {
                this.isPlaying = true;
                this._startYtTicker();
                this._emitState();
              } else if (ev.data === YT.PlayerState.PAUSED) {
                this.isPlaying = false;
                clearInterval(this.ytTimer);
                this._emitState();
              } else if (ev.data === YT.PlayerState.ENDED) {
                this.isPlaying = false;
                clearInterval(this.ytTimer);
                this._emitState();
                if (this.callbacks.onEnded) this.callbacks.onEnded();
              }
            },
            onError: (ev) => {
              clearTimeout(timer);
              const code = ev?.data;
              if (this.mode === "youtube") {
                this.stop();
                this.mode = "synth";
                if (this.callbacks.onError) {
                  this.callbacks.onError(
                    `此 YouTube 影片無法嵌入播放（代碼 ${code}），已自動切換為「內建原創備援音效」，您也可在下方貼上其他公開 YouTube 連結替換。`
                  );
                }
                this._emitState("synth", "已自動降級：內建原創備援音效");
              }
            }
          }
        });
      });
    }

    _startYtTicker() {
      clearInterval(this.ytTimer);
      this.ytTimer = setInterval(() => {
        if (this.mode !== "youtube" || !this.ytPlayer || !this.ytReady) return;
        const t = this.ytPlayer.getCurrentTime?.() || 0;
        if (this.ytClipEnd > this.ytClipStart && t >= this.ytClipEnd) {
          this.ytPlayer.pauseVideo();
          this.isPlaying = false;
          clearInterval(this.ytTimer);
          this._emitState();
          if (this.callbacks.onEnded) this.callbacks.onEnded();
          return;
        }
        this._emitState();
      }, 200);
    }

    async _checkFileExists(url) {
      if (window.location.protocol === "file:") {
        return false;
      }
      try {
        const res = await fetch(url, { method: "HEAD" });
        return res.ok;
      } catch (_) {
        return false;
      }
    }

    /** 載入指定題目（切換題目時自動停止上一題音效） */
    async loadQuestion(question) {
      this.stop();
      this.currentQuestion = question;
      this.synthOffset = 0;

      // 1. 優先使用主持人手動上傳的自訂音檔
      if (this.customFiles.has(question.id)) {
        const custom = this.customFiles.get(question.id);
        this.mode = "custom";
        this.audioEl.src = custom.url;
        this.audioEl.volume = this.volume;
        this.audioEl.load();
        this._emitState("custom", `已上傳：${custom.name}`);
        return;
      }

      // 2. 檢查預設本機音檔 assets/audio/question-XX.mp3
      const exists = await this._checkFileExists(question.audioFile);
      if (exists) {
        this.mode = "file";
        this.audioEl.src = question.audioFile;
        this.audioEl.volume = this.volume;
        this.audioEl.load();
        this._emitState("file", `本機音檔：${question.audioFile.split("/").pop()}`);
        return;
      }

      // 3. 優先使用 YouTube 公開影片隱藏音軌（若開啟且有設定）
      const ytCfg = this.getYouTubeConfig(question);
      if (this.preferYouTube && ytCfg) {
        this.mode = "youtube";
        this.ytClipStart = ytCfg.start;
        this.ytClipEnd = ytCfg.end;
        this._emitState("youtube", `YouTube 隱藏音軌（${ytCfg.start}s–${ytCfg.end}s）`);
        try {
          await this._ensureYouTubePlayer(ytCfg.videoId, ytCfg.start);
        } catch (err) {
          // 若離線或 YouTube API 失敗，自動降級為內建合成音效
          this.mode = "synth";
          this.synthDuration = 14;
          if (this.callbacks.onError) {
            this.callbacks.onError(`${err.message}，已自動切換為「內建原創備援音效」。`);
          }
          this._emitState("synth", "離線降級：內建原創備援音效");
        }
        return;
      }

      // 4. 內建原創 Web Audio 電影氛圍合成音效
      this.mode = "synth";
      this.audioEl.removeAttribute("src");
      this.synthDuration = 14;
      this._emitState("synth", "內建原創致敬音效（可切換 YouTube 或上傳 MP3）");
    }

    setCustomFile(question, file) {
      if (!file) return;
      if (this.customFiles.has(question.id)) {
        URL.revokeObjectURL(this.customFiles.get(question.id).url);
      }
      const url = URL.createObjectURL(file);
      this.customFiles.set(question.id, { url, name: file.name });
      if (this.currentQuestion && this.currentQuestion.id === question.id) {
        this.loadQuestion(question);
      }
    }

    clearCustomFile(question) {
      if (this.customFiles.has(question.id)) {
        URL.revokeObjectURL(this.customFiles.get(question.id).url);
        this.customFiles.delete(question.id);
      }
      if (this.currentQuestion && this.currentQuestion.id === question.id) {
        this.loadQuestion(question);
      }
    }

    hasCustomFile(questionId) {
      return this.customFiles.has(questionId);
    }

    getCustomFileName(questionId) {
      return this.customFiles.get(questionId)?.name || "";
    }

    async play() {
      if (!this.currentQuestion) return;

      if (this.mode === "youtube") {
        const ytCfg = this.getYouTubeConfig(this.currentQuestion);
        try {
          if (!this.ytReady) {
            await this._ensureYouTubePlayer(ytCfg.videoId, ytCfg.start);
          }
          const actualVid = this.ytPlayer.getVideoData?.()?.video_id || "";
          if (actualVid && actualVid !== ytCfg.videoId) {
            this.ytPlayer.loadVideoById({ videoId: ytCfg.videoId, startSeconds: ytCfg.start });
          } else {
            const cur = this.ytPlayer.getCurrentTime?.() || 0;
            if (cur < this.ytClipStart || cur >= this.ytClipEnd - 0.5) {
              this.ytPlayer.seekTo(this.ytClipStart, true);
            }
            this.ytPlayer.playVideo();
          }
          this.ytPlayer.setVolume(Math.round(this.volume * 100));
          this.isPlaying = true;
          this._startYtTicker();
          this._emitState();
        } catch (err) {
          this.mode = "synth";
          if (this.callbacks.onError) {
            this.callbacks.onError("YouTube 無法播放，已自動改播內建備援音效。");
          }
          await this.play();
        }
        return;
      }

      if (this.mode === "custom" || this.mode === "file") {
        try {
          this.audioEl.volume = this.volume;
          await this.audioEl.play();
          this.isPlaying = true;
          this._emitState();
        } catch (err) {
          this.isPlaying = false;
          if (this.callbacks.onError) {
            this.callbacks.onError("瀏覽器阻擋自動播放或音檔無法播放，請再次點擊「播放聲音」。");
          }
          this._emitState("error", "音檔播放失敗");
        }
        return;
      }

      // Web Audio Synth 播放
      this._ensureAudioCtx();
      if (this.ctx.state === "suspended") {
        await this.ctx.resume();
      }
      if (this.synthOffset >= this.synthDuration - 0.2) {
        this.synthOffset = 0;
      }
      this._stopSynthNodesOnly();
      this.isPlaying = true;
      this.synthStartAt = this.ctx.currentTime - this.synthOffset;
      this._scheduleSynthProfile(this.currentQuestion.synthProfile, this.synthOffset);
      this._startSynthTicker();
      this._emitState();
    }

    pause() {
      if (!this.isPlaying) return;
      if (this.mode === "youtube") {
        try { this.ytPlayer?.pauseVideo(); } catch (_) {}
        clearInterval(this.ytTimer);
        this.isPlaying = false;
        this._emitState();
        return;
      }
      if (this.mode === "custom" || this.mode === "file") {
        this.audioEl.pause();
        this.isPlaying = false;
        this._emitState();
        return;
      }
      if (this.ctx) {
        this.synthOffset = Math.min(this.synthDuration, Math.max(0, this.ctx.currentTime - this.synthStartAt));
      }
      this._stopSynthNodesOnly();
      clearInterval(this.synthTimer);
      this.isPlaying = false;
      this._emitState();
    }

    async replay() {
      if (!this.currentQuestion) return;
      if (this.mode === "youtube") {
        if (this.ytPlayer && this.ytReady) {
          this.ytPlayer.seekTo(this.ytClipStart, true);
        }
        await this.play();
        return;
      }
      if (this.mode === "custom" || this.mode === "file") {
        this.audioEl.currentTime = 0;
        await this.play();
        return;
      }
      this.synthOffset = 0;
      this._stopSynthNodesOnly();
      clearInterval(this.synthTimer);
      this.isPlaying = false;
      await this.play();
    }

    stop() {
      try {
        if (this.ytPlayer && this.ytReady) this.ytPlayer.pauseVideo();
      } catch (_) {}
      clearInterval(this.ytTimer);

      try {
        this.audioEl.pause();
        this.audioEl.currentTime = 0;
      } catch (_) {}

      this._stopSynthNodesOnly();
      clearInterval(this.synthTimer);
      this.synthOffset = 0;
      this.isPlaying = false;
      this._emitState();
    }

    seek(ratio) {
      const clamped = Math.min(1, Math.max(0, ratio));
      if (this.mode === "youtube") {
        if (this.ytPlayer && this.ytReady) {
          const clipDur = Math.max(1, this.ytClipEnd - this.ytClipStart);
          this.ytPlayer.seekTo(this.ytClipStart + clamped * clipDur, true);
          this._emitState();
        }
        return;
      }
      if (this.mode === "custom" || this.mode === "file") {
        if (this.audioEl.duration && !isNaN(this.audioEl.duration)) {
          this.audioEl.currentTime = clamped * this.audioEl.duration;
          this._emitState();
        }
        return;
      }
      const wasPlaying = this.isPlaying;
      this.synthOffset = clamped * this.synthDuration;
      if (wasPlaying) this.play();
      else this._emitState();
    }

    setVolume(vol) {
      this.volume = Math.min(1, Math.max(0, vol));
      this.audioEl.volume = this.volume;
      if (this.ytPlayer && this.ytReady) {
        try { this.ytPlayer.setVolume(Math.round(this.volume * 100)); } catch (_) {}
      }
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
      }
    }

    getProgress() {
      if (this.mode === "youtube") {
        const clipDur = Math.max(1, this.ytClipEnd - this.ytClipStart);
        const rawCur = this.ytPlayer && this.ytReady ? (this.ytPlayer.getCurrentTime?.() || this.ytClipStart) : this.ytClipStart;
        const rel = Math.min(clipDur, Math.max(0, rawCur - this.ytClipStart));
        return { currentTime: rel, duration: clipDur };
      }
      if (this.mode === "custom" || this.mode === "file") {
        return {
          currentTime: this.audioEl.currentTime || 0,
          duration: isNaN(this.audioEl.duration) ? 0 : this.audioEl.duration
        };
      }
      const current = this.isPlaying && this.ctx
        ? Math.min(this.synthDuration, Math.max(0, this.ctx.currentTime - this.synthStartAt))
        : this.synthOffset;
      return { currentTime: current, duration: this.synthDuration };
    }

    _emitState(overrideSourceType, overrideLabel) {
      if (!this.callbacks.onStateChange) return;
      const { currentTime, duration } = this.getProgress();
      let label = overrideLabel;
      if (!label) {
        if (this.mode === "custom" && this.currentQuestion) {
          label = `已上傳：${this.getCustomFileName(this.currentQuestion.id)}`;
        } else if (this.mode === "file" && this.currentQuestion) {
          label = `本機音檔：${this.currentQuestion.audioFile.split("/").pop()}`;
        } else if (this.mode === "youtube" && this.currentQuestion) {
          const yt = this.getYouTubeConfig(this.currentQuestion);
          label = `YouTube 隱藏音軌（${yt.start}s–${yt.end}s）`;
        } else {
          label = "內建原創備援音效";
        }
      }
      this.callbacks.onStateChange({
        isPlaying: this.isPlaying,
        currentTime,
        duration,
        sourceType: overrideSourceType || this.mode,
        label
      });
    }

    _ensureAudioCtx() {
      if (!this.ctx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioContextClass();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volume;
        this.masterGain.connect(this.ctx.destination);
      }
    }

    _stopSynthNodesOnly() {
      this.synthNodes.forEach((n) => {
        try {
          if (typeof n.stop === "function") n.stop();
          if (typeof n.disconnect === "function") n.disconnect();
        } catch (_) {}
      });
      this.synthNodes = [];
    }

    _startSynthTicker() {
      clearInterval(this.synthTimer);
      this.synthTimer = setInterval(() => {
        const { currentTime, duration } = this.getProgress();
        if (currentTime >= duration) {
          this.stop();
          if (this.callbacks.onEnded) this.callbacks.onEnded();
          return;
        }
        this._emitState();
      }, 150);
    }

    _createNoiseBuffer(seconds = 4) {
      const sampleRate = this.ctx.sampleRate;
      const length = sampleRate * seconds;
      const buffer = this.ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      return buffer;
    }

    _note(freq, startOffset, dur, type = "sine", gainVal = 0.2, offsetNow = 0, filterFreq = null) {
      const t0 = startOffset - offsetNow;
      if (t0 + dur <= 0) return;
      const actualStart = this.ctx.currentTime + Math.max(0, t0);
      const actualDur = t0 < 0 ? dur + t0 : dur;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, actualStart);
      g.gain.setValueAtTime(0.0001, actualStart);
      g.gain.linearRampToValueAtTime(gainVal, actualStart + Math.min(0.08, actualDur * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, actualStart + actualDur);
      if (filterFreq) {
        const filt = this.ctx.createBiquadFilter();
        filt.type = "lowpass";
        filt.frequency.value = filterFreq;
        osc.connect(filt);
        filt.connect(g);
        this.synthNodes.push(filt);
      } else {
        osc.connect(g);
      }
      g.connect(this.masterGain);
      osc.start(actualStart);
      osc.stop(actualStart + actualDur + 0.05);
      this.synthNodes.push(osc, g);
    }

    _noise(startOffset, dur, filterType, freq, gainVal, offsetNow = 0, q = 1) {
      const t0 = startOffset - offsetNow;
      if (t0 + dur <= 0) return;
      const actualStart = this.ctx.currentTime + Math.max(0, t0);
      const actualDur = t0 < 0 ? dur + t0 : dur;
      const src = this.ctx.createBufferSource();
      src.buffer = this._createNoiseBuffer(Math.min(6, Math.ceil(actualDur) + 1));
      src.loop = true;
      const filt = this.ctx.createBiquadFilter();
      filt.type = filterType;
      filt.frequency.setValueAtTime(freq, actualStart);
      filt.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, actualStart);
      g.gain.linearRampToValueAtTime(gainVal, actualStart + Math.min(0.4, actualDur * 0.2));
      g.gain.linearRampToValueAtTime(0.0001, actualStart + actualDur);
      src.connect(filt);
      filt.connect(g);
      g.connect(this.masterGain);
      src.start(actualStart);
      src.stop(actualStart + actualDur + 0.05);
      this.synthNodes.push(src, filt, g);
    }

    _scheduleSynthProfile(profile, offset) {
      const o = offset;
      switch (profile) {
        case "titanic":
          this._noise(0, 14, "lowpass", 320, 0.14, o);
          this._note(92.5, 0.3, 3.6, "sawtooth", 0.16, o, 280);
          [[523.25, 3.8, 1.1], [587.33, 5.0, 0.9], [659.25, 6.0, 1.5], [783.99, 7.6, 1.1], [659.25, 8.8, 1.0], [523.25, 11.1, 2.4]]
            .forEach(([f, t, d]) => this._note(f, t, d, "sine", 0.22, o));
          break;
        case "starwars":
          for (let i = 0; i < 4; i++) {
            this._noise(0.4 + i * 3.1, 1.1, "bandpass", 650, 0.22, o, 4.5);
            this._noise(1.8 + i * 3.1, 1.2, "bandpass", 420, 0.18, o, 3.5);
          }
          this._note(110, 1.2, 5.0, "sawtooth", 0.14, o, 480);
          this._note(113, 1.2, 5.0, "sawtooth", 0.12, o, 480);
          break;
        case "harrypotter":
          [[493.88, 0.4, 0.6], [659.25, 1.1, 0.9], [783.99, 2.0, 0.45], [739.99, 2.5, 0.65], [659.25, 3.2, 1.1], [987.77, 4.4, 0.6], [880.0, 5.1, 1.3], [739.99, 6.5, 1.3]]
            .forEach(([f, t, d]) => this._note(f, t, d, "sine", 0.24, o));
          break;
        case "mission":
          for (let b = 0; b < 8; b++) {
            const base = 0.3 + b * 1.5;
            this._note(98.0, base, 0.25, "sawtooth", 0.24, o, 380);
            this._note(98.0, base + 0.45, 0.25, "sawtooth", 0.24, o, 380);
            this._note(116.54, base + 0.9, 0.22, "sawtooth", 0.24, o, 420);
            this._note(130.81, base + 1.2, 0.22, "sawtooth", 0.24, o, 460);
          }
          break;
        case "lionking":
          for (let i = 0; i < 16; i++) this._note(i % 2 === 0 ? 85 : 115, 0.4 + i * 0.8, 0.28, "triangle", 0.26, o, 240);
          [261.63, 392.0, 523.25].forEach((f) => this._note(f, 1.0, 6.0, "triangle", 0.12, o, 900));
          this._noise(5.2, 2.2, "bandpass", 280, 0.26, o, 2.5);
          break;
        case "jurassic":
          this._noise(0, 14, "lowpass", 950, 0.14, o);
          for (let i = 0; i < 5; i++) this._note(52, 1.0 + i * 2.2, 0.65, "sine", 0.42, o);
          this._noise(4.5, 2.6, "bandpass", 420, 0.3, o, 3.0);
          break;
        case "pirates":
          this._noise(0, 14, "lowpass", 420, 0.12, o);
          [146.83, 146.83, 146.83, 174.61, 196.0, 196.0, 220.0, 233.08, 220.0, 196.0].forEach((f, idx) =>
            this._note(f, 0.5 + idx * 0.35, 0.26, "sawtooth", 0.16, o, 900)
          );
          break;
        case "kungfu":
          [587.33, 659.25, 783.99, 880.0, 1174.66, 880.0, 783.99, 659.25].forEach((f, idx) =>
            this._note(f, 0.4 + idx * 0.26, 0.35, "triangle", 0.2, o, 2400)
          );
          this._noise(5.6, 0.6, "bandpass", 1200, 0.28, o, 2.0);
          break;
        case "fastfurious":
          [62, 68, 82, 105, 138, 175, 118, 152, 198, 235].forEach((f, idx) =>
            this._note(f, 0.3 + idx * 1.15, 1.1, "sawtooth", 0.22, o, 520 + idx * 60)
          );
          this._noise(3.8, 1.4, "bandpass", 2400, 0.16, o, 6.0);
          break;
        case "matrix":
          for (let i = 0; i < 20; i++) this._note(800 + ((i * 277) % 1400), 0.2 + i * 0.55, 0.12, "square", 0.08, o, 1800);
          this._note(65, 0.5, 12.5, "sawtooth", 0.16, o, 220);
          break;
        case "lotr":
          [[220.0, 4.5, 1.6], [261.63, 6.2, 1.0], [293.66, 7.3, 1.8], [261.63, 9.2, 1.2], [220.0, 10.5, 2.8]]
            .forEach(([f, t, d]) => this._note(f, t, d, "sawtooth", 0.18, o, 680));
          break;
        case "bttf":
          this._noise(0, 14, "lowpass", 700, 0.15, o);
          [1.0, 3.2, 5.4].forEach((t) => this._note(220, t, 2.0, "sine", 0.24, o));
          this._noise(10.3, 1.8, "bandpass", 1500, 0.35, o, 1.2);
          break;
        case "forrest":
          [[523.25, 0.4], [659.25, 0.9], [783.99, 1.4], [659.25, 1.9], [587.33, 2.5], [739.99, 3.0], [880.0, 3.5]]
            .forEach(([f, t]) => this._note(f, t, 1.35, "sine", 0.22, o));
          break;
        case "et":
          this._note(1760, 2.6, 0.35, "sine", 0.22, o);
          [[392.0, 4.2, 1.4], [587.33, 5.7, 1.5], [523.25, 7.3, 0.8], [493.88, 8.2, 0.8], [587.33, 11.2, 2.3]]
            .forEach(([f, t, d]) => this._note(f, t, d, "triangle", 0.2, o, 1400));
          break;
        case "shining":
          this._note(73.42, 0.2, 13.0, "sawtooth", 0.16, o, 240);
          this._note(77.78, 0.2, 13.0, "sawtooth", 0.14, o, 240);
          [7.4, 9.2, 11.0].forEach((t) => this._note(68, t, 0.35, "triangle", 0.45, o, 200));
          break;
        default:
          this._note(440, 0.5, 2.0, "sine", 0.2, o);
      }
    }
  }

  global.MovieAudioEngine = MovieAudioEngine;
  global.parseYouTubeId = parseYouTubeId;
})(window);
