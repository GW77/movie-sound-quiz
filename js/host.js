/**
 * 主持人操作控台控制器（host.html）
 * 負責：15 題切換、四階段狀態推進、防誤觸公布答案、音訊播放／自訂上傳、鍵盤快捷鍵與雙螢幕即時同步。
 */
(function () {
  const QUESTIONS = window.MOVIE_QUESTIONS || [];
  const bus = new window.SyncBus("host");

  // DOM 參照
  const elQuestionList = document.getElementById("questionList");
  const elSidebarProgress = document.getElementById("sidebarProgress");
  const qSearchInput = document.getElementById("qSearchInput");
  const btnRandomQuestion = document.getElementById("btnRandomQuestion");
  const elCurrentQBadge = document.getElementById("currentQBadge");
  const elStepBoxes = document.querySelectorAll(".step-box");

  const btnOpenAudience = document.getElementById("btnOpenAudience");
  const btnStartGame = document.getElementById("btnStartGame");
  const btnRestartGame = document.getElementById("btnRestartGame");
  const btnStage2 = document.getElementById("btnStage2");
  const btnStage3 = document.getElementById("btnStage3");
  const btnRevealAnswer = document.getElementById("btnRevealAnswer");
  const btnHideAnswer = document.getElementById("btnHideAnswer");
  const btnPrevQ = document.getElementById("btnPrevQ");
  const btnResetQ = document.getElementById("btnResetQ");
  const btnNextQ = document.getElementById("btnNextQ");

  const btnPlayAudio = document.getElementById("btnPlayAudio");
  const btnPauseAudio = document.getElementById("btnPauseAudio");
  const btnReplayAudio = document.getElementById("btnReplayAudio");
  const audioUploadInput = document.getElementById("audioUploadInput");
  const btnClearUpload = document.getElementById("btnClearUpload");
  const seekSlider = document.getElementById("seekSlider");
  const timeCurrent = document.getElementById("timeCurrent");
  const timeTotal = document.getElementById("timeTotal");
  const volumeSlider = document.getElementById("volumeSlider");
  const volumeLabel = document.getElementById("volumeLabel");
  const audioSourceTag = document.getElementById("audioSourceTag");
  const audioExpectedPath = document.getElementById("audioExpectedPath");
  const audioErrorAlert = document.getElementById("audioErrorAlert");
  const btnToggleAudioSource = document.getElementById("btnToggleAudioSource");
  const ytUrlInput = document.getElementById("ytUrlInput");
  const ytStartInput = document.getElementById("ytStartInput");
  const ytEndInput = document.getElementById("ytEndInput");
  const btnSaveYt = document.getElementById("btnSaveYt");

  // 右側主持人專區
  const hostQCode = document.getElementById("hostQCode");
  const hostDifficultyBadge = document.getElementById("hostDifficultyBadge");
  const hostGenre = document.getElementById("hostGenre");
  const hostAnswerTitle = document.getElementById("hostAnswerTitle");
  const hostAnswerEn = document.getElementById("hostAnswerEn");
  const hostAccepted = document.getElementById("hostAccepted");
  const hintAudio = document.getElementById("hintAudio");
  const hintScene = document.getElementById("hintScene");
  const hintChar = document.getElementById("hintChar");
  const hostTrivia = document.getElementById("hostTrivia");

  // 縮圖預覽
  const miniPreviewBox = document.getElementById("miniPreviewBox");
  const miniPreviewIframe = document.getElementById("miniPreviewIframe");

  let state = bus.loadState();
  let revealedIds = new Set(Array.isArray(state.revealedIds) ? state.revealedIds : []);
  let currentFilter = "all";
  let currentSearch = "";
  let answerArmedTimer = null;
  let answerArmed = false;
  let isSeeking = false;

  // ==================== 音訊引擎 ====================
  const audioEngine = new window.MovieAudioEngine({
    onStateChange: (audioState) => {
      state.audio = audioState;
      const q = QUESTIONS[state.questionIndex];
      if (q) {
        const cfg = audioEngine.getYouTubeConfig(q);
        state.ytConfig = cfg ? { ...cfg, questionId: q.id } : null;
      }
      updateAudioUI(audioState);
      bus.publish(state);
    },
    onError: (msg) => {
      audioErrorAlert.textContent = `⚠ ${msg}`;
      audioErrorAlert.classList.add("show");
    }
  });

  function formatTime(sec) {
    if (!sec || isNaN(sec)) return "00:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function updateAudioUI(a) {
    timeCurrent.textContent = formatTime(a.currentTime);
    timeTotal.textContent = formatTime(a.duration);
    if (!isSeeking && a.duration > 0) {
      seekSlider.value = Math.round((a.currentTime / a.duration) * 1000);
    }
    audioSourceTag.textContent = a.label || "";
    btnPlayAudio.textContent = a.isPlaying ? "播放中..." : "播放聲音";
    btnPlayAudio.disabled = a.isPlaying;
    btnPauseAudio.disabled = !a.isPlaying;

    const q = QUESTIONS[state.questionIndex];
    if (q) {
      btnClearUpload.style.display = audioEngine.hasCustomFile(q.id) ? "inline-flex" : "none";
    }
  }

  function clearAudioError() {
    audioErrorAlert.classList.remove("show");
    audioErrorAlert.textContent = "";
  }

  // ==================== 左側 100 題清單渲染（支援搜尋、快篩與「✓ 已揭曉」標記） ====================
  function renderSidebar() {
    elQuestionList.innerHTML = "";
    const kw = currentSearch.trim().toLowerCase();
    QUESTIONS.forEach((q, idx) => {
      const isDone = revealedIds.has(q.id);
      if (currentFilter === "unplayed" && isDone) return;
      if (["easy", "medium", "hard"].includes(currentFilter) && q.difficulty !== currentFilter) return;
      if (kw) {
        const hay = `${q.code} ${q.title} ${q.englishTitle} ${q.genre} ${(q.acceptedAnswers || []).join(" ")}`.toLowerCase();
        if (!hay.includes(kw)) return;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.qidx = String(idx);
      btn.className = `q-item${idx === state.questionIndex ? " active" : ""}${isDone ? " revealed" : ""}`;
      btn.innerHTML = `
        <div class="q-item-left">
          <span class="q-code">${q.code}</span>
          <span class="q-title-text">${isDone ? '<span class="q-done-mark">✓</span>' : ""}${q.title}</span>
        </div>
        <span class="badge badge-${q.difficulty}">${q.difficultyLabel}</span>
      `;
      btn.addEventListener("click", () => selectQuestion(idx));
      elQuestionList.appendChild(btn);
    });
  }

  // ==================== 主持人介面完整渲染 ====================
  function renderHostUI() {
    const q = QUESTIONS[state.questionIndex];
    if (!q) return;

    elSidebarProgress.textContent = `${q.code} / ${QUESTIONS.length} · 已玩 ${revealedIds.size}`;
    elCurrentQBadge.textContent = state.started
      ? `進行中：第 ${q.code} 題（Stage ${state.stage}）`
      : "待機中：觀眾畫面顯示開場主視覺";

    // 重新渲染符合篩選的左側清單並捲動目前題目至可見範圍
    renderSidebar();
    const activeEl = elQuestionList.querySelector(`.q-item[data-qidx="${state.questionIndex}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }

    // 更新四階段進度條
    elStepBoxes.forEach((box) => {
      const s = Number(box.dataset.step);
      box.classList.toggle("active", state.started && s === state.stage);
      box.classList.toggle("done", state.started && s < state.stage);
    });

    // 更新按鈕狀態
    btnStartGame.textContent = state.started ? "已開始遊戲" : "開始遊戲";
    btnStage2.classList.toggle("btn-gold", state.started && state.stage === 1);
    btnStage3.classList.toggle("btn-gold", state.started && state.stage === 2);
    btnHideAnswer.disabled = !(state.started && state.stage === 4);
    btnPrevQ.disabled = state.questionIndex === 0;
    btnNextQ.disabled = state.questionIndex === QUESTIONS.length - 1;

    if (!answerArmed) {
      btnRevealAnswer.textContent = state.stage === 4 ? "已公布答案（完整片段放映中）" : "公布答案＋播完整片段";
    }

    const CORNER_NAMES = {
      "top-left": "左上角",
      "top-right": "右上角",
      "bottom-left": "左下角",
      "bottom-right": "右下角"
    };
    const activeCorner = state.cornerOverride || q.corner || "bottom-right";
    if (qSearchInput) {
    qSearchInput.addEventListener("input", () => {
      currentSearch = qSearchInput.value || "";
      renderSidebar();
    });
  }

  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      currentFilter = pill.dataset.filter || "all";
      document.querySelectorAll(".filter-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
      renderSidebar();
    });
  });

  if (btnRandomQuestion) {
    btnRandomQuestion.addEventListener("click", () => {
      const unplayedIndices = QUESTIONS
        .map((q, idx) => ({ q, idx }))
        .filter(({ q }) => !revealedIds.has(q.id))
        .filter(({ q }) => !["easy", "medium", "hard"].includes(currentFilter) || q.difficulty === currentFilter)
        .map(({ idx }) => idx);

      const pool = unplayedIndices.length ? unplayedIndices : QUESTIONS.map((_, idx) => idx);
      const others = pool.filter((idx) => idx !== state.questionIndex);
      const pickFrom = others.length ? others : pool;
      const randomIdx = pickFrom[Math.floor(Math.random() * pickFrom.length)];
      selectQuestion(randomIdx);
    });
  }

  const btnRandomCorner = document.getElementById("btnRandomCorner");
    if (btnRandomCorner) {
      btnRandomCorner.textContent = `Stage 2 換一角（目前：${CORNER_NAMES[activeCorner] || "右下角"}）`;
    }

    const blurPct = typeof state.mosaicBlurPercent === "number" ? state.mosaicBlurPercent : 80;
    const mosaicBlurSlider = document.getElementById("mosaicBlurSlider");
    const mosaicBlurLabel = document.getElementById("mosaicBlurLabel");
    if (mosaicBlurSlider && mosaicBlurLabel) {
      mosaicBlurSlider.value = blurPct;
      mosaicBlurLabel.textContent = `${blurPct}%`;
    }
    btnStage3.textContent = `揭露第三階段（${blurPct}% 馬賽克濾鏡）`;

    // 右側主持人專用資訊（絕不同步至觀眾端）
    hostQCode.textContent = `第 ${q.code} 題`;
    hostDifficultyBadge.className = `badge badge-${q.difficulty}`;
    hostDifficultyBadge.textContent = q.difficultyLabel;
    hostGenre.textContent = q.genre;
    hostAnswerTitle.textContent = `《${q.title}》`;
    hostAnswerEn.textContent = `${q.englishTitle} (${q.year})`;
    hostAccepted.innerHTML = q.acceptedAnswers
      .map((ans) => `<span class="chip">${ans}</span>`)
      .join("");

    hintAudio.textContent = q.audioHint;
    hintScene.textContent = q.stage2Hint || q.sceneHint || "";
    hintChar.textContent = q.stage3Hint || q.characterHint || "";
    hostTrivia.textContent = q.hostTrivia;

    const ytCfg = audioEngine.getYouTubeConfig(q);
    if (ytCfg) {
      ytUrlInput.value = `https://www.youtube.com/watch?v=${ytCfg.videoId}`;
      ytStartInput.value = ytCfg.start;
      ytEndInput.value = ytCfg.end;
      audioExpectedPath.textContent = `預設曲目：${ytCfg.title}`;
    } else {
      audioExpectedPath.textContent = `預設音檔路徑：${q.audioFile}`;
    }
    btnToggleAudioSource.textContent = audioEngine.preferYouTube ? "改用內建離線音效" : "切回 YouTube 音軌";
  }

  function disarmAnswer() {
    answerArmed = false;
    clearTimeout(answerArmedTimer);
    btnRevealAnswer.textContent = state.stage === 4 ? "已公布答案（放映片段中）" : "公布答案＋播經典片段";
  }

  function syncAndRender() {
    const q = QUESTIONS[state.questionIndex];
    if (q) {
      const cfg = audioEngine.getYouTubeConfig(q);
      state.ytConfig = cfg ? { ...cfg, questionId: q.id } : null;
      if (state.stage === 4) {
        revealedIds.add(q.id);
      }
    }
    state.revealedIds = Array.from(revealedIds);
    bus.publish(state);
    renderHostUI();
  }

  // ==================== 核心流程動作 ====================
  async function selectQuestion(index) {
    const clamped = Math.max(0, Math.min(QUESTIONS.length - 1, index));
    const nextQ = QUESTIONS[clamped];
    disarmAnswer();
    clearAudioError();
    state.questionIndex = clamped;
    state.stage = 1; // 切題自動重置提示階段為 Stage 1（黑幕模式）
    state.cornerOverride = null;
    state.mosaicBlurPercent = 80; // 每題第三階段預設固定回到 80% 馬賽克模糊度
    state.started = true;
    // 關鍵修復：在停止／載入音訊觸發廣播前，先同步更新 ytConfig，徹底杜絕上一題 videoId 殘留！
    const nextCfg = audioEngine.getYouTubeConfig(nextQ);
    state.ytConfig = nextCfg ? { ...nextCfg, questionId: nextQ.id } : null;
    await audioEngine.loadQuestion(nextQ);
    syncAndRender();
  }

  async function setStage(stageNum) {
    disarmAnswer();
    state.started = true;
    state.stage = stageNum;

    // 點擊「揭露第二階段」-> 自動隨機抽一個角落開小窗（縮小 50%）
    if (stageNum === 2) {
      const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
      state.cornerOverride = CORNERS[Math.floor(Math.random() * CORNERS.length)];
    }
    // 點擊「揭露第三階段」-> 自動連動全畫面馬賽克濾鏡（預設模糊程度 80%）
    if (stageNum === 3 && typeof state.mosaicBlurPercent !== "number") {
      state.mosaicBlurPercent = 80;
    }

    syncAndRender();
    if (stageNum >= 2 && !audioEngine.isPlaying) {
      await audioEngine.play();
    }
  }

  // ==================== 事件綁定 ====================
  btnOpenAudience.addEventListener("click", () => {
    window.open("audience.html", "MovieQuizAudience", "width=1280,height=720");
  });

  btnStartGame.addEventListener("click", async () => {
    disarmAnswer();
    state.started = true;
    state.stage = 1;
    await audioEngine.loadQuestion(QUESTIONS[state.questionIndex]);
    syncAndRender();
  });

  btnRestartGame.addEventListener("click", async () => {
    if (!confirm("確定要重置整場遊戲（包含清除已揭曉勾選紀錄），回到開場主視覺與第 01 題嗎？")) return;
    disarmAnswer();
    clearAudioError();
    audioEngine.stop();
    revealedIds.clear();
    state = structuredClone(window.DEFAULT_GAME_STATE);
    await audioEngine.loadQuestion(QUESTIONS[0]);
    syncAndRender();
  });

  btnStage2.addEventListener("click", () => setStage(2));
  btnStage3.addEventListener("click", () => setStage(3));

  if (qSearchInput) {
    qSearchInput.addEventListener("input", () => {
      currentSearch = qSearchInput.value || "";
      renderSidebar();
    });
  }

  document.querySelectorAll(".filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      currentFilter = pill.dataset.filter || "all";
      document.querySelectorAll(".filter-pill").forEach((p) => {
        p.classList.toggle("active", p === pill);
      });
      renderSidebar();
    });
  });

  if (btnRandomQuestion) {
    btnRandomQuestion.addEventListener("click", () => {
      const unplayedIndices = QUESTIONS
        .map((q, idx) => ({ q, idx }))
        .filter(({ q }) => !revealedIds.has(q.id))
        .filter(({ q }) => !["easy", "medium", "hard"].includes(currentFilter) || q.difficulty === currentFilter)
        .map(({ idx }) => idx);

      const pool = unplayedIndices.length ? unplayedIndices : QUESTIONS.map((_, idx) => idx);
      const others = pool.filter((idx) => idx !== state.questionIndex);
      const pickFrom = others.length ? others : pool;
      const randomIdx = pickFrom[Math.floor(Math.random() * pickFrom.length)];
      selectQuestion(randomIdx);
    });
  }

  const btnRandomCorner = document.getElementById("btnRandomCorner");
  if (btnRandomCorner) {
    btnRandomCorner.addEventListener("click", () => {
      const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
      const q = QUESTIONS[state.questionIndex];
      const cur = state.cornerOverride || q?.corner || "bottom-right";
      const others = CORNERS.filter((c) => c !== cur);
      state.cornerOverride = others[Math.floor(Math.random() * others.length)];
      syncAndRender();
    });
  }

  const mosaicBlurSlider = document.getElementById("mosaicBlurSlider");
  const mosaicBlurLabel = document.getElementById("mosaicBlurLabel");
  if (mosaicBlurSlider) {
    mosaicBlurSlider.addEventListener("input", () => {
      const pct = Number(mosaicBlurSlider.value) || 80;
      state.mosaicBlurPercent = pct;
      if (mosaicBlurLabel) mosaicBlurLabel.textContent = `${pct}%`;
      syncAndRender();
    });
  }

  // 公布答案（若尚未到 Stage 3，啟用 3 秒內二次確認防誤觸爆雷；公布答案時自動在大螢幕放映真實電影經典情節影片！）
  btnRevealAnswer.addEventListener("click", async () => {
    if (state.stage === 4) return;
    if (state.stage < 3 && !answerArmed) {
      answerArmed = true;
      btnRevealAnswer.textContent = "尚未顯示第三階段，再按一次確認公布並播影片";
      clearTimeout(answerArmedTimer);
      answerArmedTimer = setTimeout(disarmAnswer, 3000);
      return;
    }
    setStage(4);
    if (!audioEngine.isPlaying) {
      await audioEngine.replay();
    }
  });

  btnHideAnswer.addEventListener("click", () => {
    if (state.stage === 4) {
      setStage(3);
    }
  });

  btnPrevQ.addEventListener("click", () => selectQuestion(state.questionIndex - 1));
  btnNextQ.addEventListener("click", () => selectQuestion(state.questionIndex + 1));

  btnResetQ.addEventListener("click", async () => {
    disarmAnswer();
    clearAudioError();
    state.started = true;
    state.stage = 1;
    await audioEngine.loadQuestion(QUESTIONS[state.questionIndex]);
    syncAndRender();
  });

  // 音訊控制
  btnPlayAudio.addEventListener("click", async () => {
    clearAudioError();
    if (!state.started) {
      state.started = true;
      state.stage = 1;
      syncAndRender();
    }
    await audioEngine.play();
  });

  btnPauseAudio.addEventListener("click", () => audioEngine.pause());

  btnReplayAudio.addEventListener("click", async () => {
    clearAudioError();
    if (!state.started) {
      state.started = true;
      state.stage = 1;
      syncAndRender();
    }
    await audioEngine.replay();
  });

  seekSlider.addEventListener("input", () => {
    isSeeking = true;
    const ratio = Number(seekSlider.value) / 1000;
    const dur = state.audio?.duration || 14;
    timeCurrent.textContent = formatTime(ratio * dur);
  });

  seekSlider.addEventListener("change", () => {
    const ratio = Number(seekSlider.value) / 1000;
    audioEngine.seek(ratio);
    isSeeking = false;
  });

  volumeSlider.addEventListener("input", () => {
    const v = Number(volumeSlider.value);
    volumeLabel.textContent = `${v}%`;
    audioEngine.setVolume(v / 100);
  });

  audioUploadInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    clearAudioError();
    audioEngine.setCustomFile(QUESTIONS[state.questionIndex], file);
    audioUploadInput.value = "";
  });

  btnClearUpload.addEventListener("click", () => {
    clearAudioError();
    audioEngine.clearCustomFile(QUESTIONS[state.questionIndex]);
  });

  btnToggleAudioSource.addEventListener("click", () => {
    clearAudioError();
    audioEngine.setPreferYouTube(!audioEngine.preferYouTube);
    renderHostUI();
  });

  btnSaveYt.addEventListener("click", () => {
    clearAudioError();
    const res = audioEngine.setYouTubeOverride(
      QUESTIONS[state.questionIndex],
      ytUrlInput.value,
      ytStartInput.value,
      ytEndInput.value
    );
    if (!res.ok) {
      audioErrorAlert.textContent = `⚠ ${res.error}`;
      audioErrorAlert.classList.add("show");
    } else {
      renderHostUI();
    }
  });

  // ==================== 鍵盤快捷鍵 ====================
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (e.code === "Space") {
      e.preventDefault();
      if (audioEngine.isPlaying) audioEngine.pause();
      else btnPlayAudio.click();
    } else if (e.key === "r" || e.key === "R") {
      btnReplayAudio.click();
    } else if (e.key === "1") {
      setStage(1);
    } else if (e.key === "2") {
      setStage(2);
    } else if (e.key === "3") {
      setStage(3);
    } else if (e.key === "4") {
      btnRevealAnswer.click();
    } else if (e.key === "ArrowLeft") {
      if (state.questionIndex > 0) selectQuestion(state.questionIndex - 1);
    } else if (e.key === "ArrowRight") {
      if (state.questionIndex < QUESTIONS.length - 1) selectQuestion(state.questionIndex + 1);
    }
  });

  // ==================== 即時縮圖等比縮放（1920x1080 -> 容器寬度） ====================
  function updatePreviewScale() {
    const w = miniPreviewBox.clientWidth;
    if (w > 0) {
      const scale = w / 1920;
      miniPreviewIframe.style.transform = `scale(${scale})`;
    }
  }
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(updatePreviewScale).observe(miniPreviewBox);
  }
  window.addEventListener("resize", updatePreviewScale);

  // ==================== 初始化 ====================
  renderSidebar();
  audioEngine.loadQuestion(QUESTIONS[state.questionIndex]).then(() => {
    syncAndRender();
    updatePreviewScale();
  });
})();
