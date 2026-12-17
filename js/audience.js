/**
 * 觀眾投影畫面端控制器（audience.html）
 * Stage 1：全黑幕聽原片對白與音效
 * Stage 2：四角隨機小窗動態窺視（不在中間！）或 36px 重度動態像素馬賽克
 * Stage 3：大範圍周圍動態場景揭露（只遮正中央主角）或 14px 輕度動態像素馬賽克
 * Stage 4：100% 無遮罩無馬賽克完整經典片段＋頒獎典禮金色片名
 */
(function () {
  const QUESTIONS = window.MOVIE_QUESTIONS || [];
  const params = new URLSearchParams(window.location.search);
  const isPreview = params.get("preview") === "1";

  const stageRoot = document.getElementById("stageRoot");
  const titleScreen = document.getElementById("titleScreen");
  const cornerQnum = document.getElementById("cornerQnum");
  const stagePill = document.getElementById("stagePill");
  const audioRings = document.getElementById("audioRings");
  const answerTitle = document.getElementById("answerTitle");
  const answerMeta = document.getElementById("answerMeta");
  const transitionBlackout = document.getElementById("transitionBlackout");
  const btnFullscreen = document.getElementById("btnFullscreen");
  const standaloneDock = document.getElementById("standaloneDock");
  const canvas = document.getElementById("goldCanvas");
  const ctx = canvas.getContext("2d");

  if (isPreview) {
    btnFullscreen.style.display = "none";
    standaloneDock.style.display = "none";
  }

  const bus = new window.SyncBus("audience");
  let currentState = bus.loadState();
  let lastQuestionId = null;
  let lastStage = 1;
  let lastCorner = "";
  let blackoutTimer = null;
  let localAudio = null;

  /**
   * 零漏餡黑幕保護：瞬間拉上 100% 純黑幕遮住畫面，等底層 80% 馬賽克／角落遮罩在 GPU 完全渲染就緒後（約 0.85 秒），才平滑淡出黑幕
   */
  function triggerSafeCurtain(holdMs = 850) {
    if (!transitionBlackout) return;
    clearTimeout(blackoutTimer);
    transitionBlackout.classList.add("instant-cover");
    // 強制瀏覽器立刻同步套用純黑遮罩（Reflow），確保同一幀內絕不露出任何未套濾鏡畫面
    void transitionBlackout.offsetWidth;
    blackoutTimer = setTimeout(() => {
      transitionBlackout.classList.remove("instant-cover");
    }, holdMs);
  }

  let ytPlayer = null;
  let ytReady = false;
  let currentVideoId = "";
  let ytApiLoaded = false;

  /** 取得本題正確的 YouTube 設定（嚴格驗證 questionId，絕不誤用上一題殘留的 ytConfig） */
  function resolveYtConfig(state, q) {
    if (state && state.ytConfig && state.ytConfig.videoId && state.ytConfig.questionId === q.id) {
      return state.ytConfig;
    }
    return q.youtube;
  }

  function ensureAudienceYt(videoId, startSec) {
    if (!videoId || !navigator.onLine) return;
    if (!ytApiLoaded) {
      ytApiLoaded = true;
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prev === "function") prev();
        createAudiencePlayer(videoId, startSec);
      };
      if (window.YT && window.YT.Player) {
        createAudiencePlayer(videoId, startSec);
      } else {
        const tag = document.createElement("script");
        tag.src = "https://www.youtube.com/iframe_api";
        document.head.appendChild(tag);
      }
    }
  }

  function createAudiencePlayer(videoId, startSec) {
    if (ytPlayer) return;
    currentVideoId = videoId;
    ytPlayer = new window.YT.Player("audienceYtMount", {
      width: "100%",
      height: "100%",
      videoId,
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        rel: 0,
        modestbranding: 1,
        iv_load_policy: 3,
        playsinline: 1,
        mute: 1,
        start: startSec || 0,
        origin: window.location.origin.startsWith("http") ? window.location.origin : undefined
      },
      events: {
        onReady: () => {
          ytReady = true;
          ytPlayer.mute();
          syncVideoPlayback(currentState);
        },
        onStateChange: (ev) => {
          if (ev.data === window.YT.PlayerState.ENDED && currentState.started && currentState.stage >= 2) {
            const q = QUESTIONS[currentState.questionIndex || 0];
            const ytCfg = currentState.ytConfig || q?.youtube;
            if (ytCfg) {
              ytPlayer.seekTo(ytCfg.start || 0, true);
              ytPlayer.playVideo();
            }
          }
        }
      }
    });
  }

  function syncVideoPlayback(state) {
    if (!ytPlayer || !ytReady) return;
    const idx = Math.max(0, Math.min(QUESTIONS.length - 1, state.questionIndex || 0));
    const q = QUESTIONS[idx];
    if (!q) return;

    const ytCfg = resolveYtConfig(state, q);
    if (!ytCfg || !ytCfg.videoId) return;

    const shouldPlayVisual = Boolean(
      state.started && (state.stage >= 2 || state.audio?.isPlaying)
    );

    // 關鍵修復：同時比對內部記錄與 YouTube 播放器「實際載入中的 video_id」，若仍停在上一題立刻強制切換！
    const actualVid = ytPlayer.getVideoData?.()?.video_id || "";
    const needsSwitch = (currentVideoId !== ytCfg.videoId) || (actualVid && actualVid !== ytCfg.videoId);

    if (needsSwitch) {
      currentVideoId = ytCfg.videoId;
      try { ytPlayer.stopVideo(); } catch (_) {}
      ytPlayer.mute();
      if (shouldPlayVisual) {
        ytPlayer.loadVideoById({ videoId: ytCfg.videoId, startSeconds: ytCfg.start || 0 });
      } else {
        ytPlayer.cueVideoById({ videoId: ytCfg.videoId, startSeconds: ytCfg.start || 0 });
      }
      return;
    }

    const pState = ytPlayer.getPlayerState?.();
    if (shouldPlayVisual) {
      const clipStart = ytCfg.start || 0;
      const clipEnd = ytCfg.end || (clipStart + 45);
      const cur = ytPlayer.getCurrentTime?.() || 0;

      if (state.audio?.isPlaying && state.audio?.sourceType === "youtube") {
        const targetTime = clipStart + (state.audio.currentTime || 0);
        if (Math.abs(cur - targetTime) > 2.2) {
          ytPlayer.seekTo(targetTime, true);
        }
      } else if (cur < clipStart - 1 || cur >= clipEnd) {
        ytPlayer.seekTo(clipStart, true);
      }

      if (pState !== window.YT.PlayerState.PLAYING && pState !== window.YT.PlayerState.BUFFERING) {
        ytPlayer.mute();
        ytPlayer.playVideo();
      }
    } else if (pState === window.YT.PlayerState.PLAYING) {
      ytPlayer.pauseVideo();
    }
  }

  // ==================== 金粉粒子系統 ====================
  let particles = [];
  let animFrame = null;

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  function burstGoldParticles() {
    const count = isPreview ? 28 : 80;
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: canvas.height * (0.2 + Math.random() * 0.65),
        vx: (Math.random() - 0.5) * 1.4,
        vy: -0.6 - Math.random() * 1.8,
        size: 1.5 + Math.random() * 3.5,
        alpha: 0.35 + Math.random() * 0.5,
        twinkle: Math.random() * Math.PI * 2
      });
    }
    if (!animFrame) loopParticles();
  }

  function clearParticles() {
    particles = [];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (animFrame) {
      cancelAnimationFrame(animFrame);
      animFrame = null;
    }
  }

  function loopParticles() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!particles.length) {
      animFrame = null;
      return;
    }
    particles.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.twinkle += 0.08;
      if (p.y < -20) {
        p.y = canvas.height + 10;
        p.x = Math.random() * canvas.width;
      }
      const glow = 0.55 + 0.45 * Math.sin(p.twinkle);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(247, 223, 160, ${(p.alpha * glow).toFixed(2)})`;
      ctx.fill();
    });
    animFrame = requestAnimationFrame(loopParticles);
  }

  function getStageLabel(stage, blurPct) {
    if (stage === 1) return "第一階段｜純聲音黑幕";
    if (stage === 2) return "第二階段｜四角隨機小窗窺視";
    if (stage === 3) return `第三階段｜全畫面馬賽克（模糊 ${blurPct}%）`;
    return "經典揭曉｜完整高清片段";
  }

  function render(state) {
    currentState = state;
    const idx = Math.max(0, Math.min(QUESTIONS.length - 1, state.questionIndex || 0));
    const q = QUESTIONS[idx];
    if (!q) return;

    const stage = state.stage || 1;
    const started = Boolean(state.started);
    const ytCfg = resolveYtConfig(state, q);

    // 四角隨機位置：優先讀主持人觸發 Stage 2 時自動隨機指派的 cornerOverride
    const corner = state.cornerOverride || q.corner || "bottom-right";

    // 第三階段馬賽克模糊程度：預設 80%（對應 24px 模糊 + 26px 立體馬賽克方磚）
    const blurPct = typeof state.mosaicBlurPercent === "number" ? state.mosaicBlurPercent : 80;
    const blurPx = Math.max(1, Math.round((blurPct / 100) * 30));
    const tilePx = Math.max(10, Math.round(10 + (blurPct / 100) * 20));
    stageRoot.style.setProperty("--mosaic-blur", `${blurPx}px`);
    stageRoot.style.setProperty("--mosaic-tile", `${tilePx}px`);

    // 關鍵防爆雷保護：凡是切換進入 Stage 3（80% 馬賽克）或 Stage 2（四角小窗／換角），先瞬間全黑遮蔽再延遲顯現！
    if (started) {
      if (stage === 3 && lastStage !== 3) {
        triggerSafeCurtain(850); // 延遲約 0.85 秒待 80% 馬賽克完全套好才浮現畫面
      } else if (stage === 2 && (lastStage !== 2 || (lastCorner && lastCorner !== corner))) {
        triggerSafeCurtain(280);
      } else if (stage === 4 && lastStage === 4) {
        // 已在 Stage 4 不動
      } else if (stage === 1) {
        clearTimeout(blackoutTimer);
        transitionBlackout?.classList.remove("instant-cover");
      }
    }

    stageRoot.classList.toggle("mode-title", !started);
    titleScreen.classList.toggle("hidden", started);

    stageRoot.classList.remove("stage-1", "stage-2", "stage-3", "stage-4");
    stageRoot.classList.add(`stage-${stage}`);

    stageRoot.classList.remove("corner-top-left", "corner-top-right", "corner-bottom-left", "corner-bottom-right");
    stageRoot.classList.add(`corner-${corner}`);
    lastCorner = corner;

    cornerQnum.textContent = `第 ${q.code} 題`;
    cornerQnum.style.opacity = started ? "1" : "0";
    stagePill.textContent = getStageLabel(stage, blurPct);

    const isPlaying = Boolean(state.audio && state.audio.isPlaying);
    audioRings.classList.toggle("playing", isPlaying);

    if (lastQuestionId !== q.id) {
      lastQuestionId = q.id;
      if (ytCfg?.videoId) {
        ensureAudienceYt(ytCfg.videoId, ytCfg.start || 0);
      }
    } else if (ytCfg?.videoId && !ytApiLoaded) {
      ensureAudienceYt(ytCfg.videoId, ytCfg.start || 0);
    }

    syncVideoPlayback(state);

    if (started && stage === 4) {
      answerTitle.textContent = `《${q.title}》`;
      answerMeta.textContent = `${q.englishTitle} · ${q.year} · ${q.genre}`;
      if (lastStage !== 4) {
        burstGoldParticles();
      }
    } else {
      answerTitle.textContent = "";
      answerMeta.textContent = "";
      if (lastStage === 4) {
        clearParticles();
      }
    }

    lastStage = stage;
  }

  bus.onState((incoming) => {
    if (incoming && typeof incoming.questionIndex === "number") {
      render(incoming);
    }
  });

  render(bus.requestSync());

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  btnFullscreen.addEventListener("click", toggleFullscreen);

  function ensureLocalAudio() {
    if (localAudio) return localAudio;
    localAudio = new window.MovieAudioEngine({
      onStateChange: (audioState) => {
        const next = { ...currentState, audio: audioState };
        render(next);
        bus.publish(next);
      }
    });
    const q = QUESTIONS[currentState.questionIndex || 0];
    if (q) localAudio.loadQuestion(q);
    return localAudio;
  }

  if (!isPreview) {
    document.addEventListener("keydown", (e) => {
      if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "c" || e.key === "C") {
        standaloneDock.classList.toggle("open");
      }
    });

    standaloneDock.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      const engine = ensureLocalAudio();
      let next = { ...currentState };

      if (act === "start") {
        next.started = true;
        next.stage = 1;
      } else if (act === "play") {
        next.started = true;
        if (engine.isPlaying) engine.pause();
        else await engine.play();
      } else if (act === "replay") {
        next.started = true;
        await engine.replay();
      } else if (act === "s2") {
        const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
        next.started = true;
        next.stage = 2;
        next.cornerOverride = CORNERS[Math.floor(Math.random() * CORNERS.length)];
        if (!engine.isPlaying) await engine.play();
      } else if (act === "s3") {
        next.started = true;
        next.stage = 3;
        if (typeof next.mosaicBlurPercent !== "number") next.mosaicBlurPercent = 80;
        if (!engine.isPlaying) await engine.play();
      } else if (act === "s4") {
        next.started = true;
        next.stage = 4;
        if (!engine.isPlaying) await engine.play();
      } else if (act === "prev") {
        next.started = true;
        next.questionIndex = Math.max(0, (next.questionIndex || 0) - 1);
        next.stage = 1;
        next.cornerOverride = null;
        await engine.loadQuestion(QUESTIONS[next.questionIndex]);
      } else if (act === "next") {
        next.started = true;
        next.questionIndex = Math.min(QUESTIONS.length - 1, (next.questionIndex || 0) + 1);
        next.stage = 1;
        next.cornerOverride = null;
        await engine.loadQuestion(QUESTIONS[next.questionIndex]);
      }

      render(next);
      bus.publish(next);
    });
  }
})();
