/* 国考岗位匹配引擎 —— 纯函数，浏览器与 Node 通用 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GK = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LEVEL = { '大专': 1, '本科': 2, '硕士研究生': 3, '研究生': 3, '硕士': 3, '博士研究生': 4, '博士': 4 };

  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/\s+/g, '')
      .replace(/（/g, '(').replace(/）/g, ')')
      .replace(/，/g, ',')
      .replace(/、/g, ',');
  }

  /* 学历要求 -> [最低层级, 最高层级] */
  function degreeRange(g) {
    var s = norm(g);
    if (!s) return [1, 4];
    if (/不限/.test(s)) return [1, 4];
    if (/仅限大专/.test(s)) return [1, 1];
    if (/仅限本科/.test(s)) return [2, 2];
    if (/仅限硕士/.test(s)) return [3, 3];
    if (/仅限博士/.test(s)) return [4, 4];
    if (/博士研究生|博士及以上|^博士$/.test(s)) return [4, 4];
    if (/本科或硕士研究生/.test(s)) return [2, 3];
    if (/大专或本科/.test(s)) return [1, 2];
    if (/大专及以上|专科及以上|大学专科以上|大专以上/.test(s)) return [1, 4];
    if (/本科及以上|大学本科以上|本科以上/.test(s)) return [2, 4];
    if (/硕士研究生及以上|硕士及以上|研究生及以上|^研究生$/.test(s)) return [3, 4];
    if (/本科/.test(s)) return [2, 2];
    return [1, 4];
  }

  /* 把“大学本科：…；研究生：…”拆成按学历区分的片段 */
  function splitSegments(t) {
    if (!/(本科|研究生|硕士|博士)[:：]/.test(t)) return [{ lv: 0, t: t }];
    var re = /(大学本科|本科|硕士研究生|研究生|博士研究生)[:：]/g;
    var segs = [], last = 0, lv = 0, m;
    while ((m = re.exec(t))) {
      if (m.index > last) segs.push({ lv: lv, t: t.slice(last, m.index) });
      lv = /本科/.test(m[1]) ? 2 : 3;
      last = re.lastIndex;
    }
    if (last < t.length) segs.push({ lv: lv, t: t.slice(last) });
    return segs.length ? segs : [{ lv: 0, t: t }];
  }

  /* 计算机类本科专业（0809 开头） */
  var COMPUTER_MAJORS = [
    '计算机科学与技术', '软件工程', '网络工程', '信息安全', '物联网工程',
    '数字媒体技术', '智能科学与技术', '空间信息与数字技术', '电子与计算机工程',
    '数据科学与大数据技术', '网络空间安全', '新媒体技术', '电影制作', '保密技术',
    '服务科学与工程', '虚拟现实技术', '区块链工程', '密码科学与技术'
  ];
  var MAJOR_CODES = {
    '计算机科学与技术': '080901', '软件工程': '080902', '网络工程': '080903',
    '信息安全': '080904', '物联网工程': '080905', '数字媒体技术': '080906',
    '智能科学与技术': '080907', '空间信息与数字技术': '080908',
    '电子与计算机工程': '080909', '数据科学与大数据技术': '080910',
    '网络空间安全': '080911', '新媒体技术': '080912', '虚拟现实技术': '080916'
  };

  /* 预计算专业归属，避免逐条匹配时重复判断 */
  function prepare(p, catalog) {
    var m = String(p.major || '').replace(/\s/g, '');
    p._major = m;
    p._code = MAJOR_CODES[m] || '';
    p._comp = COMPUTER_MAJORS.indexOf(m) >= 0;
    p._eng = p._comp;
    p._catName = '';
    p._catCode = '';
    p._groupName = '';
    p._comps = [];
    if (catalog) {
      var found = null;
      var i;
      for (i = 0; i < catalog.majors.length; i++) {
        if (catalog.majors[i].n === m || catalog.majors[i].c === m) { found = catalog.majors[i]; break; }
      }
      if (found) {
        p._code = found.c || p._code;
        p._catName = found.cat || '';
        p._catCode = found.cc || '';
        p._groupName = catalog.groups[found.g] || '';
      } else if (p.degreeLevel >= 3) {
        for (i = 0; i < (catalog.graduate || []).length; i++) {
          var g = catalog.graduate[i];
          if (g.n === m || g.c === m) {
            p._catName = g.n;
            p._catCode = g.c;
            p._groupName = catalog.groups[g.g] || '';
            break;
          }
        }
      }
      if (p._catCode && catalog.composites) {
        p._comps = catalog.composites.filter(function (c) {
          return (c.cats || []).indexOf(p._catCode) >= 0 || (c.majors || []).indexOf(p._code) >= 0;
        });
      }
    }
    return p;
  }

  /* 专业匹配：yes / maybe / no */
  function matchMajor(text, profile) {
    var t = norm(text);
    if (!t) return { ok: 'maybe', why: '专业字段为空，需查职位表原文' };

    var segs = splitSegments(t);
    var cand = segs.filter(function (s) { return s.lv === 0 || s.lv === 2; })
      .map(function (s) { return s.t; }).join('|');
    if (!cand) return { ok: 'no', why: '该职位仅限研究生专业报考' };
    if (/不限|专业不限|无限制/.test(cand)) return { ok: 'yes', why: '专业不限' };

    var my = profile._major || String(profile.major || '').replace(/\s/g, '');
    var myCode = profile._code || MAJOR_CODES[my] || '';
    var myComp = profile._comp != null ? profile._comp : COMPUTER_MAJORS.indexOf(my) >= 0;
    var myEng = profile._eng != null ? profile._eng : myComp;

    if (my && cand.indexOf(my) >= 0) return { ok: 'yes', why: '专业明确包含' + my };
    if (myCode && cand.indexOf(myCode) >= 0) return { ok: 'yes', why: '专业代码 ' + myCode + ' 即' + my };

    var catName = profile._catName || '';
    var catCode = profile._catCode || '';
    var groupName = profile._groupName || '';
    if (catName && cand.indexOf(catName) >= 0) {
      return { ok: 'yes', why: '专业包含' + catName + '（' + my + '属' + catName + '）' };
    }
    if (catCode) {
      var cre = new RegExp('(^|[^0-9])' + catCode + '(?![0-9])');
      if (cre.test(cand)) {
        if (catCode === '0809' && /电子科学与技术/.test(cand) && !/计算机类/.test(cand)) {
          return { ok: 'no', why: '0809 指电子科学与技术，非计算机类' };
        }
        return { ok: 'yes', why: '专业代码含 ' + catCode + '（' + catName + '）' };
      }
    }
    if (groupName && new RegExp(groupName + '(门类|类|（|\\()').test(cand)) {
      return { ok: 'yes', why: '专业要求含' + groupName + '门类（你的专业属' + groupName + '）' };
    }
    if (profile._comps && profile._comps.length) {
      for (var ci = 0; ci < profile._comps.length; ci++) {
        if (cand.indexOf(profile._comps[ci].n) >= 0) {
          return { ok: 'yes', why: '专业要求含「' + profile._comps[ci].n + '」，你的专业在该复合类目中' };
        }
      }
    }
    if (myComp && /计算机类/.test(cand)) return { ok: 'yes', why: '专业包含计算机类（' + my + '属计算机类）' };
    if (/0809(?!\d)/.test(cand)) {
      if (/电子科学与技术/.test(cand) && !/计算机类/.test(cand)) {
        return { ok: 'no', why: '0809 指电子科学与技术，非计算机类' };
      }
      return myComp
        ? { ok: 'yes', why: '专业代码含 0809（本科目录为计算机类）' }
        : { ok: 'no', why: '0809 为计算机类，你的专业不属于该类' };
    }
    if (myEng && /工学门类|08工学|工学\(08\)|学科门类.*工学/.test(cand)) {
      return { ok: 'yes', why: '专业要求含工学门类（你的专业属工学）' };
    }
    if (/理工/.test(cand)) return { ok: 'maybe', why: '专业要求“理工类”，通常含计算机类，需核对' };
    if (/计算机相关|计算机等|相关专业/.test(cand)) return { ok: 'maybe', why: '专业要求“计算机相关专业”，需向招录机关确认' };
    if (/计算机/.test(cand)) {
      if (/计算机科学与技术|软件工程|网络工程/.test(cand) && !/相关/.test(cand)) {
        return { ok: 'no', why: '只列具体计算机专业，未含你的专业' };
      }
      return { ok: 'maybe', why: '专业要求提及“计算机”，需核对是否含你的专业' };
    }
    return { ok: 'no', why: '专业要求未包含你的专业/类别' };
  }

  function matchPolitical(req, p) {
    var s = norm(req);
    var isMember = p.political === '中共党员' || p.political === '中共预备党员';
    var isLeague = p.political === '共青团员';
    if (s === '不限' || !s) return { ok: true };
    if (s === '中共党员') {
      if (isMember) return { ok: true };
      if (p.futureParty) return { ok: true, warn: '现非党员；入党后可报' };
      return { ok: false, why: '要求中共党员' };
    }
    if (s === '中共党员或共青团员') {
      if (isMember || isLeague) return { ok: true };
      return { ok: false, why: '要求党员或团员' };
    }
    if (s === '共青团员') {
      if (isLeague) return { ok: true };
      if (isMember) return { ok: true, warn: '党员报团员岗，需向招录机关确认' };
      return { ok: false, why: '要求共青团员' };
    }
    if (s === '群众或共青团员') {
      if (isLeague || p.political === '群众') return { ok: true };
      if (isMember) return { ok: true, warn: '党员报“群众或团员”岗，需确认' };
      return { ok: false, why: '要求群众或共青团员' };
    }
    if (s === '群众') {
      if (p.political === '群众') return { ok: true };
      return { ok: false, why: '要求群众身份' };
    }
    return { ok: true, warn: '政治面貌要求特殊，需核对' };
  }

  var GRASS = { '无限制': 0, '一年': 1, '二年': 2, '三年': 3, '四年': 4, '五年以上': 5 };

  function matchGrass(req, p) {
    var s = norm(req);
    if (!s || s === '无限制') return { ok: true };
    var need = GRASS[s];
    if (need == null) return { ok: true, warn: '基层年限要求特殊，需核对' };
    if ((p.grassrootsYears || 0) >= need) return { ok: true };
    return { ok: false, why: '需' + s + '基层工作经历' };
  }

  function matchProject(req, p) {
    var s = norm(req);
    if (!s || s === '无限制') return { ok: true };
    if (p.project && p.project !== '无' && s.indexOf(p.project) >= 0) return { ok: true };
    return { ok: false, why: '限服务基层项目人员' };
  }

  function matchDegree2(req, p) {
    var s = norm(req);
    if (!s || s === '无要求' || s === '不限') return { ok: true };
    if (s === '与最高学历相对应的学位') {
      return p.degree2 ? { ok: true } : { ok: false, why: '需相应学位' };
    }
    if (s === '学士') return p.degree2 === '学士' ? { ok: true } : { ok: false, why: '需学士学位' };
    if (s === '硕士') return p.degree2 === '硕士' ? { ok: true } : { ok: false, why: '需硕士学位' };
    if (s === '博士') return p.degree2 === '博士' ? { ok: true } : { ok: false, why: '需博士学位' };
    return { ok: true, warn: '学位要求特殊，需核对' };
  }

  function compScore(v, flags, examType) {
    var s = 50;
    var q = v.q || 0;
    if (q >= 10) s -= 14; else if (q >= 5) s -= 8; else if (q >= 2) s += 2; else s += 14;

    var hard = 0;
    if (!/不限/.test(norm(v.m))) hard++;
    if (v.pol !== '不限') hard++;
    if (v.gr !== '无限制') hard++;
    if (v.pr !== '无限制') hard++;
    if (flags.indexOf('f') >= 0) hard++;
    if (flags.indexOf('h') >= 0) hard++;
    if (flags.indexOf('c') >= 0) hard++;
    if (flags.indexOf('gm') >= 0 || flags.indexOf('gf') >= 0) hard++;
    s -= hard * 4;

    if (v.r === '5:1') s += 4; else if (v.r === '3:1') s -= 2;
    var hot = { '11': 10, '31': 10, '44': 8, '33': 8, '32': 6, '12': 4 };
    var west = { '54': -8, '63': -8, '64': -8, '65': -8, '62': -6, '53': -6, '52': -6, '45': -6, '15': -6 };
    s += hot[v.pc] || 0;
    s += west[v.pc] || 0;
    if (v.e && v.e.indexOf('行政执法') >= 0) s += 3;
    if (v.s != null && examType !== 'sk') {
      if (v.s >= 130) s += 10;
      else if (v.s >= 120) s += 5;
      else if (v.s <= 105) s -= 8;
    }
    if (v.ratio) {
      s += Math.min(18, Math.round(Math.log(v.ratio + 1) / Math.LN10 * 5));
    }
    return Math.max(5, Math.min(95, Math.round(s)));
  }

  function compLabel(s) {
    if (s <= 35) return '较低';
    if (s <= 55) return '中等';
    if (s <= 75) return '较高';
    return '很高';
  }

  var DEG_LABEL = { 1: '大专', 2: '本科', 3: '硕士研究生', 4: '博士研究生' };

  /* 把一行职位表还原成带字段名的对象 */
  function viewOf(row, D) {
    return {
      code: row[0],
      d: D.d[row[1]], b: D.b[row[2]], p: D.p[row[3]], l: D.l[row[4]], e: D.e[row[5]],
      m: D.m[row[6]], g: D.g[row[7]], g2: D.g2[row[8]], pol: D.pol[row[9]],
      gr: D.gr[row[10]], pr: D.pr[row[11]], r: D.r[row[12]], w: D.w[row[13]],
      o: D.o[row[14]], a: D.a[row[15]], q: row[16], flags: row[17] || '',
      tags: row[18] || '', pc: row[19],
      s: row[20] == null || row[20] === '' ? null : row[20],
      ratio: row[21] == null || row[21] === '' ? null : row[21],
      city: D.city ? (D.city[row[22]] || '') : ''
    };
  }

  /* 评估一个岗位。返回 status: ok / pending / fail */
  function evaluate(row, D, p, examType, ctx) {
    ctx = ctx || {};
    var v = viewOf(row, D);
    var flags = v.flags.split(',').filter(Boolean);
    var fails = [];
    var warns = [];
    var notices = [];

    // 学历
    var range = degreeRange(v.g);
    if (p.degreeLevel < range[0] || p.degreeLevel > range[1]) {
      fails.push('学历：要求「' + v.g + '」，你是' + (DEG_LABEL[p.degreeLevel] || ''));
    }

    // 学位
    var d2 = matchDegree2(v.g2, p);
    if (!d2.ok) fails.push('学位：' + d2.why);
    if (d2.warn) warns.push(d2.warn);

    // 专业
    var mj = matchMajor(v.m, p);
    if (mj.ok === 'no') fails.push('专业：' + mj.why);
    if (mj.ok === 'maybe') warns.push(mj.why);

    // 政治面貌
    var pol = matchPolitical(v.pol, p);
    if (!pol.ok) fails.push('政治面貌：' + pol.why);
    if (pol.warn) warns.push(pol.warn);

    // 基层年限
    var gr = matchGrass(v.gr, p);
    if (!gr.ok) fails.push('基层年限：' + gr.why);
    if (gr.warn) warns.push(gr.warn);

    // 服务基层项目
    var pj = matchProject(v.pr, p);
    if (!pj.ok) fails.push('服务基层项目：限服务基层项目人员');

    // 年份 / 应届
    var examYear = ctx.year || null;
    if (ctx.strictYear && p.fresh && p.gradYear && examYear && examYear < p.gradYear) {
      fails.push('年份：你 ' + p.gradYear + ' 年毕业，' + examYear + ' 年度考试时尚未毕业');
    }
    if (flags.indexOf('f') >= 0) {
      if (!p.fresh) {
        fails.push('应届：该岗位限应届毕业生');
      } else if (ctx.strictYear && examYear && p.gradYear && examYear !== p.gradYear) {
        fails.push('应届：限当年度应届毕业生（你 ' + p.gradYear + ' 年毕业）');
      } else {
        notices.push('限应届毕业生，需在毕业当年报考');
      }
    }

    // 性别
    if (flags.indexOf('gm') >= 0) {
      if (p.gender === '女') fails.push('性别：岗位限男性');
      else if (!p.gender) warns.push('岗位限男性，请核对');
    }
    if (flags.indexOf('gf') >= 0) {
      if (p.gender === '男') fails.push('性别：岗位限女性');
      else if (!p.gender) warns.push('岗位限女性，请核对');
    }
    if (flags.indexOf('gs') >= 0) notices.push('岗位注明适合特定性别，需核对');
    if (flags.indexOf('h') >= 0) warns.push('岗位有户籍/生源要求，需核对备注');
    if (flags.indexOf('c') >= 0) warns.push('岗位要求资格证书/技能证书，需核对');
    if (flags.indexOf('e') >= 0) warns.push('岗位要求相关工作经历，需核对');

    var comp = compScore(v, flags, examType);
    var basis = v.ratio ? 'ratio' : (v.s != null && examType === 'gk' ? 'score' : 'estimate');
    var hit = [];
    if (p.interests && p.interests.length) {
      var tags = v.tags ? v.tags.split(',') : [];
      hit = p.interests.filter(function (i) { return tags.indexOf(i) >= 0; });
    }
    var interest = p.interests && p.interests.length
      ? Math.round(hit.length / p.interests.length * 100) : 0;

    var fit = (mj.ok === 'yes' ? 3 : 2) + (hit.length ? 1 : 0) + (v.q >= 3 ? 1 : 0);
    var status = fails.length ? 'fail' : (warns.length ? 'pending' : 'ok');

    return {
      v: v, fails: fails, warns: warns, notices: notices, status: status,
      comp: comp, compLabel: compLabel(comp), compBasis: basis,
      interest: interest, hitTags: hit, fit: fit,
      majorOk: mj.ok, majorWhy: mj.why,
      hasFresh: flags.indexOf('f') >= 0,
      hasHukou: flags.indexOf('h') >= 0,
      hasCert: flags.indexOf('c') >= 0,
      score: v.s,
      ratio: v.ratio,
      city: v.city
    };
  }

  /* ---------- 单条件试算 ---------- */

  var FIELDS = ['degree', 'degree2', 'major', 'political', 'grass', 'project', 'year', 'fresh', 'gender'];

  /* 单个字段的判定：{ fail, warn }。与 evaluate 里对应段落逐条一致，只算状态不算原因文案 */
  function checkField(name, v, p, ctx) {
    ctx = ctx || {};
    var examYear = ctx.year || null;
    switch (name) {
      case 'degree': {
        var range = degreeRange(v.g);
        return { fail: p.degreeLevel < range[0] || p.degreeLevel > range[1], warn: false };
      }
      case 'degree2': {
        var d2 = matchDegree2(v.g2, p);
        return { fail: !d2.ok, warn: !!d2.warn };
      }
      case 'major': {
        var mj = matchMajor(v.m, p);
        return { fail: mj.ok === 'no', warn: mj.ok === 'maybe' };
      }
      case 'political': {
        var pol = matchPolitical(v.pol, p);
        return { fail: !pol.ok, warn: !!pol.warn };
      }
      case 'grass': {
        var gr = matchGrass(v.gr, p);
        return { fail: !gr.ok, warn: !!gr.warn };
      }
      case 'project': {
        var pj = matchProject(v.pr, p);
        return { fail: !pj.ok, warn: false };
      }
      case 'year':
        return {
          fail: !!(ctx.strictYear && p.fresh && p.gradYear && examYear && examYear < p.gradYear),
          warn: false
        };
      case 'fresh': {
        if (v.flags.split(',').indexOf('f') < 0) return { fail: false, warn: false };
        if (!p.fresh) return { fail: true, warn: false };
        return {
          fail: !!(ctx.strictYear && examYear && p.gradYear && examYear !== p.gradYear),
          warn: false
        };
      }
      case 'gender': {
        var fl = v.flags.split(',');
        var fail = false, warn = false;
        if (fl.indexOf('gm') >= 0) {
          if (p.gender === '女') fail = true; else if (!p.gender) warn = true;
        }
        if (fl.indexOf('gf') >= 0) {
          if (p.gender === '男') fail = true; else if (!p.gender) warn = true;
        }
        return { fail: fail, warn: warn };
      }
    }
    return { fail: false, warn: false };
  }

  /* 一次遍历算出多组「改一个条件」后的可报数量。
     plan: [{ variants: [{ fields: ['degree','degree2'], profile: {...} }] }]
     未被改动的字段沿用当前档案的判定，所以每行只重算被改动的那几个字段。
     返回与 plan 同形的计数：[[{ ok, pending, fail }, ...], ...] */
  function whatIf(rows, D, p, ctx, plan, start, end) {
    ctx = ctx || {};
    if (start == null) start = 0;
    if (end == null) end = rows.length;
    var res = plan.map(function (g) {
      return g.variants.map(function () { return { ok: 0, pending: 0, fail: 0 }; });
    });
    var baseFail = {}, baseWarn = {};
    for (var i = start; i < end; i++) {
      var v = viewOf(rows[i], D);
      var fl = v.flags.split(',');
      var flagWarn = fl.indexOf('h') >= 0 || fl.indexOf('c') >= 0 || fl.indexOf('e') >= 0;
      for (var f = 0; f < FIELDS.length; f++) {
        var c = checkField(FIELDS[f], v, p, ctx);
        baseFail[FIELDS[f]] = c.fail;
        baseWarn[FIELDS[f]] = c.warn;
      }
      for (var g = 0; g < plan.length; g++) {
        var variants = plan[g].variants;
        for (var k = 0; k < variants.length; k++) {
          var over = variants[k].fields || [];
          var vp = variants[k].profile || p;
          var fail = false, warn = flagWarn;
          for (var f2 = 0; f2 < FIELDS.length; f2++) {
            var name = FIELDS[f2];
            if (over.indexOf(name) >= 0) {
              var c2 = checkField(name, v, vp, ctx);
              if (c2.fail) fail = true;
              if (c2.warn) warn = true;
            } else {
              if (baseFail[name]) fail = true;
              if (baseWarn[name]) warn = true;
            }
          }
          var slot = res[g][k];
          if (fail) slot.fail++;
          else if (warn) slot.pending++;
          else slot.ok++;
        }
      }
    }
    return res;
  }

  return {
    viewOf: viewOf,
    checkField: checkField,
    whatIf: whatIf,
    degreeRange: degreeRange,
    matchMajor: matchMajor,
    matchPolitical: matchPolitical,
    compScore: compScore,
    compLabel: compLabel,
    evaluate: evaluate,
    prepare: prepare,
    norm: norm
  };
});
