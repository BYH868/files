/* 啊豪资源库 · 商店风格 PWA 逻辑 */
(function () {
  'use strict';

  var OWNER = 'BYH868', REPO = 'files', BRANCH = 'main';
  var RAW = 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + BRANCH + '/';
  var API = 'https://api.github.com/repos/' + OWNER + '/' + REPO;
  var SITE = 'https://byh868.github.io/files/';
  var TOKEN_KEY = 'ahao_files_token';
  var CAT_KEY = 'ahao_catalog_cache';
  var MAX_SIZE = 70 * 1024 * 1024;

  var state = {
    items: [],
    cat: '应用',
    q: '',
    token: '',
    page: 'home',
    openIds: {},
    file: null,
    type: '',
    iconData: null,
    rec: false,
    uploading: false,
    counted: {}
  };

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function encPath(p) {
    return String(p).split('/').map(function (s) { return encodeURIComponent(s); }).join('/');
  }

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function fmtNum(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1) + 'W';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
  }

  function timeAgo(ts) {
    if (!ts) return '刚刚';
    var s = (Date.now() - ts) / 1000;
    if (s < 0) s = 0;
    if (s < 60) return '刚刚';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    if (s < 86400 * 30) return Math.floor(s / 86400) + ' 天前';
    var d = new Date(ts);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function utf8ToB64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function b64ToUtf8(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { toast('已复制'); })
        .catch(function () { fallbackCopy(text); });
    }
    fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制'); } catch (e) { toast('复制失败，请长按手动复制'); }
    ta.remove();
  }

  /* ---------------- 目录数据 ---------------- */

  function loadCatalog() {
    // 优先走 GitHub API 读取目录（实时无缓存），失败再退回 raw 地址
    var viaApi = fetch(API + '/contents/catalog.json?t=' + Date.now(), { headers: authHeaders(), cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('api ' + r.status);
        return r.json();
      })
      .then(function (j) {
        return JSON.parse(b64ToUtf8(j.content));
      });

    var viaRaw = function () {
      return fetch(RAW + 'catalog.json?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('catalog ' + r.status);
          return r.json();
        });
    };

    return viaApi.catch(viaRaw).then(function (d) {
      state.items = Array.isArray(d.items) ? d.items : [];
      cacheItems();
    }).catch(function () {
      var cached = null;
      try { cached = localStorage.getItem(CAT_KEY); } catch (e) {}
      if (cached) {
        try { state.items = JSON.parse(cached); return; } catch (e) {}
      }
      return loadFallbackTree();
    });
  }

  function cacheItems() {
    try { localStorage.setItem(CAT_KEY, JSON.stringify(state.items)); } catch (e) {}
  }

  function loadFallbackTree() {
    return fetch('https://api.github.com/repos/' + OWNER + '/' + REPO + '/git/trees/' + BRANCH + '?recursive=1&t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var items = [];
        (d.tree || []).forEach(function (t) {
          if (t.type !== 'blob' || t.path.indexOf('files/') !== 0) return;
          var fn = t.path.split('/').pop();
          var ext = (fn.split('.').pop() || '').toLowerCase();
          var type = ext === 'ipa' ? 'ipa' : ext === 'deb' ? 'deb' : ext === 'dylib' ? 'dylib' : 'other';
          if (type === 'other') return;
          items.push({
            id: t.path, name: fn.replace(/\.[^.]+$/, ''), file: t.path, type: type,
            version: '1.0', desc: '', tags: [], category: type === 'ipa' ? '应用' : '插件',
            featured: false, size: t.size || 0, icon: '', downloads: 0, time: 0
          });
        });
        state.items = items;
        cacheItems();
      })
      .catch(function () { state.items = []; });
  }

  /* ---------------- 渲染 ---------------- */

  function fileUrl(item) {
    return RAW + encPath(item.file);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return state.items.filter(function (it) {
      if ((it.category || '应用') !== state.cat) return false;
      if (!q) return true;
      var hay = ((it.name || '') + ' ' + (it.desc || '') + ' ' + (it.tags || []).join(' ') + ' ' + (it.file || '')).toLowerCase();
      return hay.indexOf(q) >= 0;
    }).sort(function (a, b) {
      if (!!b.featured !== !!a.featured) return b.featured ? 1 : -1;
      return (b.time || 0) - (a.time || 0);
    });
  }

  var SVG_CLK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  var SVG_BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3.3 8.5L12 13l8.7-4.5M12 13v8"/></svg>';
  var SVG_DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7.5 11l4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg>';
  var SVG_DL_SM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7.5 11l4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg>';
  var SVG_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  var SVG_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/></svg>';
  var SVG_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2M6 7l1 12a1 1 0 001 1h8a1 1 0 001-1l1-12"/></svg>';

  function iconHtml(item) {
    var cls = 'ico ' + (item.type || 'other');
    if (item.icon) {
      return '<div class="' + cls + '"><img src="' + RAW + encPath(item.icon) + '" alt="" loading="lazy"></div>';
    }
    var first = (item.name || '?').trim().charAt(0) || '?';
    return '<div class="' + cls + '">' + esc(first.toUpperCase()) + '</div>';
  }

  function itemHtml(item) {
    var tags = (item.tags || []).slice(0, 5).map(function (t) {
      return '<span class="tag">' + esc(t) + '</span>';
    }).join('');
    if (!item.tags || !item.tags.length) tags = '';
    var open = state.openIds[item.id] ? ' open' : '';
    return '<article class="item' + open + '" data-id="' + esc(item.id) + '">' +
      iconHtml(item) +
      '<div class="main">' +
        '<div class="titlerow">' +
          '<span class="name">' + esc(item.name) + '</span>' +
          (item.featured ? '<span class="rec">推荐</span>' : '') +
        '</div>' +
        '<div class="meta">' +
          '<span># ' + esc(item.version || '1.0') + '</span>' +
          '<span>' + SVG_BOX + fmtSize(item.size) + '</span>' +
          '<span>' + SVG_CLK + timeAgo(item.time) + '</span>' +
          '<span class="dl-num">' + SVG_DL_SM + fmtNum(item.downloads) + ' 次下载</span>' +
        '</div>' +
        '<div class="tags">' + tags + '<span class="tag free">免费</span></div>' +
        (item.desc ? '<div class="desc">' + esc(item.desc) + '</div>' : '') +
        '<div class="extrarow">' +
          '<button class="smallbtn" data-act="copy">' + SVG_COPY + '复制直链</button>' +
          (state.token ? '<button class="smallbtn danger" data-act="del">' + SVG_TRASH + '删除</button>' : '') +
        '</div>' +
      '</div>' +
      '<div class="right">' +
        '<button class="dlbtn" data-act="dl" aria-label="下载">' + SVG_DL + '</button>' +
        '<button class="more" data-act="more" aria-label="展开">' + SVG_CHEV + '</button>' +
      '</div>' +
    '</article>';
  }

  function render() {
    var list = $('list');
    var rows = filtered();
    list.innerHTML = rows.map(itemHtml).join('');

    var empty = $('empty');
    if (!rows.length) {
      empty.hidden = false;
      if (state.q.trim()) {
        $('emptyTitle').textContent = '没有找到相关内容';
        $('emptySub').textContent = '换个关键词试试';
      } else {
        $('emptyTitle').textContent = '「' + state.cat + '」分类还没有内容';
        $('emptySub').textContent = '点底部「投稿」上传第一个文件';
      }
    } else {
      empty.hidden = true;
    }

    // 分类计数
    var counts = { '应用': 0, '插件': 0, '降级': 0 };
    state.items.forEach(function (it) {
      var c = it.category || '应用';
      if (counts.hasOwnProperty(c)) counts[c]++;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tabs .cnt'), function (el) {
      var n = counts[el.getAttribute('data-cnt')] || 0;
      el.textContent = n ? ' ' + n : '';
    });

    updateStats();
  }

  function updateStats() {
    var total = 0, size = 0, dl = 0;
    state.items.forEach(function (it) {
      total++; size += Number(it.size) || 0; dl += Number(it.downloads) || 0;
    });
    $('stCount').textContent = total;
    $('stSize').textContent = fmtSize(size);
    $('stDl').textContent = fmtNum(dl);
  }

  /* ---------------- 下载 ---------------- */

  function downloadItem(item) {
    var url = fileUrl(item);
    var a = document.createElement('a');
    a.href = url;
    a.download = item.file.split('/').pop();
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('开始下载：' + item.name);
    bumpDownload(item);
  }

  function bumpDownload(item) {
    if (!state.token) return;
    var key = item.id + '|' + (item.downloads || 0);
    if (state.counted[key]) return;
    state.counted[key] = true;
    updateCatalog(function (d) {
      for (var i = 0; i < d.items.length; i++) {
        if (d.items[i].id === item.id) { d.items[i].downloads = (Number(d.items[i].downloads) || 0) + 1; break; }
      }
    }).then(function () { render(); }).catch(function () {});
  }

  /* ---------------- GitHub API ---------------- */

  function authHeaders(extra) {
    var h = { 'Accept': 'application/vnd.github+json' };
    if (state.token) h['Authorization'] = 'Bearer ' + state.token;
    if (extra) for (var k in extra) h[k] = extra[k];
    return h;
  }

  function ghGet(path) {
    return fetch(API + '/contents/' + encPath(path) + '?t=' + Date.now(), { headers: authHeaders(), cache: 'no-store' })
      .then(function (r) {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error('读取失败 ' + r.status);
        return r.json();
      });
  }

  function putFile(path, base64, message, sha, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('PUT', API + '/contents/' + encPath(path));
      xhr.setRequestHeader('Accept', 'application/vnd.github+json');
      xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (onProgress) {
        xhr.upload.onprogress = function (e) {
          if (e.lengthComputable) onProgress(e.loaded / e.total);
        };
      }
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) {
          try { resolve(JSON.parse(xhr.responseText)); } catch (e) { resolve({}); }
        } else {
          var msg = '上传失败 (' + xhr.status + ')';
          try { var j = JSON.parse(xhr.responseText); if (j.message) msg += '：' + j.message; } catch (e) {}
          reject(new Error(msg));
        }
      };
      xhr.onerror = function () { reject(new Error('网络错误，请检查网络后重试')); };
      var body = { message: message, content: base64, branch: BRANCH };
      if (sha) body.sha = sha;
      xhr.send(JSON.stringify(body));
    });
  }

  function delFile(path, message, sha) {
    return fetch(API + '/contents/' + encPath(path), {
      method: 'DELETE',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message: message, sha: sha, branch: BRANCH })
    }).then(function (r) {
      if (!r.ok && r.status !== 404) throw new Error('删除文件失败 ' + r.status);
    });
  }

  function updateCatalog(mutator) {
    return ghGet('catalog.json').then(function (cur) {
      var data;
      if (cur && cur.content) {
        try { data = JSON.parse(b64ToUtf8(cur.content)); } catch (e) { data = { items: [] }; }
      } else {
        data = { items: state.items.slice() };
      }
      if (!Array.isArray(data.items)) data.items = [];
      mutator(data);
      data.updated = new Date().toISOString();
      var text = JSON.stringify(data, null, 2);
      return putFile('catalog.json', utf8ToB64(text), '更新目录 catalog.json', cur && cur.sha).then(function () {
        state.items = data.items;
        cacheItems();
        return state.items;
      });
    });
  }

  function verifyToken(tok) {
    return fetch('https://api.github.com/user', {
      headers: { 'Authorization': 'Bearer ' + tok, 'Accept': 'application/vnd.github+json' }
    }).then(function (r) {
      if (!r.ok) throw new Error(r.status === 401 ? 'Token 无效或已过期' : '验证失败 ' + r.status);
      return r.json();
    });
  }

  /* ---------------- 页面切换 ---------------- */

  function go(page) {
    state.page = page;
    ['home', 'nodes', 'upload', 'settings'].forEach(function (p) {
      var sec = $('page-' + p);
      if (sec) sec.hidden = (p !== page);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar .tab'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-page') === page);
    });
    window.scrollTo(0, 0);

    if (page === 'nodes') renderNodes();
    if (page === 'upload') refreshUploadGate();
    if (page === 'settings') refreshSettings();
  }

  /* ---------------- 节点 ---------------- */

  var NODES = [
    { id: 'raw', name: 'GitHub Raw · 主节点', url: RAW, desc: '下载默认走这条线路，直连 GitHub', test: RAW + 'catalog.json' },
    { id: 'jsd', name: 'jsDelivr · CDN 镜像', url: 'https://cdn.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + BRANCH + '/', desc: '全球加速节点，国内访问更稳', test: 'https://cdn.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@' + BRANCH + '/catalog.json' },
    { id: 'pages', name: 'GitHub Pages · 网页节点', url: SITE, desc: '打开就是本应用，可添加到主屏幕', test: SITE + 'catalog.json' }
  ];

  function nodeHtml(n) {
    return '<div class="node" data-node="' + n.id + '">' +
      '<div class="row1">' +
        '<span class="nname">' + esc(n.name) + '</span>' +
        '<span class="pill" data-pill="' + n.id + '">未测速</span>' +
      '</div>' +
      '<div class="nurl">' + esc(n.url) + '</div>' +
      '<div style="font-size:12px;color:var(--sub);margin-top:8px">' + esc(n.desc) + '</div>' +
      '<div class="nfoot">' +
        '<button class="smallbtn" data-nact="test" data-id="' + n.id + '">测速</button>' +
        '<button class="smallbtn" data-nact="copy" data-id="' + n.id + '">复制地址</button>' +
      '</div>' +
    '</div>';
  }

  function renderNodes() {
    $('nodeList').innerHTML = NODES.map(nodeHtml).join('');
    updateStats();
    NODES.forEach(function (n) { testNode(n.id); });
  }

  function testNode(id) {
    var n = NODES.filter(function (x) { return x.id === id; })[0];
    if (!n) return;
    var pill = document.querySelector('[data-pill="' + id + '"]');
    if (!pill) return;
    pill.className = 'pill';
    pill.textContent = '测速中…';
    var t0 = performance.now();
    var timer = setTimeout(function () {
      if (pill.textContent === '测速中…') { pill.className = 'pill fail'; pill.textContent = '超时'; }
    }, 8000);
    fetch(n.test + (n.test.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now(), { method: 'HEAD', cache: 'no-store' })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok && r.type !== 'opaque') throw new Error('bad');
        var ms = Math.round(performance.now() - t0);
        pill.className = 'pill ok';
        pill.textContent = ms + ' ms';
      })
      .catch(function () {
        clearTimeout(timer);
        pill.className = 'pill fail';
        pill.textContent = '不可用';
      });
  }

  /* ---------------- 投稿 ---------------- */

  function refreshUploadGate() {
    var has = !!state.token;
    $('uploadNeedToken').hidden = has;
    $('uploadForm').hidden = !has;
  }

  function setSegCat(cat) {
    Array.prototype.forEach.call(document.querySelectorAll('#fCat button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-cat') === cat);
    });
  }
  function getSegCat() {
    var on = document.querySelector('#fCat button.on');
    return on ? on.getAttribute('data-cat') : '应用';
  }

  function extOf(name) {
    var p = String(name).split('.');
    return p.length > 1 ? p.pop().toLowerCase() : '';
  }

  function typeOf(name) {
    var e = extOf(name);
    if (e === 'ipa') return 'ipa';
    if (e === 'deb') return 'deb';
    if (e === 'dylib') return 'dylib';
    return '';
  }

  function pickFile(file) {
    if (!file) return;
    var type = typeOf(file.name);
    if (!type) { toast('只支持 .ipa / .deb / .dylib 文件'); return; }
    if (file.size > MAX_SIZE) { toast('文件 ' + fmtSize(file.size) + '，超过 70MB 上限'); return; }
    state.file = file;
    state.type = type;
    $('dropZone').classList.add('picked');
    $('dropText').innerHTML = '<div class="fname">' + esc(file.name) + '</div>' +
      '<div class="fmeta">' + fmtSize(file.size) + ' · ' + type.toUpperCase() + '</div>' +
      '<div class="fmeta" style="margin-top:4px">点击可重新选择</div>';
    $('fName').value = file.name.replace(/\.[^.]+$/, '');
    if (!$('fVer').value) $('fVer').value = '1.0';
    setSegCat(type === 'ipa' ? '应用' : '插件');
  }

  function readAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result);
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      fr.onerror = function () { reject(new Error('读取文件失败')); };
      fr.readAsDataURL(file);
    });
  }

  function handleIcon(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('请选择图片文件'); return; }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var S = 160;
      var c = document.createElement('canvas');
      c.width = S; c.height = S;
      var ctx = c.getContext('2d');
      var side = Math.min(img.width, img.height);
      var sx = (img.width - side) / 2, sy = (img.height - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, 0, 0, S, S);
      var dataUrl = c.toDataURL('image/png');
      state.iconData = dataUrl.split(',')[1];
      $('iconPrev').innerHTML = '<img src="' + dataUrl + '" alt="">';
      $('iconClear').hidden = false;
      URL.revokeObjectURL(url);
    };
    img.onerror = function () { toast('图片读取失败'); URL.revokeObjectURL(url); };
    img.src = url;
  }

  function progress(pct, text) {
    $('progress').classList.add('on');
    $('pbarFill').style.width = Math.max(0, Math.min(100, pct)) + '%';
    $('ptext').textContent = text;
  }

  function setBusy(b) {
    state.uploading = b;
    $('submitBtn').disabled = b;
    $('submitBtn').textContent = b ? '正在发布…' : '发布到资源库';
  }

  function resetUpload(keepForm) {
    state.file = null; state.type = ''; state.iconData = null; state.rec = false;
    $('filePicker').value = '';
    $('iconPicker').value = '';
    $('dropZone').classList.remove('picked');
    $('dropText').innerHTML = '点击选择文件<br><span style="font-size:11.5px">支持 .ipa .deb .dylib，单个不超过 70MB</span>';
    $('iconPrev').textContent = '无';
    $('iconClear').hidden = true;
    $('fRec').classList.remove('on');
    $('progress').classList.remove('on');
    $('pbarFill').style.width = '0%';
    if (!keepForm) {
      $('fName').value = '';
      $('fVer').value = '';
      $('fDesc').value = '';
      $('fTags').value = '';
      setSegCat('应用');
    }
    setBusy(false);
  }

  function submitUpload() {
    if (state.uploading) return;
    if (!state.file) { toast('请先选择文件'); return; }
    var name = $('fName').value.trim();
    if (!name) { toast('请填写名称'); return; }
    var ver = $('fVer').value.trim() || '1.0';
    var desc = $('fDesc').value.trim();
    var tags = $('fTags').value.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 6);
    var cat = getSegCat();

    var id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var file = state.file;
    var type = state.type;
    var ext = extOf(file.name);
    var safeName = file.name.replace(/[\/\\:*?"<>|#%]/g, '_');
    var dir = 'files/' + type + '/';
    var path = dir + safeName;

    // 避免重名覆盖
    var used = {};
    state.items.forEach(function (it) { used[it.file] = 1; });
    if (used[path]) {
      var base = safeName.replace(/\.[^.]+$/, '');
      var dot = ext ? '.' + ext : '';
      var i = 2;
      while (used[dir + base + ' (' + i + ')' + dot]) i++;
      path = dir + base + ' (' + i + ')' + dot;
    }

    setBusy(true);
    progress(4, '读取文件…');

    readAsBase64(file).then(function (b64) {
      progress(10, '检查目标路径…');
      return ghGet(path).then(function (existing) {
        var sha = existing && existing.sha;
        return putFile(path, b64, '上传 ' + path.split('/').pop(), sha, function (p) {
          progress(10 + p * 68, '上传文件 ' + Math.round(p * 100) + '%');
        });
      });
    }).then(function () {
      if (state.iconData) {
        progress(82, '上传图标…');
        return putFile('icons/' + id + '.png', state.iconData, '上传图标 ' + name, null).catch(function () { return null; });
      }
    }).then(function () {
      progress(90, '更新目录…');
      return updateCatalog(function (d) {
        d.items.push({
          id: id, name: name, file: path, type: type, version: ver,
          desc: desc, tags: tags, category: cat, featured: state.rec,
          size: file.size, icon: state.iconData ? 'icons/' + id + '.png' : '',
          downloads: 0, time: Date.now()
        });
      });
    }).then(function () {
      progress(100, '发布成功');
      toast('已发布，所有人打开就能看到了');
      setTimeout(function () {
        resetUpload();
        state.cat = cat;
        state.q = '';
        $('searchInput').value = '';
        Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) {
          b.classList.toggle('on', b.getAttribute('data-cat') === state.cat);
        });
        render();
        go('home');
      }, 700);
    }).catch(function (err) {
      toast('上传失败：' + (err && err.message ? err.message : '未知错误'));
      progress(0, '失败：' + (err && err.message ? err.message : '未知错误'));
      $('pbarFill').style.width = '0%';
      setBusy(false);
    });
  }

  function deleteItem(item) {
    if (!confirm('确定删除「' + item.name + '」？\n文件会从仓库永久删除，所有人都看不到了。')) return;
    toast('正在删除…');
    ghGet(item.file).then(function (cur) {
      if (cur) return delFile(item.file, '删除 ' + item.name, cur.sha);
    }).then(function () {
      if (!item.icon) return;
      return ghGet(item.icon).then(function (c) {
        if (c) return delFile(item.icon, '删除图标 ' + item.name, c.sha);
      }).catch(function () {});
    }).then(function () {
      return updateCatalog(function (d) {
        d.items = d.items.filter(function (x) { return x.id !== item.id; });
      });
    }).then(function () {
      render();
      toast('已删除');
    }).catch(function (e) {
      toast('删除失败：' + e.message);
    });
  }

  /* ---------------- 设置 ---------------- */

  function refreshSettings() {
    $('tokenInput').value = state.token || '';
    refreshTokenState();
  }

  function refreshTokenState() {
    var lamp = $('tokenLamp');
    var txt = $('tokenStateText');
    if (!state.token) {
      lamp.className = 'lamp';
      txt.textContent = '未配置 · 只能浏览和下载';
      return;
    }
    lamp.className = 'lamp ok';
    txt.textContent = '已配置 · 正在验证…';
    verifyToken(state.token).then(function (u) {
      lamp.className = 'lamp ok';
      txt.textContent = '已配置 · ' + (u.login || '');
      refreshUploadGate();
    }).catch(function (e) {
      lamp.className = 'lamp err';
      txt.textContent = '凭证无效：' + e.message;
    });
  }

  function saveToken() {
    var tok = $('tokenInput').value.trim();
    if (!tok) { toast('请先粘贴 Token'); return; }
    if (!/^(ghp_|github_pat_)/.test(tok)) { toast('Token 格式不对，应该是 ghp_ 开头'); return; }
    toast('正在验证…');
    verifyToken(tok).then(function (u) {
      state.token = tok;
      try { localStorage.setItem(TOKEN_KEY, tok); } catch (e) {}
      refreshTokenState();
      refreshUploadGate();
      render();
      toast('保存成功，欢迎 ' + (u.login || '') + '！');
    }).catch(function (e) {
      toast('验证失败：' + e.message);
    });
  }

  function clearToken() {
    state.token = '';
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
    $('tokenInput').value = '';
    refreshTokenState();
    refreshUploadGate();
    render();
    toast('已清除凭证');
  }

  /* ---------------- 轮播 ---------------- */

  var slideIdx = 0, slideTimer = null;
  function setSlide(i) {
    slideIdx = (i + 3) % 3;
    $('bannerTrack').style.transform = 'translateX(-' + (slideIdx * 100) + '%)';
    Array.prototype.forEach.call(document.querySelectorAll('#bannerDots i'), function (d, idx) {
      d.className = (idx === slideIdx) ? 'on' : '';
    });
  }
  function startBanner() {
    clearInterval(slideTimer);
    slideTimer = setInterval(function () { setSlide(slideIdx + 1); }, 4200);
    var bx = $('banner'), sx = 0, sy = 0, tracking = false;
    bx.addEventListener('touchstart', function (e) {
      tracking = true; sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    }, { passive: true });
    bx.addEventListener('touchend', function (e) {
      if (!tracking) return; tracking = false;
      var dx = e.changedTouches[0].clientX - sx;
      var dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) {
        setSlide(slideIdx + (dx < 0 ? 1 : -1));
        clearInterval(slideTimer);
        slideTimer = setInterval(function () { setSlide(slideIdx + 1); }, 4200);
      }
    }, { passive: true });
  }

  /* ---------------- 事件绑定 ---------------- */

  function bind() {
    // 底部导航
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar .tab'), function (b) {
      b.addEventListener('click', function () { go(b.getAttribute('data-page')); });
    });

    // 分类 tabs
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) {
      b.addEventListener('click', function () {
        state.cat = b.getAttribute('data-cat');
        Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (x) {
          x.classList.toggle('on', x === b);
        });
        render();
      });
    });

    // 搜索
    $('searchInput').addEventListener('input', function (e) {
      state.q = e.target.value;
      render();
    });

    // 列表事件委托
    $('list').addEventListener('click', function (e) {
      var itemEl = e.target.closest ? e.target.closest('.item') : null;
      if (!itemEl) return;
      var id = itemEl.getAttribute('data-id');
      var item = state.items.filter(function (x) { return x.id === id; })[0];
      if (!item) return;
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'dl') {
        downloadItem(item);
      } else if (act === 'more') {
        var open = itemEl.classList.toggle('open');
        if (open) state.openIds[id] = true; else delete state.openIds[id];
      } else if (act === 'copy') {
        copyText(fileUrl(item));
      } else if (act === 'del') {
        deleteItem(item);
      }
    });

    // 公告
    $('noticeBtn').addEventListener('click', function () {
      $('noticeSheet').hidden = false;
      $('noticeDot').classList.add('zero');
    });
    $('noticeClose').addEventListener('click', function () { $('noticeSheet').hidden = true; });
    $('noticeSheet').addEventListener('click', function (e) {
      if (e.target === $('noticeSheet')) $('noticeSheet').hidden = true;
    });

    // 节点页
    $('nodeList').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-nact]') : null;
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      var n = NODES.filter(function (x) { return x.id === id; })[0];
      if (!n) return;
      if (btn.getAttribute('data-nact') === 'test') testNode(id);
      else copyText(n.url);
    });

    // 投稿页
    $('goSettings').addEventListener('click', function () { go('settings'); });
    $('dropZone').addEventListener('click', function () { $('filePicker').click(); });
    $('filePicker').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) pickFile(e.target.files[0]);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#fCat button'), function (b) {
      b.addEventListener('click', function () { setSegCat(b.getAttribute('data-cat')); });
    });
    $('iconBtn').addEventListener('click', function () { $('iconPicker').click(); });
    $('iconPicker').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) handleIcon(e.target.files[0]);
    });
    $('iconClear').addEventListener('click', function () {
      state.iconData = null;
      $('iconPrev').textContent = '无';
      $('iconClear').hidden = true;
      $('iconPicker').value = '';
    });
    $('fRec').addEventListener('click', function () {
      state.rec = !state.rec;
      $('fRec').classList.toggle('on', state.rec);
    });
    $('submitBtn').addEventListener('click', submitUpload);

    // 设置页
    $('saveToken').addEventListener('click', saveToken);
    $('clearToken').addEventListener('click', clearToken);
    $('refreshBtn').addEventListener('click', function () {
      toast('正在刷新…');
      loadCatalog().then(function () { render(); toast('已刷新，共 ' + state.items.length + ' 个文件'); });
    });
    $('clearCache').addEventListener('click', function () {
      try { localStorage.removeItem(CAT_KEY); } catch (e) {}
      if ('caches' in window) {
        caches.keys().then(function (ks) { ks.forEach(function (k) { caches.delete(k); }); });
      }
      toast('缓存已清除');
    });
    $('copySite').addEventListener('click', function () { copyText(SITE); });

    // 抽屉点背景关闭
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') $('noticeSheet').hidden = true;
    });
  }

  /* ---------------- 启动 ---------------- */

  function init() {
    try { state.token = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
    bind();
    startBanner();
    refreshTokenState();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }

    // 先显示缓存，再拉最新
    try {
      var cached = localStorage.getItem(CAT_KEY);
      if (cached) {
        state.items = JSON.parse(cached) || [];
        render();
      }
    } catch (e) {}

    loadCatalog().then(function () { render(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
