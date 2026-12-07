/*
 * Shared list sync through Cloud Firestore.
 * One Firestore document per shared list: lists/{CODE}
 *   { items: {id: item}, catalog: {key: entry}, list: {started, bought: []}, history: [], inbox: [text] }
 * Local changes are sent as field-level updates (diff against the last known remote state),
 * so two phones editing at the same time do not overwrite each other.
 * `inbox` holds sentences sent from outside the app (a Siri shortcut appends to it over the
 * REST API); an open app turns them into list changes and removes them.
 */
(function () {
  'use strict';

  var CFG = window.SHOP_FIREBASE_CONFIG || null;
  var META_KEY = 'kniyot-sync';
  var ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  var CODE_RE = /^[2-9A-HJKMNP-Z]{12}$/;

  var meta = loadMeta();     // {listId, base}
  var base = meta.base || null;
  var fb = null, db = null, ref = null, unsub = null, sdkPromise = null;
  var hooks = null;
  var status = 'off';
  var inboxRemove = [];  // handled inbox sentences, removed with the next write
  var inboxSeen = {};    // handled here and not yet gone from the server

  function loadMeta() {
    try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch (e) { return {}; }
  }
  function saveMeta() {
    try { localStorage.setItem(META_KEY, JSON.stringify({ listId: meta.listId || null, base: base })); } catch (e) { /* ignore */ }
  }

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }

  // Splits the inbox off a document: the rest is the list data the app mirrors.
  function split(raw) {
    var data = clone(raw) || {};
    var inbox = Array.isArray(data.inbox) ? data.inbox.filter(function (t) { return typeof t === 'string'; }) : [];
    delete data.inbox;
    return { data: data, inbox: inbox };
  }

  // JSON with sorted keys, so equal objects compare equal whatever their key order.
  function stable(v) {
    if (v === null || v === undefined || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return '{' + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort()
      .map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
  }

  // Field-level operations that turn `from` into `to`.
  function diff(from, to) {
    var ops = [];
    from = from || {};
    ['items', 'catalog'].forEach(function (f) {
      var a = from[f] || {}, b = to[f] || {};
      Object.keys(b).forEach(function (k) {
        if (!a[k] || stable(a[k]) !== stable(b[k])) ops.push({ path: [f, k], value: b[k] });
      });
      Object.keys(a).forEach(function (k) {
        if (!(k in b)) ops.push({ path: [f, k], del: true });
      });
    });
    var la = from.list, lb = to.list || { started: 0, bought: [] };
    if (!la || la.started !== lb.started) {
      ops.push({ path: ['list'], value: lb });
    } else {
      var ba = la.bought || [], bb = lb.bought || [];
      var removed = ba.filter(function (x) { return bb.indexOf(x) === -1; });
      var added = bb.filter(function (x) { return ba.indexOf(x) === -1; });
      if (removed.length) ops.push({ path: ['list', 'bought'], value: bb });
      else if (added.length) ops.push({ path: ['list', 'bought'], union: added });
    }
    if (stable(from.history || []) !== stable(to.history || [])) ops.push({ path: ['history'], value: to.history || [] });
    return ops;
  }

  function setStatus(s) {
    if (status === s) return;
    status = s;
    if (hooks && hooks.onStatus) hooks.onStatus(s);
  }

  function loadSdk() {
    if (!CFG) return Promise.reject(new Error('no-config'));
    if (!sdkPromise) {
      sdkPromise = import('./firebase.js?v=4').then(function (m) {
        fb = m;
        var app = m.initializeApp(CFG);
        try {
          db = m.initializeFirestore(app, {
            localCache: m.persistentLocalCache({ tabManager: m.persistentMultipleTabManager() }),
            ignoreUndefinedProperties: true
          });
        } catch (e) {
          db = m.initializeFirestore(app, { localCache: m.memoryLocalCache(), ignoreUndefinedProperties: true });
        }
        return m;
      });
      sdkPromise.catch(function () { sdkPromise = null; });
    }
    return sdkPromise;
  }

  function withTimeout(p, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
      p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }

  function flush() {
    if (!ref || !hooks || !base) return;
    var cur = hooks.getShared();
    var ops = diff(base, cur);
    if (!ops.length && !inboxRemove.length) return;
    var args = [];
    ops.forEach(function (op) {
      args.push(op.path.length === 1 ? new fb.FieldPath(op.path[0]) : new fb.FieldPath(op.path[0], op.path[1]));
      if (op.del) args.push(fb.deleteField());
      else if (op.union) args.push(fb.arrayUnion.apply(null, op.union));
      else args.push(op.value);
    });
    if (inboxRemove.length) {
      args.push(new fb.FieldPath('inbox'), fb.arrayRemove.apply(null, inboxRemove));
      inboxRemove = [];
    }
    base = clone(cur);
    saveMeta();
    fb.updateDoc.apply(null, [ref].concat(args)).catch(function (e) {
      console.warn('sync update failed', e);
      setStatus('error');
    });
  }

  function connect() {
    if (!meta.listId || !CFG) return;
    disconnect();
    inboxRemove = [];
    inboxSeen = {};
    setStatus('connecting');
    loadSdk().then(function () {
      ref = fb.doc(db, 'lists', meta.listId);
      flush();
      unsub = fb.onSnapshot(ref, { includeMetadataChanges: true }, function (snap) {
        if (!snap.exists()) {
          if (!snap.metadata.fromCache) setStatus('missing');
          return;
        }
        setStatus(snap.metadata.fromCache ? 'offline' : 'online');
        var parts = split(snap.data());
        var data = parts.data;
        if (!base || stable(data) !== stable(base)) {
          base = clone(data);
          if (hooks && hooks.onRemote) hooks.onRemote(clone(data));
          saveMeta();
        }
        // Only what the server has right now: a cached copy may hold sentences handled long ago.
        if (!snap.metadata.fromCache) takeInbox(parts.inbox);
      }, function (err) {
        console.warn('sync listen failed', err);
        setStatus('error');
      });
    }).catch(function (e) {
      console.warn('sync start failed', e);
      setStatus('error');
    });
  }

  function takeInbox(inbox) {
    Object.keys(inboxSeen).forEach(function (t) { if (inbox.indexOf(t) === -1) delete inboxSeen[t]; });
    var fresh = inbox.filter(function (t) { return !inboxSeen[t]; });
    if (!fresh.length || !hooks || !hooks.onInbox) return;
    fresh.forEach(function (t) { inboxSeen[t] = true; });
    inboxRemove = inboxRemove.concat(fresh);
    try { hooks.onInbox(fresh.slice()); } catch (e) { console.warn('inbox failed', e); }
    flush(); // sends the removal even when the sentences changed nothing
  }

  // The REST request that adds a sentence to the inbox (what the Siri shortcut sends).
  function inboxUrl() {
    return 'https://firestore.googleapis.com/v1/projects/' + CFG.projectId + '/databases/(default)/documents:commit?key=' + CFG.apiKey;
  }
  function inboxBody(code, text) {
    return JSON.stringify({
      writes: [{
        transform: {
          document: 'projects/' + CFG.projectId + '/databases/(default)/documents/lists/' + code,
          fieldTransforms: [{ fieldPath: 'inbox', appendMissingElements: { values: [{ stringValue: text }] } }]
        },
        currentDocument: { exists: true }
      }]
    });
  }

  function disconnect() {
    if (unsub) { try { unsub(); } catch (e) { /* ignore */ } }
    unsub = null;
    ref = null;
  }

  function newCode() {
    var out = '';
    var buf = new Uint32Array(12);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    for (var i = 0; i < 12; i++) out += ALPHABET.charAt(buf[i] % ALPHABET.length);
    return out;
  }

  // Accepts a bare code, a code with dashes, a pasted invitation or a #join= link.
  function parseCode(text) {
    var t = String(text || '').toUpperCase();
    var m = /([2-9A-HJKMNP-Z]{4})[\s-]?([2-9A-HJKMNP-Z]{4})[\s-]?([2-9A-HJKMNP-Z]{4})/.exec(t);
    return m ? m[1] + m[2] + m[3] : null;
  }

  function formatCode(code) {
    return code ? code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12) : '';
  }

  window.ShopSync = {
    configured: function () { return !!CFG; },
    listId: function () { return meta.listId || null; },
    status: function () { return meta.listId ? status : 'off'; },
    formatCode: formatCode,
    parseCode: parseCode,
    stable: stable,

    init: function (h) {
      hooks = h;
      if (meta.listId) connect();
    },

    // Local data changed: send it.
    changed: function () { flush(); },

    // Start a new shared list from the current local data.
    create: function (shared) {
      var code = newCode();
      return loadSdk().then(function () {
        return withTimeout(fb.setDoc(fb.doc(db, 'lists', code), shared), 20000);
      }).then(function () {
        meta = { listId: code };
        base = clone(shared);
        saveMeta();
        connect();
        return code;
      });
    },

    // Read a shared list (to merge local data into it before attaching).
    fetch: function (code) {
      if (!CODE_RE.test(code || '')) return Promise.reject(new Error('bad-code'));
      return loadSdk().then(function () {
        return withTimeout(fb.getDoc(fb.doc(db, 'lists', code)), 20000);
      }).then(function (snap) {
        if (!snap.exists()) throw new Error('not-found');
        return split(snap.data()).data;
      });
    },

    // Start following a shared list; `remote` is what fetch() returned.
    attach: function (code, remote) {
      meta = { listId: code };
      base = clone(remote);
      saveMeta();
      connect();
    },

    inboxUrl: inboxUrl,
    inboxBody: inboxBody,

    // Sends a sentence the way the Siri shortcut does (plain REST, no SDK).
    sendToInbox: function (text) {
      if (!CFG || !meta.listId) return Promise.reject(new Error('not-shared'));
      return withTimeout(fetch(inboxUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: inboxBody(meta.listId, text)
      }), 20000).then(function (r) {
        if (r.ok) return true;
        return r.text().then(function (t) {
          var e = new Error('http-' + r.status);
          e.code = (/PERMISSION_DENIED/.test(t) ? 'permission-denied ' : /NOT_FOUND|FAILED_PRECONDITION/.test(t) ? 'not-found ' : '') + 'http-' + r.status;
          e.detail = t.slice(0, 300);
          throw e;
        });
      });
    },

    leave: function () {
      disconnect();
      meta = {};
      base = null;
      inboxRemove = [];
      inboxSeen = {};
      saveMeta();
      setStatus('off');
    }
  };
})();
