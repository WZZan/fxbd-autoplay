// ==UserScript==
// @name         富學寶典自動播放
// @namespace    fxbd-autoplay
// @version      1.1
// @description  自動播放晉升課程未完成的影片，播完自動跳下一章、下一門課
// @match        https://iedu.foxconn.com/public/user/promotionCourse*
// @match        https://iedu.foxconn.com/public/play/playCourse*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const STORAGE_KEY = 'fxbd_autoplay';
  const MIN_DELAY = 3000;
  const MAX_DELAY = 7000;

  function randomDelay() {
    return MIN_DELAY + Math.random() * (MAX_DELAY - MIN_DELAY);
  }

  function log(msg) {
    console.log('%c[自動播放]%c ' + msg, 'color:#e67e22;font-weight:bold', 'color:inherit');
  }

  function getState() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; }
  }

  function setState(s) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  }

  // ── floating panel ──

  function createPanel() {
    const panel = document.createElement('div');
    Object.assign(panel.style, {
      position: 'fixed', bottom: '20px', right: '20px', zIndex: '99999',
      background: '#1a1a2e', color: '#eee', padding: '12px 16px',
      borderRadius: '10px', fontSize: '14px', lineHeight: '1.6',
      boxShadow: '0 4px 20px rgba(0,0,0,.4)', minWidth: '220px',
      fontFamily: 'system-ui, sans-serif', cursor: 'move',
      userSelect: 'none',
    });
    panel.id = 'fxbd-panel';
    panel.innerHTML = `
      <div style="font-weight:bold;margin-bottom:6px">🎬 自動播放</div>
      <div id="fxbd-status">初始化中…</div>
      <div id="fxbd-note" style="color:#f1c40f;max-width:260px"></div>
      <div style="margin-top:8px">
        <button id="fxbd-stop" style="background:#e74c3c;color:#fff;border:none;padding:4px 14px;border-radius:5px;cursor:pointer;font-size:13px">停止</button>
      </div>
    `;
    document.body.appendChild(panel);

    // draggable
    let dragging = false, ox, oy;
    panel.addEventListener('mousedown', e => {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      ox = e.clientX - panel.offsetLeft;
      oy = e.clientY - panel.offsetTop;
    });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.right = 'auto';
      panel.style.top = (e.clientY - oy) + 'px';
      panel.style.bottom = 'auto';
    });
    document.addEventListener('mouseup', () => { dragging = false; });

    document.getElementById('fxbd-stop').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEY);
      setStatus('已停止');
      log('使用者停止自動播放');
    });
  }

  function setStatus(text) {
    const el = document.getElementById('fxbd-status');
    if (el) el.textContent = text;
    log(text);
  }

  function setNote(text) {
    const el = document.getElementById('fxbd-note');
    if (!el || el.textContent === text) return;
    el.textContent = text;
    if (text) log(text);
  }

  // ── promotionCourse page: collect courses ──

  function handleCourseList() {
    createPanel();
    setStatus('正在收集課程清單…');

    setTimeout(() => {
      const links = document.querySelectorAll('a[href*="playCourse?courseId="]');
      const courses = [];
      const seen = new Set();

      for (const link of links) {
        const m = link.href.match(/courseId=(\d+)/);
        if (!m || seen.has(m[1])) continue;
        seen.add(m[1]);

        const heading = link.closest('li')?.querySelector('h3 a, h4 a');
        const name = heading ? heading.textContent.trim()
                   : link.querySelector('img')?.alt
                   || link.textContent.trim()
                   || m[1];
        courses.push({ id: m[1], name });
      }

      if (courses.length === 0) {
        setStatus('找不到任何課程');
        return;
      }

      const state = { courses, idx: 0, active: true };
      setState(state);
      setStatus(`找到 ${courses.length} 門課，準備開始…`);
      log('課程清單: ' + courses.map((c, i) => `${i + 1}. ${c.name}`).join(', '));

      setTimeout(() => {
        location.href = '/public/play/playCourse?courseId=' + courses[0].id;
      }, randomDelay());
    }, 2000);
  }

  // ── playCourse page: auto-play chapters ──

  function handlePlayCourse() {
    const state = getState();
    if (!state.active) return;

    createPanel();

    const courseName = state.courses?.[state.idx]?.name || '未知課程';
    const total = state.courses?.length || '?';
    setStatus(`課程 ${state.idx + 1}/${total}：${courseName}\n等待頁面載入…`);

    setTimeout(() => startChapterLoop(), 3000);
  }

  function startChapterLoop() {
    const state = getState();
    if (!state.active) return;

    const chapters = document.querySelectorAll('#content-chapter dd');
    if (chapters.length === 0) {
      setStatus('找不到章節，2 秒後重試…');
      setTimeout(startChapterLoop, 2000);
      return;
    }

    // find first incomplete chapter
    let target = null;
    let targetIdx = -1;
    for (let i = 0; i < chapters.length; i++) {
      const statusEl = chapters[i].querySelector('.right');
      const status = statusEl ? statusEl.textContent.trim() : '';
      if (status !== '已完成') {
        target = chapters[i];
        targetIdx = i;
        break;
      }
    }

    if (!target) {
      setStatus('本課程所有章節已完成，跳到下一門…');
      goNextCourse();
      return;
    }

    const chapterName = target.querySelector('.left')?.textContent.trim() || `第 ${targetIdx + 1} 章`;
    const courseName = state.courses?.[state.idx]?.name || '';
    setStatus(`${courseName}\n▶ ${chapterName}（${targetIdx + 1}/${chapters.length}）`);

    // click on the chapter
    target.click();
    log(`點擊章節: ${chapterName}`);

    // wait for video to load, then click play
    setTimeout(() => clickPlayAndWatch(), 2000);
  }

  function clickPlayAndWatch() {
    const state = getState();
    if (!state.active) return;

    // mute the video
    const muteBtn = document.querySelector('.vjs-mute-control');
    if (muteBtn && !muteBtn.classList.contains('vjs-vol-0')) {
      muteBtn.click();
      log('已靜音');
    }

    // click the big play button overlay if visible
    const bigPlayBtn = document.querySelector('.vjs-big-play-button');
    if (bigPlayBtn && isVisible(bigPlayBtn)) {
      bigPlayBtn.click();
      log('點擊播放按鈕');
    }

    // find the <video> element
    const video = document.querySelector('video');
    if (!video) {
      setStatus('找不到影片元素，2 秒後重試…');
      setTimeout(() => clickPlayAndWatch(), 2000);
      return;
    }

    // if video is paused, click play button in control bar
    if (video.paused) {
      const playBtn = document.querySelector('.vjs-play-control');
      if (playBtn) {
        playBtn.click();
        log('點擊控制列播放鍵');
      }
    }

    startProgressPoll(video);
  }

  let pollTimer = null;
  const REWIND_SEC = 15;
  const MAX_PLAY_TRIES = 10;     // 連續幾次檢查都播不起來就重新整理
  const MAX_RELOADS = 3;         // 重新整理的次數上限
  const HEALTHY_TICKS = 10;      // 連續幾次檢查都有在播，才把重整次數歸零
  const RELOAD_KEY = 'fxbd_reloads';

  function tryPlay(video) {
    const p = video.play();
    if (!p) return;
    p.catch(e => {
      if (e.name === 'AbortError') return; // 換影片或又被暫停，下次檢查會再試
      if (e.name === 'NotAllowedError') {
        video.muted = true; // 靜音後瀏覽器通常就允許自動播放
        blocked = true;
        setNote('⚠ 瀏覽器擋下自動播放，請點一下頁面');
      } else {
        setNote(`⚠ 播放失敗：${e.name}`);
      }
    });
  }

  let blocked = false;

  // 播不起來太多次時重新整理；回傳 true 表示已安排重整
  function reloadIfAllowed() {
    const n = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
    if (n >= MAX_RELOADS) {
      setNote(`⚠ 已重新整理 ${n} 次仍無法播放，請檢查網路或登入狀態`);
      return false;
    }
    sessionStorage.setItem(RELOAD_KEY, String(n + 1));
    setNote(`⚠ 一直播不起來，重新整理頁面（${n + 1}/${MAX_RELOADS}）`);
    location.reload();
    return true;
  }

  function startProgressPoll(video) {
    if (pollTimer) clearInterval(pollTimer);

    let failTries = 0;
    let healthyTicks = 0;
    let lastTime = video.currentTime;

    pollTimer = setInterval(() => {
      const state = getState();
      if (!state.active) {
        clearInterval(pollTimer);
        return;
      }

      // ── check if chapter is marked completed → move on ──
      const activeChapter = document.querySelector('#content-chapter dd.active .right');
      if (activeChapter && activeChapter.textContent.trim() === '已完成') {
        clearInterval(pollTimer);
        log('章節已標記「已完成」');
        const delay = randomDelay();
        log(`等待 ${(delay / 1000).toFixed(1)} 秒後跳下一章…`);
        setTimeout(() => startChapterLoop(), delay);
        return;
      }

      // ── keep video playing if it got paused ──
      // 停在 0 秒（剛換章節）也要處理，所以不檢查 currentTime
      const advanced = video.currentTime !== lastTime;
      lastTime = video.currentTime;
      if (advanced) {
        failTries = 0;
        blocked = false;
        setNote('');
        if (++healthyTicks >= HEALTHY_TICKS) sessionStorage.removeItem(RELOAD_KEY);
      } else {
        healthyTicks = 0;
      }

      if (!video.ended && (video.paused || video.error)) {
        // 被瀏覽器擋下時重整也沒用，只持續重試
        if (++failTries > MAX_PLAY_TRIES && !blocked) {
          failTries = 0;
          if (reloadIfAllowed()) {
            clearInterval(pollTimer);
            return;
          }
        }
        log(`影片停在 ${formatTime(video.currentTime)}，嘗試恢復播放`);
        tryPlay(video);
      }

      // ── video ended or stuck near end but chapter not complete → rewind and replay ──
      const dur = video.duration;
      if (dur && dur > 0) {
        const pct = video.currentTime / dur;

        if ((video.ended || (pct >= 0.95 && video.paused)) && activeChapter && activeChapter.textContent.trim() !== '已完成') {
          const seekTo = Math.max(0, dur - REWIND_SEC);
          log(`影片播完但章節未完成（${activeChapter.textContent.trim()}），倒退到 ${formatTime(seekTo)} 重播…`);
          video.currentTime = seekTo;
          const playBtn = document.querySelector('.vjs-play-control');
          if (playBtn) playBtn.click();
        }

        // update status panel
        const pctStr = (pct * 100).toFixed(1);
        const remaining = formatTime(dur - video.currentTime);
        const chapterStatus = activeChapter ? activeChapter.textContent.trim() : '?';
        const statusEl = document.getElementById('fxbd-status');
        if (statusEl) {
          const lines = statusEl.textContent.split('\n');
          const base = lines.length >= 2 ? lines[0] + '\n' + lines[1] : lines[0];
          statusEl.textContent = base + `\n進度 ${pctStr}%　剩餘 ${remaining}　狀態：${chapterStatus}`;
        }
      }
    }, 3000);
  }

  function goNextCourse() {
    const state = getState();
    if (!state.active) return;

    state.idx++;
    if (state.idx >= state.courses.length) {
      setStatus('🎉 所有課程已播放完畢！');
      localStorage.removeItem(STORAGE_KEY);
      return;
    }

    setState(state);
    const next = state.courses[state.idx];
    setStatus(`跳轉至：${next.name}…`);

    setTimeout(() => {
      location.href = '/public/play/playCourse?courseId=' + next.id;
    }, randomDelay());
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function formatTime(sec) {
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  // ── entry point ──

  if (location.pathname.includes('/promotionCourse')) {
    handleCourseList();
  } else if (location.pathname.includes('/playCourse')) {
    handlePlayCourse();
  }
})();
