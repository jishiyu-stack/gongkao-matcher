/* 国考岗位匹配台 · 应用逻辑 */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) { return Number(n || 0).toLocaleString('zh-CN'); };
  var clamp = function (n, a, b) { return Math.max(a, Math.min(b, n)); };

  var LS_PROFILE = 'gk_profile_v1';
  var LS_FAV = 'gk_fav_v1';
  var LS_HIS = 'gk_history_v1';

  var INTERESTS = ['文字', '宣传', '数据', '技术', '执法', '财务', '外事', '服务', '党建'];
  var DEGREE_LABEL = { 1: '大专', 2: '本科', 3: '硕士研究生', 4: '博士研究生' };

  var DEFAULT_PROFILE = {
    degreeLevel: 2,
    degree2: '学士',
    major: '数字媒体技术',
    gradYear: 2029,
    fresh: true,
    political: '共青团员',
    futureParty: false,
    grassrootsYears: 0,
    project: '无',
    gender: '',
    hukou: '',
    provs: [],
    interests: ['技术', '数据', '宣传'],
    self: ''
  };

  var state = {
    index: null,
    year: 2027,
    profile: null,
    dataCache: {},
    results: [],
    filtered: [],
    page: 1,
    pageSize: 30,
    detail: null,
    detailCache: {},
    trends: null,
    trendMap: null,
    trendTabLoaded: false,
    trendRows: null,
    favs: [],
    history: [],
    filters: {
      q: '', provs: [], org: '', major: '', comp: 0, freshOnly: false, quota3: false, sort: 'fit'
    }
  };

  /* ---------- 通用 ---------- */

  function getJSON(url) {
    return fetch(url, { cache: 'force-cache' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
      return res.json();
    });
  }

  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.hidden = true; }, 1900);
  }

  function provName(code) {
    if (!state.index) return code;
    for (var i = 0; i < state.index.provinces.length; i++) {
      if (state.index.provinces[i].c === code) return state.index.provinces[i].n;
    }
    return code;
  }

  function tier(comp) { return comp <= 35 ? 'low' : comp <= 60 ? 'mid' : 'high'; }

  /* 与 Python 构建脚本保持一致的 53bit 哈希 */
  function hash53(key) {
    var h1 = 2166136261, h2 = 2166136261;
    for (var i = 0; i < key.length; i++) {
      var c = key.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (c + 0x9E37), 16777619) >>> 0;
    }
    return h1 * 2097152 + (h2 & 0x1FFFFF);
  }

  /* ---------- 数据加载 ---------- */

  function ensureYear(y) {
    if (state.dataCache[y]) return Promise.resolve(state.dataCache[y]);
    return getJSON('data/' + y + '.json').then(function (d) {
      state.dataCache[y] = d;
      return d;
    });
  }

  function ensureTrends() {
    if (state.trendMap) return Promise.resolve(state.trendMap);
    if (!state.trends) {
      state.trends = getJSON('data/trends.json').then(function (arr) {
        var map = new Map();
        for (var i = 0; i < arr.length; i++) map.set(arr[i][0], arr[i][1]);
        state.trendMap = map;
        return map;
      });
    }
    return state.trends;
  }

  function trendFor(v) {
    if (!state.trendMap) return null;
    return state.trendMap.get(hash53(v.d + '|' + v.b + '|' + v.p)) || null;
  }

  /* ---------- 计算 ---------- */

  function recompute() {
    var D = state.dataCache[state.year];
    if (!D) return;
    GK.prepare(state.profile);
    var out = [];
    for (var i = 0; i < D.rows.length; i++) {
      var r = GK.evaluate(D.rows[i], D.dict, state.profile);
      if (r) { r.ri = i; out.push(r); }
    }
    state.results = out;
    state.page = 1;
    applyFilters();
    renderSummary();
  }

  function applyFilters() {
    var f = state.filters;
    var q = f.q.trim().toLowerCase();
    var out = state.results.filter(function (r) {
      var v = r.v;
      if (f.provs.length && f.provs.indexOf(v.pc) < 0) return false;
      if (f.org && v.o.indexOf(f.org) < 0) return false;
      if (f.major === 'yes' && r.majorOk !== 'yes') return false;
      if (f.major === 'maybe' && r.majorOk !== 'maybe') return false;
      if (f.comp && r.comp > f.comp) return false;
      if (f.freshOnly && !r.hasFresh) return false;
      if (f.quota3 && v.q < 3) return false;
      if (q) {
        var hay = (v.d + v.b + v.p + v.m + v.w + v.code).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    var sort = f.sort;
    out.sort(function (a, b) {
      if (sort === 'comp') return a.comp - b.comp || b.v.q - a.v.q;
      if (sort === 'quota') return b.v.q - a.v.q || a.comp - b.comp;
      if (sort === 'interest') return b.interest - a.interest || a.comp - b.comp;
      return b.fit - a.fit || a.comp - b.comp || b.v.q - a.v.q;
    });

    state.filtered = out;
    renderResults();
    renderActiveFilters();
  }

  /* ---------- 渲染：统计 ---------- */

  function renderSummary() {
    var n = state.results.length, q = 0, fresh = 0, maybe = 0;
    for (var i = 0; i < state.results.length; i++) {
      var r = state.results[i];
      q += r.v.q;
      if (r.hasFresh) fresh++;
      if (r.majorOk === 'maybe') maybe++;
    }
    $('#stPos').textContent = fmt(n);
    $('#stQuota').textContent = fmt(q);
    $('#stFresh').textContent = fmt(fresh);
    $('#stMaybe').textContent = fmt(maybe);
  }

  /* ---------- 渲染：结果 ---------- */

  function renderResults() {
    var el = $('#results');
    var empty = $('#empty');
    var more = $('#loadMoreWrap');
    var meta = $('#resultMeta');
    var list = state.filtered;

    if (!list.length) {
      el.innerHTML = '';
      empty.hidden = false;
      more.hidden = true;
      meta.textContent = '0 个岗位';
      return;
    }
    empty.hidden = true;

    var show = state.page * state.pageSize;
    var slice = list.slice(0, show);
    el.innerHTML = slice.map(function (r, idx) {
      var v = r.v;
      var org = v.o
        .replace('中央国家行政机关省级以下直属机构', '省级以下直属')
        .replace('中央国家行政机关参照公务员法管理事业单位', '参公事业单位')
        .replace('中央国家行政机关（本级）', '中央本级');
      var tags = '<span class="tag blue">' + esc(v.g) + '</span>' +
        '<span class="tag">' + esc(v.w) + '</span>' +
        '<span class="tag">面试 ' + esc(v.r) + '</span>' +
        (r.hasFresh ? '<span class="tag amber">限应届</span>' : '') +
        (r.majorOk === 'maybe' ? '<span class="tag amber">专业待核对</span>' : '') +
        r.hitTags.map(function (t) { return '<span class="interest-tag">' + esc(t) + '</span>'; }).join('');
      return '<article class="card" data-idx="' + idx + '" tabindex="0" role="button">' +
        '<div class="card-main">' +
        '<div class="card-kicker">' + esc(v.d) + ' · ' + esc(v.b) + '</div>' +
        '<div class="card-title">' + esc(v.p) + '<span class="qty">招 ' + v.q + '</span></div>' +
        '<div class="card-tags">' + tags + '</div>' +
        '<div class="card-sub"><span>' + esc(v.code) + '</span><span>' + esc(org) + '</span></div>' +
        '</div>' +
        '<div class="card-side">' +
        '<div class="comp"><span class="comp-num">' + r.comp + '</span><span class="comp-lab">竞争估算</span></div>' +
        '<span class="comp-tier tier-' + tier(r.comp) + '">' + esc(r.compLabel) + '</span>' +
        '</div></article>';
    }).join('');

    more.hidden = list.length <= show;
    meta.innerHTML = '共 <b>' + fmt(list.length) + '</b> 个岗位 · 招录 <b>' + fmt(list.reduce(function (s, r) { return s + r.v.q; }, 0)) +
      '</b> 人 · 显示 1–' + fmt(slice.length);
  }

  function renderActiveFilters() {
    var f = state.filters;
    var box = $('#activeFilters');
    var chips = [];
    if (f.provs.length) {
      var names = f.provs.map(provName).slice(0, 3).join('、');
      chips.push({ k: 'prov', t: '地区：' + names + (f.provs.length > 3 ? ' 等' + f.provs.length + '个' : '') });
    }
    if (f.org) chips.push({ k: 'org', t: '机构：' + f.org });
    if (f.major) chips.push({ k: 'major', t: f.major === 'yes' ? '专业：明确匹配' : '专业：需核对' });
    if (f.comp) chips.push({ k: 'comp', t: '竞争 ≤ ' + f.comp });
    if (f.freshOnly) chips.push({ k: 'fresh', t: '只看限应届' });
    if (f.quota3) chips.push({ k: 'quota', t: '招录 ≥ 3' });
    if (f.q.trim()) chips.push({ k: 'q', t: '搜索：' + f.q.trim() });
    box.innerHTML = chips.map(function (c) {
      return '<span class="af">' + esc(c.t) + '<button type="button" data-k="' + c.k + '" aria-label="移除">×</button></span>';
    }).join('');
  }

  /* ---------- 详情 ---------- */

  function openDrawer(r) {
    state.detail = r;
    renderDrawer(r);
    $('#drawer').hidden = false;
    $('#drawerMask').hidden = false;
    document.body.classList.add('locked');
    $('#drawer').scrollTop = 0;
    pushHistory(r);
  }

  function closeDrawer() {
    state.detail = null;
    $('#drawer').hidden = true;
    $('#drawerMask').hidden = true;
    document.body.classList.remove('locked');
  }

  function renderDrawer(r) {
    var v = r.v;
    $('#dKicker').textContent = v.d + ' · ' + v.b;
    $('#dTitle').textContent = v.p;
    $('#dTags').innerHTML =
      '<span class="tag blue">招 ' + v.q + ' 人</span>' +
      '<span class="tag">' + esc(v.g) + '</span>' +
      '<span class="tag">' + esc(v.w) + '</span>' +
      '<span class="comp-tier tier-' + tier(r.comp) + '">竞争 ' + r.comp + ' · ' + esc(r.compLabel) + '（估算）</span>';

    var lines = [];
    lines.push(['ok', '学历要求：' + v.g + '，你为' + DEGREE_LABEL[state.profile.degreeLevel] + '，符合']);
    lines.push(['ok', '学位要求：' + (v.g2 || '无要求') + '，符合']);
    lines.push([r.majorOk === 'maybe' ? 'warn' : 'ok', '专业要求：' + r.majorWhy]);
    lines.push(['ok', '政治面貌：' + v.pol + '，符合']);
    lines.push(['ok', '基层年限：' + v.gr + '，符合']);
    lines.push(['ok', '服务基层项目：' + v.pr + '，符合']);
    if (r.warns.length) {
      r.warns.forEach(function (w) { lines.push(['warn', w]); });
    }
    $('#dMatch').innerHTML = '<h3>匹配结论</h3>' + lines.map(function (l) {
      return '<div class="match-line"><span class="mk mk-' + l[0] + '">' + (l[0] === 'ok' ? '✓' : '△') +
        '</span><span>' + esc(l[1]) + '</span></div>';
    }).join('');

    var kv = [
      ['招录人数', v.q + ' 人'],
      ['职位代码', v.code],
      ['工作地点', v.w],
      ['机构性质', v.o],
      ['机构层级', v.l],
      ['考试类别', v.e],
      ['职位属性', v.a],
      ['面试比例', v.r],
      ['学历', v.g],
      ['专业', v.m]
    ];
    $('#dKv').innerHTML = kv.map(function (p) {
      return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>';
    }).join('');

    $('#dNoteWrap').hidden = true;
    $('#dIntroWrap').hidden = true;
    $('#dNote').textContent = '';
    $('#dIntro').textContent = '';
    $('#dTrend').innerHTML = '<span class="hint">加载中…</span>';

    var query = v.d + ' ' + v.b + ' ' + v.p + ' 进面分数 报名人数';
    var enc = encodeURIComponent(query);
    $('#dExt').innerHTML = [
      ['百度', 'https://www.baidu.com/s?wd=' + enc],
      ['必应', 'https://www.bing.com/search?q=' + enc],
      ['知乎', 'https://www.zhihu.com/search?type=content&q=' + enc],
      ['小红书', 'https://www.xiaohongshu.com/search_result?keyword=' + enc],
      ['粉笔', 'https://www.fenbi.com/search?q=' + enc]
    ].map(function (x) {
      return '<a href="' + x[1] + '" target="_blank" rel="noopener">' + x[0] + ' ↗</a>';
    }).join('');

    updateFavBtn(r);
    hydrateDetail(r);
    hydrateTrend(r);
  }

  function hydrateDetail(r) {
    var year = state.year;
    var key = year + ':' + r.v.pc;
    var cached = state.detailCache[key];
    var done = function (map) {
      if (state.detail !== r) return;
      var item = map.get(r.ri);
      if (!item) return;
      var note = item[0] || '', intro = item[1] || '';
      if (note) {
        $('#dNoteWrap').hidden = false;
        $('#dNote').textContent = note;
      }
      if (intro) {
        $('#dIntroWrap').hidden = false;
        $('#dIntro').textContent = intro;
      }
    };
    if (cached) { done(cached); return; }
    getJSON('data/detail/' + year + '/' + r.v.pc + '.json').then(function (arr) {
      var map = new Map();
      for (var i = 0; i < arr.length; i++) map.set(arr[i][0], [arr[i][1], arr[i][2]]);
      state.detailCache[key] = map;
      done(map);
    }).catch(function () {
      if (state.detail === r) $('#dNoteWrap').hidden = false, $('#dNote').textContent = '详情加载失败，请刷新重试。';
    });
  }

  function hydrateTrend(r) {
    ensureTrends().then(function () {
      if (state.detail !== r) return;
      var list = trendFor(r.v);
      var box = $('#dTrend');
      if (!list || !list.length) {
        box.innerHTML = '<span class="hint">近五年职位表中没有找到同名岗位记录（岗位名称或司局可能调整过）。</span>';
        return;
      }
      var byYear = {};
      list.forEach(function (x) { byYear[x[0]] = (byYear[x[0]] || 0) + x[1]; });
      var years = Object.keys(byYear).map(Number).sort(function (a, b) { return a - b; });
      var max = Math.max.apply(null, years.map(function (y) { return byYear[y]; }));
      box.innerHTML = years.map(function (y) {
        var h = Math.max(4, Math.round(byYear[y] / max * 64));
        return '<div class="mini-bar"><b>' + byYear[y] + '</b><i style="height:' + h + 'px"></i><span>' + y + '</span></div>';
      }).join('');
    }).catch(function () {
      $('#dTrend').innerHTML = '<span class="hint">趋势数据加载失败。</span>';
    });
  }

  /* ---------- 收藏 ---------- */

  function loadFavs() {
    try { state.favs = JSON.parse(localStorage.getItem(LS_FAV) || '[]'); } catch (e) { state.favs = []; }
    if (!Array.isArray(state.favs)) state.favs = [];
  }

  function saveFavs() {
    localStorage.setItem(LS_FAV, JSON.stringify(state.favs));
    updateFavCount();
  }

  function favKey(f) { return f.year + '|' + f.code + '|' + f.d; }

  function isFav(r) {
    var k = state.year + '|' + r.v.code + '|' + r.v.d;
    return state.favs.some(function (f) { return favKey(f) === k; });
  }

  function toggleFav(r) {
    var k = state.year + '|' + r.v.code + '|' + r.v.d;
    var i = state.favs.findIndex(function (f) { return favKey(f) === k; });
    if (i >= 0) {
      state.favs.splice(i, 1);
      toast('已取消收藏');
    } else {
      state.favs.unshift({
        year: state.year, code: r.v.code, d: r.v.d, b: r.v.b, p: r.v.p, q: r.v.q,
        g: r.v.g, w: r.v.w, pc: r.v.pc, comp: r.comp, note: '', ts: Date.now()
      });
      toast('已收藏，可在「我的收藏」写备注');
    }
    saveFavs();
    updateFavBtn(r);
    renderFavs();
  }

  function updateFavBtn(r) {
    var btn = $('#dFav');
    if (!r) return;
    btn.textContent = isFav(r) ? '★ 已收藏' : '☆ 收藏';
  }

  function updateFavCount() {
    $('#favCount').textContent = state.favs.length ? String(state.favs.length) : '';
  }

  function renderFavs() {
    var box = $('#favList');
    var empty = $('#favEmpty');
    var html = state.favs.map(function (f) {
      return '<div class="fav-item" data-key="' + esc(favKey(f)) + '">' +
        '<div class="fav-top"><div>' +
        '<div class="fav-title" data-open="' + esc(favKey(f)) + '">' + esc(f.p) + '</div>' +
        '<div class="fav-meta">' + f.year + ' 年度 · ' + esc(f.d) + ' · ' + esc(f.b) + ' · 招 ' + f.q + ' 人 · ' + esc(f.w) + '</div>' +
        '</div><button type="button" class="icon-btn" data-del="' + esc(favKey(f)) + '" aria-label="删除">✕</button></div>' +
        '<textarea class="fav-note" data-note="' + esc(favKey(f)) + '" placeholder="写点备注：为什么关注它？分数线、竞争、是否要入党…">' + esc(f.note || '') + '</textarea>' +
        '</div>';
    }).join('');

    if (state.history.length) {
      html += '<div class="section-head" style="margin:22px 0 8px"><h2 style="font-size:17px">最近查看</h2></div>' +
        state.history.map(function (h) {
          return '<div class="fav-item" style="padding:10px 14px"><div class="fav-top"><div>' +
            '<div class="fav-title" data-his="' + esc(h.year + '|' + h.code + '|' + h.d) + '">' + esc(h.p) + '</div>' +
            '<div class="fav-meta">' + h.year + ' 年度 · ' + esc(h.d) + ' · ' + esc(h.b) + '</div>' +
            '</div></div></div>';
        }).join('');
    }

    box.innerHTML = html;
    empty.hidden = !!(state.favs.length || state.history.length);
  }

  function pushHistory(r) {
    var key = state.year + '|' + r.v.code + '|' + r.v.d;
    state.history = state.history.filter(function (h) { return h.year + '|' + h.code + '|' + h.d !== key; });
    state.history.unshift({ year: state.year, code: r.v.code, d: r.v.d, b: r.v.b, p: r.v.p });
    state.history = state.history.slice(0, 10);
    localStorage.setItem(LS_HIS, JSON.stringify(state.history));
  }

  function openFav(f) {
    state.year = f.year;
    $('#yearSel').value = String(f.year);
    ensureYear(f.year).then(function () {
      recompute();
      var found = state.results.find(function (r) { return r.v.code === f.code && r.v.d === f.d; });
      if (found) openDrawer(found);
      else toast('该岗位不在当前条件下，已切换到 ' + f.year + ' 年');
    });
  }

  function exportFavs() {
    if (!state.favs.length) { toast('还没有收藏'); return; }
    var head = ['年份', '部门', '司局', '职位', '职位代码', '招录人数', '学历', '工作地点', '竞争估算', '备注'];
    var lines = [head.join(',')];
    state.favs.forEach(function (f) {
      var row = [f.year, f.d, f.b, f.p, f.code, f.q, f.g, f.w, f.comp, f.note || ''];
      lines.push(row.map(function (x) {
        var s = String(x == null ? '' : x).replace(/"/g, '""');
        return '"' + s + '"';
      }).join(','));
    });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '国考收藏岗位_' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function copyFavs() {
    if (!state.favs.length) { toast('还没有收藏'); return; }
    var text = state.favs.map(function (f) {
      return '【' + f.year + '】' + f.d + '｜' + f.p + '\n招' + f.q + '人 · ' + f.g + ' · ' + f.w + '\n' + (f.note ? '备注：' + f.note : '');
    }).join('\n\n');
    copyText(text);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制'); }, function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('已复制'); } catch (e) { toast('复制失败，请手动选择'); }
    document.body.removeChild(ta);
  }

  /* ---------- 档案 ---------- */

  function loadProfile() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(LS_PROFILE) || 'null'); } catch (e) { raw = null; }
    state.profile = Object.assign({}, DEFAULT_PROFILE, raw || {});
    if (!Array.isArray(state.profile.interests)) state.profile.interests = [];
    if (!Array.isArray(state.profile.provs)) state.profile.provs = [];
  }

  function saveProfile() {
    localStorage.setItem(LS_PROFILE, JSON.stringify(state.profile));
  }

  function updateBanner() {
    var p = state.profile;
    var provs = p.provs.length ? p.provs.map(provName).join('、') : '全国';
    var text = DEGREE_LABEL[p.degreeLevel] + ' · ' + p.major + ' · ' + p.gradYear + ' 届' +
      (p.fresh ? '应届' : '') + ' · ' + p.political + ' · 意向：' + provs;
    $('#bannerText').textContent = text;
    $('#profileChipText').textContent = DEGREE_LABEL[p.degreeLevel] + ' · ' + p.major;

    var gaps = [];
    if (!p.gender) gaps.push('性别');
    if (!p.hukou) gaps.push('户籍');
    var gap = $('#bannerGap');
    gap.hidden = !gaps.length;
    gap.textContent = gaps.length ? '未填' + gaps.join('/') + '，相关限制岗位暂按可报计入' : '';
  }

  function updateGradHint() {
    var y = parseInt($('#fGradYear').value, 10);
    var el = $('#gradHint');
    if (!el) return;
    if (!y) { el.textContent = ''; return; }
    el.textContent = y + ' 年毕业 · 预计 ' + (y - 1) + ' 年 10 月报名、11 月底笔试';
  }

  function fillProfileForm(p) {
    p = p || state.profile;
    $('#fDegree').value = String(p.degreeLevel);
    $('#fDegree2').value = p.degree2 || '';
    $('#fMajor').value = p.major || '';
    $('#fGradYear').value = p.gradYear || '';
    $('#fFresh').checked = !!p.fresh;
    $('#fPolitical').value = p.political;
    $('#fGrass').value = String(p.grassrootsYears || 0);
    $('#fFutureParty').checked = !!p.futureParty;
    $('#fProject').value = p.project || '无';
    $('#fGender').value = p.gender || '';
    $('#fHukou').value = p.hukou || '';
    $('#fSelf').value = p.self || '';
    updateGradHint();

    $$('#fProvs .chip').forEach(function (c) {
      c.classList.toggle('on', p.provs.indexOf(c.dataset.code) >= 0);
    });
    $$('#fInterests .chip').forEach(function (c) {
      c.classList.toggle('on', p.interests.indexOf(c.dataset.tag) >= 0);
    });
    renderSuggestions();
  }

  function readProfileForm() {
    return {
      degreeLevel: parseInt($('#fDegree').value, 10) || 2,
      degree2: $('#fDegree2').value,
      major: $('#fMajor').value.trim() || '不限',
      gradYear: parseInt($('#fGradYear').value, 10) || new Date().getFullYear() + 3,
      fresh: $('#fFresh').checked,
      political: $('#fPolitical').value,
      futureParty: $('#fFutureParty').checked,
      grassrootsYears: parseInt($('#fGrass').value, 10) || 0,
      project: $('#fProject').value,
      gender: $('#fGender').value,
      hukou: $('#fHukou').value,
      provs: $$('#fProvs .chip.on').map(function (c) { return c.dataset.code; }),
      interests: $$('#fInterests .chip.on').map(function (c) { return c.dataset.tag; }),
      self: $('#fSelf').value.trim()
    };
  }

  function openProfile() {
    fillProfileForm();
    $('#profileModal').hidden = false;
    document.body.classList.add('locked');
  }

  function closeProfile() {
    $('#profileModal').hidden = true;
    document.body.classList.remove('locked');
  }

  function commitProfile() {
    state.profile = readProfileForm();
    saveProfile();
    updateBanner();
    state.filters.provs = state.profile.provs.slice();
    state.trendTabLoaded = false;
    closeProfile();
    recompute();
    renderProvBtn();
    toast('已按新条件重新匹配');
  }

  var SUGGEST = [
    [/写|文字|文案|编辑|作文|材料/, '文字'],
    [/电脑|编程|代码|网络|技术|软件|剪辑|视频|设计|修图/, '技术'],
    [/数据|统计|分析|表格|Excel/i, '数据'],
    [/拍照|摄影|新媒体|公众号|宣传|直播|运营/, '宣传'],
    [/沟通|接待|销售|服务|客户|聊天/, '服务'],
    [/管理|组织|活动|协调|带队/, '党建'],
    [/财务|会计|账|钱|预算/, '财务'],
    [/英语|外语|翻译|日语/, '外事'],
    [/执法|警察|安保|法律/, '执法']
  ];

  function renderSuggestions() {
    var text = $('#fSelf').value;
    var line = $('#suggestLine');
    if (!text.trim()) { line.innerHTML = ''; return; }
    var hits = [];
    SUGGEST.forEach(function (s) { if (s[0].test(text) && hits.indexOf(s[1]) < 0) hits.push(s[1]); });
    if (!hits.length) { line.innerHTML = '<span class="hint">没识别出方向，可直接点上面的标签。</span>'; return; }
    line.innerHTML = '识别到：' + hits.map(function (t) {
      return '<button type="button" class="chip" data-suggest="' + t + '">+ ' + t + '</button>';
    }).join(' ');
  }

  /* ---------- 筛选交互 ---------- */

  function renderProvChips(container, selected, multi) {
    var provs = state.index.provinces.filter(function (p) { return p.c !== '99'; });
    container.innerHTML = provs.map(function (p) {
      var on = selected.indexOf(p.c) >= 0;
      return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-code="' + p.c + '">' + esc(p.n) + '</button>';
    }).join('');
  }

  function renderProvBtn() {
    var f = state.filters;
    var btn = $('#provBtn');
    if (!f.provs.length) { btn.textContent = '地区：全部'; btn.classList.remove('on'); return; }
    var names = f.provs.map(provName);
    btn.textContent = '地区：' + (names.length <= 2 ? names.join('、') : names.slice(0, 2).join('、') + ' 等' + names.length + '个');
    btn.classList.add('on');
  }

  function openProvPop() {
    var pop = $('#provPop');
    renderProvChips($('#provChips'), state.filters.provs, true);
    pop.hidden = false;
    var r = $('#provBtn').getBoundingClientRect();
    var w = Math.min(420, window.innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = clamp(r.left, 12, window.innerWidth - w - 12) + 'px';
    pop.style.top = Math.min(r.bottom + 8, window.innerHeight - 360) + 'px';
  }

  /* ---------- 趋势 ---------- */

  function renderBars(items, valFn, maxPx) {
    var max = Math.max.apply(null, items.map(valFn).concat([1]));
    return '<div class="bars">' + items.map(function (it) {
      var v = valFn(it);
      var h = Math.max(4, Math.round(v / max * maxPx));
      return '<div class="bar-col"><span class="bar-val">' + fmt(v) + '</span>' +
        '<div class="bar" style="height:' + h + 'px"></div>' +
        '<span class="bar-lab">' + it.y + '</span></div>';
    }).join('') + '</div>';
  }

  function renderTrendTab() {
    var years = state.index.years.slice().sort(function (a, b) { return a - b; });
    var hint = '按当前档案计算 · ' + DEGREE_LABEL[state.profile.degreeLevel] + ' · ' + state.profile.major;
    $('#trendHint').textContent = hint;
    GK.prepare(state.profile);

    if (state.trendTabLoaded) {
      drawTrends();
      return;
    }
    $('#trendMine').innerHTML = '<p class="hint">正在读取历年职位表并逐条匹配…</p>';
    var rows = [];
    var chain = Promise.resolve();
    years.forEach(function (y) {
      chain = chain.then(function () {
        $('#trendMine').innerHTML = '<p class="hint">正在计算 ' + y + ' 年…</p>';
        return ensureYear(y).then(function (D) {
          var n = 0, q = 0;
          for (var i = 0; i < D.rows.length; i++) {
            var r = GK.evaluate(D.rows[i], D.dict, state.profile);
            if (r) { n++; q += r.v.q; }
          }
          var st = state.index.stats[String(y)] || { positions: D.rows.length, quota: 0 };
          rows.push({ y: y, n: n, q: q, total: st.positions, totalQ: st.quota });
        });
      });
    });
    chain.then(function () {
      state.trendRows = rows;
      state.trendTabLoaded = true;
      drawTrends();
    }).catch(function () {
      $('#trendMine').innerHTML = '<p class="hint">加载失败，请刷新重试。</p>';
    });
  }

  function drawTrends() {
    var rows = state.trendRows || [];
    if (!rows.length) return;
    $('#trendMine').innerHTML = renderBars(rows, function (r) { return r.n; }, 120) +
      '<table class="trend-table"><thead><tr><th>年份</th><th>可报岗位</th><th>招录人数</th><th>占总岗位</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + r.y + '</td><td>' + fmt(r.n) + '</td><td>' + fmt(r.q) + '</td><td>' +
          (r.total ? (r.n / r.total * 100).toFixed(1) : '0') + '%</td></tr>';
      }).join('') + '</tbody></table>';

    $('#trendAll').innerHTML = renderBars(rows, function (r) { return r.totalQ; }, 120) +
      '<table class="trend-table"><thead><tr><th>年份</th><th>总岗位</th><th>总招录</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + r.y + '</td><td>' + fmt(r.total) + '</td><td>' + fmt(r.totalQ) + '</td></tr>';
      }).join('') + '</tbody></table>';

    var byDept = {};
    state.results.forEach(function (r) { byDept[r.v.d] = (byDept[r.v.d] || 0) + 1; });
    var top = Object.keys(byDept).map(function (k) { return { d: k, n: byDept[k] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 10);
    var max = top.length ? top[0].n : 1;
    $('#trendDept').innerHTML = '<div class="dept-bars">' + top.map(function (t) {
      return '<div class="dept-bar"><span>' + esc(t.d) + '</span><span class="track"><span class="fill" style="width:' +
        (t.n / max * 100).toFixed(1) + '%"></span></span><b>' + t.n + '</b></div>';
    }).join('') + '</div><p class="hint" style="margin-top:10px">按 ' + state.year + ' 年统计，当前条件下岗位最多的部门。</p>';
  }

  /* ---------- 工具 ---------- */

  var ENGINES = {
    baidu: ['百度', 'https://www.baidu.com/s?wd='],
    bing: ['必应', 'https://www.bing.com/search?q='],
    google: ['Google', 'https://www.google.com/search?q='],
    zhihu: ['知乎', 'https://www.zhihu.com/search?type=content&q='],
    xhs: ['小红书', 'https://www.xiaohongshu.com/search_result?keyword=']
  };

  function selectedEngines() {
    return $$('#enginePicks input:checked').map(function (i) { return i.value; });
  }

  function buildSearchLinks() {
    var q = $('#toolQ').value.trim();
    if (!q) { toast('先输入要查的内容'); return []; }
    var enc = encodeURIComponent(q);
    return selectedEngines().map(function (k) {
      return { name: ENGINES[k][0], url: ENGINES[k][1] + enc };
    });
  }

  function renderSearchLinks() {
    var links = buildSearchLinks();
    $('#searchLinks').innerHTML = links.map(function (l) {
      var host = l.url.replace(/^https?:\/\//, '').split('/')[0];
      return '<a class="search-link" href="' + l.url + '" target="_blank" rel="noopener">' +
        '<span>' + esc(l.name) + '</span><span>' + esc(host) + ' ↗</span></a>';
    }).join('');
  }

  function openAllEngines() {
    var links = buildSearchLinks();
    if (!links.length) return;
    links.forEach(function (l) { window.open(l.url, '_blank', 'noopener'); });
    toast('已尝试打开 ' + links.length + ' 个引擎');
  }

  /* ---------- 视图切换 ---------- */

  function switchView(view) {
    $$('#tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    ['match', 'trend', 'fav', 'tools'].forEach(function (v) {
      $('#view-' + v).hidden = v !== view;
    });
    if (view === 'trend') renderTrendTab();
    if (view === 'fav') renderFavs();
  }

  /* ---------- 初始化 ---------- */

  function init() {
    loadFavs();
    loadProfile();
    try {
      state.history = JSON.parse(localStorage.getItem(LS_HIS) || '[]');
      if (!Array.isArray(state.history)) state.history = [];
    } catch (e) { state.history = []; }

    bindEvents();

    getJSON('data/index.json').then(function (idx) {
      state.index = idx;
      populate();

      var years = idx.years.slice().sort(function (a, b) { return b - a; });
      state.year = years[0];

      state.filters.provs = state.profile.provs.slice();
      updateBanner();
      renderProvBtn();
      updateFavCount();
      renderFavs();

      var total = 0;
      idx.years.forEach(function (y) { total += idx.stats[String(y)].positions; });
      $('#dataTotal').textContent = fmt(total);

      $('#loading').hidden = false;
      ensureYear(state.year).then(function () {
        $('#loading').hidden = true;
        recompute();
        if (!localStorage.getItem(LS_PROFILE)) openProfile();
      }).catch(function (e) {
        $('#loading').hidden = true;
        $('#results').innerHTML = '<div class="empty"><div class="empty-mark">!</div><p>数据加载失败</p><p class="empty-sub">' + esc(e.message) + '</p></div>';
      });
    }).catch(function (e) {
      $('#results').innerHTML = '<div class="empty"><div class="empty-mark">!</div><p>无法读取数据</p><p class="empty-sub">请通过本地服务器或在线地址打开，不要直接双击 HTML 文件。</p></div>';
    });
  }

  function populate() {
    var idx = state.index;

    var ys = idx.years.slice().sort(function (a, b) { return b - a; });
    $('#yearSel').innerHTML = ys.map(function (y) {
      return '<option value="' + y + '">' + y + ' 年度</option>';
    }).join('');

    var provOpts = idx.provinces.filter(function (p) { return p.c !== '99'; }).map(function (p) {
      return '<option value="' + p.c + '">' + esc(p.n) + '</option>';
    }).join('');
    $('#fHukou').innerHTML = '<option value="">不填</option>' + provOpts;

    $('#fProvs').innerHTML = idx.provinces.filter(function (p) { return p.c !== '99'; }).map(function (p) {
      return '<button type="button" class="chip" data-code="' + p.c + '">' + esc(p.n) + '</button>';
    }).join('');

    $('#fInterests').innerHTML = INTERESTS.map(function (t) {
      return '<button type="button" class="chip" data-tag="' + t + '">' + t + '</button>';
    }).join('');
  }

  function bindEvents() {
    $('#btnProfile').addEventListener('click', openProfile);
    $('#bannerEdit').addEventListener('click', openProfile);
    $('#profileClose').addEventListener('click', closeProfile);
    $('#cancelProfile').addEventListener('click', closeProfile);
    $('#saveProfile').addEventListener('click', commitProfile);
    $('#resetProfile').addEventListener('click', function () {
      fillProfileForm(Object.assign({}, DEFAULT_PROFILE));
      toast('已填入默认值，点「保存并匹配」才生效');
    });

    $('#profileModal').addEventListener('click', function (e) {
      if (e.target === $('#profileModal')) closeProfile();
    });

    $('#fProvs').addEventListener('click', function (e) {
      var c = e.target.closest('.chip');
      if (c) c.classList.toggle('on');
    });
    $('#fInterests').addEventListener('click', function (e) {
      var c = e.target.closest('.chip');
      if (c) c.classList.toggle('on');
    });
    $('#fSelf').addEventListener('input', renderSuggestions);
    $('#fGradYear').addEventListener('input', updateGradHint);
    $('#suggestLine').addEventListener('click', function (e) {
      var b = e.target.closest('[data-suggest]');
      if (!b) return;
      var tag = b.dataset.suggest;
      var chip = $('#fInterests .chip[data-tag="' + tag + '"]');
      if (chip) chip.classList.add('on');
    });
    $$('.quick-majors button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.major === '不限') { $('#fMajor').value = ''; $('#fMajor').focus(); }
        else $('#fMajor').value = b.dataset.major;
      });
    });

    $$('#tabs button').forEach(function (b) {
      b.addEventListener('click', function () { switchView(b.dataset.view); });
    });

    var qTimer = null;
    $('#q').addEventListener('input', function () {
      clearTimeout(qTimer);
      qTimer = setTimeout(function () {
        state.filters.q = $('#q').value;
        state.page = 1;
        applyFilters();
      }, 160);
    });

    $('#yearSel').addEventListener('change', function () {
      var y = parseInt($('#yearSel').value, 10);
      state.year = y;
      state.page = 1;
      $('#loading').hidden = false;
      ensureYear(y).then(function () {
        $('#loading').hidden = true;
        recompute();
        if (state.trendTabLoaded) { state.trendTabLoaded = false; }
      }).catch(function () {
        $('#loading').hidden = true;
        toast('该年份数据加载失败');
      });
    });

    $('#sortSel').addEventListener('change', function () {
      state.filters.sort = $('#sortSel').value;
      applyFilters();
    });

    $('#moreBtn').addEventListener('click', function () {
      var p = $('#morePanel');
      p.hidden = !p.hidden;
      $('#moreBtn').classList.toggle('on', !p.hidden);
    });

    $('#orgSel').addEventListener('change', function () { state.filters.org = $('#orgSel').value; state.page = 1; applyFilters(); });
    $('#majorSel').addEventListener('change', function () { state.filters.major = $('#majorSel').value; state.page = 1; applyFilters(); });
    $('#compSel').addEventListener('change', function () { state.filters.comp = parseInt($('#compSel').value, 10) || 0; state.page = 1; applyFilters(); });
    $('#freshOnly').addEventListener('change', function () { state.filters.freshOnly = $('#freshOnly').checked; state.page = 1; applyFilters(); });
    $('#quota3').addEventListener('change', function () { state.filters.quota3 = $('#quota3').checked; state.page = 1; applyFilters(); });

    $('#resetFilters').addEventListener('click', function () {
      state.filters = { q: '', provs: [], org: '', major: '', comp: 0, freshOnly: false, quota3: false, sort: 'fit' };
      $('#q').value = ''; $('#orgSel').value = ''; $('#majorSel').value = ''; $('#compSel').value = '';
      $('#freshOnly').checked = false; $('#quota3').checked = false; $('#sortSel').value = 'fit';
      state.page = 1;
      renderProvBtn();
      applyFilters();
    });

    $('#activeFilters').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-k]');
      if (!b) return;
      var k = b.dataset.k;
      if (k === 'prov') { state.filters.provs = []; renderProvBtn(); }
      if (k === 'org') { state.filters.org = ''; $('#orgSel').value = ''; }
      if (k === 'major') { state.filters.major = ''; $('#majorSel').value = ''; }
      if (k === 'comp') { state.filters.comp = 0; $('#compSel').value = ''; }
      if (k === 'fresh') { state.filters.freshOnly = false; $('#freshOnly').checked = false; }
      if (k === 'quota') { state.filters.quota3 = false; $('#quota3').checked = false; }
      if (k === 'q') { state.filters.q = ''; $('#q').value = ''; }
      state.page = 1;
      applyFilters();
    });

    $('#results').addEventListener('click', function (e) {
      var card = e.target.closest('.card');
      if (!card) return;
      var r = state.filtered[parseInt(card.dataset.idx, 10)];
      if (r) openDrawer(r);
    });

    $('#results').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var card = e.target.closest('.card');
      if (!card) return;
      e.preventDefault();
      var r = state.filtered[parseInt(card.dataset.idx, 10)];
      if (r) openDrawer(r);
    });

    $('#loadMore').addEventListener('click', function () {
      state.page++;
      renderResults();
    });

    $('#provBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      var pop = $('#provPop');
      if (pop.hidden) openProvPop(); else pop.hidden = true;
    });
    $('#provChips').addEventListener('click', function (e) {
      var c = e.target.closest('.chip');
      if (c) c.classList.toggle('on');
    });
    $('#provAll').addEventListener('click', function () {
      var chips = $$('#provChips .chip');
      var allOn = chips.every(function (c) { return c.classList.contains('on'); });
      chips.forEach(function (c) { c.classList.toggle('on', !allOn); });
    });
    $('#provDone').addEventListener('click', function () {
      state.filters.provs = $$('#provChips .chip.on').map(function (c) { return c.dataset.code; });
      $('#provPop').hidden = true;
      state.page = 1;
      renderProvBtn();
      applyFilters();
    });
    document.addEventListener('click', function (e) {
      if (!$('#provPop').hidden && !e.target.closest('#provPop') && !e.target.closest('#provBtn')) {
        $('#provPop').hidden = true;
      }
    });

    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#drawerMask').addEventListener('click', closeDrawer);
    $('#dFav').addEventListener('click', function () {
      if (state.detail) toggleFav(state.detail);
    });
    $('#dCopy').addEventListener('click', function () {
      if (!state.detail) return;
      var r = state.detail, v = r.v;
      var text = '【' + v.d + '｜' + v.p + '】\n' +
        '职位代码：' + v.code + '\n招录人数：' + v.q + ' 人\n学历：' + v.g + '｜学位：' + v.g2 + '\n' +
        '专业：' + v.m + '\n政治面貌：' + v.pol + '｜基层年限：' + v.gr + '\n' +
        '工作地点：' + v.w + '｜面试比例：' + v.r + '\n' +
        '竞争估算：' + r.comp + '（' + r.compLabel + '，非官方）\n' +
        '备注：' + ($('#dNote').textContent || '（见职位表原文）');
      copyText(text);
    });

    $('#exportFav').addEventListener('click', exportFavs);
    $('#copyFav').addEventListener('click', copyFavs);
    $('#clearFav').addEventListener('click', function () {
      if (!state.favs.length) return;
      if (confirm('确定清空全部收藏？')) {
        state.favs = [];
        saveFavs();
        renderFavs();
      }
    });

    $('#favList').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        var k = del.dataset.del;
        state.favs = state.favs.filter(function (f) { return favKey(f) !== k; });
        saveFavs();
        renderFavs();
        toast('已删除');
        return;
      }
      var open = e.target.closest('[data-open]');
      if (open) {
        var f = state.favs.find(function (x) { return favKey(x) === open.dataset.open; });
        if (f) openFav(f);
        return;
      }
      var his = e.target.closest('[data-his]');
      if (his) {
        var parts = his.dataset.his.split('|');
        var h = { year: parseInt(parts[0], 10), code: parts[1], d: parts[2] };
        openFav(h);
      }
    });

    var noteTimers = {};
    $('#favList').addEventListener('input', function (e) {
      var ta = e.target.closest('[data-note]');
      if (!ta) return;
      var k = ta.dataset.note;
      var f = state.favs.find(function (x) { return favKey(x) === k; });
      if (!f) return;
      f.note = ta.value;
      clearTimeout(noteTimers[k]);
      noteTimers[k] = setTimeout(saveFavs, 300);
    });

    $('#runSearch').addEventListener('click', renderSearchLinks);
    $('#openAll').addEventListener('click', openAllEngines);
    $('#toolQ').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') renderSearchLinks();
    });

    $('#clearLocal').addEventListener('click', function () {
      if (!confirm('清除后档案、收藏、备注都会丢失，确定吗？')) return;
      [LS_PROFILE, LS_FAV, LS_HIS].forEach(function (k) { localStorage.removeItem(k); });
      state.favs = [];
      state.history = [];
      state.profile = Object.assign({}, DEFAULT_PROFILE);
      updateBanner();
      updateFavCount();
      renderFavs();
      state.trendTabLoaded = false;
      recompute();
      toast('已清除本地数据');
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('#profileModal').hidden) closeProfile();
      else if (!$('#drawer').hidden) closeDrawer();
      else if (!$('#provPop').hidden) $('#provPop').hidden = true;
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
