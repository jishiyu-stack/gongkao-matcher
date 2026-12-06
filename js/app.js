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
  var DATA_VER = '20261206-7';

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

  var state = {    index: null,
    exam: 'gk',
    year: 2027,
    profile: null,
    majors: null,
    dataCache: {},
    results: [],
    filtered: [],
    page: 1,
    pageSize: 15,
    detail: null,
    detailCache: {},
    strictYear: false,
    counts: { ok: 0, pending: 0, fail: 0 },
    eligibleQuota: 0,
    failCache: null,
    compare: [],
    trends: {},
    trendMap: {},
    trendTabLoaded: {},
    trendRows: {},
    favs: [],
    history: [],
    filters: {
      q: '', provs: [], city: '', org: '', major: '', comp: 0, freshOnly: false, quota3: false,
      scored: false, scope: 'ok', sort: 'fit'
    }
  };

  /* ---------- 通用 ---------- */

  function getJSON(url) {
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    return fetch(url + sep + 'v=' + DATA_VER).then(function (res) {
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

  function basisLabel(r) {
    if (r.compBasis === 'ratio') return '按真实报录比';
    if (r.compBasis === 'score') return '按进面分';
    return '规则估算·仅供参考';
  }

  var mapReady = false;
  var mapLoading = false;
  var actSeq = 0;
  var trendSeq = 0;

  function examMeta(e) {
    return state.index && state.index.exams ? state.index.exams[e] : null;
  }

  function examName(e) {
    var m = examMeta(e);
    return m ? m.name : e;
  }

  function setExamButtons(exam) {
    $$('#examBar button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.exam === exam);
    });
  }

  function populateYears(exam, selected) {
    var meta = examMeta(exam);
    var ys = meta.years.slice().sort(function (a, b) { return b - a; });
    $('#yearSel').innerHTML = ys.map(function (y) {
      return '<option value="' + y + '">' + y + ' 年度</option>';
    }).join('');
    if (selected) $('#yearSel').value = String(selected);
  }

  function activateExam(exam, year) {
    var meta = examMeta(exam);
    if (!meta) return Promise.reject(new Error('未知考试类型'));
    var seq = ++actSeq;
    state.exam = exam;
    var ys = meta.years.slice().sort(function (a, b) { return b - a; });
    var y = year && ys.indexOf(year) >= 0 ? year : ys[0];
    state.year = y;
    populateYears(exam, y);
    setExamButtons(exam);

    var note = meta.name + ' · ' + ys[ys.length - 1] + '–' + ys[0] + ' 年职位表';
    if (exam === 'sk') {
      note = y === 2026
        ? '省考 · 2026 年 26 省（山西、甘肃、贵州、辽宁、陕西暂缺，可切 2025 年）'
        : '省考 · 2025 年 31 省（全覆盖）';
    } else if (exam === 'xd') {
      var xst = meta.stats[String(y)] || { positions: 0, provinces: [] };
      note = '选调生 · ' + y + ' 年' + xst.provinces.join('、') + '（' + xst.positions + ' 岗，持续补充）';
    } else if (exam === 'sydw') {
      var st = meta.stats[String(y)] || { positions: 0, quota: 0 };
      note = y + ' 年第一批集中招聘 · ' + st.positions + ' 岗 / ' + st.quota + ' 人';
    }
    $('#examNote').textContent = note;

    var canGeo = exam === 'gk' || exam === 'sk' || exam === 'xd';
    var canScore = exam === 'gk' || exam === 'sk';
    var canRatio = exam === 'sk';
    $('.map-card').hidden = !canGeo;
    $('#provBtn').hidden = !canGeo;
    $('#citySel').hidden = !canGeo;
    var scoredLabel = $('#scoredOnly').closest('label');
    if (scoredLabel) scoredLabel.hidden = !canScore;
    var scoreOpt = $('#sortSel').querySelector('option[value="score"]');
    if (scoreOpt) scoreOpt.disabled = !canScore;
    var ratioOpt = $('#sortSel').querySelector('option[value="ratio"]');
    if (ratioOpt) ratioOpt.disabled = !canRatio;
    if ((!canScore && $('#sortSel').value === 'score') || (!canRatio && $('#sortSel').value === 'ratio')) {
      $('#sortSel').value = 'fit';
      state.filters.sort = 'fit';
    }
    if (!canGeo) {
      state.filters.provs = [];
      state.filters.city = '';
    }

    return ensureData(exam, y).then(function () {
      if (seq !== actSeq) return;
      recompute();
    });
  }

  function switchExam(exam) {
    if (exam === state.exam) return;
    state.filters = {
      q: '', provs: [], city: '', org: '', major: '', comp: 0, freshOnly: false,
      quota3: false, scored: false, scope: 'ok', sort: 'fit'
    };
    state.page = 1;
    $('#q').value = '';
    $('#orgSel').value = '';
    $('#majorSel').value = '';
    $('#compSel').value = '';
    $('#freshOnly').checked = false;
    $('#quota3').checked = false;
    $('#scoredOnly').checked = false;
    $('#sortSel').value = 'fit';
    $('#results').innerHTML = '';
    renderProvBtn();
    renderCityOptions();
    $('#loading').hidden = false;
    activateExam(exam).then(function () {
      $('#loading').hidden = true;
      if (!$('#view-trend').hidden) renderTrendTab();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }).catch(function () {
      $('#loading').hidden = true;
      toast('该考试数据加载失败');
    });
  }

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

  function ensureData(exam, y) {
    var k = exam + ':' + y;
    if (state.dataCache[k]) return Promise.resolve(state.dataCache[k]);
    return getJSON('data/' + exam + '/' + y + '.json').then(function (d) {
      state.dataCache[k] = d;
      return d;
    });
  }

  function ensureTrends(exam) {
    exam = exam || state.exam;
    if (state.trendMap[exam]) return Promise.resolve(state.trendMap[exam]);
    if (!state.trends[exam]) {
      state.trends[exam] = getJSON('data/' + exam + '/trends.json').then(function (arr) {
        var map = new Map();
        for (var i = 0; i < arr.length; i++) map.set(arr[i][0], arr[i][1]);
        state.trendMap[exam] = map;
        return map;
      });
    }
    return state.trends[exam];
  }

  function trendFor(v) {
    var m = state.trendMap[state.exam];
    if (!m) return null;
    return m.get(hash53(v.d + '|' + v.b + '|' + v.p)) || null;
  }

  /* ---------- 计算 ---------- */

  function recompute() {
    var D = state.dataCache[state.exam + ':' + state.year];
    if (!D) return;
    GK.prepare(state.profile, state.majors);
    var ctx = { year: state.year, strictYear: state.strictYear };
    var out = [];
    var counts = { ok: 0, pending: 0, fail: 0 };
    var quota = 0, quotaOk = 0, quotaPending = 0;
    var hasScore = false, hasRatio = false;
    for (var i = 0; i < D.rows.length; i++) {
      var r = GK.evaluate(D.rows[i], D.dict, state.profile, state.exam, ctx);
      if (r.status === 'fail') {
        counts.fail++;
        continue;
      }
      r.ri = i;
      counts[r.status]++;
      quota += r.v.q;
      if (r.status === 'ok') quotaOk += r.v.q; else quotaPending += r.v.q;
      if (r.score != null) hasScore = true;
      if (r.ratio != null) hasRatio = true;
      out.push(r);
    }
    state.results = out;
    state.counts = counts;
    state.hasScore = hasScore;
    state.hasRatio = hasRatio;
    state.eligibleQuota = quota;
    state.quotaOk = quotaOk;
    state.quotaPending = quotaPending;
    state.failCache = null;
    state.page = 1;
    syncSortOptions();
    renderCityOptions();
    applyFilters();
    renderSummary();
    updateYearBanner();
  }

  /* 进面分 / 报录比排序：当前年度没有这类数据时禁用，避免静默退回默认顺序 */
  function syncSortOptions() {
    var sel = $('#sortSel');
    if (!sel) return;
    var canScore = (state.exam === 'gk' || state.exam === 'sk') && !!state.hasScore;
    var canRatio = state.exam === 'sk' && !!state.hasRatio;
    var scoreOpt = sel.querySelector('option[value="score"]');
    var ratioOpt = sel.querySelector('option[value="ratio"]');
    if (scoreOpt) {
      scoreOpt.disabled = !canScore;
      scoreOpt.textContent = canScore ? '进面分低→高' : '进面分低→高（本年度暂无数据）';
    }
    if (ratioOpt) {
      ratioOpt.disabled = !canRatio;
      ratioOpt.textContent = canRatio ? '报录比低→高' : '报录比低→高（暂无数据）';
    }
    if ((!canScore && sel.value === 'score') || (!canRatio && sel.value === 'ratio')) {
      sel.value = 'fit';
      state.filters.sort = 'fit';
      toast('本年度暂无该排序所需的数据，已改回按贴合度');
    }
  }

  function applyFilters() {
    var f = state.filters;
    if (!$('#failPanel').hidden) {
      $('#failPanel').hidden = true;
      $('#statFail').classList.remove('on');
    }
    var tokens = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var base = state.results.filter(function (r) {
      var v = r.v;
      if (f.provs.length && f.provs.indexOf(v.pc) < 0) return false;
      if (f.city && (v.pc + '|' + v.city) !== f.city) return false;
      if (f.org && v.o.indexOf(f.org) < 0) return false;
      if (f.major === 'yes' && r.majorOk !== 'yes') return false;
      if (f.major === 'maybe' && r.majorOk !== 'maybe') return false;
      if (f.comp && r.comp > f.comp) return false;
      if (f.freshOnly && !r.hasFresh) return false;
      if (f.quota3 && v.q < 3) return false;
      if (f.scored && r.score == null) return false;
      if (tokens.length) {
        var hay = (v.d + v.b + v.p + v.m + v.w + v.city + v.code).toLowerCase();
        for (var t = 0; t < tokens.length; t++) {
          if (hay.indexOf(tokens[t]) < 0) return false;
        }
      }
      return true;
    });
    var sc = { ok: 0, pending: 0, all: base.length };
    base.forEach(function (r) { if (r.status === 'ok') sc.ok++; else sc.pending++; });
    state.scopeCounts = sc;
    var out = base.filter(function (r) {
      if (f.scope === 'ok') return r.status === 'ok';
      if (f.scope === 'pending') return r.status === 'pending';
      return true;
    });

    var sort = f.sort;
    out.sort(function (a, b) {
      if (sort === 'comp') return a.comp - b.comp || b.v.q - a.v.q;
      if (sort === 'quota') return b.v.q - a.v.q || a.comp - b.comp;
      if (sort === 'interest') return b.interest - a.interest || a.comp - b.comp;
      if (sort === 'score') {
        return (a.score == null ? 999 : a.score) - (b.score == null ? 999 : b.score) || a.comp - b.comp;
      }
      if (sort === 'ratio') {
        return (a.ratio == null ? 1e9 : a.ratio) - (b.ratio == null ? 1e9 : b.ratio) || a.comp - b.comp;
      }
      return b.fit - a.fit || a.comp - b.comp || b.v.q - a.v.q;
    });

    state.filtered = out;
    renderResults();
    renderActiveFilters();
    renderSummary();
    scheduleSave();
    syncMap();
  }

  function renderCityOptions() {
    var sel = $('#citySel');
    if (!sel) return;
    var canGeo = state.exam === 'gk' || state.exam === 'sk' || state.exam === 'xd';
    sel.hidden = !canGeo || (window.innerWidth < 760 && !state.filters.provs.length && !state.filters.city);
    if (!canGeo) {
      sel.innerHTML = '<option value="">城市：全部</option>';
      state.filters.city = '';
      return;
    }
    var seen = {};
    state.results.forEach(function (r) {
      if (!r.v.city) return;
      if (state.filters.provs.length && state.filters.provs.indexOf(r.v.pc) < 0) return;
      seen[r.v.pc + '|' + r.v.city] = r.v.city;
    });
    var keys = Object.keys(seen).sort();
    sel.innerHTML = '<option value="">城市：全部</option>' + keys.map(function (k) {
      return '<option value="' + esc(k) + '">' + esc(seen[k]) + '</option>';
    }).join('');
    if (state.filters.city && !seen[state.filters.city]) state.filters.city = '';
    sel.value = state.filters.city || '';
  }

  function mapCounts() {
    var pc = {}, city = {};
    state.results.forEach(function (r) {
      pc[r.v.pc] = (pc[r.v.pc] || 0) + 1;
      if (r.v.city) city[r.v.pc + '|' + r.v.city] = (city[r.v.pc + '|' + r.v.city] || 0) + 1;
    });
    return { pc: pc, city: city };
  }

  function syncMap() {    if (!mapReady || !window.GKMap) return;
    var c = mapCounts();
    GKMap.updateCounts(c.pc, c.city);
    var pc = state.filters.provs.length === 1 ? state.filters.provs[0] : '';
    var city = '';
    if (state.filters.city) city = state.filters.city.split('|')[1] || '';
    GKMap.setSelection(pc, city);
    renderMapCityChips(pc, city);
    renderMapSpec(pc);
    $('#mapReset').hidden = !pc;
  }

  function renderMapCityChips(pc, city) {
    var box = $('#mapCities');
    if (!box) return;
    if (!pc) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    var counts = {};
    state.results.forEach(function (r) {
      if (r.v.pc === pc && r.v.city) counts[r.v.city] = (counts[r.v.city] || 0) + 1;
    });
    var items = Object.keys(counts).map(function (c) { return { c: c, n: counts[c] }; })
      .sort(function (a, b) { return b.n - a.n; });
    if (!items.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = items.slice(0, 24).map(function (x) {
      return '<button type="button" class="city-chip' + (x.c === city ? ' on' : '') +
        '" data-city="' + esc(x.c) + '">' + esc(x.c) + ' <b>' + x.n + '</b></button>';
    }).join('');
  }

  function renderMapSpec(pc) {
    var box = $('#mapSpec');
    if (!box) return;
    var tags = pc && window.GKMap ? GKMap.specOf(pc) : [];
    if (!tags.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = '<span class="map-spec-name">' + esc(provName(pc)) + ' · 当地特色</span>' +
      tags.map(function (t) { return '<i>' + esc(t) + '</i>'; }).join('');
  }

  function initMap() {
    if (mapReady || mapLoading) return;
    mapLoading = true;
    Promise.all([
      getJSON('data/map/china.json'),
      getJSON('data/map/cities.json'),
      getJSON('data/map/specialties.json').catch(function () { return null; })
    ]).then(function (res) {
      GKMap.init($('#chinaMap'), {
        onProvince: function (pc) {
          state.filters.provs = [pc];
          state.filters.city = '';
          state.page = 1;
          renderProvBtn();
          renderCityOptions();
          applyFilters();
          scrollToResults();
        },
        onCity: function (pc, city) {
          state.filters.provs = [pc];
          state.filters.city = pc + '|' + city;
          state.page = 1;
          renderProvBtn();
          renderCityOptions();
          applyFilters();
          scrollToResults();
        }
      });
      GKMap.setData(res[0], res[1]);
      if (res[2]) GKMap.setSpecialties(res[2]);
      mapReady = true;
      syncMap();
    }).catch(function () {
      mapLoading = false;
      $('#mapHint').textContent = '地图加载失败，可继续用地区筛选';
    });
  }

  /* ---------- 渲染：统计 ---------- */

  function setScope(scope) {
    state.filters.scope = scope;
    state.page = 1;
    applyFilters();
    renderSummary();
  }

  function renderSummary() {
    var c = state.counts || { ok: 0, pending: 0, fail: 0 };
    $('#stOk').textContent = fmt(c.ok);
    $('#stPending').textContent = fmt(c.pending);
    $('#stFail').textContent = fmt(c.fail);
    $('#stQuota').textContent = fmt(state.eligibleQuota || 0);
    $('#stQuotaSub').textContent = '明确 ' + fmt(state.quotaOk || 0) + ' · 待核对 ' + fmt(state.quotaPending || 0);
    var scope = state.filters.scope || 'ok';
    var tc = state.scopeCounts || { ok: c.ok, pending: c.pending, all: c.ok + c.pending };
    $('#tabAll').textContent = fmt(tc.all);
    $('#tabOk').textContent = fmt(tc.ok);
    $('#tabPending').textContent = fmt(tc.pending);
    $$('#listTabs button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.scope === scope);
      b.setAttribute('aria-selected', b.dataset.scope === scope ? 'true' : 'false');
    });
    $('#statOk').classList.toggle('on', scope === 'ok');
    $('#statPending').classList.toggle('on', scope === 'pending');
    $('#statFail').classList.toggle('on', !$('#failPanel').hidden);
  }

  /* ---------- 渲染：结果 ---------- */

  function updateYearBanner() {
    var p = state.profile || {};
    var el = $('#yearBanner');
    if (!el) return;
    if (!p.gradYear || p.gradYear === state.year) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    $('#ybTitle').textContent = '你是 ' + p.gradYear + ' 届，当前查看 ' + state.year + ' 年职位';
    $('#ybText').textContent = state.strictYear
      ? '严格校验：' + state.year + ' 年度考试时你尚未毕业（' + p.gradYear + ' 年毕业），这些岗位不计入可报，只能查看不符合原因。'
      : '模拟报考：按你毕业当年的资格计算，仅用于了解岗位方向，不代表你能在 ' + state.year + ' 年度实际报考。';
    $$('#yearBanner .yb-modes button').forEach(function (b) {
      b.classList.toggle('on', (b.dataset.mode === 'strict') === state.strictYear);
    });
  }

  function setMapOpen(open) {
    var card = $('#mapCard');
    if (!card) return;
    card.classList.toggle('collapsed', !open);
    $('#mapToggle').textContent = open ? '收起地图' : '展开地图';
    try { localStorage.setItem('gk_map_open', open ? '1' : '0'); } catch (e) {}
  }

  function toggleFailPanel() {
    var panel = $('#failPanel');
    if (!panel.hidden) {
      panel.hidden = true;
      $('#statFail').classList.remove('on');
      return;
    }
    buildFailList();
    panel.hidden = false;
    $('#statFail').classList.add('on');
  }

  function buildFailList() {
    var D = state.dataCache[state.exam + ':' + state.year];
    if (!D) return;
    var f = state.filters;
    var tokens = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var ctx = { year: state.year, strictYear: state.strictYear };
    var list = [];
    var count = 0;
    for (var i = 0; i < D.rows.length; i++) {
      var r = GK.evaluate(D.rows[i], D.dict, state.profile, state.exam, ctx);
      if (r.status !== 'fail') continue;
      var v = r.v;
      if (f.provs.length && f.provs.indexOf(v.pc) < 0) continue;
      if (f.city && (v.pc + '|' + v.city) !== f.city) continue;
      if (f.org && v.o.indexOf(f.org) < 0) continue;
      if (tokens.length) {
        var hay = (v.d + v.b + v.p + v.m + v.w + v.city + v.code).toLowerCase();
        var miss = false;
        for (var t = 0; t < tokens.length; t++) {
          if (hay.indexOf(tokens[t]) < 0) { miss = true; break; }
        }
        if (miss) continue;
      }
      count++;
      if (list.length < 100) list.push(r);
    }
    $('#failSummary').textContent = '按当前筛选共 ' + fmt(count) + ' 个' + (count > list.length ? '，显示前 ' + list.length + ' 个' : '');
    $('#failList').innerHTML = list.map(function (r) {
      var v = r.v;
      return '<div class="fail-card">' +
        '<div class="fail-title">' + esc(v.p) + '</div>' +
        '<div class="fail-meta">' + esc(v.d) + ' · ' + esc(v.w) + ' · 招 ' + v.q + ' 人</div>' +
        '<div class="fail-reason">' + r.fails.map(esc).join('；') + '</div>' +
        '</div>';
    }).join('');
  }

  function renderResults() {
    var el = $('#results');
    var empty = $('#empty');
    var meta = $('#resultMeta');
    var list = state.filtered;

    if (!list.length) {
      el.innerHTML = '';
      empty.hidden = false;
      var ep = empty.querySelector('p');
      var es = empty.querySelector('.empty-sub');
      var clearBtn = $('#emptyClear');
      var f = state.filters;
      var query = f.q.trim();
      var sc = state.scopeCounts || { ok: 0, pending: 0, all: 0 };
      if (clearBtn) clearBtn.hidden = !query;
      if (query) {
        if (ep) ep.textContent = '没有匹配「' + query + '」的岗位';
        if (es) es.textContent = '换个关键词，或清除搜索词看当前条件下的全部岗位';
      } else if (state.strictYear) {
        if (ep) ep.textContent = '严格校验下没有可报岗位';
        if (es) es.textContent = '你是 ' + state.profile.gradYear + ' 届，' + state.year +
          ' 年度考试时尚未毕业；可点上方「暂不符合」看原因，或切回「模拟报考」了解岗位方向';
      } else if (f.scope === 'ok' && sc.pending > 0) {
        if (ep) ep.textContent = '暂无明确可报岗位';
        if (es) es.textContent = '切到「待核对」查看 ' + fmt(sc.pending) + ' 个有条件的岗位';
      } else if (f.scope === 'pending') {
        if (ep) ep.textContent = '暂无待核对岗位';
        if (es) es.textContent = '切到「全部」或「明确可报」看看';
      } else {
        if (ep) ep.textContent = '没有符合条件的岗位';
        if (es) es.textContent = '试试放宽地区、专业或竞争筛选';
      }
      meta.textContent = '0 个岗位';
      $('#pager').innerHTML = '';
      $('#pager').hidden = true;
      return;
    }
    empty.hidden = true;

    var total = list.length;
    var totalPages = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;
    var start = (state.page - 1) * state.pageSize;
    var slice = list.slice(start, start + state.pageSize);

    el.innerHTML = slice.map(function (r, idx) {
      var v = r.v;
      var org = v.o;
      if (state.exam === 'gk') {
        org = org
          .replace('中央国家行政机关省级以下直属机构', '省级以下直属')
          .replace('中央国家行政机关参照公务员法管理事业单位', '参公事业单位')
          .replace('中央国家行政机关（本级）', '中央本级');
      }
      var tags = '<span class="tag blue">' + esc(v.g) + '</span>' +
        (state.exam === 'gk' ? '<span class="tag">' + esc(v.w) + '</span>' : '') +
        ((state.exam === 'sk' || state.exam === 'xd') && v.city ? '<span class="tag">' + esc(v.city) + '</span>' : '') +
        (v.r ? '<span class="tag">' + (state.exam === 'gk' ? '面试 ' : '比例 ') + esc(v.r) + '</span>' : '') +
        (r.score != null ? '<span class="tag score">进面 ' + r.score + '</span>' : '') +
        (r.ratio ? '<span class="tag ratio">报录 ' + (r.ratio >= 10 ? Math.round(r.ratio) : r.ratio.toFixed(1)) + ':1</span>' : '') +
        (r.hasFresh ? '<span class="tag amber">限应届</span>' : '') +
        (r.status === 'pending' ? '<span class="tag amber">' + r.warns.length + ' 项待核对</span>' : '') +
        (r.notices.length ? '<span class="tag notice">' + r.notices.length + ' 条提醒</span>' : '') +
        (r.majorOk === 'maybe' ? '<span class="tag amber">专业待核对</span>' : '') +
        r.hitTags.map(function (t) { return '<span class="interest-tag">' + esc(t) + '</span>'; }).join('');
      return '<article class="card" data-idx="' + (start + idx) + '" tabindex="0" role="button">' +
        '<div class="card-main">' +
        '<div class="card-kicker">' + esc(v.d) + (v.b ? ' · ' + esc(v.b) : '') + '</div>' +
        '<div class="card-title">' + esc(v.p) + '<span class="qty">招 ' + v.q + '</span></div>' +
        '<div class="card-tags">' + tags + '</div>' +
        '<div class="card-sub"><span>' + esc(v.code) + '</span><span>' + esc(org) + '</span></div>' +
        '</div>' +
        '<div class="card-side">' +
        '<div class="comp"><div class="comp-row">' +
        '<button type="button" class="card-fav' + (isFav(r) ? ' on' : '') + '" data-idx="' + (start + idx) +
        '" aria-label="收藏" title="收藏">' + (isFav(r) ? '★' : '☆') + '</button>' +
        '<span class="comp-num">' + r.comp + '</span></div><span class="comp-lab">竞争参考/100</span></div>' +
        '<span class="comp-basis">' + basisLabel(r) + '</span>' +
        '<button type="button" class="card-compare' + (isCompared(r) ? ' on' : '') + '" data-idx="' + (start + idx) + '">' +
        (isCompared(r) ? '已选' : '对比') + '</button>' +
        '</div></article>';
    }).join('');

    var quota = list.reduce(function (s, r) { return s + r.v.q; }, 0);
    var c = state.counts || { ok: 0, pending: 0 };
    var scope = state.filters.scope || 'ok';
    var scopeLabel = scope === 'ok' ? '明确可报' : (scope === 'pending' ? '待核对' : '全部');
    meta.innerHTML = '【' + scopeLabel + '】当前筛选 <b>' + fmt(total) + '</b> 个 · 初步匹配 <b>' + fmt(state.results.length) +
      '</b> 个（明确 ' + fmt(c.ok) + ' / 待核对 ' + fmt(c.pending) + '）· 招录 <b>' + fmt(quota) +
      '</b> 人 · 第 <b>' + state.page + '</b> / ' + totalPages + ' 页 · 本页 ' + fmt(start + 1) + '–' + fmt(start + slice.length);

    renderPager(totalPages);
  }

  function pageWindow(total, cur) {
    if (total <= 7) {
      var all = [];
      for (var i = 1; i <= total; i++) all.push(i);
      return all;
    }
    var arr = [1];
    var start = Math.max(2, cur - 2);
    var end = Math.min(total - 1, cur + 2);
    if (start > 2) arr.push('...');
    for (var p = start; p <= end; p++) arr.push(p);
    if (end < total - 1) arr.push('...');
    arr.push(total);
    return arr;
  }

  function renderPager(totalPages) {
    var box = $('#pager');
    if (!box) return;
    if (totalPages <= 1) {
      box.innerHTML = '';
      box.hidden = true;
      return;
    }
    box.hidden = false;
    var cur = state.page;
    var html = '<button type="button" data-page="' + (cur - 1) + '"' + (cur === 1 ? ' disabled' : '') + '>上一页</button>';
    pageWindow(totalPages, cur).forEach(function (p) {
      if (p === '...') {
        html += '<span class="dots">…</span>';
      } else {
        html += '<button type="button" data-page="' + p + '"' + (p === cur ? ' class="on"' : '') + '>' + p + '</button>';
      }
    });
    html += '<button type="button" data-page="' + (cur + 1) + '"' + (cur === totalPages ? ' disabled' : '') + '>下一页</button>';
    html += '<span class="pager-jump">跳至 <input id="pageInput" type="number" min="1" max="' + totalPages +
      '" value="' + cur + '" aria-label="页码"> 页 <button type="button" id="pageGo">跳转</button></span>';
    box.innerHTML = html;
  }

  function scrollToResults() {
    setTimeout(function () {
      var m = $('#resultMeta');
      if (!m) return;
      var y = m.getBoundingClientRect().top + window.pageYOffset - 76;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }, 150);
  }

  function goPage(p) {    var totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
    var target = clamp(p, 1, totalPages);
    if (target === state.page) return;
    state.page = target;
    renderResults();
    var meta = $('#resultMeta');
    if (meta) {
      var y = meta.getBoundingClientRect().top + window.pageYOffset - 76;
      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }
  }

  function renderActiveFilters() {
    var f = state.filters;
    var box = $('#activeFilters');
    var chips = [];
    if (f.provs.length) {
      var names = f.provs.map(provName).slice(0, 3).join('、');
      chips.push({ k: 'prov', t: '地区：' + names + (f.provs.length > 3 ? ' 等' + f.provs.length + '个' : '') });
    }
    if (f.city) chips.push({ k: 'city', t: '城市：' + (f.city.split('|')[1] || '') });
    if (f.org) chips.push({ k: 'org', t: '机构：' + f.org });
    if (f.major) chips.push({ k: 'major', t: f.major === 'yes' ? '专业：明确匹配' : '专业：需核对' });
    if (f.comp) chips.push({ k: 'comp', t: '竞争 ≤ ' + f.comp });
    if (f.freshOnly) chips.push({ k: 'fresh', t: '只看限应届' });
    if (f.quota3) chips.push({ k: 'quota', t: '招录 ≥ 3' });
    if (f.scored) chips.push({ k: 'scored', t: '只看有进面分' });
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

  function sourceInfoHTML(r) {
    var year = state.year;
    var tail = ' · 数据更新：2026-12-06';
    if (r && r.v && r.v.code) tail += ' · 职位代码 ' + r.v.code + '（可在官方职位表中按代码检索）';
    if (state.exam === 'gk') {
      return '国家公务员局 · ' + year + ' 年度考试录用公务员专题：<a href="http://bm.scs.gov.cn/kl' + year +
        '" target="_blank" rel="noopener">官方职位表入口</a>' + tail;
    }
    if (state.exam === 'tj') {
      return '天津市公务员考试录用服务平台：<a href="https://gklx.hrss.tj.gov.cn" target="_blank" rel="noopener">官方入口</a>' + tail;
    }
    if (state.exam === 'sydw') {
      return '天津市人力资源和社会保障局 · 事业单位公开招聘：<a href="https://hrss.tj.gov.cn" target="_blank" rel="noopener">官方入口</a>' + tail;
    }
    if (state.exam === 'sk') {
      return '各省官方职位表，经 <a href="https://github.com/HA7CH/kaogong-pro" target="_blank" rel="noopener">@ha7ch/kaogong-pro</a>（MIT）整理；来源与核验见 <a href="https://github.com/jishiyu-stack/gongkao-matcher#数据与核验" target="_blank" rel="noopener">项目说明</a>' + tail;
    }
    return '广东、安徽官方选调职位表，云南省考中的普通选调岗位；来源见 <a href="https://github.com/jishiyu-stack/gongkao-matcher#数据与核验" target="_blank" rel="noopener">项目说明</a>' + tail;
  }

  function renderDrawer(r) {
    var v = r.v;
    $('#dKicker').textContent = v.d + (v.b ? ' · ' + v.b : '');
    $('#dTitle').textContent = v.p;
    $('#dTags').innerHTML =
      '<span class="tag blue">招 ' + v.q + ' 人</span>' +
      '<span class="tag">' + esc(v.g) + '</span>' +
      (state.exam === 'gk' ? '<span class="tag">' + esc(v.w) + '</span>' : '') +
      (state.exam === 'sk' && v.city ? '<span class="tag">' + esc(v.city) + '</span>' : '') +
      (r.score != null ? '<span class="tag score">进面 ' + r.score + ' 分</span>' : '') +
      (r.ratio ? '<span class="tag ratio">报录 ' + (r.ratio >= 10 ? Math.round(r.ratio) : r.ratio.toFixed(1)) + ':1</span>' : '') +
      '<span class="tag">竞争参考 ' + r.comp + '/100 · ' + basisLabel(r) + '</span>';

    var lines = [];
    lines.push(['ok', '学历要求：' + v.g + '，你为' + DEGREE_LABEL[state.profile.degreeLevel] + '，符合']);
    lines.push(['ok', '学位要求：' + (v.g2 || '无要求') + '，符合']);
    lines.push([r.majorOk === 'maybe' ? 'warn' : 'ok', '专业要求：' + r.majorWhy]);
    lines.push(['ok', '政治面貌：' + v.pol + '，符合']);
    lines.push(['ok', '基层年限：' + v.gr + '，符合']);
    lines.push(['ok', '服务基层项目：' + v.pr + '，符合']);
    lines.push(['ok', '竞争参考：' + r.comp + '/100（' + basisLabel(r) + '）']);
    var hardCount = 0;
    if (!/不限/.test(v.m)) hardCount++;
    if (v.pol !== '不限') hardCount++;
    if (v.gr !== '无限制') hardCount++;
    if (v.pr !== '无限制') hardCount++;
    if (r.hasFresh) hardCount++;
    if (v.city) hardCount++;
    var factors = '招录 ' + v.q + ' 人；限制条件约 ' + hardCount + ' 项' +
      (v.r ? '；面试比例 ' + v.r : '') +
      (r.ratio ? '；报录比 ' + (r.ratio >= 10 ? Math.round(r.ratio) : r.ratio.toFixed(1)) + ':1' : '') +
      (r.score != null ? '；进面分 ' + r.score : '');
    lines.push(['ok', '主要因素：' + factors]);
    if (r.score != null) {
      lines.push(['ok', '进面分数线：' + r.score + ' 分（该岗位首批面试人员最低分）']);
    } else if (state.exam === 'gk') {
      lines.push(['notice', state.year === 2027 ? '2027 年度进面分数线尚未公布' : '该岗位未公布进面分（可能无人进面或职位取消）']);
    } else if (state.exam === 'sk') {
      lines.push(['notice', '该省未公布逐岗位进面分，可参考同类岗位或省级合格线']);
    } else {
      lines.push(['notice', '该考试未公布逐岗位进面分，可参考同区/同类岗位']);
    }
    if (r.notices.length) {
      r.notices.forEach(function (w) { lines.push(['notice', w]); });
    }
    if (r.warns.length) {
      r.warns.forEach(function (w) { lines.push(['warn', w]); });
    }
    if (state.exam === 'xd') {
      lines.push(['warn', '选调生限指定高校范围，请核对毕业院校是否符合公告名单']);
    }
    $('#dMatch').innerHTML = '<h3>匹配结论</h3>' + lines.map(function (l) {
      var sym = l[0] === 'ok' ? '✓' : (l[0] === 'notice' ? 'ⓘ' : '△');
      return '<div class="match-line"><span class="mk mk-' + l[0] + '">' + sym +
        '</span><span>' + esc(l[1]) + '</span></div>';
    }).join('');

    var kv = [
      ['招录人数', v.q + ' 人'],
      ['职位代码', v.code],
      ['工作地点', v.w],
      ['地市', v.city],
      ['性质 / 类别', v.o],
      ['层级 / 等级', v.l],
      ['考试 / 笔试科目', v.e],
      ['职位类别', v.a],
      [state.exam === 'gk' ? '面试比例' : '比例', v.r],
      ['报录比', r.ratio ? (r.ratio >= 10 ? Math.round(r.ratio) : r.ratio.toFixed(1)) + ':1' : ''],
      ['学历', v.g],
      ['专业', v.m]
    ].filter(function (p) { return p[1] != null && String(p[1]).trim() !== ''; });
    $('#dKv').innerHTML = kv.map(function (p) {
      return '<dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd>';
    }).join('');

    $('#dNoteWrap').hidden = true;
    $('#dIntroWrap').hidden = true;
    $('#dNote').textContent = '';
    $('#dIntro').textContent = '';
    $('#dSource').innerHTML = sourceInfoHTML(r);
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
    var exam = state.exam;
    var year = state.year;
    var key = exam + ':' + year + ':' + r.v.pc;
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
    getJSON('data/' + exam + '/detail/' + year + '/' + r.v.pc + '.json').then(function (arr) {
      var map = new Map();
      for (var i = 0; i < arr.length; i++) map.set(arr[i][0], [arr[i][1], arr[i][2]]);
      state.detailCache[key] = map;
      done(map);
    }).catch(function () {
      if (state.detail === r) $('#dNoteWrap').hidden = false, $('#dNote').textContent = '详情加载失败，请刷新重试。';
    });
  }

  function hydrateTrend(r) {
    ensureTrends(state.exam).then(function () {
      if (state.detail !== r) return;
      var list = trendFor(r.v);
      var box = $('#dTrend');
      if (!list || !list.length) {
        box.innerHTML = '<span class="hint">历年职位表中没有找到同名岗位记录（岗位名称或部门可能调整过）。</span>';
        return;
      }
      var byYear = {};
      list.forEach(function (x) {
        var y = x[0];
        var it = byYear[y] || (byYear[y] = { q: 0, min: null, max: null });
        it.q += x[1];
        if (x[2] != null) it.min = it.min == null ? x[2] : Math.min(it.min, x[2]);
        if (x[3] != null) it.max = it.max == null ? x[3] : Math.max(it.max, x[3]);
      });
      var years = Object.keys(byYear).map(Number).sort(function (a, b) { return a - b; });
      var max = Math.max.apply(null, years.map(function (y) { return byYear[y].q; }));
      box.innerHTML = years.map(function (y) {
        var item = byYear[y];
        var h = Math.max(4, Math.round(item.q / max * 64));
        var score = '';
        if (item.min != null) {
          score = item.min === item.max ? item.min + '分' : item.min + '-' + item.max + '分';
        }
        return '<div class="mini-bar"><b>' + item.q + '</b><i style="height:' + h + 'px"></i>' +
          '<span>' + y + '</span>' + (score ? '<em>' + score + '</em>' : '') + '</div>';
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

  function favKey(f) { return (f.exam || 'gk') + '|' + f.year + '|' + f.code + '|' + f.d; }

  function isFav(r) {
    var k = state.exam + '|' + state.year + '|' + r.v.code + '|' + r.v.d;
    return state.favs.some(function (f) { return favKey(f) === k; });
  }

  function toggleFav(r) {
    var k = state.exam + '|' + state.year + '|' + r.v.code + '|' + r.v.d;
    var i = state.favs.findIndex(function (f) { return favKey(f) === k; });
    if (i >= 0) {
      state.favs.splice(i, 1);
      toast('已取消收藏');
    } else {
      state.favs.unshift({
        exam: state.exam, year: state.year, code: r.v.code, d: r.v.d, b: r.v.b, p: r.v.p, q: r.v.q,
        g: r.v.g, w: r.v.w, pc: r.v.pc, comp: r.comp, score: r.score, note: '', ts: Date.now()
      });
      toast('已收藏，可在「我的收藏」写备注');
    }
    saveFavs();
    updateFavBtn(r);
    renderFavs();
  }

  function compareKey(r) {
    return state.exam + '|' + state.year + '|' + r.v.code + '|' + r.v.d;
  }

  function isCompared(r) {
    var k = compareKey(r);
    return state.compare.some(function (x) { return x.key === k; });
  }

  function toggleCompare(r) {
    var k = compareKey(r);
    var i = state.compare.findIndex(function (x) { return x.key === k; });
    if (i >= 0) {
      state.compare.splice(i, 1);
    } else {
      if (state.compare.length >= 4) {
        toast('最多同时对比 4 个岗位');
        return;
      }
      state.compare.push({
        key: k, exam: state.exam, year: state.year, code: r.v.code,
        d: r.v.d, b: r.v.b, p: r.v.p, q: r.v.q, g: r.v.g, g2: r.v.g2,
        m: r.v.m, city: r.v.city, w: r.v.w, score: r.score, ratio: r.ratio,
        comp: r.comp, compBasis: r.compBasis, status: r.status, warns: r.warns.slice()
      });
    }
    renderCompareBar();
    syncCompareButtons();
  }

  function syncCompareButtons() {
    $$('.card-compare').forEach(function (b) {
      var r = state.filtered[parseInt(b.dataset.idx, 10)];
      if (!r) return;
      var on = isCompared(r);
      b.classList.toggle('on', on);
      b.textContent = on ? '已选' : '对比';
    });
  }

  function renderCompareBar() {
    var bar = $('#compareBar');
    if (!bar) return;
    bar.hidden = !state.compare.length;
    $('#compareCount').textContent = '已选 ' + state.compare.length + ' 个 / 4';
  }

  function closeCompare() {
    $('#compareModal').hidden = true;
    document.body.classList.remove('locked');
  }

  function renderCompareModal() {
    var body = $('#compareBody');
    if (!body) return;
    var cols = state.compare;
    if (!cols.length) {
      body.innerHTML = '<p class="hint">还没有选择岗位，回到列表点卡片上的「对比」。</p>';
      return;
    }
    var rows = [
      ['考试 / 年度', function (x) { return examName(x.exam) + ' ' + x.year; }],
      ['单位 / 部门', function (x) { return x.d + (x.b ? ' · ' + x.b : ''); }],
      ['职位', function (x) { return x.p; }],
      ['招录人数', function (x) { return x.q + ' 人'; }],
      ['学历 / 学位', function (x) { return x.g + ' / ' + (x.g2 || '无要求'); }],
      ['专业', function (x) { return x.m.length > 80 ? x.m.slice(0, 80) + '…' : x.m; }],
      ['城市', function (x) { return x.city || x.w; }],
      ['进面分', function (x) { return x.score != null ? x.score + ' 分' : '—'; }],
      ['报录比', function (x) { return x.ratio ? (x.ratio >= 10 ? Math.round(x.ratio) : x.ratio.toFixed(1)) + ':1' : '—'; }],
      ['竞争参考', function (x) { return x.comp + '/100'; }],
      ['匹配状态', function (x) {
        return x.status === 'ok' ? '明确可报' : ('待核对 ' + x.warns.length + ' 项');
      }],
      ['待核对项', function (x) { return x.warns.length ? x.warns.join('；') : '无'; }]
    ];
    body.innerHTML = '<table class="compare-table"><thead><tr><th>项目</th>' + cols.map(function (x) {
      return '<th><div class="compare-head-title">' + esc(x.p) + '</div><div class="hint">' +
        esc(examName(x.exam)) + ' ' + x.year + '</div></th>';
    }).join('') + '</tr></thead><tbody>' + rows.map(function (row) {
      return '<tr><td>' + row[0] + '</td>' + cols.map(function (x) {
        return '<td>' + esc(row[1](x)) + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table>';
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
        '<div class="fav-meta">' + esc(examName(f.exam || 'gk')) + ' · ' + f.year + ' 年度 · ' + esc(f.d) + ' · ' + esc(f.b) +
        ' · 招 ' + f.q + ' 人' + (f.score != null ? ' · 进面 ' + f.score + ' 分' : '') + '</div>' +
        '</div><button type="button" class="icon-btn" data-del="' + esc(favKey(f)) + '" aria-label="删除">✕</button></div>' +
        '<textarea class="fav-note" data-note="' + esc(favKey(f)) + '" placeholder="写点备注：为什么关注它？分数线、竞争、是否要入党…">' + esc(f.note || '') + '</textarea>' +
        '</div>';
    }).join('');

    if (state.history.length) {
      html += '<div class="section-head" style="margin:22px 0 8px"><h2 style="font-size:17px">最近查看</h2></div>' +
        state.history.map(function (h) {
          var key = (h.exam || 'gk') + '|' + h.year + '|' + h.code + '|' + h.d;
          return '<div class="fav-item" style="padding:10px 14px"><div class="fav-top"><div>' +
            '<div class="fav-title" data-his="' + esc(key) + '">' + esc(h.p) + '</div>' +
            '<div class="fav-meta">' + esc(examName(h.exam || 'gk')) + ' · ' + h.year + ' 年度 · ' + esc(h.d) + ' · ' + esc(h.b) + '</div>' +
            '</div></div></div>';
        }).join('');
    }

    box.innerHTML = html;
    empty.hidden = !!(state.favs.length || state.history.length);
  }

  function pushHistory(r) {
    var key = state.exam + '|' + state.year + '|' + r.v.code + '|' + r.v.d;
    state.history = state.history.filter(function (h) {
      return (h.exam || 'gk') + '|' + h.year + '|' + h.code + '|' + h.d !== key;
    });
    state.history.unshift({ exam: state.exam, year: state.year, code: r.v.code, d: r.v.d, b: r.v.b, p: r.v.p });
    state.history = state.history.slice(0, 10);
    localStorage.setItem(LS_HIS, JSON.stringify(state.history));
  }

  function openFav(f) {
    var ex = f.exam || 'gk';
    activateExam(ex, f.year).then(function () {
      var found = state.results.find(function (r) { return r.v.code === f.code && r.v.d === f.d; });
      if (found) openDrawer(found);
      else toast('该岗位不在当前条件下（可能专业/身份不符），已切换到 ' + f.year + ' 年');
    });
  }

  function exportFavs() {
    if (!state.favs.length) { toast('还没有收藏'); return; }
    var head = ['考试', '年份', '部门', '司局', '职位', '职位代码', '招录人数', '学历', '工作地点', '进面分', '竞争估算', '备注'];
    var lines = [head.join(',')];
    state.favs.forEach(function (f) {
      var row = [examName(f.exam || 'gk'), f.year, f.d, f.b, f.p, f.code, f.q, f.g, f.w,
        f.score == null ? '' : f.score, f.comp, f.note || ''];
      lines.push(row.map(function (x) {
        var s = String(x == null ? '' : x).replace(/"/g, '""');
        return '"' + s + '"';
      }).join(','));
    });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '公考收藏岗位_' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function copyFavs() {
    if (!state.favs.length) { toast('还没有收藏'); return; }
    var text = state.favs.map(function (f) {
      return '【' + examName(f.exam || 'gk') + ' ' + f.year + '】' + f.d + '｜' + f.p +
        '\n招' + f.q + '人 · ' + f.g + (f.score != null ? ' · 进面 ' + f.score + ' 分' : '') +
        '\n' + (f.note ? '备注：' + f.note : '');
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

  function hasSavedProfile() {
    try { return !!localStorage.getItem(LS_PROFILE); } catch (e) { return false; }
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
    gap.textContent = gaps.length ? '未填' + gaps.join('/') + '，相关限制岗位暂按待核对计入' : '';
    var demo = $('#bannerDemo');
    if (demo) demo.hidden = hasSavedProfile();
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
    updateMajorInfo();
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
    state.trendTabLoaded = {};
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

  function renderBars(items, valFn, maxPx, subFn) {
    var max = Math.max.apply(null, items.map(valFn).concat([1]));
    return '<div class="bars">' + items.map(function (it) {
      var v = valFn(it);
      var h = Math.max(4, Math.round(v / max * maxPx));
      return '<div class="bar-col"><span class="bar-val">' + fmt(v) + '</span>' +
        '<div class="bar" style="height:' + h + 'px"></div>' +
        '<span class="bar-lab">' + it.y + '</span>' +
        (subFn ? '<span class="bar-sub">' + subFn(it) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
  }

  function renderTrendTab() {
    var exam = state.exam;
    var meta = state.index.exams[exam];
    var years = meta.years.slice().sort(function (a, b) { return a - b; });
    var hint = '按当前档案计算 · ' + DEGREE_LABEL[state.profile.degreeLevel] + ' · ' + state.profile.major +
      (state.strictYear ? ' · 严格校验' : ' · 模拟报考');
    $('#trendHint').textContent = hint;
    GK.prepare(state.profile, state.majors);

    if (state.trendTabLoaded[exam]) {
      drawTrends();
      return;
    }
    $('#trendMine').innerHTML = '<p class="hint">正在读取历年职位表并逐条匹配…</p>';
    var rows = [];
    var seq = ++trendSeq;
    var chain = Promise.resolve();
    years.forEach(function (y) {
      chain = chain.then(function () {
        if (seq !== trendSeq) return null;
        $('#trendMine').innerHTML = '<p class="hint">正在计算 ' + y + ' 年…</p>';
        return ensureData(exam, y).then(function (D) {
          if (seq !== trendSeq) return;
          var ctx = { year: y, strictYear: state.strictYear };
          var ok = 0, pending = 0, q = 0, sSum = 0, sN = 0;
          for (var i = 0; i < D.rows.length; i++) {
            var r = GK.evaluate(D.rows[i], D.dict, state.profile, exam, ctx);
            if (r.status === 'fail') continue;
            if (r.status === 'ok') ok++; else pending++;
            q += r.v.q;
            if (r.score != null) { sSum += r.score; sN++; }
          }
          var st = meta.stats[String(y)] || { positions: D.rows.length, quota: 0 };
          rows.push({
            y: y, ok: ok, pending: pending, n: ok + pending, q: q,
            total: st.positions, totalQ: st.quota,
            avgScore: sN ? sSum / sN : null
          });
        });
      });
    });
    chain.then(function () {
      if (seq !== trendSeq) return;
      state.trendRows[exam] = rows;
      state.trendTabLoaded[exam] = true;
      drawTrends();
    }).catch(function () {
      if (seq !== trendSeq) return;
      $('#trendMine').innerHTML = '<p class="hint">加载失败，请刷新重试。</p>';
    });
  }

  function drawTrends() {
    var exam = state.exam;
    var rows = state.trendRows[exam] || [];
    if (!rows.length) return;
    var showScore = exam === 'gk';
    var allZero = rows.every(function (r) { return r.n === 0; });
    var zeroNote = '';
    if (allZero) {
      zeroNote = state.strictYear
        ? '<p class="hint">严格校验下你是 ' + state.profile.gradYear + ' 届，历年考试时都尚未毕业，所以各年可报都是 0；切回「模拟报考」可以看趋势。</p>'
        : '<p class="hint">当前档案在历年职位表里都没有初步匹配的岗位，请检查专业或学历是否填错。</p>';
    }
    var allTitle = $('#trendAllTitle');
    if (allTitle) allTitle.textContent = examName(exam) + '大盘 · 逐年';
    $('#trendMine').innerHTML = renderBars(rows, function (r) { return r.n; }, 120, function (r) {
      return '明确 ' + fmt(r.ok);
    }) + zeroNote +
      '<table class="trend-table"><thead><tr><th>年份</th><th>明确可报</th><th>待核对</th><th>初步匹配</th>' +
      '<th class="col-opt">招录人数</th><th>占总岗位</th>' +
      (showScore ? '<th>平均进面分</th>' : '') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + r.y + '</td><td>' + fmt(r.ok) + '</td><td>' + fmt(r.pending) + '</td><td>' + fmt(r.n) + '</td><td class="col-opt">' +
          fmt(r.q) + '</td><td>' + (r.total ? (r.n / r.total * 100).toFixed(1) : '0') + '%</td>' +
          (showScore ? '<td>' + (r.avgScore == null ? '—' : r.avgScore.toFixed(1)) + '</td>' : '') +
          '</tr>';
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
    }).join('') + '</div><p class="hint" style="margin-top:10px">按 ' + state.year + ' 年统计，当前条件下岗位最多的单位/部门。</p>';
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

  /* ---------- 视图保存 / 分享 ---------- */

  var LS_VIEW = 'gk_last_view_v1';
  var saveTimer = null;

  function blankFilters() {
    return {
      q: '', provs: [], city: '', org: '', major: '', comp: 0, freshOnly: false,
      quota3: false, scored: false, scope: 'ok', sort: 'fit'
    };
  }

  function readLastView() {
    try {
      var v = JSON.parse(localStorage.getItem(LS_VIEW) || 'null');
      return v && v.exam ? v : null;
    } catch (e) { return null; }
  }

  function readShareView() {
    var p = new URLSearchParams(location.search);
    if (!p.get('exam') && !p.get('year')) return null;
    return {
      exam: p.get('exam') || 'gk',
      year: parseInt(p.get('year'), 10) || 0,
      strict: p.get('strict') === '1',
      filters: {
        q: p.get('q') || '',
        provs: (p.get('prov') || '').split(',').filter(Boolean),
        city: p.get('city') || '',
        org: p.get('org') || '',
        major: p.get('major') || '',
        comp: parseInt(p.get('comp'), 10) || 0,
        freshOnly: p.get('fresh') === '1',
        quota3: p.get('quota') === '1',
        scored: p.get('scored') === '1',
        scope: p.get('scope') || 'ok',
        sort: p.get('sort') || 'fit'
      }
    };
  }

  function restoreView(v) {
    if (!v || !state.index || !state.index.exams[v.exam]) return false;
    var meta = state.index.exams[v.exam];
    var y = parseInt(v.year, 10);
    if (meta.years.indexOf(y) < 0) y = meta.years[0];
    state.exam = v.exam;
    state.year = y;
    state.strictYear = !!v.strict;
    var f = Object.assign(blankFilters(), v.filters || {});
    if (!Array.isArray(f.provs)) f.provs = [];
    state.filters = f;
    $('#q').value = f.q || '';
    $('#orgSel').value = f.org || '';
    $('#majorSel').value = f.major || '';
    $('#compSel').value = f.comp ? String(f.comp) : '';
    $('#freshOnly').checked = !!f.freshOnly;
    $('#quota3').checked = !!f.quota3;
    $('#scoredOnly').checked = !!f.scored;
    $('#sortSel').value = f.sort || 'fit';
    renderProvBtn();
    return true;
  }

  function saveLastView() {
    try {
      localStorage.setItem(LS_VIEW, JSON.stringify({
        exam: state.exam, year: state.year, strictYear: state.strictYear, filters: state.filters
      }));
    } catch (e) {}
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLastView, 250);
  }

  function buildShareURL() {
    var p = new URLSearchParams();
    var f = state.filters;
    p.set('exam', state.exam);
    p.set('year', String(state.year));
    if (state.strictYear) p.set('strict', '1');
    if (f.q) p.set('q', f.q);
    if (f.provs && f.provs.length) p.set('prov', f.provs.join(','));
    if (f.city) p.set('city', f.city);
    if (f.org) p.set('org', f.org);
    if (f.major) p.set('major', f.major);
    if (f.comp) p.set('comp', String(f.comp));
    if (f.freshOnly) p.set('fresh', '1');
    if (f.quota3) p.set('quota', '1');
    if (f.scored) p.set('scored', '1');
    p.set('scope', f.scope || 'ok');
    if (f.sort && f.sort !== 'fit') p.set('sort', f.sort);
    return location.origin + location.pathname + '?' + p.toString();
  }

  /* ---------- 条件试算 ---------- */

  var whatIfSeq = 0;
  var whatIfBase = null;
  var whatIfMajors = [];
  var DEGREE2_DEFAULT = { 1: '', 2: '学士', 3: '硕士', 4: '博士' };

  function cloneProfile(p, patch) {
    var q = Object.assign({}, p, patch || {});
    q.interests = (p.interests || []).slice();
    q.provs = (p.provs || []).slice();
    return GK.prepare(q, state.majors);
  }

  function whatIfPlan() {
    var p = state.profile;
    var mk = function (label, fields, patch, cur) {
      return { label: label, fields: fields, profile: cloneProfile(p, patch), cur: !!cur };
    };
    return [
      { key: 'base', title: '', variants: [{ label: '当前条件', fields: [], profile: p, cur: true }] },
      { key: 'degree', title: '最高学历', note: '学位按对应学历计', variants: [
        mk('大专', ['degree', 'degree2'], { degreeLevel: 1, degree2: DEGREE2_DEFAULT[1] }, p.degreeLevel === 1),
        mk('本科', ['degree', 'degree2'], { degreeLevel: 2, degree2: DEGREE2_DEFAULT[2] }, p.degreeLevel === 2),
        mk('硕士研究生', ['degree', 'degree2'], { degreeLevel: 3, degree2: DEGREE2_DEFAULT[3] }, p.degreeLevel === 3),
        mk('博士研究生', ['degree', 'degree2'], { degreeLevel: 4, degree2: DEGREE2_DEFAULT[4] }, p.degreeLevel === 4)
      ] },
      { key: 'degree2', title: '学位', variants: [
        mk('无学位', ['degree2'], { degree2: '' }, !p.degree2),
        mk('学士', ['degree2'], { degree2: '学士' }, p.degree2 === '学士'),
        mk('硕士', ['degree2'], { degree2: '硕士' }, p.degree2 === '硕士'),
        mk('博士', ['degree2'], { degree2: '博士' }, p.degree2 === '博士')
      ] },
      { key: 'political', title: '政治面貌', variants: ['中共党员', '中共预备党员', '共青团员', '群众'].map(function (x) {
        return mk(x, ['political'], { political: x }, p.political === x);
      }) },
      { key: 'grass', title: '基层工作年限', variants: [[0, '0 年'], [1, '1 年'], [2, '2 年'], [3, '3 年'], [5, '5 年以上']].map(function (x) {
        return mk(x[1], ['grass'], { grassrootsYears: x[0] }, (p.grassrootsYears || 0) === x[0]);
      }) },
      { key: 'fresh', title: '应届身份', variants: [
        mk('应届毕业生', ['fresh', 'year'], { fresh: true }, !!p.fresh),
        mk('非应届', ['fresh', 'year'], { fresh: false }, !p.fresh)
      ] },
      { key: 'gender', title: '性别', variants: [['男', '男'], ['女', '女'], ['', '不填']].map(function (x) {
        return mk(x[1], ['gender'], { gender: x[0] }, (p.gender || '') === x[0]);
      }) },
      { key: 'project', title: '服务基层项目', variants: ['无', '大学生村官', '三支一扶', '西部计划', '特岗教师', '退役士兵'].map(function (x) {
        return mk(x, ['project'], { project: x }, (p.project || '无') === x);
      }) }
    ];
  }

  /* 分片计算，避免大数据集卡住界面；期间若弹窗关闭或条件变了，结果作废 */
  function runWhatIf(plan, onProgress) {
    var D = state.dataCache[state.exam + ':' + state.year];
    if (!D) return Promise.reject(new Error('数据还没加载完'));
    GK.prepare(state.profile, state.majors);
    var ctx = { year: state.year, strictYear: state.strictYear };
    var total = D.rows.length;
    var step = 20000;
    var seq = ++whatIfSeq;
    var acc = plan.map(function (g) {
      return g.variants.map(function () { return { ok: 0, pending: 0, fail: 0 }; });
    });
    var pos = 0;
    return new Promise(function (resolve, reject) {
      function tick() {
        if (seq !== whatIfSeq) { reject(new Error('cancelled')); return; }
        var end = Math.min(total, pos + step);
        var part = GK.whatIf(D.rows, D.dict, state.profile, ctx, plan, pos, end);
        for (var g = 0; g < acc.length; g++) {
          for (var k = 0; k < acc[g].length; k++) {
            acc[g][k].ok += part[g][k].ok;
            acc[g][k].pending += part[g][k].pending;
            acc[g][k].fail += part[g][k].fail;
          }
        }
        pos = end;
        if (onProgress) onProgress(pos / total);
        if (pos < total) setTimeout(tick, 0);
        else resolve(acc);
      }
      tick();
    });
  }

  function wiDelta(n, base) {
    var d = n - base;
    if (!d) return '<span class="wi-flat">±0</span>';
    return '<span class="' + (d > 0 ? 'wi-up' : 'wi-down') + '">' + (d > 0 ? '+' : '−') + fmt(Math.abs(d)) + '</span>';
  }

  var WI_HEAD = '<thead><tr><th>条件</th><th>明确可报</th><th class="col-opt">待核对</th><th>初步匹配</th>' +
    '<th title="相对当前条件的明确可报变化">变化</th></tr></thead>';

  function wiRow(label, c, base, cur) {
    return '<tr' + (cur ? ' class="cur"' : '') + '><td>' + esc(label) + (cur ? ' <span class="wi-cur">当前</span>' : '') +
      '</td><td>' + fmt(c.ok) + '</td><td class="col-opt">' + fmt(c.pending) + '</td><td>' + fmt(c.ok + c.pending) +
      '</td><td>' + wiDelta(c.ok, base.ok) + '</td></tr>';
  }

  function wiGroupHTML(g, counts, base, noFlat) {
    var flat = !noFlat && g.variants.every(function (v, i) {
      return counts[i].ok === base.ok && counts[i].pending === base.pending;
    });
    return '<section class="wi-group"><h3>' + esc(g.title) +
      (g.note ? '<span class="hint">' + esc(g.note) + '</span>' : '') + '</h3>' +
      '<table class="wi-table">' + WI_HEAD + '<tbody>' +
      g.variants.map(function (v, i) { return wiRow(v.label, counts[i], base, v.cur); }).join('') +
      '</tbody></table>' +
      (flat ? '<p class="hint wi-flat-note">这一项在当前年度的职位表里没有改变任何岗位的结论，所以改了也没变化。</p>' : '') +
      '</section>';
  }

  function renderWhatIfMajors() {
    if (!whatIfMajors.length) { $('#wiMajorOut').innerHTML = ''; return; }
    var base = whatIfBase || { ok: 0 };
    $('#wiMajorOut').innerHTML = '<table class="wi-table">' + WI_HEAD + '<tbody>' +
      whatIfMajors.map(function (m) { return wiRow(m.label, m, base, false); }).join('') +
      '</tbody></table>';
  }

  function openWhatIf() {
    var D = state.dataCache[state.exam + ':' + state.year];
    if (!D) { toast('数据还在加载，稍后再试'); return; }
    whatIfBase = null;
    whatIfMajors = [];
    $('#wiSub').textContent = examName(state.exam) + ' ' + state.year + ' 年度 · ' +
      (state.strictYear ? '严格校验' : '模拟报考') + ' · 按全部 ' + fmt(D.rows.length) +
      ' 个岗位计算，不含地区、搜索等筛选；只试算，不改你的档案。';
    $('#wiBase').innerHTML = '';
    $('#wiBody').innerHTML = '<p class="hint">正在计算…</p>';
    $('#wiMajorOut').innerHTML = '';
    $('#wiMajor').value = '';
    $('#wiStatus').textContent = '正在计算…';
    $('#whatIfModal').hidden = false;
    document.body.classList.add('locked');
    var plan = whatIfPlan();
    runWhatIf(plan, function (r) {
      $('#wiStatus').textContent = '正在计算… ' + Math.round(r * 100) + '%';
    }).then(function (acc) {
      var base = acc[0][0];
      whatIfBase = base;
      var c = state.counts || { ok: 0, pending: 0 };
      var same = base.ok === c.ok && base.pending === c.pending;
      var p = state.profile;
      var gradBlock = base.ok + base.pending === 0 && state.strictYear && p.fresh && p.gradYear && state.year < p.gradYear;
      $('#wiBase').innerHTML = '当前条件：明确可报 <b>' + fmt(base.ok) + '</b> · 待核对 <b>' + fmt(base.pending) +
        '</b> · 初步匹配 <b>' + fmt(base.ok + base.pending) + '</b><span class="hint">' +
        (same ? '与列表页统计一致。' : '注意：与列表页统计不一致（' + fmt(c.ok) + ' / ' + fmt(c.pending) + '），以列表页为准。') +
        (gradBlock ? '严格校验下你是 ' + p.gradYear + ' 届，' + state.year + ' 年度考试时尚未毕业，所以改其他条件也还是 0；切回「模拟报考」再看试算。' : '') +
        '</span>';
      $('#wiBody').innerHTML = plan.slice(1).map(function (g, i) {
        return wiGroupHTML(g, acc[i + 1], base, gradBlock);
      }).join('');
      $('#wiStatus').textContent = '共 ' + fmt(D.rows.length) + ' 个岗位';
    }).catch(function (e) {
      if (e && e.message === 'cancelled') return;
      $('#wiBody').innerHTML = '<p class="hint">计算失败，请关掉重试。</p>';
      $('#wiStatus').textContent = '';
    });
  }

  function closeWhatIf() {
    whatIfSeq++;
    $('#whatIfModal').hidden = true;
    document.body.classList.remove('locked');
  }

  function runWhatIfMajor(name) {
    var m = String(name || '').trim();
    if (!m) { toast('先输入专业名称'); return; }
    if (!whatIfBase) { toast('还在计算，稍等一下'); return; }
    var plan = [{ key: 'major', variants: [{ label: m, fields: ['major'], profile: cloneProfile(state.profile, { major: m }) }] }];
    $('#wiStatus').textContent = '正在计算「' + m + '」…';
    runWhatIf(plan, function (r) {
      $('#wiStatus').textContent = '正在计算「' + m + '」… ' + Math.round(r * 100) + '%';
    }).then(function (acc) {
      var c = acc[0][0];
      var hit = whatIfMajors.filter(function (x) { return x.label === m; })[0];
      if (hit) { hit.ok = c.ok; hit.pending = c.pending; }
      else whatIfMajors.push({ label: m, ok: c.ok, pending: c.pending });
      renderWhatIfMajors();
      $('#wiStatus').textContent = '已算完「' + m + '」';
    }).catch(function (e) {
      if (e && e.message === 'cancelled') return;
      $('#wiStatus').textContent = '计算失败，请重试';
    });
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
      return getJSON('data/majors.json').catch(function () { return null; }).then(function (majors) {
        state.majors = majors;
        populate();
        populateMajors();
        updateBanner();
        updateFavCount();
        renderFavs();

        var shared = readShareView();
        var restored = restoreView(shared);
        if (!restored) restored = restoreView(readLastView());
        if (!restored) state.filters.provs = state.profile.provs.slice();
        renderProvBtn();

        var total = 0;
        Object.keys(idx.exams).forEach(function (e) {
          var meta = idx.exams[e];
          meta.years.forEach(function (y) { total += meta.stats[String(y)].positions; });
        });
        $('#dataTotal').textContent = fmt(total);

        $('#loading').hidden = false;
        activateExam(state.exam, state.year).then(function () {
          $('#loading').hidden = true;
          if (!hasSavedProfile()) openProfile();
        }).catch(function (e) {
          $('#loading').hidden = true;
          $('#results').innerHTML = '<div class="empty"><div class="empty-mark">!</div><p>数据加载失败</p><p class="empty-sub">' + esc(e.message) + '</p></div>';
        });
      });
    }).catch(function () {
      $('#results').innerHTML = '<div class="empty"><div class="empty-mark">!</div><p>无法读取数据</p><p class="empty-sub">请通过本地服务器或在线地址打开，不要直接双击 HTML 文件。</p></div>';
    });
  }

  function populate() {
    var idx = state.index;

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

  function populateMajors() {
    var dl = $('#majorList');
    if (!dl || !state.majors) return;
    dl.innerHTML = state.majors.majors.map(function (m) {
      return '<option value="' + esc(m.n) + '">' + esc(m.cat) + '</option>';
    }).join('');
  }

  function updateMajorInfo() {
    var el = $('#majorInfo');
    if (!el) return;
    var m = $('#fMajor').value.trim();
    if (!state.majors || !m) { el.textContent = ''; return; }
    var found = null;
    for (var i = 0; i < state.majors.majors.length; i++) {
      if (state.majors.majors[i].n === m) { found = state.majors.majors[i]; break; }
    }
    if (found) {
      var grp = state.majors.groups[found.g] || '';
      el.textContent = '专业目录：' + found.cat + (grp ? ' · ' + grp : '');
    } else {
      el.textContent = '专业目录未收录，将按名称/大类匹配';
    }
  }

  function bindEvents() {
    $('#btnProfile').addEventListener('click', openProfile);
    $('#bannerEdit').addEventListener('click', openProfile);
    $('#bannerDemo').addEventListener('click', openProfile);
    $('#btnWhatIf').addEventListener('click', openWhatIf);
    $('#failWhatIf').addEventListener('click', openWhatIf);
    $('#wiClose').addEventListener('click', closeWhatIf);
    $('#wiDone').addEventListener('click', closeWhatIf);
    $('#wiMajorBtn').addEventListener('click', function () { runWhatIfMajor($('#wiMajor').value); });
    $('#wiMajor').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); runWhatIfMajor($('#wiMajor').value); }
    });
    $$('#wiMajorChips button').forEach(function (b) {
      b.addEventListener('click', function () {
        $('#wiMajor').value = b.dataset.major;
        runWhatIfMajor(b.dataset.major);
      });
    });
    $('#emptyClear').addEventListener('click', function () {
      state.filters.q = '';
      $('#q').value = '';
      state.page = 1;
      applyFilters();
    });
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
    $('#fMajor').addEventListener('input', updateMajorInfo);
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

    $$('#examBar button').forEach(function (b) {
      b.addEventListener('click', function () { switchExam(b.dataset.exam); });
    });

    $$('#yearBanner .yb-modes button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.strictYear = b.dataset.mode === 'strict';
        state.trendTabLoaded = {};
        recompute();
        if (!$('#view-trend').hidden) renderTrendTab();
      });
    });

    $('#statFail').addEventListener('click', toggleFailPanel);
    $('#failClose').addEventListener('click', toggleFailPanel);
    $('#mapToggle').addEventListener('click', function () {
      var open = $('#mapCard').classList.contains('collapsed');
      setMapOpen(open);
      if (open) initMap();
    });
    setMapOpen(window.innerWidth >= 760 && localStorage.getItem('gk_map_open') === '1');
    if (!$('#mapCard').classList.contains('collapsed')) initMap();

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
      state.page = 1;
      $('#loading').hidden = false;
      activateExam(state.exam, y).then(function () {
        $('#loading').hidden = true;
        state.trendTabLoaded[state.exam] = false;
        if (!$('#view-trend').hidden) renderTrendTab();
      }).catch(function () {
        $('#loading').hidden = true;
        toast('该年份数据加载失败');
      });
    });

    $('#sortSel').addEventListener('change', function () {
      state.filters.sort = $('#sortSel').value;
      state.page = 1;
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
    $('#scoredOnly').addEventListener('change', function () { state.filters.scored = $('#scoredOnly').checked; state.page = 1; applyFilters(); });

    $$('#listTabs button').forEach(function (b) {
      b.addEventListener('click', function () { setScope(b.dataset.scope); });
    });
    $('#statOk').addEventListener('click', function () {
      setScope(state.filters.scope === 'ok' ? 'all' : 'ok');
    });
    $('#statPending').addEventListener('click', function () {
      setScope(state.filters.scope === 'pending' ? 'all' : 'pending');
    });

    $('#resetFilters').addEventListener('click', function () {
      state.filters = { q: '', provs: [], city: '', org: '', major: '', comp: 0, freshOnly: false, quota3: false, scored: false, scope: 'ok', sort: 'fit' };
      $('#q').value = ''; $('#orgSel').value = ''; $('#majorSel').value = ''; $('#compSel').value = '';
      $('#freshOnly').checked = false; $('#quota3').checked = false; $('#scoredOnly').checked = false;
      $('#sortSel').value = 'fit';
      state.page = 1;
      renderProvBtn();
      renderCityOptions();
      applyFilters();
    });

    $('#activeFilters').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-k]');
      if (!b) return;
      var k = b.dataset.k;
      if (k === 'prov') { state.filters.provs = []; state.filters.city = ''; renderProvBtn(); renderCityOptions(); }
      if (k === 'city') { state.filters.city = ''; $('#citySel').value = ''; }
      if (k === 'org') { state.filters.org = ''; $('#orgSel').value = ''; }
      if (k === 'major') { state.filters.major = ''; $('#majorSel').value = ''; }
      if (k === 'comp') { state.filters.comp = 0; $('#compSel').value = ''; }
      if (k === 'fresh') { state.filters.freshOnly = false; $('#freshOnly').checked = false; }
      if (k === 'quota') { state.filters.quota3 = false; $('#quota3').checked = false; }
      if (k === 'scored') { state.filters.scored = false; $('#scoredOnly').checked = false; }
      if (k === 'q') { state.filters.q = ''; $('#q').value = ''; }
      state.page = 1;
      applyFilters();
    });

    $('#results').addEventListener('click', function (e) {
      var cmp = e.target.closest('.card-compare');
      if (cmp) {
        var cr = state.filtered[parseInt(cmp.dataset.idx, 10)];
        if (cr) toggleCompare(cr);
        return;
      }
      var fav = e.target.closest('.card-fav');
      if (fav) {
        var fr = state.filtered[parseInt(fav.dataset.idx, 10)];
        if (fr) {
          toggleFav(fr);
          renderResults();
        }
        return;
      }
      var card = e.target.closest('.card');
      if (!card) return;
      var r = state.filtered[parseInt(card.dataset.idx, 10)];
      if (r) openDrawer(r);
    });

    $('#results').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('.card-fav')) return;
      var card = e.target.closest('.card');
      if (!card) return;
      e.preventDefault();
      var r = state.filtered[parseInt(card.dataset.idx, 10)];
      if (r) openDrawer(r);
    });

    $('#pager').addEventListener('click', function (e) {
      if (e.target.closest('#pageGo')) {
        var v = parseInt($('#pageInput').value, 10);
        if (v) goPage(v);
        return;
      }
      var b = e.target.closest('button[data-page]');
      if (b && !b.disabled) goPage(parseInt(b.dataset.page, 10));
    });

    $('#pager').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.id === 'pageInput') {
        e.preventDefault();
        var v = parseInt(e.target.value, 10);
        if (v) goPage(v);
      }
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
      state.filters.city = '';
      $('#provPop').hidden = true;
      state.page = 1;
      renderProvBtn();
      renderCityOptions();
      applyFilters();
    });

    $('#citySel').addEventListener('change', function () {
      state.filters.city = $('#citySel').value;
      state.page = 1;
      applyFilters();
    });

    $('#mapReset').addEventListener('click', function () {
      state.filters.provs = [];
      state.filters.city = '';
      state.page = 1;
      renderProvBtn();
      renderCityOptions();
      applyFilters();
      if (window.GKMap) GKMap.reset();
    });

    $('#mapCities').addEventListener('click', function (e) {
      var b = e.target.closest('[data-city]');
      if (!b) return;
      var pc = state.filters.provs[0];
      if (!pc) return;
      state.filters.city = pc + '|' + b.dataset.city;
      state.page = 1;
      renderCityOptions();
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
      var text = '【' + examName(state.exam) + ' ' + state.year + '】' + v.d + '｜' + v.p + '\n' +
        '职位代码：' + v.code + '\n招录人数：' + v.q + ' 人\n学历：' + v.g + '｜学位：' + v.g2 + '\n' +
        '专业：' + v.m + '\n政治面貌：' + v.pol + '｜基层年限：' + v.gr + '\n' +
        (v.r ? '面试比例：' + v.r + '\n' : '') +
        (r.score != null ? '进面分数线：' + r.score + ' 分\n' : '') +
        '竞争参考：' + r.comp + '/100（' + basisLabel(r) + '）\n' +
        '备注：' + ($('#dNote').textContent || '（见职位表原文）');
      copyText(text);
    });

    $('#exportFav').addEventListener('click', exportFavs);
    $('#copyFav').addEventListener('click', copyFavs);

    $('#compareOpen').addEventListener('click', function () {
      renderCompareModal();
      $('#compareModal').hidden = false;
      document.body.classList.add('locked');
    });
    $('#compareClose').addEventListener('click', closeCompare);
    $('#compareModal').addEventListener('click', function (e) {
      if (e.target.id === 'compareModal') closeCompare();
    });
    $('#compareClear').addEventListener('click', function () {
      state.compare = [];
      renderCompareBar();
      syncCompareButtons();
    });
    $('#copyShare').addEventListener('click', function () {
      copyText(buildShareURL());
      toast('筛选链接已复制');
    });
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
        var h = { exam: parts[0], year: parseInt(parts[1], 10), code: parts[2], d: parts[3] };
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
      [LS_PROFILE, LS_FAV, LS_HIS, LS_VIEW].forEach(function (k) { localStorage.removeItem(k); });
      state.favs = [];
      state.history = [];
      state.profile = Object.assign({}, DEFAULT_PROFILE);
      updateBanner();
      updateFavCount();
      renderFavs();
      state.trendTabLoaded = {};
      recompute();
      toast('已清除本地数据');
    });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('#compareModal').hidden) closeCompare();
      else if (!$('#whatIfModal').hidden) closeWhatIf();
      else if (!$('#profileModal').hidden) closeProfile();
      else if (!$('#drawer').hidden) closeDrawer();
      else if (!$('#provPop').hidden) $('#provPop').hidden = true;
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
