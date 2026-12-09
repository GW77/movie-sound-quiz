/**
 * 觀眾投影畫面端控制器（audience.html）
 * 支援：Stage 1 黑幕聽原片對白/音效 → Stage 2 場景純黑剪影 → Stage 3 半身揭露 → Stage 4 全銀幕播放真實 YouTube 電影經典情節片段！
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
  const sceneImg = document.getElementById("sceneImg");
  const characterFrame = document.getElementById("characterFrame");
  const charSilhouette = document.getElementById("charSilhouette");
  const charReveal = document.getElementById("charReveal");
  const answerBanner = document.getElementById("answerBanner");
  const answerTitle = document.getElementById("answerTitle");
  const answerMeta = document.getElementById("answerMeta");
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
  let localAudio = null;

  // ==================== 觀眾大螢幕 YouTube 電影經典情節播放器 ====================
  // 預設靜音播放畫面（確保 Chrome 跨分頁 100% 自動播放不卡權限，聲音由主持人端同步播出，零回音！）
  let ytPlayer = null;
  let ytReady = false;
  let currentVideoId = "";
  let ytApiLoaded = false;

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
      return;
    }
    if (ytPlayer && ytReady && currentVideoId !== videoId) {
      currentVideoId = videoId;
      ytPlayer.cueVideoById({ videoId, startSeconds: startSec || 0 });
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
        }
      }
    });
  }

  function syncVideoPlayback(state) {
    if (!ytPlayer || !ytReady) return;
    const idx = Math.max(0, Math.min(QUESTIONS.length - 1, state.questionIndex || 0));
    const q = QUESTIONS[idx];
    if (!q) return;

    const ytCfg = (state.ytConfig && state.ytConfig.videoId) ? state.ytConfig : q.youtube;
    if (!ytCfg || !ytCfg.videoId) return;

    const showVideo = Boolean(
      state.started &&
      state.audio?.sourceType === "youtube" &&
      (state.stage === 4 || state.showSceneVideo)
    );

    if (currentVideoId !== ytCfg.videoId) {
      currentVideoId = ytCfg.videoId;
      if (showVideo) {
        ytPlayer.loadVideoById({ videoId: ytCfg.videoId, startSeconds: ytCfg.start || 0 });
      } else {
        ytPlayer.cueVideoById({ videoId: ytCfg.videoId, startSeconds: ytCfg.start || 0 });
      }
      return;
    }

    if (showVideo) {
      const targetTime = (ytCfg.start || 0) + (state.audio?.currentTime || 0);
      const cur = ytPlayer.getCurrentTime?.() || 0;
      const pState = ytPlayer.getPlayerState?.();
      if (Math.abs(cur - targetTime) > 2.2) {
        ytPlayer.seekTo(targetTime, true);
      }
      if (state.audio?.isPlaying || state.stage === 4) {
        if (pState !== window.YT.PlayerState.PLAYING) {
          ytPlayer.mute();
          ytPlayer.playVideo();
        }
      } else if (pState === window.YT.PlayerState.PLAYING) {
        ytPlayer.pauseVideo();
      }
    } else {
      const pState = ytPlayer.getPlayerState?.();
      if (pState === window.YT.PlayerState.PLAYING) {
        ytPlayer.pauseVideo();
      }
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
    const count = isPreview ? 30 : 85;
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: canvas.height * (0.2 + Math.random() * 0.65),
        vx: (Math.random() - 0.5) * 1.4,
        vy: -0.6 - Math.random() * 1.8,
        size: 1.5 + Math.random() * 3.6,
        alpha: 0.35 + Math.random() * 0.55,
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

  // ==================== 畫面狀態渲染 ====================
  const STAGE_LABELS = {
    1: "第一階段｜純聲音黑幕",
    2: "第二階段｜場景剪影",
    3: "第三階段｜半身人物揭露",
    4: "經典重現｜正確答案"
  };

  function render(state) {
    currentState = state;
    const idx = Math.max(0, Math.min(QUESTIONS.length - 1, state.questionIndex || 0));
    const q = QUESTIONS[idx];
    if (!q) return;

    const stage = state.stage || 1;
    const started = Boolean(state.started);
    const ytCfg = (state.ytConfig && state.ytConfig.videoId) ? state.ytConfig : q.youtube;

    // 1. 開場主視覺控制
    stageRoot.classList.toggle("mode-title", !started);
    titleScreen.classList.toggle("hidden", started);

    // 2. 四階段 class 與真實電影片段顯示狀態
    stageRoot.classList.remove("stage-1", "stage-2", "stage-3", "stage-4");
    stageRoot.classList.add(`stage-${stage}`);

    const showRealVideo = Boolean(
      started &&
      (state.audio?.sourceType === "youtube" || !state.audio?.sourceType) &&
      ytCfg?.videoId &&
      (stage === 4 || state.showSceneVideo)
    );
    stageRoot.classList.toggle("video-visible", showRealVideo);
    answerBanner.classList.toggle("compact", Boolean(showRealVideo || state.compactBanner));

    // 3. 角落題號與階段標籤
    cornerQnum.textContent = `第 ${q.code} 題`;
    cornerQnum.style.opacity = started ? "1" : "0";
    stagePill.textContent = STAGE_LABELS[stage] || "";

    // 4. 聲音播放動畫狀態
    const isPlaying = Boolean(state.audio && state.audio.isPlaying);
    audioRings.classList.toggle("playing", isPlaying);

    // 5. 切題時預載圖片與 YouTube 經典情節片段
    if (lastQuestionId !== q.id) {
      lastQuestionId = q.id;
      sceneImg.src = q.sceneImage;
      charSilhouette.src = q.characterImage;
      charReveal.src = q.characterImage;
      characterFrame.dataset.mask = q.revealMask || "right-half";
      if (ytCfg?.videoId) {
        ensureAudienceYt(ytCfg.videoId, ytCfg.start || 0);
      }
    } else if (ytCfg?.videoId && !ytApiLoaded) {
      ensureAudienceYt(ytCfg.videoId, ytCfg.start || 0);
    }

    syncVideoPlayback(state);

    // 6. 零爆雷不變量：僅 Stage 4 寫入答案文字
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

  // ==================== 全螢幕與單螢幕備援模式 ====================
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
        next.started = true;
        next.stage = 2;
      } else if (act === "s3") {
        next.started = true;
        next.stage = 3;
      } else if (act === "s4") {
        next.started = true;
        next.stage = 4;
        if (!engine.isPlaying) await engine.play();
      } else if (act === "prev") {
        next.started = true;
        next.questionIndex = Math.max(0, (next.questionIndex || 0) - 1);
        next.stage = 1;
        await engine.loadQuestion(QUESTIONS[next.questionIndex]);
      } else if (act === "next") {
        next.started = true;
        next.questionIndex = Math.min(QUESTIONS.length - 1, (next.questionIndex || 0) + 1);
        next.stage = 1;
        await engine.loadQuestion(QUESTIONS[next.questionIndex]);
      }

      render(next);
      bus.publish(next);
    });
  }
})();
