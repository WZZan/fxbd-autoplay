// ==UserScript==
// @name         富學寶典自動播放
// @namespace    fxbd-autoplay
// @version      1.2.1
// @description  自動播放晉升課程未完成的影片（可勾選課程），播完自動跳下一章、下一門課
// @match        https://iedu.foxconn.com/public/user/promotionCourse*
// @match        https://iedu.foxconn.com/public/play/playCourse*
// @license      MIT
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const STORAGE_KEY = 'fxbd_autoplay';
  const SELECTION_KEY = 'fxbd_selection'; // 記住勾選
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
      if (e.target.tagName === 'BUTTON' || e.target.closest('#fxbd-picker')) return;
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

  // ── promotionCourse page: pick courses ──

  function parseDuration(text) {
    const m = text.match(/(\d+(?::\d{2}){1,2})(?!\d)/);
    return m ? m[1].split(':').reduce((acc, n) => acc * 60 + Number(n), 0) : 0;
  }

  // 讀取一個分區內的課程；已完成的課不會顯示學分
  function readCourses(selector, seen) {
    const list = [];
    for (const li of document.querySelectorAll(`${selector} li`)) {
      const link = li.querySelector('a[href*="playCourse?courseId="]');
      const id = link?.href.match(/courseId=(\d+)/)?.[1];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const credit = [...li.querySelectorAll('.small_title')]
        .map(p => p.textContent.match(/[:：]\s*(\d+(?:\.\d+)?)\s*分/))
        .find(Boolean);
      list.push({
        id,
        name: li.querySelector('h3 a, h4 a')?.textContent.trim() || li.querySelector('img')?.alt || id,
        credit: credit ? Number(credit[1]) : 0,
        seconds: parseDuration(li.querySelector('.modality')?.textContent || ''),
        done: !!li.querySelector('i.complete'),
      });
    }
    return list;
  }

  // 頁首的「已得/目標」學分：第 1 格必修、第 2 格選修
  function readElectiveCredit() {
    const m = document.querySelectorAll('.xueshi')[1]?.textContent.match(/([\d.]+)\s*\/\s*([\d.]+)/);
    return m ? { earned: Number(m[1]), target: Number(m[2]) } : { earned: 0, target: 8 };
  }

  // 找出總時長最短、學分合計達到 need 的組合；湊不滿時回傳 null
  function pickShortest(courses, need) {
    const cap = Math.ceil(need * 10);
    if (cap <= 0) return [];
    const best = Array(cap + 1).fill(null);
    best[0] = { seconds: 0, ids: [] };
    for (const c of courses) {
      if (!c.credit || !c.seconds) continue;
      const gain = Math.round(c.credit * 10);
      for (let have = cap - 1; have >= 0; have--) {
        if (!best[have]) continue;
        const to = Math.min(cap, have + gain);
        const seconds = best[have].seconds + c.seconds;
        if (!best[to] || seconds < best[to].seconds) {
          best[to] = { seconds, ids: [...best[have].ids, c.id] };
        }
      }
    }
    return best[cap] && best[cap].ids;
  }

  function formatLength(sec) {
    const min = Math.round(sec / 60);
    const h = Math.floor(min / 60);
    return h ? `${h} 小時 ${min % 60} 分鐘` : `${min} 分鐘`;
  }

  // 選修記「有勾的」、必修記「取消的」，新出現的必修課才會預設勾選
  function loadSelection() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(SELECTION_KEY)); } catch { /* 格式壞掉就用預設 */ }
    return { skipped: new Set(v?.skipped || []), electives: new Set(v?.electives || []) };
  }

  function handleCourseList() {
    createPanel();
    document.getElementById('fxbd-stop').style.display = 'none';
    setStatus('正在收集課程清單…');
    setTimeout(showPicker, 1000);
  }

  function showPicker() {
    const seen = new Set();
    const requiredAll = readCourses('#store_course', seen);
    const electiveAll = readCourses('#study_over', seen);
    const total = requiredAll.length + electiveAll.length;
    if (total === 0) {
      setStatus('找不到任何課程');
      return;
    }

    const required = requiredAll.filter(c => !c.done);
    const elective = electiveAll.filter(c => !c.done);
    const doneCount = total - required.length - elective.length;
    setStatus(doneCount ? `已完成 ${doneCount} 門，以下是還沒看完的` : '請勾選要播放的課程');

    const { earned, target } = readElectiveCredit();
    const need = Math.max(0, target - earned);
    const saved = loadSelection();
    const boxes = new Map(); // courseId → checkbox

    const make = (tag, style, text) => {
      const el = document.createElement(tag);
      if (style) el.style.cssText = style;
      if (text) el.textContent = text;
      return el;
    };
    const button = (text, color, onClick) => {
      const b = make('button', `background:${color};color:#fff;border:none;padding:4px 10px;border-radius:5px;cursor:pointer;font-size:13px;margin-right:6px`, text);
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    };

    const picker = make('div', 'cursor:default;width:380px;max-width:80vw');
    picker.id = 'fxbd-picker';
    const list = make('div', 'max-height:50vh;overflow-y:auto;margin:6px 0');
    picker.appendChild(list);

    const addSection = (title, courses, isChecked) => {
      list.appendChild(make('div', 'font-weight:bold;margin-top:8px;color:#f39c12', title));
      if (!courses.length) list.appendChild(make('div', 'opacity:.7', '都看完了 ✅'));
      for (const c of courses) {
        const row = make('label', 'display:flex;gap:6px;align-items:center;margin:0;padding:2px 0;font-weight:normal;cursor:pointer');
        const box = make('input', 'margin:0;flex:none');
        box.type = 'checkbox';
        box.checked = isChecked(c);
        box.addEventListener('change', update);
        boxes.set(c.id, box);
        const name = make('span', 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', c.name);
        name.title = c.name;
        row.append(box, name,
          make('span', 'flex:none;width:52px;text-align:right', c.credit ? `${c.credit} 分` : '－'),
          make('span', 'flex:none;width:64px;text-align:right;opacity:.75', c.seconds ? formatTime(c.seconds) : '－'));
        list.appendChild(row);
      }
    };

    addSection('必修', required, c => !saved.skipped.has(c.id));
    addSection('選修', elective, c => saved.electives.has(c.id));

    const setElectives = ids => {
      for (const c of elective) boxes.get(c.id).checked = ids.includes(c.id);
      update();
    };
    const tools = make('div', 'margin:6px 0');
    tools.append(
      button(need ? `最省時間湊滿 ${need} 分` : '選修已達標', '#2980b9', () => {
        const ids = pickShortest(elective, need);
        if (ids) setElectives(ids);
        else setNote('⚠ 剩下的選修全選也湊不滿學分');
      }),
      button('清除選修', '#7f8c8d', () => setElectives([])));

    const summary = make('div', 'border-top:1px solid #555;padding-top:6px;margin-bottom:8px;white-space:pre-line');
    const start = button('開始播放', '#27ae60', () => {
      const courses = chosen().map(({ id, name }) => ({ id, name }));
      if (!courses.length) return;
      setState({ courses, idx: 0, active: true });
      start.disabled = true;
      setStatus(`共 ${courses.length} 門課，準備開始…`);
      log('課程清單: ' + courses.map((c, i) => `${i + 1}. ${c.name}`).join(', '));
      location.href = '/public/play/playCourse?courseId=' + courses[0].id;
    });
    picker.append(tools, summary, start);

    const isOn = c => boxes.get(c.id).checked;
    const chosen = () => [...required, ...elective].filter(isOn); // 先必修、後選修

    function update() {
      setNote('');
      localStorage.setItem(SELECTION_KEY, JSON.stringify({
        skipped: required.filter(c => !isOn(c)).map(c => c.id),
        electives: elective.filter(isOn).map(c => c.id),
      }));
      const credit = earned + elective.filter(isOn).reduce((n, c) => n + c.credit, 0);
      const picked = chosen();
      const lack = target - credit;
      summary.textContent =
        `選修 ${credit} / ${target} 分 ${lack > 0 ? `⚠ 還差 ${lack} 分` : '✅'}` +
        (earned ? `（含已得 ${earned} 分）` : '') +
        `\n共 ${picked.length} 門，影片總長 ${formatLength(picked.reduce((n, c) => n + c.seconds, 0))}`;
      start.disabled = !picked.length;
      start.style.opacity = picked.length ? '1' : '.5';
    }

    document.getElementById('fxbd-note').after(picker);
    update();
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
