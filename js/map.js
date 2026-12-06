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

  function render() {
    var svg = state.svg;
    if (!svg || !state.geo) return;
    svg.innerHTML = '';
    var max = 1;
    for (var k in state.provCounts) max = Math.max(max, state.provCounts[k]);

    state.geo.features.forEach(function (f, i) {
      var pc = String(f.properties.adcode).slice(0, 2);
      var count = state.provCounts[pc] || 0;
      var path = el('path', { d: state.paths[i], class: 'map-path' });
      path.style.fill = state.selPc === pc ? '#1f4568' : colorFor(count, max);
      path.style.stroke = state.selPc === pc ? '#15334d' : '#ffffff';
      if (pc === '71' || pc === '81' || pc === '82') path.style.opacity = '0.55';
      path.addEventListener('click', function () { selectProvince(pc); });
      var title = el('title', {});
      title.textContent = (f.properties.name || '') + (count ? ' · ' + count + ' 个可报岗位' : '');
      path.appendChild(title);
      svg.appendChild(path);
    });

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
    geo.features.forEach(function (f, i) {
      state.paths[i] = geomPath(f.geometry);
      var pc = String(f.properties.adcode).slice(0, 2);
      state.bboxes[pc] = geomBBox(f.geometry);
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
    updateCounts: updateCounts,
    setSelection: setSelection,
    reset: function () { state.selPc = ''; state.selCity = ''; render(); resetView(); }
  };
})(window);
