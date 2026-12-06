/* 中国地图：省级着色 + 点击放大 + 城市点选 */
(function (root) {
  'use strict';

  var W = 1000, H = 780;
  var LNG0 = 73, LNG1 = 135, LAT0 = 18, LAT1 = 54;
  var PC_NAME = {
    '11': '北京', '12': '天津', '13': '河北', '14': '山西', '15': '内蒙古',
    '21': '辽宁', '22': '吉林', '23': '黑龙江', '31': '上海', '32': '江苏',
    '33': '浙江', '34': '安徽', '35': '福建', '36': '江西', '37': '山东',
    '41': '河南', '42': '湖北', '43': '湖南', '44': '广东', '45': '广西',
    '46': '海南', '50': '重庆', '51': '四川', '52': '贵州', '53': '云南',
    '54': '西藏', '61': '陕西', '62': '甘肃', '63': '青海', '64': '宁夏',
    '65': '新疆', '71': '台湾', '81': '香港', '82': '澳门'
  };
  var NS = 'http://www.w3.org/2000/svg';

  function merc(lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)); }
  var YT = merc(LAT1), YB = merc(LAT0);

  function proj(lng, lat) {
    return [
      (lng - LNG0) / (LNG1 - LNG0) * W,
      (YT - merc(lat)) / (YT - YB) * H
    ];
  }

  var state = {
    svg: null,
    geo: null,
    cities: [],
    provCounts: {},
    cityCounts: {},
    selPc: '',
    selCity: '',
    opts: {},
    paths: [],
    bboxes: {},
    centroids: {},
    spec: {},
    tip: null,
    baseVB: '0 0 ' + W + ' ' + H
  };

  function ring(coords) {
    var d = '';
    for (var i = 0; i < coords.length; i++) {
      var p = proj(coords[i][0], coords[i][1]);
      d += (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
    }
    return d + 'Z';
  }

  function geomPath(g) {
    var out = '';
    if (g.type === 'Polygon') {
      g.coordinates.forEach(function (r) { out += ring(r); });
    } else if (g.type === 'MultiPolygon') {
      g.coordinates.forEach(function (poly) {
        poly.forEach(function (r) { out += ring(r); });
      });
    }
    return out;
  }

  function geomBBox(g) {
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    function walk(c) {
      if (typeof c[0] === 'number') {
        var p = proj(c[0], c[1]);
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      } else {
        c.forEach(walk);
      }
    }
    walk(g.coordinates);
    return { x1: minX, y1: minY, x2: maxX, y2: maxY };
  }

  function colorFor(count, max) {
    if (!count) return '#e7edf2';
    var t = Math.min(1, Math.sqrt(count / max));
    var l = 86 - 34 * t;
    return 'hsl(207,38%,' + l.toFixed(0) + '%)';
  }

  function el(name, attrs) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function provinceShort(pc) { return PC_NAME[pc] || ''; }

  /* 悬停提示：省名 + 可报岗位数 + 当地特色 */
  function tipEl() {
    if (state.tip) return state.tip;
    var stage = state.svg && state.svg.parentNode;
    if (!stage) return null;
    state.tip = document.createElement('div');
    state.tip.className = 'map-tip';
    state.tip.hidden = true;
    stage.appendChild(state.tip);
    return state.tip;
  }

  function showTip(pc, count, ev) {
    // 选中省份后下方已有特色面板，地图上不再叠加提示
    if (state.selPc) return;
    var tip = tipEl();
    if (!tip) return;
    var tags = state.spec[pc] || [];
    tip.innerHTML = '<strong>' + provinceShort(pc) + '</strong>' +
      '<span class="map-tip-n">' +
      (count ? count.toLocaleString('zh-CN') + ' 个可报岗位' : '当前条件下暂无岗位') + '</span>' +
      (tags.length
        ? '<div class="map-tip-tags">' + tags.map(function (t) { return '<i>' + t + '</i>'; }).join('') + '</div>'
        : '');
    tip.hidden = false;
    moveTip(ev);
  }

  function moveTip(ev) {
    var tip = state.tip;
    if (!tip || tip.hidden) return;
    var rect = state.svg.parentNode.getBoundingClientRect();
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = ev.clientX - rect.left + 14;
    var y = ev.clientY - rect.top + 14;
    if (x + tw > rect.width - 6) x = ev.clientX - rect.left - tw - 14;
    if (y + th > rect.height - 6) y = ev.clientY - rect.top - th - 14;
    tip.style.left = Math.max(6, x) + 'px';
    tip.style.top = Math.max(6, y) + 'px';
  }

  function hideTip() {
    if (state.tip) state.tip.hidden = true;
  }

  /* 全国视图下在省中心标省名；面积太小的省份和会与已放置标签重叠的省份跳过 */
  function drawProvinceLabels(svg) {
    if (window.innerWidth < 760) return;
    var rect = svg.getBoundingClientRect();
    // viewBox 按 meet 缩放，实际屏幕比例取宽高两者的较小值
    var scale = Math.min((rect.width || 600) / W, (rect.height || 340) / H);
    var fs = 12.5 / scale;
    var items = [];
    state.geo.features.forEach(function (f) {
      var pc = String(f.properties.adcode).slice(0, 2);
      var c = state.centroids[pc];
      var name = provinceShort(pc);
      if (!c || !name) return;
      var b = state.bboxes[pc];
      var area = b ? (b.x2 - b.x1) * (b.y2 - b.y1) : 0;
      if (b && (b.x2 - b.x1) * scale < 34) return;
      items.push({ pc: pc, c: c, name: name, area: area });
    });
    items.sort(function (a, b) { return b.area - a.area; });
    var placed = [];
    items.forEach(function (it) {
      var w = it.name.length * fs + 6, h = fs + 4;
      var box = { x1: it.c[0] - w / 2, y1: it.c[1] - h / 2, x2: it.c[0] + w / 2, y2: it.c[1] + h / 2 };
      for (var j = 0; j < placed.length; j++) {
        var p = placed[j];
        if (box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1) return;
      }
      placed.push(box);
      var t = el('text', {
        x: it.c[0].toFixed(1), y: (it.c[1] + fs * 0.36).toFixed(1),
        class: 'map-plabel', 'text-anchor': 'middle', 'font-size': fs.toFixed(1)
      });
      t.textContent = it.name;
      svg.appendChild(t);
    });
  }

  function render() {
    var svg = state.svg;
    if (!svg || !state.geo) return;
    hideTip();
    svg.innerHTML = '';
    var max = 1;
    for (var k in state.provCounts) max = Math.max(max, state.provCounts[k]);
    var land = el('g', { class: 'map-land' });

    state.geo.features.forEach(function (f, i) {
      var pc = String(f.properties.adcode).slice(0, 2);
      var count = state.provCounts[pc] || 0;
      var path = el('path', { d: state.paths[i], class: 'map-path' });
      path.style.fill = state.selPc === pc ? '#1f4568' : colorFor(count, max);
      path.style.stroke = state.selPc === pc ? '#15334d' : '#ffffff';
      if (pc === '71' || pc === '81' || pc === '82') path.style.opacity = '0.55';
      path.addEventListener('click', function () { selectProvince(pc); });
      path.addEventListener('mouseenter', function (ev) { showTip(pc, count, ev); });
      path.addEventListener('mousemove', moveTip);
      path.addEventListener('mouseleave', hideTip);
      var label = (f.properties.name || provinceShort(pc)) + (count ? ' · ' + count + ' 个可报岗位' : '');
      path.setAttribute('aria-label', label);
      land.appendChild(path);
    });
    svg.appendChild(land);
    if (!state.selPc) drawProvinceLabels(svg);

    if (state.selPc) {
      // 城市点
      var short = provinceShort(state.selPc);
      var provCities = state.cities.filter(function (c) { return c.p === short; });
      var ranked = provCities.map(function (c) {
        return { c: c, n: state.cityCounts[state.selPc + '|' + c.c] || 0 };
      }).filter(function (x) { return x.n > 0; }).sort(function (a, b) { return b.n - a.n; });
      var labelLimit = window.innerWidth < 760 ? 0 : 12;
      var labelSet = {};
      ranked.slice(0, labelLimit).forEach(function (x) { labelSet[x.c.c] = 1; });
      provCities.forEach(function (c) {
        var p = proj(c.lng, c.lat);
        var key = state.selPc + '|' + c.c;
        var n = state.cityCounts[key] || 0;
        var dot = el('circle', {
          cx: p[0].toFixed(1), cy: p[1].toFixed(1),
          r: n > 0 ? 5.2 : 3.4,
          class: 'map-city' + (n ? '' : ' dim') + (state.selCity === c.c ? ' on' : '')
        });
        var t = el('title', {});
        t.textContent = c.c + (n ? ' · ' + n + ' 个岗位' : ' · 暂无岗位');
        dot.appendChild(t);
        dot.addEventListener('click', function (ev) {
          ev.stopPropagation();
          selectCity(c.c);
        });
        svg.appendChild(dot);
        if (n > 0 && labelSet[c.c]) {
          var lab = el('text', {
            x: (p[0] + 6).toFixed(1), y: (p[1] + 3).toFixed(1), class: 'map-label'
          });
          lab.textContent = c.c.replace(/市$|地区$|盟$|自治州$/, '');
          svg.appendChild(lab);
        }
      });
    }
  }

  function selectProvince(pc) {
    state.selPc = pc;
    state.selCity = '';
    render();
    zoomTo(pc);
    if (state.opts.onProvince) state.opts.onProvince(pc);
  }

  function selectCity(city) {
    state.selCity = city;
    render();
    if (state.opts.onCity) state.opts.onCity(state.selPc, city);
  }

  function zoomTo(pc) {
    var b = state.bboxes[pc];
    if (!b) return;
    var pad = 1.18;
    var w = Math.max(1, b.x2 - b.x1) * pad;
    var h = Math.max(1, b.y2 - b.y1) * pad;
    if (w / h < W / H) w = h * W / H;
    else h = w * H / W;
    var cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
    var x = cx - w / 2, y = cy - h / 2;
    // 限制在底图范围内
    x = Math.max(-40, Math.min(W - w + 40, x));
    y = Math.max(-40, Math.min(H - h + 40, y));
    state.svg.setAttribute('viewBox', [x, y, w, h].join(' '));
  }

  function resetView() {
    if (state.svg) state.svg.setAttribute('viewBox', state.baseVB);
  }

  function init(svg, opts) {
    state.svg = svg;
    state.opts = opts || {};
  }

  function setData(geo, cities) {
    state.geo = geo;
    state.cities = cities || [];
    state.paths = [];
    state.bboxes = {};
    state.centroids = {};
    geo.features.forEach(function (f, i) {
      state.paths[i] = geomPath(f.geometry);
      var pc = String(f.properties.adcode).slice(0, 2);
      state.bboxes[pc] = geomBBox(f.geometry);
      var cen = f.properties.centroid || f.properties.center;
      if (cen) state.centroids[pc] = proj(cen[0], cen[1]);
    });
    render();
  }

  function updateCounts(provCounts, cityCounts) {
    state.provCounts = provCounts || {};
    state.cityCounts = cityCounts || {};
    render();
  }

  function setSelection(pc, city) {
    var changed = state.selPc !== pc;
    state.selPc = pc || '';
    state.selCity = city || '';
    render();
    if (state.selPc) zoomTo(state.selPc);
    else resetView();
  }

  root.GKMap = {
    init: init,
    setData: setData,
    setSpecialties: function (map) { state.spec = map || {}; render(); },
    specOf: function (pc) { return state.spec[pc] || []; },
    updateCounts: updateCounts,
    setSelection: setSelection,
    reset: function () { state.selPc = ''; state.selCity = ''; render(); resetView(); }
  };
})(window);
