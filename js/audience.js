/**
 * 觀眾投影畫面端控制器（audience.html）
 * 透過 SyncBus 接收主持人控台指令；支援純離線金粉慶祝動畫、全螢幕與單螢幕備援控列。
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

  // ==================== 金粉粒子系統（Stage 4 頒獎揭曉慶祝） ====================
  let particles = [];
  let animFrame = null;

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  function burstGoldParticles() {
    const count = isPreview ? 35 : 95;
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: canvas.height * (0.2 + Math.random() * 0.65),
        vx: (Math.random() - 0.5) * 1.4,
        vy: -0.6 - Math.random() * 1.8,
        size: 1.5 + Math.random() * 3.8,
        alpha: 0.4 + Math.random() * 0.6,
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
    4: "典禮揭曉｜正確答案"
  };

  function render(state) {
    currentState = state;
    const idx = Math.max(0, Math.min(QUESTIONS.length - 1, state.questionIndex || 0));
    const q = QUESTIONS[idx];
    if (!q) return;

    const stage = state.stage || 1;
    const started = Boolean(state.started);

    // 1. 開場主視覺控制
    stageRoot.classList.toggle("mode-title", !started);
    titleScreen.classList.toggle("hidden", started);

    // 2. 四階段 class 切換
    stageRoot.classList.remove("stage-1", "stage-2", "stage-3", "stage-4");
    stageRoot.classList.add(`stage-${stage}`);

    // 3. 角落題號與階段標籤
    cornerQnum.textContent = `第 ${q.code} 題`;
    cornerQnum.style.opacity = started ? "1" : "0";
    stagePill.textContent = STAGE_LABELS[stage] || "";

    // 4. 聲音播放動畫狀態
    const isPlaying = Boolean(state.audio && state.audio.isPlaying);
    audioRings.classList.toggle("playing", isPlaying);

    // 5. 切題時預載圖片並套用該題專屬半身遮罩方向
    if (lastQuestionId !== q.id) {
      lastQuestionId = q.id;
      sceneImg.src = q.sceneImage;
      charSilhouette.src = q.characterImage;
      charReveal.src = q.characterImage;
      characterFrame.dataset.mask = q.revealMask || "right-half";
    }

    // 6. 零爆雷不變量：僅 Stage 4 寫入答案文字並施放金粉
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

  // 初始渲染並向主持人端請求最新狀態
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
