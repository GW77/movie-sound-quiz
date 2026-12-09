/**
 * 雙螢幕即時狀態同步層（主持人控台 <-> 觀眾投影畫面）
 * 優先使用 BroadcastChannel（同源零延遲），並以 localStorage 作為持久化與跨分頁備援。
 */
(function (global) {
  const CHANNEL_NAME = "movie-sound-quiz-sync-v1";
  const STORAGE_KEY = "movie-sound-quiz-state-v1";

  const DEFAULT_STATE = {
    started: false,       // 是否已從主視覺開場進入遊戲
    questionIndex: 0,     // 0 ~ 14
    stage: 1,             // 1: 純聲音黑幕 | 2: 場景+剪影 | 3: 場景+半身揭露 | 4: 公布答案
    audio: {
      isPlaying: false,
      currentTime: 0,
      duration: 14,
      sourceType: "synth", // "file" | "custom" | "synth" | "error"
      label: "內建電影氛圍音效"
    },
    updatedAt: Date.now()
  };

  class SyncBus {
    constructor(role) {
      this.role = role; // "host" | "audience"
      this.listeners = new Set();
      this.channel = null;

      if (typeof BroadcastChannel !== "undefined") {
        try {
          this.channel = new BroadcastChannel(CHANNEL_NAME);
          this.channel.onmessage = (event) => {
            if (event.data && event.data.type === "STATE_UPDATE") {
              this._emit(event.data.payload);
            } else if (event.data && event.data.type === "PING" && this.role === "host") {
              // 觀眾端上線請求同步最新狀態
              this.publish(this.loadState());
            } else if (event.data && event.data.type === "PONG") {
              this._emit({ _peerConnected: true, ...event.data.payload });
            }
          };
        } catch (err) {
          console.warn("[SyncBus] BroadcastChannel 不可用，自動使用 localStorage 備援", err);
        }
      }

      window.addEventListener("storage", (e) => {
        if (e.key === STORAGE_KEY && e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            this._emit(parsed);
          } catch (_) {}
        }
      });
    }

    loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return structuredClone(DEFAULT_STATE);
        const parsed = JSON.parse(raw);
        return {
          ...structuredClone(DEFAULT_STATE),
          ...parsed,
          audio: {
            ...DEFAULT_STATE.audio,
            ...(parsed.audio || {})
          }
        };
      } catch (_) {
        return structuredClone(DEFAULT_STATE);
      }
    }

    publish(state) {
      const payload = {
        ...state,
        updatedAt: Date.now()
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch (_) {}
      if (this.channel) {
        try {
          this.channel.postMessage({ type: "STATE_UPDATE", payload });
        } catch (_) {}
      }
      return payload;
    }

    requestSync() {
      if (this.channel) {
        try {
          this.channel.postMessage({ type: "PING", from: this.role });
        } catch (_) {}
      }
      return this.loadState();
    }

    onState(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    _emit(payload) {
      this.listeners.forEach((fn) => {
        try {
          fn(payload);
        } catch (err) {
          console.error("[SyncBus] listener error:", err);
        }
      });
    }
  }

  global.SyncBus = SyncBus;
  global.DEFAULT_GAME_STATE = DEFAULT_STATE;
})(window);
