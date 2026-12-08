/* Voice shopping list – app logic. Data stays on the device (localStorage). */
(function () {
  'use strict';

  var P = window.ShopParser;
  var key = P.key;
  var STORE = 'kniyot-v1';
  var CAT_BY_ID = {};
  P.CATEGORIES.forEach(function (c) { CAT_BY_ID[c.id] = c; });

  var Sync = window.ShopSync || null;
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    summary: $('summary'), list: $('list'), input: $('addInput'), form: $('addForm'), chips: $('chips'),
    kbHint: $('kbHint'), mic: $('micBtn'), menuBtn: $('menuBtn'), toast: $('toast'), toastMsg: $('toastMsg'),
    toastAction: $('toastAction'), listen: $('listenLayer'), listenText: $('listenText'), listenState: $('listenState'),
    listenDone: $('listenDone'), listenCancel: $('listenCancel'), sheet: $('sheet'), sheetBody: $('sheetBody'),
    install: $('installCard'), syncPill: $('syncPill')
  };

  var ICON_CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var ICON_STAR = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.8L12 16.6l-5.1 2.8 1.1-5.8-4.3-4 5.8-.7z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  var ICON_SHARE = '<svg class="share-glyph" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // ---------------- State ----------------
  function fresh() {
    return {
      v: 1,
      items: [],
      catalog: {},
      list: { started: Date.now(), bought: [] },
      history: [],
      prefs: { voice: 'auto', hideInstall: false }
    };
  }

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE));
      if (s && s.v === 1 && Array.isArray(s.items)) {
        s.catalog = s.catalog || {};
        s.list = s.list || { started: Date.now(), bought: [] };
        s.history = s.history || [];
        s.prefs = s.prefs || { voice: 'auto' };
        return s;
      }
    } catch (e) { /* ignore */ }
    return fresh();
  }

  var state = load();
  var leaving = {}; // ids currently animating out

  function persistLocal() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* storage full / private */ }
  }

  function save() {
    persistLocal();
    if (Sync) Sync.changed();
  }

  function learn() {
    var keys = Object.keys(state.catalog);
    P.learn(keys.map(function (k) { return state.catalog[k].name; }),
      keys.filter(function (k) { return state.catalog[k].bought > 0; }).map(function (k) { return state.catalog[k].name; }));
  }

  function snapshot() { return JSON.stringify(state); }
  function restore(snap) { state = JSON.parse(snap); leaving = {}; save(); learn(); render(); }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function catalogEntry(name, cat) {
    var k = key(name);
    var c = state.catalog[k];
    if (!c) {
      c = state.catalog[k] = { name: name, cat: cat || P.guessCategory(name), staple: false, added: 0, bought: 0, lastBought: 0 };
    }
    return c;
  }

  function findInList(k) {
    for (var i = 0; i < state.items.length; i++) if (key(state.items[i].name) === k) return state.items[i];
    return null;
  }

  // Add parsed items [{name, qty}] to the list. Returns {added, updated, dup}
  // idPrefix gives ids that every phone derives alike (for sentences that come from Siri).
  function addItems(parsed, idPrefix) {
    var res = { added: [], updated: [], dup: [] };
    parsed.forEach(function (p, i) {
      var name = P.clean(p.name);
      if (!name) return;
      var k = key(name);
      var existing = findInList(k);
      var known = state.catalog[k];
      if (existing) {
        if (p.qty && p.qty !== existing.qty) { existing.qty = p.qty; res.updated.push(existing.name); }
        else res.dup.push(existing.name);
        return;
      }
      var entry = catalogEntry(known ? known.name : name);
      entry.added++;
      if (p.qty) entry.lastQty = p.qty;
      var id = idPrefix ? idPrefix + '_' + i : '';
      if (!id || state.items.some(function (x) { return x.id === id; })) id = uid();
      var item = { id: id, name: entry.name, qty: p.qty || '', cat: entry.cat, added: Date.now() };
      state.items.push(item);
      res.added.push(item.name);
    });
    learn();
    return res;
  }

  function addFromText(text, opts) {
    opts = opts || {};
    var r = P.parse(text);
    if (r.type === 'newList') { openNewList(); return; }
    if (!r.items.length) { toast('לא זיהיתי פריטים. נסו שוב 🙂'); return; }
    var snap = snapshot();

    if (r.type === 'bought' || r.type === 'remove') {
      var found = [], missing = [];
      r.items.forEach(function (p) {
        var it = matchItem(p.name);
        if (it && found.indexOf(it) === -1) found.push(it); else if (!it) missing.push(p.name);
      });
      if (!found.length) { toast('לא מצאתי ברשימה: ' + missing.join(', ')); return; }
      found.forEach(function (it) { finishItem(it.id, r.type === 'bought', true); });
      var verb = r.type === 'bought' ? 'נקנה: ' : 'נמחק: ';
      var msg = verb + found.map(function (i) { return i.name; }).join(', ');
      if (missing.length) msg += ' · לא נמצא: ' + missing.join(', ');
      toast(msg, 'ביטול', function () { restore(snap); });
      return;
    }

    var res = addItems(r.items);
    save();
    render();
    var parts = [];
    if (res.added.length) parts.push('נוסף: ' + res.added.join(', '));
    if (res.updated.length) parts.push('עודכן: ' + res.updated.join(', '));
    if (res.dup.length) parts.push('כבר ברשימה: ' + res.dup.join(', '));
    if (res.added.length || res.updated.length) {
      toast(parts.join(' · '), 'ביטול', function () { restore(snap); });
      flashRows(res.added.concat(res.updated));
    } else {
      toast(parts.join(' · '));
    }
  }

  function matchItem(spoken) {
    var k = key(spoken);
    var noHe = k.split(' ').map(function (w) { return w.length > 2 ? w.replace(/^ה/, '') : w; }).join(' ');
    var cands = [k, noHe];
    var items = state.items.filter(function (i) { return !leaving[i.id]; });
    var tests = [
      function (ik, c) { return ik === c; },
      function (ik, c) { return ik.indexOf(c + ' ') === 0; },
      function (ik, c) { return (' ' + ik + ' ').indexOf(' ' + c + ' ') !== -1; },
      function (ik, c) { return ik.indexOf(c) !== -1; }
    ];
    for (var t = 0; t < tests.length; t++) {
      for (var c = 0; c < cands.length; c++) {
        var hits = items.filter(function (i) { return tests[t](key(i.name), cands[c]); });
        if (hits.length === 1 || (t === 0 && hits.length)) return hits[0];
      }
    }
    return null;
  }

  // Remove an item from the list; bought=true records the purchase.
  function finishItem(id, bought, animate) {
    if (leaving[id]) return;
    var item = state.items.filter(function (i) { return i.id === id; })[0];
    if (!item) return;
    var row = els.list.querySelector('[data-id="' + id + '"]');
    var animated = !!(animate && row);
    var commit = function () {
      if (animated && !leaving[id]) return; // undone meanwhile
      delete leaving[id];
      state.items = state.items.filter(function (i) { return i.id !== id; });
      if (bought) {
        var k = key(item.name);
        var c = catalogEntry(item.name, item.cat);
        c.bought++;
        c.lastBought = Date.now();
        if (item.qty) c.lastQty = item.qty;
        if (state.list.bought.indexOf(k) === -1) state.list.bought.push(k);
      }
      save();
      render();
    };
    if (!animated) { commit(); return; }
    leaving[id] = true;
    if (bought) row.classList.add('done');
    setTimeout(function () { row.classList.add('leaving'); }, bought ? 650 : 0);
    setTimeout(commit, bought ? 950 : 300);
  }

  function toggleStaple(k, name, cat) {
    var c = state.catalog[k] || catalogEntry(name, cat);
    c.staple = !c.staple;
    save();
    return c.staple;
  }

  // ---------------- Rendering ----------------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function staples() {
    return Object.keys(state.catalog).filter(function (k) { return state.catalog[k].staple; })
      .map(function (k) { return state.catalog[k]; });
  }

  function render() {
    var items = state.items;
    var nStaples = staples().length;

    var sum = items.length ? (items.length === 1 ? 'פריט אחד לקנות' : items.length + ' פריטים לקנות') : 'הרשימה ריקה';
    if (nStaples) sum += ' · ' + nStaples + ' קבועים';
    els.summary.textContent = sum;

    if (!items.length) {
      els.list.innerHTML = renderEmpty();
    } else {
      var groups = {};
      items.forEach(function (it) { (groups[it.cat] = groups[it.cat] || []).push(it); });
      var html = '';
      P.CATEGORIES.forEach(function (cat) {
        var g = groups[cat.id];
        if (!g) return;
        html += '<section class="sec"><h2 class="sec-title"><span>' + cat.icon + '</span><span>' + esc(cat.name) +
          '</span><span class="n">' + g.length + '</span></h2><ul class="sec-card">';
        g.forEach(function (it) {
          var c = state.catalog[key(it.name)];
          var on = c && c.staple;
          html += '<li class="row' + (leaving[it.id] ? ' done leaving' : '') + '" data-id="' + it.id + '">' +
            '<button class="check" data-act="buy" aria-label="קניתי ' + esc(it.name) + '"><i>' + ICON_CHECK + '</i></button>' +
            '<button class="row-main" data-act="edit"><span class="row-name">' + esc(it.name) + '</span>' +
            (it.qty ? '<span class="qty">' + esc(it.qty) + '</span>' : '') + '</button>' +
            '<button class="star' + (on ? ' on' : '') + '" data-act="star" aria-pressed="' + (on ? 'true' : 'false') +
            '" aria-label="פריט קבוע לכל שבוע">' + ICON_STAR + '</button></li>';
        });
        html += '</ul></section>';
      });
      els.list.innerHTML = html;
    }
    renderChips();
  }

  function renderEmpty() {
    var st = staples().filter(function (c) { return !findInList(key(c.name)); });
    var doneShopping = state.list.bought.length > 0;
    var html = '<div class="empty"><div class="empty-icon">' + (doneShopping ? '🎉' : '🛒') + '</div>';
    if (doneShopping) {
      html += '<h2>קניתם הכול!</h2><p>כשתרצו להתחיל את הקנייה הבאה, פתחו רשימה חדשה. הפריטים הקבועים ייכנסו אליה לבד.</p>' +
        '<button class="btn primary" data-act="newlist">רשימה חדשה</button>';
    } else {
      html += '<h2>הרשימה ריקה</h2><p>לחצו על המיקרופון למטה ואמרו מה צריך לקנות, למשל: ״חלב, 2 לחם וגבינה צהובה״</p>';
      if (st.length) html += '<button class="btn primary" data-act="addstaples">הוסף ' + st.length + ' פריטים קבועים</button>';
    }
    return html + '</div>';
  }

  function renderChips() {
    var q = key(els.input.value);
    var inList = {};
    state.items.forEach(function (i) { inList[key(i.name)] = true; });
    var out = [];
    if (q) {
      var seen = {};
      var pool = Object.keys(state.catalog).map(function (k) { return { k: k, name: state.catalog[k].name, score: 1000 + state.catalog[k].bought * 3 + state.catalog[k].added, staple: state.catalog[k].staple }; });
      P.dictionaryWords().forEach(function (w) { if (!state.catalog[w] && !/\d/.test(w)) pool.push({ k: w, name: w, score: 0 }); });
      pool.forEach(function (p) {
        var dk = p.k.replace(/יי/g, 'י').replace(/וו/g, 'ו');
        if (inList[p.k] || seen[p.k] || seen[dk]) return;
        var pos = p.k.indexOf(q);
        if (pos === -1 || p.k === q) return;
        var starts = pos === 0 || p.k.charAt(pos - 1) === ' ';
        if (!starts) return;
        seen[p.k] = seen[dk] = true;
        out.push({ name: p.name, staple: p.staple, score: p.score + (pos === 0 ? 50 : 0) - p.k.length });
      });
      out.sort(function (a, b) { return b.score - a.score; });
      out = out.slice(0, 8);
      els.chips.innerHTML = out.map(chipHtml).join('');
      return;
    }
    var keys = Object.keys(state.catalog).filter(function (k) {
      var c = state.catalog[k];
      return !inList[k] && (c.staple || c.bought > 0);
    });
    keys.sort(function (a, b) {
      var A = state.catalog[a], B = state.catalog[b];
      return (B.staple - A.staple) || (B.bought - A.bought) || (B.lastBought - A.lastBought);
    });
    out = keys.slice(0, 10).map(function (k) { return state.catalog[k]; });
    els.chips.innerHTML = out.length ? '<span class="chips-label">להוסיף?</span>' + out.map(chipHtml).join('') : '';
  }

  function chipHtml(c) {
    return '<button class="chip" data-chip="' + esc(c.name) + '">' + (c.staple ? '<span class="st">★</span>' : '<span class="plus">+</span>') +
      esc(c.name) + '</button>';
  }

  function flashRows(names) {
    var keys = names.map(key);
    state.items.forEach(function (it) {
      if (keys.indexOf(key(it.name)) === -1) return;
      var row = els.list.querySelector('[data-id="' + it.id + '"]');
      if (row) {
        row.classList.add('flash');
        if (names.length === 1 && row.scrollIntoView) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }

  // ---------------- Toast ----------------
  var toastTimer;
  var toastUndo = false;
  function toast(msg, actionLabel, action) {
    clearTimeout(toastTimer);
    toastUndo = !!actionLabel;
    els.toastMsg.textContent = msg;
    els.toastAction.textContent = actionLabel || '';
    els.toastAction.onclick = function () { hideToast(); if (action) action(); };
    els.toast.hidden = false;
    els.toast.style.animation = 'none';
    void els.toast.offsetWidth;
    els.toast.style.animation = '';
    toastTimer = setTimeout(hideToast, actionLabel ? 5000 : 3200);
  }
  function hideToast() { els.toast.hidden = true; toastUndo = false; }

  // ---------------- Sheets ----------------
  var sheetOnClose = null;
  function openSheet(html, bind, onClose) {
    els.sheetBody.innerHTML = html;
    els.sheet.hidden = false;
    sheetOnClose = onClose || null;
    if (bind) bind(els.sheetBody);
  }
  function closeSheet() {
    if (els.sheet.hidden) return;
    els.sheet.hidden = true;
    els.sheetBody.innerHTML = '';
    var cb = sheetOnClose; sheetOnClose = null;
    if (cb) cb();
  }

  function openMenu() {
    var nStaples = staples().length;
    var voiceKb = currentVoiceMode() === 'keyboard';
    var html = '<h2 class="sheet-title">תפריט</h2><ul class="menu">' +
      menuItem('newlist', '📝', 'רשימה חדשה', 'הפריטים הקבועים ייכנסו אוטומטית') +
      menuItem('staples', '⭐', 'פריטים קבועים', nStaples ? nStaples + ' פריטים שחוזרים כל שבוע' : 'פריטים שקונים כל שבוע') +
      menuItem('together', '👥', 'רשימה משותפת', Sync && Sync.listId() ? 'משותפת · קוד ' + Sync.formatCode(Sync.listId()) : 'עריכה משותפת עם בני הבית, מכמה טלפונים') +
      menuItem('siri', '🎙️', 'הוספה עם סירי', '״היי סירי, קניות״, בלי לפתוח את האפליקציה') +
      menuItem('share', '📤', 'שליחת הרשימה כהודעה', 'בוואטסאפ, הודעה או כל אפליקציה') +
      menuItem('voice', '🎤', 'אופן ההקלטה', voiceKb ? 'כרגע: מיקרופון של המקלדת' : 'כרגע: זיהוי דיבור באפליקציה') +
      menuItem('install', '📲', 'התקנה על האייפון', 'הוספת האפליקציה למסך הבית') +
      (state.items.length ? menuItem('clear', '🗑️', 'ניקוי הרשימה', 'מחיקת כל הפריטים מהרשימה הנוכחית', 'danger') : '') +
      '</ul>';
    openSheet(html, function (root) {
      root.querySelectorAll('[data-menu]').forEach(function (b) {
        b.addEventListener('click', function () {
          var a = b.getAttribute('data-menu');
          closeSheet();
          if (a === 'newlist') openNewList();
          else if (a === 'staples') openStaples();
          else if (a === 'share') shareList();
          else if (a === 'together') openTogether();
          else if (a === 'siri') openSiri();
          else if (a === 'voice') openVoiceSettings();
          else if (a === 'install') openInstallHelp();
          else if (a === 'clear') clearList();
        });
      });
    });
  }

  function menuItem(act, ic, label, sub, cls) {
    return '<li><button class="menu-item ' + (cls || '') + '" data-menu="' + act + '"><span class="ic">' + ic +
      '</span><span class="tx">' + label + (sub ? '<small>' + sub + '</small>' : '') + '</span></button></li>';
  }

  function openEdit(id) {
    var it = state.items.filter(function (i) { return i.id === id; })[0];
    if (!it) return;
    var k0 = key(it.name);
    var c0 = state.catalog[k0];
    var staple = !!(c0 && c0.staple);
    var cat = it.cat;
    var html = '<h2 class="sheet-title">עריכת פריט</h2>' +
      '<label class="field"><span>שם</span><input id="edName" value="' + esc(it.name) + '" enterkeyhint="done"></label>' +
      '<label class="field"><span>כמות (לא חובה)</span><input id="edQty" value="' + esc(it.qty || '') + '" placeholder="למשל: 2, קילו, 3 חבילות" enterkeyhint="done"></label>' +
      '<div class="field"><span>מחלקה בסופר</span><div class="cat-grid">' +
      P.CATEGORIES.map(function (c) {
        return '<button class="cat-opt' + (c.id === cat ? ' sel' : '') + '" data-cat="' + c.id + '">' + c.icon + ' ' + esc(c.name) + '</button>';
      }).join('') + '</div></div>' +
      '<div class="switch-row"><span class="tx">פריט קבוע<small>ייכנס אוטומטית לכל רשימה חדשה</small></span>' +
      '<button class="switch' + (staple ? ' on' : '') + '" id="edStaple" role="switch" aria-checked="' + staple + '" aria-label="פריט קבוע"></button></div>' +
      '<button class="btn primary" id="edSave">שמירה</button>' +
      '<button class="btn secondary" id="edBought">✓ קניתי</button>' +
      '<button class="btn danger" id="edDelete">מחיקה מהרשימה</button>';
    openSheet(html, function (root) {
      root.querySelectorAll('[data-cat]').forEach(function (b) {
        b.addEventListener('click', function () {
          cat = b.getAttribute('data-cat');
          root.querySelectorAll('[data-cat]').forEach(function (x) { x.classList.toggle('sel', x === b); });
        });
      });
      var sw = $('edStaple');
      sw.addEventListener('click', function () { staple = !staple; sw.classList.toggle('on', staple); sw.setAttribute('aria-checked', staple); });
      var doSave = function () {
        var fresh = state.items.filter(function (i) { return i.id === it.id; })[0];
        if (!fresh) { closeSheet(); toast('הפריט כבר לא ברשימה'); return; }
        it = fresh;
        var snap = snapshot();
        var name = P.clean($('edName').value) || it.name;
        var qty = P.clean($('edQty').value);
        var k = key(name);
        var dupe = findInList(k);
        if (dupe && dupe.id !== it.id) {
          state.items = state.items.filter(function (i) { return i.id !== it.id; });
          if (qty) dupe.qty = qty;
          it = dupe;
        } else {
          it.name = name;
          it.qty = qty;
          it.cat = cat;
        }
        var c = catalogEntry(name, cat);
        c.name = name;
        c.cat = cat;
        c.staple = staple;
        if (qty) c.lastQty = qty;
        save(); learn(); closeSheet(); render();
        toast('נשמר', 'ביטול', function () { restore(snap); });
      };
      $('edSave').addEventListener('click', doSave);
      ['edName', 'edQty'].forEach(function (f) {
        $(f).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doSave(); } });
      });
      $('edBought').addEventListener('click', function () {
        var snap = snapshot(); closeSheet(); finishItem(it.id, true, true);
        toast('נקנה: ' + it.name, 'ביטול', function () { restore(snap); });
      });
      $('edDelete').addEventListener('click', function () {
        var snap = snapshot(); closeSheet(); finishItem(it.id, false, true);
        toast('נמחק: ' + it.name, 'ביטול', function () { restore(snap); });
      });
    });
  }

  // ----- New list -----
  function recentLists() {
    var arr = state.history.slice(-3).map(function (h) { return h.bought || []; });
    arr.push(state.list.bought);
    return arr;
  }

  function openNewList() {
    var lists = recentLists();
    var n = lists.length;
    var picks = {}; // key -> bool
    var stapleKeys = [], freqKeys = [], recentKeys = [];
    var counts = {};
    Object.keys(state.catalog).forEach(function (k) {
      var c = state.catalog[k];
      var count = lists.filter(function (b) { return b.indexOf(k) !== -1; }).length;
      counts[k] = count;
      if (c.staple) { stapleKeys.push(k); picks[k] = true; }
      else if (count >= 2 && count / n >= 0.5) { freqKeys.push(k); picks[k] = true; }
      else if (count >= 1) { recentKeys.push(k); picks[k] = false; }
    });
    var byCount = function (a, b) { return counts[b] - counts[a] || state.catalog[b].bought - state.catalog[a].bought; };
    freqKeys.sort(byCount);
    recentKeys.sort(byCount);
    recentKeys = recentKeys.slice(0, 20);
    var keepOpen = state.items.length > 0;
    var keep = true;

    function row(k, meta) {
      var c = state.catalog[k];
      return '<li class="pick' + (picks[k] ? ' on' : '') + '" data-k="' + esc(k) + '">' +
        '<button class="pick-main" data-pick><span class="box">' + ICON_CHECK + '</span><span>' + esc(c.name) +
        (meta ? '<span class="meta">' + meta + '</span>' : '') + '</span></button>' +
        '<button class="star' + (c.staple ? ' on' : '') + '" data-pstar aria-label="פריט קבוע">' + ICON_STAR + '</button></li>';
    }
    function meta(k) {
      var cnt = counts[k];
      if (!cnt) return '';
      if (n === 1) return 'נקנה ברשימה האחרונה';
      if (cnt === n) return 'נקנה בכל ' + n + ' הרשימות האחרונות';
      return 'נקנה ב־' + cnt + ' מתוך ' + n + ' הרשימות האחרונות';
    }

    var html = '<h2 class="sheet-title">רשימה חדשה</h2>' +
      '<p class="sheet-sub">סמנו מה להכניס לרשימה החדשה. כוכב ⭐ הופך פריט לקבוע, והוא ייכנס לבד בכל פעם.</p>';
    if (keepOpen) {
      html += '<div class="switch-row"><span class="tx">להשאיר את מה שעוד לא נקנה<small>' + state.items.length + ' פריטים ברשימה הנוכחית</small></span>' +
        '<button class="switch on" id="nlKeep" role="switch" aria-checked="true" aria-label="להשאיר פריטים"></button></div>';
    }
    if (stapleKeys.length) html += '<div class="pick-group"><h3><span>⭐ פריטים קבועים</span></h3><ul class="pick-list">' + stapleKeys.map(function (k) { return row(k, meta(k)); }).join('') + '</ul></div>';
    if (freqKeys.length) html += '<div class="pick-group"><h3><span>🔁 קונים כמעט כל פעם</span></h3><ul class="pick-list">' + freqKeys.map(function (k) { return row(k, meta(k)); }).join('') + '</ul></div>';
    if (recentKeys.length) html += '<div class="pick-group"><h3><span>🕘 נקנו לאחרונה</span><button data-all>סמן הכול</button></h3><ul class="pick-list">' + recentKeys.map(function (k) { return row(k, meta(k)); }).join('') + '</ul></div>';
    if (!stapleKeys.length && !freqKeys.length && !recentKeys.length) {
      html += '<p class="note">עדיין אין היסטוריה. אחרי שתסמנו פריטים שקניתם, הם יוצעו כאן בפעם הבאה. אפשר גם לסמן פריט בכוכב ⭐ כדי שייכנס לבד לכל רשימה.</p>';
    }
    html += '<div style="height:14px"></div><button class="btn primary" id="nlCreate">יצירת רשימה חדשה</button>' +
      '<button class="btn secondary" data-close-sheet>ביטול</button>';

    openSheet(html, function (root) {
      var keepBtn = $('nlKeep');
      if (keepBtn) keepBtn.addEventListener('click', function () { keep = !keep; keepBtn.classList.toggle('on', keep); keepBtn.setAttribute('aria-checked', keep); });
      root.querySelectorAll('.pick').forEach(function (li) {
        var k = li.getAttribute('data-k');
        li.querySelector('[data-pick]').addEventListener('click', function () { picks[k] = !picks[k]; li.classList.toggle('on', picks[k]); });
        li.querySelector('[data-pstar]').addEventListener('click', function (e) {
          var on = toggleStaple(k);
          e.currentTarget.classList.toggle('on', on);
          if (on) { picks[k] = true; li.classList.add('on'); }
        });
      });
      var all = root.querySelector('[data-all]');
      if (all) all.addEventListener('click', function () {
        recentKeys.forEach(function (k) { picks[k] = true; });
        root.querySelectorAll('.pick').forEach(function (li) { if (recentKeys.indexOf(li.getAttribute('data-k')) !== -1) li.classList.add('on'); });
      });
      $('nlCreate').addEventListener('click', function () {
        var snap = snapshot();
        createNewList(keepOpen ? keep : false, Object.keys(picks).filter(function (k) { return picks[k]; }));
        closeSheet();
        toast('רשימה חדשה מוכנה · ' + state.items.length + ' פריטים', 'ביטול', function () { restore(snap); });
      });
    }, function () { render(); });
  }

  function createNewList(keepUnbought, keys) {
    state.history.push({ started: state.list.started, ended: Date.now(), bought: state.list.bought.slice() });
    if (state.history.length > 30) state.history = state.history.slice(-30);
    if (!keepUnbought) state.items = [];
    keys.forEach(function (k) {
      var c = state.catalog[k];
      if (!c || findInList(k)) return;
      state.items.push({ id: uid(), name: c.name, qty: c.lastQty || '', cat: c.cat, added: Date.now() });
    });
    state.list = { started: Date.now(), bought: [] };
    leaving = {};
    save();
    render();
  }

  function addStaplesNow() {
    var snap = snapshot();
    var n = 0;
    staples().forEach(function (c) {
      if (findInList(key(c.name))) return;
      state.items.push({ id: uid(), name: c.name, qty: c.lastQty || '', cat: c.cat, added: Date.now() });
      n++;
    });
    save(); render();
    if (n) toast('נוספו ' + n + ' פריטים קבועים', 'ביטול', function () { restore(snap); });
    else toast('כל הפריטים הקבועים כבר ברשימה');
  }

  // ----- Staples -----
  function openStaples() {
    function body() {
      var list = staples().sort(function (a, b) { return a.name.localeCompare(b.name, 'he'); });
      return '<h2 class="sheet-title">פריטים קבועים ⭐</h2>' +
        '<p class="sheet-sub">מה שתוסיפו כאן ייכנס אוטומטית לכל רשימה חדשה. אפשר גם ללחוץ על הכוכב ליד כל פריט ברשימה.</p>' +
        '<form class="add-inline" id="stForm"><input id="stInput" placeholder="למשל: חלב, לחם, ביצים" enterkeyhint="done" autocomplete="off">' +
        '<button class="add-btn" type="submit" aria-label="הוסף"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg></button></form>' +
        (list.length ? '<div class="pick-group"><ul class="pick-list">' + list.map(function (c) {
          return '<li class="pick" data-k="' + esc(key(c.name)) + '"><span class="pick-main"><span>' + (CAT_BY_ID[c.cat] || CAT_BY_ID.other).icon + '</span><span>' + esc(c.name) +
            (c.lastQty ? '<span class="meta">כמות: ' + esc(c.lastQty) + '</span>' : '') + '</span></span>' +
            '<button class="pick-remove" data-unstar aria-label="הסר מהקבועים">✕</button></li>';
        }).join('') + '</ul></div>' : '<p class="note">עוד אין פריטים קבועים.</p>') +
        '<div style="height:14px"></div>' +
        (list.length ? '<button class="btn primary" id="stAddAll">הוספת כל הקבועים לרשימה עכשיו</button>' : '') +
        '<button class="btn secondary" data-close-sheet>סגירה</button>';
    }
    function bind(root) {
      $('stForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var items = P.parseItems($('stInput').value);
        items.forEach(function (p) {
          var c = catalogEntry(state.catalog[key(p.name)] ? state.catalog[key(p.name)].name : p.name);
          c.staple = true;
          if (p.qty) c.lastQty = p.qty;
        });
        save(); learn();
        root.innerHTML = body(); bind(root);
        var inp = $('stInput'); if (inp) inp.focus();
      });
      root.querySelectorAll('[data-unstar]').forEach(function (b) {
        b.addEventListener('click', function () {
          var k = b.closest('.pick').getAttribute('data-k');
          if (state.catalog[k]) state.catalog[k].staple = false;
          save();
          root.innerHTML = body(); bind(root);
        });
      });
      var all = $('stAddAll');
      if (all) all.addEventListener('click', function () { closeSheet(); addStaplesNow(); });
    }
    openSheet(body(), bind, function () { render(); });
  }

  // ----- Share -----
  function listText() {
    var lines = ['🛒 רשימת קניות'];
    P.CATEGORIES.forEach(function (cat) {
      var g = state.items.filter(function (i) { return i.cat === cat.id; });
      if (!g.length) return;
      lines.push('');
      lines.push(cat.icon + ' ' + cat.name);
      g.forEach(function (i) { lines.push('• ' + i.name + (i.qty ? ' – ' + i.qty : '')); });
    });
    return lines.join('\n');
  }

  function shareList() {
    if (!state.items.length) { toast('הרשימה ריקה'); return; }
    var text = listText();
    if (navigator.share) {
      navigator.share({ text: text }).catch(function () { /* cancelled */ });
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(function () { toast('הרשימה הועתקה'); }, function () { toast('לא הצלחתי להעתיק'); });
    }
  }

  function clearList() {
    var snap = snapshot();
    var n = state.items.length;
    state.items = [];
    save(); render();
    toast('נמחקו ' + n + ' פריטים', 'ביטול', function () { restore(snap); });
  }

  // ----- Install help -----
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isStandalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  var deferredPrompt = null;

  function openInstallHelp() {
    var html;
    if (isStandalone) {
      html = '<h2 class="sheet-title">האפליקציה כבר מותקנת ✅</h2><p class="sheet-sub">פתחתם אותה ממסך הבית. כל הנתונים נשמרים על המכשיר שלכם.</p>';
    } else {
      html = '<h2 class="sheet-title">התקנה על האייפון</h2>' +
        '<ol class="steps">' +
        '<li>פתחו את הדף הזה ב־Safari</li>' +
        '<li>לחצו על כפתור השיתוף ' + ICON_SHARE + ' בסרגל של Safari</li>' +
        '<li>גללו ובחרו ״הוספה למסך הבית״</li>' +
        '<li>לחצו ״הוסף״. האייקון 🛒 יופיע במסך הבית</li>' +
        '</ol>' +
        '<p class="note">הרשימה נשמרת על הטלפון שלכם. שימו לב: לאפליקציה במסך הבית יש זיכרון נפרד מ־Safari, לכן כדאי להתקין לפני שמתחילים להכניס פריטים.</p>';
      if (deferredPrompt) html += '<div style="height:12px"></div><button class="btn primary" id="doInstall">התקנה</button>';
    }
    html += '<div style="height:12px"></div><button class="btn secondary" data-close-sheet>סגירה</button>';
    openSheet(html, function () {
      var b = $('doInstall');
      if (b) b.addEventListener('click', function () { deferredPrompt.prompt(); deferredPrompt = null; closeSheet(); });
    });
  }

  function renderInstallCard() {
    var show = !isStandalone && !state.prefs.hideInstall && (isIOS || deferredPrompt);
    if (!show) { els.install.hidden = true; return; }
    els.install.innerHTML = '<div style="font-size:26px">📲</div><div style="flex:1"><b>התקינו את האפליקציה</b>' +
      (isIOS ? 'לחצו על ' + ICON_SHARE + ' ואז ״הוספה למסך הבית״' : 'אפשר להוסיף את האפליקציה למסך הבית') +
      ' · <a href="#" id="installMore" style="color:var(--brand);font-weight:600">איך?</a></div>' +
      '<button class="x" id="installX" aria-label="סגירה">✕</button>';
    els.install.hidden = false;
    $('installX').addEventListener('click', function () { state.prefs.hideInstall = true; save(); els.install.hidden = true; });
    $('installMore').addEventListener('click', function (e) { e.preventDefault(); openInstallHelp(); });
  }

  // ---------------- Shared list (several phones) ----------------
  function toShared(s) {
    var items = {};
    s.items.forEach(function (i) { items[i.id] = { id: i.id, name: i.name, qty: i.qty || '', cat: i.cat, added: i.added }; });
    return JSON.parse(JSON.stringify({ items: items, catalog: s.catalog, list: s.list, history: s.history }));
  }

  function applyShared(d) {
    var items = Object.keys(d.items || {}).map(function (k) { return d.items[k]; });
    items.sort(function (a, b) { return (a.added || 0) - (b.added || 0); });
    state.items = items;
    state.catalog = d.catalog || {};
    state.list = d.list && d.list.started ? { started: d.list.started, bought: d.list.bought || [] } : { started: Date.now(), bought: [] };
    state.history = d.history || [];
    Object.keys(leaving).forEach(function (id) {
      if (!state.items.some(function (i) { return i.id === id; })) delete leaving[id];
    });
  }

  // Shared data + what this phone has that the shared list does not.
  function mergeLocalInto(remote) {
    var d = JSON.parse(JSON.stringify(remote || {}));
    d.items = d.items || {};
    d.catalog = d.catalog || {};
    var have = {};
    Object.keys(d.items).forEach(function (id) { have[key(d.items[id].name)] = true; });
    state.items.forEach(function (i) {
      var k = key(i.name);
      if (have[k]) return;
      have[k] = true;
      d.items[i.id] = { id: i.id, name: i.name, qty: i.qty || '', cat: i.cat, added: i.added };
    });
    Object.keys(state.catalog).forEach(function (k) {
      var mine = state.catalog[k], theirs = d.catalog[k];
      if (!theirs) d.catalog[k] = JSON.parse(JSON.stringify(mine));
      else if (mine.staple && !theirs.staple) theirs.staple = true;
    });
    if (!d.list || !d.list.started) d.list = { started: Date.now(), bought: [] };
    d.history = d.history || [];
    return d;
  }

  function onRemote(data) {
    if (Sync.stable(toShared(state)) === Sync.stable(data)) return;
    var before = {};
    state.items.forEach(function (i) { before[i.id] = true; });
    applyShared(data);
    persistLocal();
    learn();
    render();
    if (toastUndo) hideToast(); // undo would also undo the other phone's change
    var added = state.items.filter(function (i) { return !before[i.id]; }).map(function (i) { return i.name; });
    if (added.length) toast('👥 נוסף לרשימה: ' + added.join(', '));
  }

  var SYNC_LABELS = {
    online: 'משותפת',
    connecting: 'מתחבר…',
    offline: 'משותפת · אין חיבור',
    error: 'בעיה בסנכרון',
    missing: 'הרשימה המשותפת לא נמצאה'
  };

  function renderSync() {
    if (!els.syncPill) return;
    var st = Sync ? Sync.status() : 'off';
    if (st === 'off') { els.syncPill.hidden = true; return; }
    els.syncPill.hidden = false;
    els.syncPill.className = 'sync-pill ' + st;
    els.syncPill.querySelector('span').textContent = SYNC_LABELS[st] || 'משותפת';
  }

  function syncError(e) {
    var c = (e && (e.code || e.message)) || '';
    if (/timeout|unavailable|offline|network|fetch|load failed/i.test(c)) return 'אין חיבור לאינטרנט. נסו שוב כשיש קליטה';
    if (/not-found/.test(c)) return 'לא מצאתי רשימה עם הקוד הזה. בדקו שהעתקתם את כל הקוד';
    if (/bad-code/.test(c)) return 'הקוד לא תקין. הוא בנוי מ־12 אותיות ומספרים באנגלית';
    if (/permission/.test(c)) return 'אין הרשאה לשמור. צריך לבדוק את ההגדרות ב־Firebase';
    if (/no-config/.test(c)) return 'השיתוף עוד לא הוגדר באפליקציה';
    return 'משהו השתבש. נסו שוב';
  }

  function appUrl() {
    return location.origin + location.pathname.replace(/index\.html$/, '');
  }

  function openTogether(prefillCode) {
    if (!Sync || !Sync.configured()) {
      openSheet('<h2 class="sheet-title">רשימה משותפת 👥</h2>' +
        '<p class="sheet-sub">השיתוף בין טלפונים עוד לא הופעל באפליקציה הזאת.</p>' +
        '<button class="btn secondary" data-close-sheet>סגירה</button>');
      return;
    }
    if (prefillCode && prefillCode !== Sync.listId()) { openJoin(prefillCode); return; }
    if (Sync.listId()) { openSharedInfo(false); return; }
    var html = '<h2 class="sheet-title">רשימה משותפת 👥</h2>' +
      '<p class="sheet-sub">כשהרשימה משותפת, כל מי שמצטרף רואה אותה, מוסיף פריטים ומסמן מה נקנה, והכול מתעדכן אצל כולם תוך שניות.</p>' +
      '<button class="btn primary" id="shCreate">שיתוף הרשימה שלי</button>' +
      '<button class="btn secondary" id="shJoinOpen">קיבלתי קוד, הצטרפות לרשימה</button>' +
      '<p class="note">מי שמשתף מקבל קוד ושולח אותו בוואטסאפ. מי שמקבל את הקוד מצטרף איתו מהאפליקציה שלו.</p>';
    openSheet(html, function () {
      var btn = $('shCreate');
      btn.addEventListener('click', function () {
        btn.disabled = true;
        btn.textContent = 'יוצר רשימה משותפת…';
        Sync.create(toShared(state)).then(function () {
          renderSync();
          openSharedInfo(true);
        }, function (e) {
          btn.disabled = false;
          btn.textContent = 'שיתוף הרשימה שלי';
          toast(syncError(e));
        });
      });
      $('shJoinOpen').addEventListener('click', function () { openJoin(''); });
    });
  }

  function openJoin(prefill) {
    var browserOnly = isIOS && !isStandalone;
    var html = '<h2 class="sheet-title">הצטרפות לרשימה משותפת</h2>' +
      '<p class="sheet-sub">הדביקו כאן את הקוד, או את כל ההודעה שקיבלתם.</p>' +
      (browserOnly && prefill ? '<p class="note" style="margin:0 0 14px">כדאי קודם להוסיף את האפליקציה למסך הבית, לפתוח אותה משם ולהצטרף מתוכה: לאפליקציה במסך הבית יש זיכרון נפרד מ־Safari. העתיקו את הקוד כדי להדביק אותו שם.</p>' : '') +
      '<label class="field"><span>קוד הרשימה</span><input id="shCode" class="code-input" dir="ltr" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX" value="' + esc(prefill ? Sync.formatCode(prefill) : '') + '"></label>' +
      (navigator.clipboard && navigator.clipboard.readText && !prefill ? '<button class="btn secondary" id="shPaste">📋 הדבקה</button>' : '') +
      (browserOnly && prefill ? '<button class="btn secondary" id="shCopyCode">העתקת הקוד</button>' : '') +
      '<button class="btn primary" id="shJoin">הצטרפות</button>' +
      '<p class="note">הפריטים שכבר יש ברשימה שלכם יתווספו לרשימה המשותפת.</p>';
    openSheet(html, function () {
      var input = $('shCode');
      var paste = $('shPaste');
      if (paste) paste.addEventListener('click', function () {
        navigator.clipboard.readText().then(function (t) {
          var c = Sync.parseCode(t);
          input.value = c ? Sync.formatCode(c) : t;
        }, function () { input.focus(); });
      });
      var copy = $('shCopyCode');
      if (copy) copy.addEventListener('click', function () { copyText(Sync.formatCode(prefill), 'הקוד הועתק'); });
      var btn = $('shJoin');
      btn.addEventListener('click', function () {
        var code = Sync.parseCode(input.value);
        if (!code) { toast(syncError({ code: 'bad-code' })); return; }
        btn.disabled = true;
        btn.textContent = 'מתחבר…';
        Sync.fetch(code).then(function (remote) {
          applyShared(mergeLocalInto(remote));
          persistLocal();
          Sync.attach(code, remote);
          learn();
          render();
          renderSync();
          closeSheet();
          toast('👥 הצטרפתם לרשימה המשותפת');
        }, function (e) {
          btn.disabled = false;
          btn.textContent = 'הצטרפות';
          toast(syncError(e));
        });
      });
    });
  }

  function inviteText() {
    var code = Sync.listId();
    return '🛒 הזמנה לרשימת הקניות המשותפת שלנו\n\n' +
      '1. פותחים את הקישור באייפון ב־Safari ומוסיפים את האפליקציה למסך הבית (כפתור השיתוף ← ״הוספה למסך הבית״):\n' +
      appUrl() + '#join=' + code + '\n\n' +
      '2. פותחים את האפליקציה ממסך הבית ← תפריט ⋯ ← ״רשימה משותפת״ ← ״קיבלתי קוד״\n\n' +
      '3. מדביקים את הקוד:\n' + Sync.formatCode(code);
  }

  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, function () { toast('לא הצלחתי להעתיק'); });
    } else {
      toast('לא הצלחתי להעתיק');
    }
  }

  function openSharedInfo(justCreated) {
    var st = Sync.status();
    var statusLine = st === 'online' ? '<span class="dot ok"></span>מחובר. שינויים מתעדכנים אצל כולם'
      : st === 'error' || st === 'missing' ? '<span class="dot bad"></span>' + SYNC_LABELS[st]
      : '<span class="dot"></span>אין חיבור כרגע. השינויים יישלחו כשיחזור האינטרנט';
    var html = '<h2 class="sheet-title">' + (justCreated ? 'הרשימה שלכם משותפת 🎉' : 'רשימה משותפת 👥') + '</h2>' +
      (justCreated ? '<p class="sheet-sub">עכשיו שלחו את ההזמנה למי שתרצו. מי שמצטרף רואה את אותה רשימה ויכול להוסיף ולסמן פריטים.</p>'
        : '<p class="status-line">' + statusLine + '</p>') +
      '<div class="code-box"><small>קוד הרשימה</small><b>' + Sync.formatCode(Sync.listId()) + '</b></div>' +
      '<button class="btn primary" id="shInvite">📤 שליחת הזמנה בוואטסאפ</button>' +
      '<button class="btn secondary" id="shCopy">העתקת הקוד</button>' +
      '<p class="note">איך מצטרפים: מתקינים את האפליקציה, פותחים בה את התפריט ⋯ ← ״רשימה משותפת״ ← ״קיבלתי קוד״, ומדביקים את הקוד.</p>' +
      '<div style="height:14px"></div><button class="btn danger" id="shLeave">הפסקת השיתוף בטלפון הזה</button>';
    openSheet(html, function () {
      $('shInvite').addEventListener('click', function () {
        var text = inviteText();
        if (navigator.share) navigator.share({ text: text }).catch(function () { /* cancelled */ });
        else copyText(text, 'ההזמנה הועתקה');
      });
      $('shCopy').addEventListener('click', function () { copyText(Sync.formatCode(Sync.listId()), 'הקוד הועתק'); });
      var leave = $('shLeave');
      var armed = false;
      leave.addEventListener('click', function () {
        if (!armed) { armed = true; leave.textContent = 'לחצו שוב כדי לאשר'; return; }
        Sync.leave();
        renderSync();
        closeSheet();
        toast('השיתוף הופסק בטלפון הזה. הרשימה נשארה אצלכם');
      });
    });
  }

  // ---------------- Siri ----------------
  // A Siri shortcut appends what was said to the shared list's inbox (one REST request);
  // the app, open on any phone, turns those sentences into list changes.
  var SIRI_PING = '__בדיקת חיבור__';

  function hashStr(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  function onInbox(texts) {
    var added = [], updated = [], dup = [], bought = [], removed = [], missing = [];
    texts.forEach(function (text) {
      if (text === SIRI_PING || !P.clean(text)) return;
      var r = P.parse(text);
      if (r.type === 'bought' || r.type === 'remove') {
        r.items.forEach(function (p) {
          var it = matchItem(p.name);
          if (!it) { missing.push(p.name); return; }
          finishItem(it.id, r.type === 'bought', false);
          (r.type === 'bought' ? bought : removed).push(it.name);
        });
      } else if (r.type === 'add' && r.items.length) {
        var res = addItems(r.items, 'sv' + hashStr(text));
        added = added.concat(res.added);
        updated = updated.concat(res.updated);
        dup = dup.concat(res.dup);
      }
    });
    if (added.length || updated.length) { save(); render(); }
    var parts = [];
    if (added.length) parts.push('נוסף: ' + added.join(', '));
    if (updated.length) parts.push('עודכן: ' + updated.join(', '));
    if (bought.length) parts.push('נקנה: ' + bought.join(', '));
    if (removed.length) parts.push('נמחק: ' + removed.join(', '));
    if (dup.length) parts.push('כבר ברשימה: ' + dup.join(', '));
    if (missing.length) parts.push('לא נמצא ברשימה: ' + missing.join(', '));
    if (!parts.length) return;
    toast('🎙️ מסירי · ' + parts.join(' · '));
    flashRows(added.concat(updated));
  }

  function siriTemplate() {
    return Sync.inboxBody(Sync.listId(), 'XXX');
  }

  function copyPlain(text, btn) {
    var done = function (ok) {
      if (!btn) return;
      var label = btn.getAttribute('data-label') || btn.textContent;
      btn.setAttribute('data-label', label);
      btn.textContent = ok ? 'הועתק ✓' : 'לא הועתק';
      btn.classList.toggle('ok', ok);
      setTimeout(function () { btn.textContent = label; btn.classList.remove('ok'); }, 1800);
    };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
      document.body.removeChild(ta);
      done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else {
      fallback();
    }
  }

  function copyBox(id, shown) {
    return '<div class="copy-box"><code>' + esc(shown) + '</code>' +
      '<button class="mini-btn" type="button" data-copy="' + id + '">העתקה</button></div>';
  }

  function openSiri() {
    if (!Sync || !Sync.configured()) { openTogether(); return; }
    if (!Sync.listId()) {
      openSheet('<h2 class="sheet-title">הוספה עם סירי 🎙️</h2>' +
        '<p class="sheet-sub">סירי מוסיפה את הפריטים לרשימה המשותפת, לכן קודם צריך להפעיל רשימה משותפת. אפשר גם אם רק אתם משתמשים בה.</p>' +
        '<button class="btn primary" id="siriShare">הפעלת רשימה משותפת</button>' +
        '<button class="btn secondary" data-close-sheet>סגירה</button>', function () {
        $('siriShare').addEventListener('click', function () { closeSheet(); openTogether(); });
      });
      return;
    }
    var values = {
      text: siriTemplate(),
      url: Sync.inboxUrl(),
      ctype: 'Content-Type',
      json: 'application/json'
    };
    var html = '<h2 class="sheet-title">הוספה עם סירי 🎙️</h2>' +
      '<p class="sheet-sub">אומרים ״היי סירי, קניות״ ואז מה שצריך, והפריטים נכנסים לרשימה המשותפת בלי לפתוח את האפליקציה. מגדירים את זה פעם אחת, באפליקציית ״קיצורים״ <span class="en">(Shortcuts)</span>.</p>' +
      '<ol class="steps siri-steps">' +
      '<li>פותחים את אפליקציית ״קיצורים״, לוחצים על <b>+</b> וקוראים לקיצור <b>קניות</b>. זו המילה שאומרים לסירי.</li>' +
      '<li>מוסיפים פעולה: בחיפוש כותבים <b>הכתב</b> ובוחרים <b>הכתבת טקסט</b> <span class="en">(Dictate Text)</span>. אם יש בה בחירת שפה, בוחרים עברית.</li>' +
      '<li>מוסיפים פעולה <b>טקסט</b> <span class="en">(Text)</span> ומדביקים בה את זה:' + copyBox('text', values.text) +
      'אחר כך מסמנים בתוך הטקסט את <b dir="ltr">XXX</b>, ובוחרים במקומו <b>טקסט מוכתב</b> <span class="en">(Dictated Text)</span> מהשורה שמעל המקלדת.</li>' +
      '<li>מוסיפים פעולה: בחיפוש כותבים <b>URL</b> ובוחרים <b>קבלת התוכן של URL</b> <span class="en">(Get Contents of URL)</span>. במקום הכתובת שמופיעה בה מדביקים את זו:' + copyBox('url', values.url) + '</li>' +
      '<li>פותחים את הפרטים של אותה פעולה (החץ ›) ומגדירים בה:' +
      '<span class="kv">שיטה: <b dir="ltr">POST</b></span>' +
      '<span class="kv">כותרות: מוסיפים כותרת אחת. מפתח:</span>' + copyBox('ctype', values.ctype) +
      '<span class="kv">ערך:</span>' + copyBox('json', values.json) +
      '<span class="kv">גוף הבקשה: <b>קובץ</b> <span class="en">(File)</span>, ובוחרים בו את <b>טקסט</b></span></li>' +
      '<li>לוחצים ״סיום״ ומנסים: ״היי סירי, קניות״, וכשסירי מקשיבה: ״חלב, לחם וביצים״.</li>' +
      '</ol>' +
      '<p class="note">אפשר גם ״קניתי חלב״ או ״תמחק במבה״. מה שאומרים לסירי נשמר מיד, ונכנס לרשימה ברגע שהאפליקציה פתוחה אצל אחד מכם. כל אחד מגדיר את הקיצור פעם אחת בטלפון שלו.</p>' +
      '<p class="status-line siri-test" id="siriTest" hidden></p>' +
      '<div style="height:14px"></div>' +
      '<button class="btn secondary" id="siriCheck">בדיקת החיבור לסירי</button>' +
      '<button class="btn secondary" data-close-sheet>סגירה</button>';
    openSheet(html, function (root) {
      root.querySelectorAll('[data-copy]').forEach(function (b) {
        b.addEventListener('click', function () { copyPlain(values[b.getAttribute('data-copy')], b); });
      });
      var check = $('siriCheck');
      var out = $('siriTest');
      check.addEventListener('click', function () {
        check.disabled = true;
        check.textContent = 'בודק…';
        Sync.sendToInbox(SIRI_PING).then(function () {
          out.innerHTML = '<span class="dot ok"></span>החיבור עובד. עכשיו נסו את הקיצור עם סירי';
        }, function (e) {
          out.innerHTML = '<span class="dot bad"></span>' + esc(syncError(e));
        }).then(function () {
          out.hidden = false;
          check.disabled = false;
          check.textContent = 'בדיקת החיבור לסירי';
        });
      });
    });
  }

  // ---------------- Voice ----------------
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var rec = null;
  var listening = false;
  var cancelled = false;
  var heard = '';
  var lastError = '';
  var gotAudio = false;
  var silenceTimer, maxTimer, watchdog;

  function currentVoiceMode() {
    if (!SR) return 'keyboard';
    return state.prefs.voice === 'keyboard' ? 'keyboard' : 'speech';
  }

  function openVoiceSettings() {
    var kb = currentVoiceMode() === 'keyboard';
    var html = '<h2 class="sheet-title">אופן ההקלטה</h2>' +
      '<p class="sheet-sub">באייפון, אפליקציה שהותקנה במסך הבית לא תמיד מקבלת גישה לזיהוי הדיבור. במקרה כזה המיקרופון של המקלדת עושה את אותה עבודה בדיוק.</p>' +
      '<ul class="menu">' +
      (SR ? menuItem('speech', kb ? '○' : '●', 'זיהוי דיבור באפליקציה', 'לוחצים על המיקרופון ומדברים') : '') +
      menuItem('keyboard', kb ? '●' : '○', 'מיקרופון של המקלדת', 'המקלדת נפתחת, לוחצים בה על 🎤 ומדברים') +
      '</ul>' +
      (!SR ? '<p class="note">הדפדפן הזה לא תומך בזיהוי דיבור ישיר, לכן משתמשים במיקרופון של המקלדת.</p>' : '') +
      '<div style="height:12px"></div><button class="btn secondary" data-close-sheet>סגירה</button>';
    openSheet(html, function (root) {
      root.querySelectorAll('[data-menu]').forEach(function (b) {
        b.addEventListener('click', function () {
          state.prefs.voice = b.getAttribute('data-menu') === 'keyboard' ? 'keyboard' : 'speech';
          state.prefs.voiceFails = 0;
          save(); closeSheet();
          toast(state.prefs.voice === 'keyboard' ? 'עכשיו המיקרופון יפתח את המקלדת' : 'עכשיו המיקרופון מקשיב ישירות');
        });
      });
    });
  }

  function onMic() {
    if (listening) { stopListening(); return; }
    if (currentVoiceMode() === 'keyboard') { keyboardDictation(); return; }
    startListening();
  }

  function keyboardDictation() {
    window.scrollTo(0, 0);
    els.input.focus();
    els.kbHint.hidden = false;
  }

  function startListening() {
    try {
      rec = new SR();
    } catch (e) {
      fallbackToKeyboard('זיהוי הדיבור לא זמין כאן.');
      return;
    }
    rec.lang = 'he-IL';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    heard = '';
    lastError = '';
    cancelled = false;
    gotAudio = false;

    rec.onstart = function () { els.listenState.textContent = 'מקשיב… דברו עכשיו'; };
    rec.onaudiostart = function () { gotAudio = true; clearTimeout(watchdog); };
    rec.onresult = function (e) {
      gotAudio = true;
      clearTimeout(watchdog);
      var parts = [];
      for (var i = 0; i < e.results.length; i++) {
        var t = (e.results[i][0] && e.results[i][0].transcript || '').trim();
        if (!t) continue;
        var prev = parts[parts.length - 1];
        if (prev && t.indexOf(prev) === 0) parts[parts.length - 1] = t;       // cumulative result (iOS)
        else if (prev && prev.indexOf(t) === 0) continue;
        else parts.push(t);
      }
      heard = parts.join(' ');
      els.listenText.textContent = heard;
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(function () { if (listening) stopListening(); }, 2200);
    };
    rec.onerror = function (e) { lastError = e.error || 'error'; };
    rec.onend = function () { endListening(); };

    els.listenText.textContent = '';
    els.listenState.textContent = 'מתחבר למיקרופון…';
    els.listen.hidden = false;
    listening = true;
    try {
      rec.start();
    } catch (e) {
      listening = false;
      els.listen.hidden = true;
      fallbackToKeyboard('זיהוי הדיבור לא זמין כאן.');
      return;
    }
    // If the microphone never starts (common in iPhone home-screen apps), switch to the keyboard mic.
    watchdog = setTimeout(function () {
      if (listening && !gotAudio && !heard) {
        lastError = 'no-start';
        try { rec.abort(); } catch (e) { /* ignore */ }
        setTimeout(function () { if (listening) endListening(); }, 400);
      }
    }, 9000);
    maxTimer = setTimeout(function () { if (listening) stopListening(); }, 30000);
  }

  function stopListening() {
    if (!rec) return;
    try { rec.stop(); } catch (e) { endListening(); }
    // Safari sometimes never fires onend after stop()
    setTimeout(function () { if (listening) endListening(); }, 1500);
  }

  function cancelListening() {
    cancelled = true;
    if (rec) { try { rec.abort(); } catch (e) { /* ignore */ } }
    setTimeout(function () { if (listening) endListening(); }, 300);
  }

  function endListening() {
    if (!listening) return;
    listening = false;
    clearTimeout(silenceTimer); clearTimeout(maxTimer); clearTimeout(watchdog);
    els.listen.hidden = true;
    var text = heard.trim();
    rec = null;
    if (cancelled) return;
    if (text) {
      if (state.prefs.voiceFails) { state.prefs.voiceFails = 0; save(); }
      addFromText(text, { voice: true });
      return;
    }
    if (lastError === 'not-allowed' || lastError === 'service-not-allowed' || lastError === 'no-start' || lastError === 'audio-capture') {
      state.prefs.voiceFails = (state.prefs.voiceFails || 0) + 1;
      save();
      if (lastError === 'not-allowed' || state.prefs.voiceFails >= 2) {
        fallbackToKeyboard(lastError === 'not-allowed' ? 'אין הרשאה לזיהוי דיבור.' : 'זיהוי הדיבור לא זמין כאן.');
      } else {
        toast('לא הצלחתי להפעיל את המיקרופון. אפשר לנסות שוב, או להשתמש במיקרופון של המקלדת', 'מקלדת', keyboardDictation);
      }
    } else if (lastError === 'network') {
      toast('אין חיבור לאינטרנט. אפשר להקליד או להשתמש במיקרופון של המקלדת');
    } else {
      toast('לא שמעתי כלום. לחצו על המיקרופון ונסו שוב');
    }
  }

  function fallbackToKeyboard(reason) {
    state.prefs.voice = 'keyboard';
    state.prefs.voiceFails = 0;
    save();
    toast(reason + ' לחצו שוב על המיקרופון, והוא יפתח את המיקרופון של המקלדת', 'עכשיו', keyboardDictation);
  }

  // ---------------- Events ----------------
  els.form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = els.input.value;
    if (!P.clean(v)) return;
    els.input.value = '';
    els.kbHint.hidden = true;
    addFromText(v);
    renderChips();
  });

  els.input.addEventListener('input', renderChips);
  els.input.addEventListener('blur', function () {
    setTimeout(function () { if (document.activeElement !== els.input) els.kbHint.hidden = true; }, 250);
  });

  els.chips.addEventListener('click', function (e) {
    var b = e.target.closest('[data-chip]');
    if (!b) return;
    var snap = snapshot();
    var name = b.getAttribute('data-chip');
    var c = state.catalog[key(name)];
    var res = addItems([{ name: name, qty: c && c.lastQty && c.staple ? c.lastQty : '' }]);
    els.input.value = '';
    save(); render();
    if (res.added.length) {
      toast('נוסף: ' + res.added.join(', '), 'ביטול', function () { restore(snap); });
      flashRows(res.added);
    }
  });

  els.list.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'newlist') { openNewList(); return; }
    if (act === 'addstaples') { addStaplesNow(); return; }
    var row = b.closest('[data-id]');
    if (!row) return;
    var id = row.getAttribute('data-id');
    var it = state.items.filter(function (i) { return i.id === id; })[0];
    if (!it) return;
    if (act === 'buy') {
      var snap = snapshot();
      finishItem(id, true, true);
      toast('נקנה: ' + it.name, 'ביטול', function () { restore(snap); });
    } else if (act === 'edit') {
      openEdit(id);
    } else if (act === 'star') {
      var on = toggleStaple(key(it.name), it.name, it.cat);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      render();
      toast(on ? '⭐ ' + it.name + ' ייכנס לבד לכל רשימה חדשה' : it.name + ' הוסר מהקבועים');
    }
  });

  els.mic.addEventListener('click', onMic);
  els.menuBtn.addEventListener('click', openMenu);
  els.listenDone.addEventListener('click', stopListening);
  els.listenCancel.addEventListener('click', cancelListening);
  els.listen.querySelector('[data-close]').addEventListener('click', cancelListening);
  els.sheet.addEventListener('click', function (e) {
    if (e.target.hasAttribute('data-close') || e.target.closest('[data-close-sheet]')) closeSheet();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (listening) cancelListening(); else closeSheet(); }
  });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    renderInstallCard();
  });

  // Keep several open tabs/windows in sync.
  window.addEventListener('storage', function (e) {
    if (e.key === STORE) { state = load(); learn(); render(); }
  });

  // ---------------- Start ----------------
  // Updates first, so a problem further down can never block them.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    try {
      var hadController = !!navigator.serviceWorker.controller;
      // When a new version of the app takes over, reload once to show it.
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (hadController && !listening && els.sheet.hidden) location.reload();
      });
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
        // iPhone apps are often resumed rather than restarted: look for updates on return too.
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden) reg.update().catch(function () { /* offline */ });
        });
      }).catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  learn();
  render();
  renderInstallCard();

  if (Sync && els.syncPill) {
    Sync.init({ getShared: function () { return toShared(state); }, onRemote: onRemote, onInbox: onInbox, onStatus: renderSync });
    renderSync();
    els.syncPill.addEventListener('click', function () { openTogether(); });
  }

  // Invitation link: ...#join=CODE
  var joinMatch = /join=([A-Za-z0-9-]+)/.exec(location.hash || '');
  if (joinMatch) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    var joinCode = Sync && Sync.parseCode(joinMatch[1]);
    if (joinCode) setTimeout(function () { openTogether(joinCode); }, 350);
  }

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () { /* ignore */ });
  }

  // Exposed for tests / debugging.
  window.__shop = {
    get state() { return state; },
    addFromText: addFromText,
    reset: function () { state = fresh(); save(); learn(); render(); }
  };
})();
