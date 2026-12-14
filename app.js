/* 啊豪资源库 · 与原生 App 同步的界面逻辑 */
(function () {
  'use strict';

  var OWNER = 'BYH868', REPO = 'files', BRANCH = 'main';
  var RAW = 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + BRANCH + '/';
  var API = 'https://api.github.com/repos/' + OWNER + '/' + REPO;
  var SITE = 'https://byh868.github.io/files/';
  var TOKEN_KEY = 'ahao_files_token';
  var CAT_KEY = 'ahao_catalog_cache';
  var DL_KEY = 'ahao_downloads';
  var ACC_KEY = 'ahao_accounts_v2';
  var ADMIN_NAME = 'ahao';
  var MAX_SIZE = 70 * 1024 * 1024;

  var state = {
    items: [],
    type: 'ipa',
    q: '',
    page: 'home',
    token: '',
    downloads: [],
    acc: null,
    busyDl: {},
    uploading: false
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

  function fmtDateTime(ts) {
    var d = new Date(ts || Date.now());
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function typeLabel(t) {
    if (t === 'ipa') return 'IPA';
    if (t === 'deb') return 'DEB';
    if (t === 'dylib') return 'DYLIB';
    return String(t || 'FILE').toUpperCase();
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

  /* ================= 账号（保存在本机浏览器） ================= */

  function hashPwd(username, pwd) {
    var s = String(username).toLowerCase() + '::' + pwd + '::ahao';
    var h1 = 5381 >>> 0;
    var h2 = 0x811c9dc5 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h1 = ((h1 << 5) + h1 + s.charCodeAt(i)) >>> 0;
      h2 = (h2 ^ s.charCodeAt(i)) >>> 0;
      h2 = Math.imul(h2, 16777619) >>> 0;
    }
    return h1.toString(16) + h2.toString(16);
  }

  function loadAccounts() {
    try {
      var a = JSON.parse(localStorage.getItem(ACC_KEY));
      if (a && a.users) {
        if (!a.adminPwd) a.adminPwd = hashPwd(ADMIN_NAME, 'ahao888');
        if (typeof a.current !== 'string') a.current = '';
        return a;
      }
    } catch (e) {}
    return { adminPwd: hashPwd(ADMIN_NAME, 'ahao888'), users: {}, current: '' };
  }

  function saveAccounts() {
    try { localStorage.setItem(ACC_KEY, JSON.stringify(state.acc)); } catch (e) {}
  }

  function currentUser() {
    var a = state.acc;
    if (!a || !a.current) return null;
    if (a.current === ADMIN_NAME) return { username: ADMIN_NAME, role: 'admin' };
    var u = a.users[a.current];
    if (!u) return null;
    return { username: u.username || a.current, role: 'user' };
  }

  function isAdmin() {
    var u = currentUser();
    return !!u && u.role === 'admin';
  }

  function doLogin(username, pwd) {
    var name = String(username || '').trim();
    if (!name || !pwd) return '请输入用户名和密码';
    var a = state.acc;
    if (name.toLowerCase() === ADMIN_NAME) {
      if (hashPwd(ADMIN_NAME, pwd) === a.adminPwd) {
        a.current = ADMIN_NAME;
        saveAccounts();
        return null;
      }
      return '管理员密码不正确';
    }
    var u = a.users[name.toLowerCase()];
    if (!u) return '账号不存在，请先注册';
    if (u.pwd !== hashPwd(name, pwd)) return '密码不正确';
    a.current = name.toLowerCase();
    saveAccounts();
    return null;
  }

  function doRegister(username, pwd) {
    var name = String(username || '').trim();
    if (name.length < 2 || name.length > 20) return '用户名长度需为 2 - 20 个字符';
    if (/\s/.test(name)) return '用户名不能包含空格';
    if (pwd.length < 6) return '密码至少 6 位';
    if (name.toLowerCase() === ADMIN_NAME) return '该用户名为系统保留，请换一个';
    var a = state.acc;
    if (a.users[name.toLowerCase()]) return '该用户名已被注册';
    a.users[name.toLowerCase()] = { username: name, pwd: hashPwd(name, pwd), role: 'user' };
    a.current = name.toLowerCase();
    saveAccounts();
    return null;
  }

  function changePwd(oldPwd, newPwd) {
    var cu = currentUser();
    if (!cu) return '请先登录';
    if (newPwd.length < 6) return '新密码至少 6 位';
    var a = state.acc;
    if (cu.role === 'admin') {
      if (hashPwd(ADMIN_NAME, oldPwd) !== a.adminPwd) return '原密码不正确';
      a.adminPwd = hashPwd(ADMIN_NAME, newPwd);
    } else {
      var u = a.users[cu.username.toLowerCase()];
      if (!u) return '账号不存在';
      if (u.pwd !== hashPwd(cu.username, oldPwd)) return '原密码不正确';
      u.pwd = hashPwd(cu.username, newPwd);
    }
    saveAccounts();
    return null;
  }

  /* ================= 目录数据 ================= */

  function authHeaders(extra) {
    var h = { 'Accept': 'application/vnd.github+json' };
    if (state.token) h['Authorization'] = 'Bearer ' + state.token;
    if (extra) for (var k in extra) h[k] = extra[k];
    return h;
  }

  function loadCatalog() {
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
      state.items = [];
    });
  }

  function cacheItems() {
    try { localStorage.setItem(CAT_KEY, JSON.stringify(state.items)); } catch (e) {}
  }

  function fileUrl(item) {
    return RAW + encPath(item.file);
  }

  /* ================= GitHub API ================= */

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

  /* ================= 首页 ================= */

  function iconHtml(item) {
    var cls = 'ico ' + (item.type || 'other');
    if (item.icon) {
      return '<div class="' + cls + '"><img src="' + RAW + encPath(item.icon) + '" alt="" loading="lazy"></div>';
    }
    var first = (item.name || '?').trim().charAt(0) || '?';
    return '<div class="' + cls + '">' + esc(first.toUpperCase()) + '</div>';
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return state.items.filter(function (it) {
      if ((it.type || 'ipa') !== state.type) return false;
      if (!q) return true;
      var hay = ((it.name || '') + ' ' + (it.desc || '') + ' ' + (it.file || '')).toLowerCase();
      return hay.indexOf(q) >= 0;
    }).sort(function (a, b) {
      if (!!b.featured !== !!a.featured) return b.featured ? 1 : -1;
      return (b.time || 0) - (a.time || 0);
    });
  }

  function itemHtml(item) {
    var type = item.type || 'ipa';
    var busy = !!state.busyDl[item.file];
    return '<article class="item" data-id="' + esc(item.id) + '">' +
      iconHtml(item) +
      '<div class="main">' +
        '<div class="name">' + esc(item.name || '未命名') + '</div>' +
        '<div class="meta t-' + esc(type) + '">' + typeLabel(type) + ' · v' + esc(item.version || '1.0') + ' · ' + fmtSize(item.size) + '</div>' +
        (item.desc ? '<div class="desc">' + esc(item.desc) + '</div>' : '<div class="desc none">暂无描述</div>') +
      '</div>' +
      '<button class="dlbtn' + (busy ? ' busy' : '') + '" data-act="dl"' + (busy ? ' disabled' : '') + '>' + (busy ? '下载中' : '下载') + '</button>' +
    '</article>';
  }

  function renderHome() {
    var rows = filtered();
    $('list').innerHTML = rows.map(itemHtml).join('');
    var empty = $('empty');
    if (!rows.length) {
      empty.hidden = false;
      if (state.q.trim()) {
        $('emptyTitle').textContent = '没有找到相关资源';
        $('emptySub').textContent = '换个关键词试试';
      } else if (!state.items.length) {
        $('emptyTitle').textContent = '正在加载资源…';
        $('emptySub').textContent = '如果一直加载不出来，请检查网络后刷新';
      } else {
        var label = state.type === 'ipa' ? '应用' : state.type;
        $('emptyTitle').textContent = '暂时还没有 ' + label + ' 资源';
        $('emptySub').textContent = '管理员上传后会显示在这里';
      }
    } else {
      empty.hidden = true;
    }
  }

  /* ================= 下载 ================= */

  function loadDownloads() {
    try {
      var d = JSON.parse(localStorage.getItem(DL_KEY));
      if (Array.isArray(d)) return d;
    } catch (e) {}
    return [];
  }

  function saveDownloads() {
    try { localStorage.setItem(DL_KEY, JSON.stringify(state.downloads)); } catch (e) {}
    renderDownloads();
  }

  function triggerDownload(item) {
    var url = fileUrl(item);
    var a = document.createElement('a');
    a.href = url;
    a.download = String(item.file || '').split('/').pop() || (item.name || 'download');
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function recordDownload(item) {
    state.downloads = state.downloads.filter(function (x) { return x.file !== item.file; });
    state.downloads.unshift({
      id: item.id, name: item.name || '未命名', file: item.file, type: item.type || 'ipa',
      size: Number(item.size) || 0, time: Date.now()
    });
    if (state.downloads.length > 100) state.downloads.length = 100;
    saveDownloads();
  }

  function downloadItem(item, btn) {
    if (!item || !item.file) return;
    triggerDownload(item);
    recordDownload(item);
    toast('开始下载：' + (item.name || '文件'));
    if (btn) {
      state.busyDl[item.file] = true;
      btn.classList.add('busy');
      btn.disabled = true;
      btn.textContent = '下载中';
      setTimeout(function () {
        delete state.busyDl[item.file];
        var el = document.querySelector('.item[data-id="' + CSS.escape(String(item.id)) + '"] .dlbtn');
        if (el) { el.classList.remove('busy'); el.disabled = false; el.textContent = '下载'; }
      }, 1500);
    }
  }

  function renderDownloads() {
    var rows = state.downloads || [];
    var badge = $('dlBadge');
    if (rows.length) {
      badge.hidden = false;
      badge.textContent = rows.length > 99 ? '99+' : String(rows.length);
    } else {
      badge.hidden = true;
    }
    $('dlEmpty').hidden = rows.length > 0;
    $('dlList').innerHTML = rows.map(function (d) {
      var type = d.type || 'ipa';
      var first = (d.name || '?').trim().charAt(0) || '?';
      return '<article class="dlitem" data-file="' + esc(d.file) + '">' +
        '<div class="ico ' + esc(type) + '">' + esc(first.toUpperCase()) + '</div>' +
        '<div class="main">' +
          '<div class="name">' + esc(d.name) + '</div>' +
          '<div class="meta">' + typeLabel(type) + ' · ' + fmtSize(d.size) + ' · ' + fmtDateTime(d.time) + '</div>' +
          '<div class="dlacts">' +
            '<button class="sbtn" data-act="again">再次下载</button>' +
            '<button class="sbtn" data-act="share">分享</button>' +
            '<button class="sbtn danger" data-act="rm">删除记录</button>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function shareDownload(d) {
    var url = RAW + encPath(d.file);
    if (navigator.share) {
      navigator.share({ title: d.name, text: d.name + ' · 来自啊豪资源库', url: url }).catch(function () {});
    } else {
      copyText(url);
    }
  }

  /* ================= 设置 ================= */

  function renderSettings() {
    var cu = currentUser();
    var html = '';

    if (!cu) {
      html += '<div class="card">' +
        '<h3>账号</h3>' +
        '<p class="hint" style="margin-bottom:12px">登录或注册账号。游客也可以直接下载文件；普通账号只能下载和保存文件，不能上传。</p>' +
        '<div class="accbtns" style="flex-direction:column">' +
          '<button class="btn" data-act="login">登录</button>' +
          '<button class="btn ghost" data-act="register">注册新账号</button>' +
        '</div>' +
      '</div>';
    } else {
      var isAd = cu.role === 'admin';
      html += '<div class="card">' +
        '<h3>账号</h3>' +
        '<div class="acc">' +
          '<div class="avatar">' + esc((cu.username || '?').charAt(0).toUpperCase()) + '</div>' +
          '<div>' +
            '<div class="aname">' + esc(cu.username) + '</div>' +
            '<div class="arole' + (isAd ? ' admin' : '') + '">' + (isAd ? '管理员 · 可上传和管理资源' : '普通用户 · 仅可下载和保存文件') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="accbtns">' +
          '<button class="btn ghost" data-act="changepwd">修改密码</button>' +
          '<button class="btn danger" data-act="logout">退出登录</button>' +
        '</div>' +
      '</div>';

      if (isAd) {
        var hasTok = !!state.token;
        html += '<div class="card">' +
          '<h3>管理员后台</h3>' +
          '<div class="setrow"><button class="go" data-act="upload"><span>上传资源</span><span class="arrow">›</span></button></div>' +
          '<div class="setrow"><button class="go" data-act="adminlist"><span>资源管理</span><span class="arrow">›</span></button></div>' +
          '<div class="setrow"><button class="go" data-act="token"><span>GitHub Token</span><span class="rt ' + (hasTok ? 'ok' : 'warn') + '">' + (hasTok ? '已配置' : '未配置') + '</span></button></div>' +
        '</div>';
      }
    }

    html += '<div class="card">' +
      '<h3>关于</h3>' +
      '<div class="setrow"><button class="go" data-act="site"><span>资源库官网</span><span class="rt">byh868.github.io/files</span></button></div>' +
      '<div class="setrow"><span>版本</span><span class="rt">2.1</span></div>' +
    '</div>';
    html += '<div class="footnote">' + (isAdmin()
      ? '当前为管理员账号，可上传和管理资源。普通账号只能下载和保存文件，不能上传。'
      : '普通账号仅可浏览、下载和分享文件，不能上传文件。') + '</div>';

    $('settingsBody').innerHTML = html;
  }

  /* ================= 弹窗基础 ================= */

  function openSheet(title, bodyHtml) {
    $('sheetBox').innerHTML = '<div class="sh"><h3>' + esc(title) + '</h3><button class="x" data-close="1">✕</button></div>' + bodyHtml;
    $('sheet').hidden = false;
  }

  function closeSheet() {
    $('sheet').hidden = true;
    $('sheetBox').innerHTML = '';
  }

  function sheetErr(msg) {
    var el = $('sheetErr');
    if (el) el.textContent = msg || '';
  }

  /* ================= 登录 / 注册 / 改密 ================= */

  function openLoginSheet() {
    openSheet('登录',
      '<div class="field"><label>用户名</label><input type="text" id="lgUser" placeholder="用户名" autocomplete="username" autocapitalize="off"></div>' +
      '<div class="field"><label>密码</label><input type="password" id="lgPwd" placeholder="密码" autocomplete="current-password"></div>' +
      '<div class="err" id="sheetErr"></div>' +
      '<button class="btn" id="lgSubmit">登录</button>' +
      '<p class="hint" style="text-align:center;margin-top:12px"><a href="#" id="lgToReg" style="color:var(--accent);font-weight:600;text-decoration:none">还没有账号？立即注册</a></p>'
    );
    $('lgSubmit').onclick = function () {
      var err = doLogin($('lgUser').value, $('lgPwd').value);
      if (err) { sheetErr(err); return; }
      closeSheet(); renderSettings(); toast('登录成功');
    };
    $('lgToReg').onclick = function (e) { e.preventDefault(); openRegisterSheet(); };
    $('lgPwd').onkeydown = function (e) { if (e.key === 'Enter') $('lgSubmit').click(); };
  }

  function openRegisterSheet() {
    openSheet('注册新账号',
      '<p class="hint" style="margin-bottom:12px">用户名 2-20 个字符，密码至少 6 位。注册的账号为普通用户，只能下载和保存文件。</p>' +
      '<div class="field"><label>用户名</label><input type="text" id="rgUser" placeholder="用户名" autocapitalize="off"></div>' +
      '<div class="field"><label>密码</label><input type="password" id="rgPwd" placeholder="密码（至少 6 位）"></div>' +
      '<div class="field"><label>确认密码</label><input type="password" id="rgPwd2" placeholder="再输入一次密码"></div>' +
      '<div class="err" id="sheetErr"></div>' +
      '<button class="btn" id="rgSubmit">注册并登录</button>'
    );
    $('rgSubmit').onclick = function () {
      if ($('rgPwd').value !== $('rgPwd2').value) { sheetErr('两次输入的密码不一致'); return; }
      var err = doRegister($('rgUser').value, $('rgPwd').value);
      if (err) { sheetErr(err); return; }
      closeSheet(); renderSettings(); toast('注册成功，已自动登录');
    };
  }

  function openChangePwdSheet() {
    openSheet('修改密码',
      '<div class="field"><label>原密码</label><input type="password" id="cpOld" placeholder="原密码"></div>' +
      '<div class="field"><label>新密码</label><input type="password" id="cpNew" placeholder="新密码（至少 6 位）"></div>' +
      '<div class="field"><label>确认新密码</label><input type="password" id="cpNew2" placeholder="再输入一次新密码"></div>' +
      '<div class="err" id="sheetErr"></div>' +
      '<button class="btn" id="cpSubmit">确定</button>'
    );
    $('cpSubmit').onclick = function () {
      if ($('cpNew').value !== $('cpNew2').value) { sheetErr('两次输入的新密码不一致'); return; }
      var err = changePwd($('cpOld').value, $('cpNew').value);
      if (err) { sheetErr(err); return; }
      closeSheet(); toast('密码已更新');
    };
  }

  /* ================= GitHub Token ================= */

  function openTokenSheet() {
    openSheet('GitHub Token',
      '<p class="hint" style="margin-bottom:12px">填写有 BYH868/files 仓库写权限的 GitHub Token，仅保存在本机浏览器中。</p>' +
      '<div class="field"><label>Personal Access Token</label><input type="text" id="tkInput" placeholder="ghp_xxxxxxxxxxxx" autocomplete="off" autocapitalize="off" spellcheck="false"></div>' +
      '<div class="err" id="sheetErr"></div>' +
      '<button class="btn" id="tkSave">保存并验证</button>' +
      '<button class="btn ghost" id="tkClear" style="margin-top:8px">清除 Token</button>'
    );
    $('tkInput').value = state.token || '';
    $('tkSave').onclick = function () {
      var tok = $('tkInput').value.trim();
      if (!tok) { sheetErr('请先粘贴 Token'); return; }
      if (!/^(ghp_|github_pat_)/.test(tok)) { sheetErr('Token 格式不对，应以 ghp_ 或 github_pat_ 开头'); return; }
      sheetErr('');
      $('tkSave').textContent = '验证中…';
      verifyToken(tok).then(function (u) {
        state.token = tok;
        try { localStorage.setItem(TOKEN_KEY, tok); } catch (e) {}
        closeSheet(); renderSettings();
        toast('保存成功，欢迎 ' + (u.login || '') + '！');
      }).catch(function (e) {
        $('tkSave').textContent = '保存并验证';
        sheetErr('验证失败：' + e.message);
      });
    };
    $('tkClear').onclick = function () {
      state.token = '';
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
      closeSheet(); renderSettings(); toast('已清除 Token');
    };
  }

  /* ================= 管理员：上传资源 ================= */

  var upState = { file: null, type: '' };

  function openUploadSheet() {
    if (!state.token) {
      openSheet('需要 GitHub Token',
        '<p class="hint" style="margin-bottom:14px">上传资源需要先配置 GitHub Token，只需配置一次。</p>' +
        '<button class="btn" id="goToken">去配置</button>'
      );
      $('goToken').onclick = function () { openTokenSheet(); };
      return;
    }
    upState = { file: null, type: '' };
    openSheet('上传资源',
      '<div class="field"><label>选择文件</label>' +
        '<div class="drop" id="upDrop">点击选择文件<small>支持 .ipa / .deb / .dylib，单个不超过 70MB</small></div>' +
        '<input type="file" id="upFile" hidden>' +
      '</div>' +
      '<div class="field"><label>名称</label><input type="text" id="upName" placeholder="给这个资源起个名字"></div>' +
      '<div class="field"><label>版本</label><input type="text" id="upVer" placeholder="1.0" value="1.0"></div>' +
      '<div class="field"><label>描述（可选）</label><textarea id="upDesc" placeholder="简单介绍一下这个资源"></textarea></div>' +
      '<div class="field"><label>资源类型</label><div class="hint" id="upType">选择文件后自动识别</div></div>' +
      '<div class="err" id="sheetErr"></div>' +
      '<button class="btn" id="upSubmit">发布到资源库</button>' +
      '<div class="progress" id="upProg" hidden><div class="pbar"><i id="upBar"></i></div><div class="ptext" id="upText">准备中…</div></div>'
    );
    $('upDrop').onclick = function () { $('upFile').click(); };
    $('upFile').onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var ext = (f.name.split('.').pop() || '').toLowerCase();
      if (ext !== 'ipa' && ext !== 'deb' && ext !== 'dylib') { sheetErr('只能上传 .ipa / .deb / .dylib 文件'); e.target.value = ''; return; }
      if (f.size > MAX_SIZE) { sheetErr('文件大小 ' + fmtSize(f.size) + '，超过 70MB 限制'); e.target.value = ''; return; }
      sheetErr('');
      upState.file = f;
      upState.type = ext;
      $('upDrop').innerHTML = '已选择：' + esc(f.name) + '<small>' + fmtSize(f.size) + ' · 点击可重新选择</small>';
      $('upType').innerHTML = '自动识别：<b style="color:var(--accent)">' + typeLabel(ext) + '</b>';
      if (!$('upName').value.trim()) $('upName').value = f.name.replace(/\.[^.]+$/, '');
    };
    $('upSubmit').onclick = function () { submitUpload(); };
  }

  function upProgress(pct, text) {
    $('upProg').hidden = false;
    $('upBar').style.width = pct + '%';
    $('upText').textContent = text;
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

  function submitUpload() {
    if (state.uploading) return;
    if (!upState.file) { sheetErr('请先选择文件'); return; }
    var name = $('upName').value.trim();
    if (!name) { sheetErr('请填写名称'); return; }
    var ver = $('upVer').value.trim() || '1.0';
    var desc = $('upDesc').value.trim();
    var file = upState.file;
    var type = upState.type;
    var ext = type;

    var safeName = file.name.replace(/[\/\\:*?"<>|#%]/g, '_');
    var dir = 'files/' + type + '/';
    var path = dir + safeName;
    var used = {};
    state.items.forEach(function (it) { used[it.file] = 1; });
    if (used[path]) {
      var base = safeName.replace(/\.[^.]+$/, '');
      var dot = ext ? '.' + ext : '';
      var i = 2;
      while (used[dir + base + ' (' + i + ')' + dot]) i++;
      path = dir + base + ' (' + i + ')' + dot;
    }

    state.uploading = true;
    $('upSubmit').disabled = true;
    $('upSubmit').textContent = '正在发布…';
    upProgress(4, '读取文件…');

    readAsBase64(file).then(function (b64) {
      upProgress(10, '检查目标路径…');
      return ghGet(path).then(function (existing) {
        var sha = existing && existing.sha;
        return putFile(path, b64, '上传 ' + path.split('/').pop(), sha, function (p) {
          upProgress(10 + p * 70, '上传文件 ' + Math.round(p * 100) + '%');
        });
      });
    }).then(function () {
      upProgress(88, '更新资源目录…');
      var id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      var cat = type === 'ipa' ? '应用' : '插件';
      return updateCatalog(function (d) {
        d.items.push({
          id: id, name: name, file: path, type: type, version: ver,
          desc: desc, tags: [], category: cat, featured: false,
          size: file.size, icon: '', downloads: 0, time: Date.now()
        });
      });
    }).then(function () {
      upProgress(100, '发布成功');
      toast('已发布，所有人打开就能看到了');
      state.uploading = false;
      setTimeout(function () {
        closeSheet();
        renderHome();
        renderSettings();
      }, 600);
    }).catch(function (err) {
      state.uploading = false;
      $('upSubmit').disabled = false;
      $('upSubmit').textContent = '发布到资源库';
      var msg = err && err.message ? err.message : '未知错误';
      sheetErr('上传失败：' + msg);
      upProgress(0, '失败：' + msg);
    });
  }

  /* ================= 管理员：资源管理 ================= */

  function openAdminListSheet() {
    var rows = state.items.slice().sort(function (a, b) { return (b.time || 0) - (a.time || 0); });
    var body = rows.length ? rows.map(function (it) {
      return '<div class="adm-item" data-id="' + esc(it.id) + '">' +
        '<div class="an"><b>' + esc(it.name || '未命名') + '</b><span>' + typeLabel(it.type) + ' · v' + esc(it.version || '1.0') + ' · ' + fmtSize(it.size) + '</span></div>' +
        '<button class="del" data-act="del-adm">删除</button>' +
      '</div>';
    }).join('') : '<p class="hint" style="text-align:center;padding:20px 0">还没有任何资源</p>';
    openSheet('资源管理', '<p class="hint" style="margin-bottom:10px">共 ' + rows.length + ' 个资源。删除后文件会从服务器永久移除，所有人都无法再看到。</p>' + body);
  }

  function deleteItem(item) {
    if (!window.confirm('确定删除「' + item.name + '」？\n文件会从仓库永久删除，所有人都看不到了。')) return;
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
      renderHome();
      openAdminListSheet();
      toast('已删除');
    }).catch(function (e) {
      toast('删除失败：' + (e && e.message ? e.message : '未知错误'));
    });
  }

  /* ================= 页面切换 ================= */

  function go(page) {
    state.page = page;
    ['home', 'downloads', 'settings'].forEach(function (p) {
      var sec = $('page-' + p);
      if (sec) sec.hidden = (p !== page);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar .tab'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-page') === page);
    });
    window.scrollTo(0, 0);
    if (page === 'downloads') renderDownloads();
    if (page === 'settings') renderSettings();
  }

  /* ================= 事件绑定 ================= */

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar .tab'), function (b) {
      b.addEventListener('click', function () { go(b.getAttribute('data-page')); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('#typeTabs button'), function (b) {
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(document.querySelectorAll('#typeTabs button'), function (x) {
          x.classList.toggle('on', x === b);
        });
        state.type = b.getAttribute('data-type');
        renderHome();
      });
    });

    $('searchInput').addEventListener('input', function (e) {
      state.q = e.target.value;
      renderHome();
    });

    $('list').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-act="dl"]') : null;
      if (!btn) return;
      var el = btn.closest('.item');
      if (!el) return;
      var id = el.getAttribute('data-id');
      var item = state.items.filter(function (x) { return String(x.id) === id; })[0];
      if (item) downloadItem(item, btn);
    });

    $('dlList').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn) return;
      var row = btn.closest('.dlitem');
      if (!row) return;
      var file = row.getAttribute('data-file');
      var d = state.downloads.filter(function (x) { return x.file === file; })[0];
      if (!d) return;
      var act = btn.getAttribute('data-act');
      if (act === 'again') {
        triggerDownload(d);
        state.downloads = state.downloads.filter(function (x) { return x.file !== file; });
        d.time = Date.now();
        state.downloads.unshift(d);
        saveDownloads();
        toast('开始下载：' + d.name);
      } else if (act === 'share') {
        shareDownload(d);
      } else if (act === 'rm') {
        state.downloads = state.downloads.filter(function (x) { return x.file !== file; });
        saveDownloads();
        toast('已删除记录');
      }
    });

    $('settingsBody').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'login') openLoginSheet();
      else if (act === 'register') openRegisterSheet();
      else if (act === 'changepwd') openChangePwdSheet();
      else if (act === 'logout') {
        state.acc.current = '';
        saveAccounts();
        renderSettings();
        toast('已退出登录');
      } else if (act === 'upload') openUploadSheet();
      else if (act === 'adminlist') openAdminListSheet();
      else if (act === 'token') openTokenSheet();
      else if (act === 'site') window.open(SITE, '_blank');
    });

    $('sheet').addEventListener('click', function (e) {
      if (e.target === $('sheet')) closeSheet();
      var x = e.target.closest ? e.target.closest('[data-close]') : null;
      if (x) closeSheet();
    });

    $('sheetBox').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-act="del-adm"]') : null;
      if (!btn) return;
      var row = btn.closest('.adm-item');
      if (!row) return;
      var id = row.getAttribute('data-id');
      var item = state.items.filter(function (x) { return String(x.id) === id; })[0];
      if (item) deleteItem(item);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('sheet').hidden) closeSheet();
    });
  }

  /* ================= 启动 ================= */

  function init() {
    try { state.token = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) {}
    state.acc = loadAccounts();
    state.downloads = loadDownloads();

    bind();
    renderDownloads();
    renderHome();
    refreshSettingsSafe();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }

    try {
      var cached = localStorage.getItem(CAT_KEY);
      if (cached) {
        state.items = JSON.parse(cached) || [];
        renderHome();
      }
    } catch (e) {}

    loadCatalog().then(function () { renderHome(); });
  }

  function refreshSettingsSafe() {
    if ($('settingsBody')) renderSettings();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
