// ==UserScript==
// @name         原神养成计算器 - 解除8个角色选择上限
// @namespace    https://act.mihoyo.com/
// @version      1.5.0
// @description  解除原神官方「养成计算器」最多只能选择 8 个角色的限制，可自由选择任意数量的角色；新增「选择全部」按钮与「导出计算结果」按钮；导出仅列出仍缺少的材料（按采集/怪物掉落/秘境分类）
// @author       WorkBuddy
// @match        https://act.mihoyo.com/ys/event/calculator/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  /**
   * 官网前端在 3 处硬编码了 "8 个角色" 的上限：
   *
   * 1) 主 bundle（store 常量，PC/手机端共用）:
   *    var w={ADD:"add",SWITCH:"switch"},_=8,x=Object(a.createGlobalState)(...)
   *    添加角色时判断 selectedCounts !== _，满了弹 "character_limit" 提示
   *
   * 2) pc-character chunk（PC 端选择角色弹窗）:
   *    :8!==v?(h(t,n.type===l.d.CHARACTER_ALL?"ALL":"MY"),e()):...cancel_select
   *
   * 3) pc-character-edit chunk（PC 端编辑页里的选角色弹窗）:
   *    :8!==g?(f(t,n.type===c.d.CHARACTER_ALL?"ALL":"MY"),e()):...cancel_select
   *
   * 加载策略：
   * - 动态创建的 <script>（webpack chunk）：hook document.createElement，
   *   设置 src 时只记录不赋值；元素插入 DOM 时保持"无 src"惰性状态
   *   （不发包、不触发 onload）。补丁内容就绪后一次性赋 blob src，
   *   onload 只在正确时机触发一次。
   * - 解析器插入的 <script>（主 bundle）：移出 DOM（解析器插入的脚本
   *   移出后不会再执行），再把补丁后的代码以内联 <script> 注入执行。
   * - 抓取失败时自动回退为原版脚本，保证页面可用。
   *
   * 附加功能：
   * - UI 修复：已选图标溢出遮挡"开始计算"按钮（注入 CSS 允许换行+滚动）
   * - 「选择全部」按钮：注入到角色选择底部栏，批量点击未选中的角色项
   *   （已选中项的头像带 gt-avatar-selected 类，自动跳过，避免弹出切换框）
   * - 「导出计算结果」按钮：挂钩 XHR/fetch 抓取 /v3/batch_compute、/v2/compute
   *   响应，导出汇总+明细 CSV（UTF-8 BOM，Excel 可直接打开）
   *   v1.5.0：只导出仍缺少的材料（lack_num > 0），已满足的材料不出现；
   *   以全局汇总层的缺口为准过滤汇总与明细两层输出。
   */

  var TAG = '%c[解除8角色上限]';
  var TAG_CSS = 'color:#ffd04b;font-weight:bold';

  var PATCHES = [
    {
      test: /\/bundle_[0-9a-f]+\.js(\?|$)/,
      from: 'SWITCH:"switch"},_=8,x=',
      to: 'SWITCH:"switch"},_=999,x=',
    },
    {
      test: /\/pc-character_[0-9a-f]+\.js(\?|$)/,
      from: ':8!==v?(h(t,n.type===l.d.',
      to: ':v<999?(h(t,n.type===l.d.',
    },
    {
      test: /\/pc-character-edit_[0-9a-f]+\.js(\?|$)/,
      from: ':8!==g?(f(t,n.type===c.d.',
      to: ':g<999?(f(t,n.type===c.d.',
    },
  ];

  var TARGET_RE = /\/(bundle|pc-character|pc-character-edit)_[0-9a-f]+\.js/;
  var JS_MIME_RE = /ecmascript|javascript/i;
  // 计算结果相关接口：批量计算 / 单个计算 / 保存方案详情
  var CAPTURE_URL_MARKS = ['/v3/batch_compute', '/v2/compute', '/v1/avatar_cultivation/detail'];

  function toAbsolute(u) {
    try {
      return new URL(u, location.href).href;
    } catch (e) {
      return u;
    }
  }

  function patchText(text, absUrl) {
    var touched = false;
    for (var i = 0; i < PATCHES.length; i++) {
      var p = PATCHES[i];
      if (p.test.test(absUrl)) {
        touched = true;
        if (text.indexOf(p.from) !== -1) {
          text = text.split(p.from).join(p.to);
          console.info(TAG, TAG_CSS, '已打补丁:', absUrl);
        } else {
          console.warn(TAG, TAG_CSS, '未找到目标代码，官网前端可能已更新，该文件未修改:', absUrl);
        }
      }
    }
    return text;
  }

  var codeCache = new Map();

  function getPatchedCode(absUrl) {
    if (!codeCache.has(absUrl)) {
      var p = fetch(absUrl, { cache: 'force-cache' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          var mime = r.headers.get('content-type') || '';
          if (!JS_MIME_RE.test(mime)) throw new Error('非 JS 内容: ' + mime);
          return r.text();
        })
        .then(function (text) {
          return patchText(text, absUrl);
        });
      codeCache.set(absUrl, p);
    }
    return codeCache.get(absUrl);
  }

  /* ================= 脚本加载补丁 ================= */

  var nativeSrc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
  var hooked = new WeakSet();
  var origCreate = document.createElement.bind(document);

  function makeBlobURL(code) {
    return URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
  }

  function processDynamic(el) {
    try {
      var url = el.src;
      delete el.src;
      if (!url) return;
      var abs = toAbsolute(url);
      if (TARGET_RE.test(abs)) {
        getPatchedCode(abs).then(
          function (code) {
            nativeSrc.set.call(el, makeBlobURL(code));
          },
          function (e) {
            console.warn(TAG, TAG_CSS, '抓取失败，回退为原始脚本:', abs, e);
            nativeSrc.set.call(el, url);
          }
        );
      } else {
        nativeSrc.set.call(el, url);
      }
    } catch (e) {
      console.warn(TAG, TAG_CSS, 'processDynamic 异常:', e);
    }
  }

  document.createElement = function (tag) {
    var el = origCreate.apply(this, arguments);
    try {
      if (typeof tag === 'string' && tag.toLowerCase() === 'script') {
        var pending = '';
        hooked.add(el);
        Object.defineProperty(el, 'src', {
          configurable: true,
          get: function () {
            return pending;
          },
          set: function (v) {
            pending = String(v);
            if (el.isConnected) processDynamic(el);
          },
        });
      }
    } catch (e) {
      console.warn(TAG, TAG_CSS, 'createElement hook 异常:', e);
    }
    return el;
  };

  function handleParserInserted(node) {
    var abs = toAbsolute(node.getAttribute('src') || '');
    if (!TARGET_RE.test(abs)) return;
    node.remove();
    getPatchedCode(abs).then(
      function (code) {
        var s = origCreate('script');
        s.textContent = code;
        (document.body || document.head || document.documentElement).appendChild(s);
        console.info(TAG, TAG_CSS, '已注入补丁后的脚本:', abs);
      },
      function (e) {
        console.warn(TAG, TAG_CSS, '抓取失败，回退为原始脚本:', abs, e);
        (document.body || document.head || document.documentElement).appendChild(node);
      }
    );
  }

  function handleNode(node) {
    if (!node || node.tagName !== 'SCRIPT') return;
    try {
      if (hooked.has(node)) {
        if (node.src && !node.getAttribute('src')) {
          processDynamic(node);
        }
        return;
      }
      handleParserInserted(node);
    } catch (e) {
      console.warn(TAG, TAG_CSS, 'handleNode 异常:', e);
    }
  }

  var observer = new MutationObserver(function (mutations) {
    try {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          handleNode(added[j]);
        }
      }
      scheduleEnsureButtons();
    } catch (e) {
      console.warn(TAG, TAG_CSS, 'observer 异常:', e);
    }
  });

  observer.observe(document, { childList: true, subtree: true });

  /* ================= UI 修复：图标溢出遮挡"开始计算"按钮 ================= */

  var FIX_CSS = [
    '.character-edit .bottom-action .left .characters {',
    '  flex-wrap: wrap !important;',
    '  align-content: flex-start !important;',
    '  align-items: flex-start !important;',
    '  min-width: 0 !important;',
    '  max-height: calc(88 * var(--gpx)) !important;',
    '  overflow-y: auto !important;',
    '  overflow-x: hidden !important;',
    '}',
    '.character-edit .bottom-action .left .characters > .character,',
    '.character-edit .bottom-action .left .characters > .add {',
    '  margin-bottom: calc(8 * var(--gpx)) !important;',
    '}',
  ].join('\n');

  function injectFixCSS() {
    if (injectFixCSS.done) return;
    var root = document.head || document.documentElement;
    if (!root) return;
    var style = origCreate('style');
    style.setAttribute('data-gs-calc-fix', 'remove-8-limit');
    style.textContent = FIX_CSS;
    root.appendChild(style);
    injectFixCSS.done = true;
    console.info(TAG, TAG_CSS, '已注入 UI 修复样式（已选图标换行 + 滚动）');
  }

  injectFixCSS();
  document.addEventListener('DOMContentLoaded', injectFixCSS);

  /* ================= 「选择全部」按钮 ================= */

  var BTN_STYLE =
    'margin-right:12px;padding:9px 18px;border-radius:6px;border:1px solid #d3bc8e;' +
    'background:rgba(211,188,142,.12);color:#ece5d8;cursor:pointer;font-size:14px;line-height:1;' +
    'white-space:nowrap;user-select:none;flex-shrink:0;';

  function isAvatarSelected(item) {
    var av = item.querySelector('.gt-avatar');
    if (!av) return false;
    return (
      av.classList.contains('gt-avatar-selected') ||
      !!av.querySelector('.gt-avatar-selected-light, .gt-avatar-selected-dark')
    );
  }

  function findViewRoot(bar) {
    var el = bar;
    while (el && el !== document.body) {
      if (el.querySelector && el.querySelector('.characters-container')) return el;
      el = el.parentElement;
    }
    return null;
  }

  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  async function runSelectAll(bar, btn) {
    var root = findViewRoot(bar);
    if (!root) {
      alert('未找到角色列表，请确认当前处于角色选择界面');
      return;
    }
    var container = root.querySelector('.characters-container');
    var clicked = new WeakSet();
    var added = 0;
    var step = 0;
    btn.disabled = true;
    try {
      while (step++ < 500) {
        var items = container.querySelectorAll('.character-item');
        var target = null;
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (clicked.has(it)) continue;
          if (isAvatarSelected(it)) continue;
          target = it;
          break;
        }
        if (!target) break;
        clicked.add(target);
        target.click();
        added++;
        btn.textContent = '选择中 ' + added;
        await sleep(25);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = '已选 ' + added + ' 个 · 再点可补选';
      setTimeout(function () {
        btn.textContent = '选择全部';
      }, 2500);
    }
    console.info(TAG, TAG_CSS, '选择全部完成，本轮点击', added, '项');
  }

  function ensureButtons() {
    // 在每个"角色选择视图"的底部栏中注入按钮（独立选择页 + 选择弹窗共用结构）
    var bars = document.querySelectorAll('.bottom-inner, .bottom-content');
    for (var i = 0; i < bars.length; i++) {
      var bar = bars[i];
      if (bar.getAttribute('data-gs-select-all')) continue;
      var root = findViewRoot(bar);
      if (!root) continue;
      if (!root.querySelector('.characters-container .character-item')) continue;
      bar.setAttribute('data-gs-select-all', '1');
      var btn = origCreate('button');
      btn.type = 'button';
      btn.textContent = '选择全部';
      btn.title = '一键选中当前列表中的所有角色（脚本提供）';
      btn.style.cssText = BTN_STYLE;
      btn.addEventListener('click', function (e) {
        runSelectAll(e.currentTarget.parentElement, e.currentTarget);
      });
      // 插到原有"确认"按钮之前
      var confirmBtn = bar.querySelector('button');
      if (confirmBtn && confirmBtn !== btn) {
        bar.insertBefore(btn, confirmBtn);
      } else {
        bar.appendChild(btn);
      }
    }
  }

  var ensureTimer = null;
  function scheduleEnsureButtons() {
    if (ensureTimer) return;
    ensureTimer = setTimeout(function () {
      ensureTimer = null;
      try {
        ensureButtons();
      } catch (e) {
        console.warn(TAG, TAG_CSS, '注入按钮异常:', e);
      }
    }, 150);
  }

  document.addEventListener('DOMContentLoaded', function () {
    ensureButtons();
  });

  /* ================= 「导出计算结果」按钮 ================= */

  /**
   * 计算结果数据捕获。相关接口：
   * - POST /event/toolcomsrv/calculator/v3/batch_compute（多角色批量，主要来源）
   * - POST /event/toolcomsrv/calculator/v2/compute（单个计算）
   * - GET  /event/toolcomsrv/calculator/v1/avatar_cultivation/detail（保存方案详情）
   * 响应 data 关键字段：
   *   overall_material_consume  材料汇总列表
   *   overall_consume           总消耗（含摩拉/经验书等基础材料）
   *   items / single_role_result  分角色结果（各项含 overall_consume / avatar_consume 等子列表）
   *   avatar_consume / avatar_skill_consume / weapon_consume（detail 接口）
   * 材料条目: { id, name, num, lack_num, ... } 或含 consume 嵌套
   */
  var latestDetail = null;

  function findDetailObject(value, depth) {
    if (!value || depth > 6) return null;
    if (typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) {
        var hit = findDetailObject(value[i], depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (value.overall_material_consume || value.avatar_consume || (value.overall_consume && value.items)) {
      return value;
    }
    for (var k in value) {
      if (Object.prototype.hasOwnProperty.call(value, k)) {
        var hit2 = findDetailObject(value[k], depth + 1);
        if (hit2) return hit2;
      }
    }
    return null;
  }

  function captureDetail(json) {
    try {
      var d = findDetailObject(json, 0);
      if (!d) return;
      latestDetail = d;
      updateExportBtn();
      console.info(TAG, TAG_CSS, '已捕获计算结果数据，可点击右下角"导出计算结果"');
    } catch (e) {
      console.warn(TAG, TAG_CSS, '捕获计算结果异常:', e);
    }
  }

  function matchCaptureURL(url) {
    url = String(url || '');
    for (var i = 0; i < CAPTURE_URL_MARKS.length; i++) {
      if (url.indexOf(CAPTURE_URL_MARKS[i]) !== -1) return true;
    }
    return false;
  }

  // XHR 钩子（axios 走 XMLHttpRequest）
  var origXHROpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__wbUrl = String(url || '');
    return origXHROpen.apply(this, arguments);
  };
  var origXHRSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    if (matchCaptureURL(xhr.__wbUrl)) {
      xhr.addEventListener('load', function () {
        try {
          captureDetail(JSON.parse(xhr.responseText));
        } catch (e) {}
      });
    }
    return origXHRSend.apply(this, arguments);
  };

  // fetch 钩子（兜底）
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var p = origFetch.apply(this, arguments);
      if (matchCaptureURL(url)) {
        p.then(function (r) {
          r.clone()
            .text()
            .then(function (t) {
              try {
                captureDetail(JSON.parse(t));
              } catch (e) {}
            });
        }).catch(function () {});
      }
      return p;
    };
  }

  var exportBtn = null;

  function updateExportBtn() {
    if (!exportBtn) return;
    exportBtn.style.display = latestDetail ? 'flex' : 'none';
  }

  function csvCell(v) {
    v = String(v == null ? '' : v);
    if (/[",\n]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  // 材料来源分类。
  // 官方计算接口（v3/batch_compute、v2/compute）的响应不含 material_source 等来源字段，
  // 因此这里内置一份"材料ID → 获取途径"映射（数据源自社区 wiki 材料库，按游戏内 ID 分段整理），
  // 未收录的新材料用 ID 段与名称规则兜底，保证 新地区材料 也能正确归类。
  var SOURCE_LABELS = {
    C: '采集/区域特产',
    M: '怪物掉落',
    B: '首领·周本掉落',
    S: '秘境产出',
    A: '基础培养',
    O: '其他',
  };
  var SOURCE_ORDER = ['采集/区域特产', '怪物掉落', '首领·周本掉落', '秘境产出', '基础培养', '其他'];

  // 精简版材料库（材料ID → 分类代码），key 含义见 SOURCE_LABELS
  var MAT_CAT_DATA = {
    A: '202 104001 104002 104003 104011 104012 104013 104319 101001 101002 101003 101004 101006 101008 101009',
    B: '104101 104102 104103 104104 104111 104112 104113 104114 104121 104122 104123 104124 104131 104132 104133 104134 104141 104142 104143 104144 104151 104152 104153 104154 104161 104162 104163 104164 104171 104172 104173 104174 113001 113002 113003 113004 113005 113006 113007 113008 113009 113010 113011 113012 113013 113014 113015 113016 113017 113018 113019 113020 113022 113023 113024 113025 113026 113027 113028 113029 113030 113031 113032 113033 113034 113035 113036 113037 113038 113039 113040 113041 113042 113043 113044 113045 113046 113047 113048 113049 113050 113051 113052 113053 113054 113055 113056 113057 113058',
    C: '100021 100022 100023 100024 100025 100027 100028 100029 100030 100031 100033 100034 100055 100056 100057 100058 101201 101202 101203 101204 101205 101206 101207 101208 101209 101213 101214 101215 101217 101220 101222 101223 101224 101225 101232 101233 101235 101236 101237 101238 101239 101240 101241',
    M: '112002 112003 112004 112005 112006 112007 112008 112009 112010 112011 112012 112013 112014 112015 112016 112017 112018 112019 112020 112021 112022 112023 112024 112025 112026 112027 112028 112029 112030 112031 112032 112033 112034 112035 112036 112037 112038 112039 112040 112041 112042 112043 112044 112045 112046 112047 112048 112049 112050 112051 112052 112053 112054 112055 112056 112057 112058 112059 112060 112061 112062 112063 112064 112065 112066 112067 112068 112069 112070 112071 112072 112073 112074 112075 112076 112077 112078 112079 112080 112081 112082 112083 112084 112085 112086 112087 112088 112089 112090 112091 112092 112093 112094 112095 112096 112097',
    S: '104301 104302 104303 104304 104305 104306 104307 104308 104309 104310 104311 104312 104313 104314 104315 104316 104317 104318 104320 104321 104322 104323 104324 104325 104326 104327 104328 104329 104330 104331 104332 104333 104334 104335 104336 104337 104338 104339 104340 104341 104342 104343 104344 104345 104346 114001 114002 114003 114004 114005 114006 114007 114008 114009 114010 114011 114012 114013 114014 114015 114016 114017 114018 114019 114020 114021 114022 114023 114024 114025 114026 114027 114028 114029 114030 114031 114032 114033 114034 114035 114036 114037 114038 114039 114040 114041 114042 114043 114044 114045 114046 114047 114048 114049 114050 114051 114052 114053 114054 114055 114056 114057 114058 114059 114060',
  };

  // 构建 {材料ID: 分类标签} 查询表
  var MAT_CAT_LOOKUP = {};
  Object.keys(MAT_CAT_DATA).forEach(function (code) {
    MAT_CAT_DATA[code]
      .split(' ')
      .forEach(function (id) {
        MAT_CAT_LOOKUP[id] = SOURCE_LABELS[code];
      });
  });

  // 兜底：按游戏内材料 ID 分段归类（覆盖库中未收录的新地区材料）
  function fallbackCategory(id) {
    if (id >= 112000 && id < 113000) return SOURCE_LABELS.M; // 怪物掉落
    if (id >= 113000 && id < 114000) return SOURCE_LABELS.B; // 首领/周本
    if (id >= 104101 && id < 104200) return SOURCE_LABELS.B; // 突破宝石
    if (id >= 104300 && id < 104400) return SOURCE_LABELS.S; // 天赋书
    if (id >= 114000 && id < 115000) return SOURCE_LABELS.S; // 武器突破
    if ((id >= 100021 && id <= 100058) || (id >= 101200 && id < 101300)) {
      return SOURCE_LABELS.C; // 区域特产（含新地区）
    }
    return null;
  }

  function classifyMaterial(m) {
    // 0) 接口若某天直接返回来源枚举，优先采用（官网枚举 MT_*）
    var src = findSourceKey(m);
    if (src === 'MT_SPECIAL') return SOURCE_LABELS.A; // 摩拉/经验书等基础材料
    if (src === 'MT_MONSTER') return SOURCE_LABELS.M;
    if (src === 'MT_DUNGEON' || src === 'MT_WEEKLY_DUNGEON') return SOURCE_LABELS.S;
    if (src === 'MT_WORLD') return SOURCE_LABELS.C;
    if (src) return SOURCE_LABELS.O;
    // 1) 内置材料库
    var id = m.id != null ? String(m.id) : null;
    if (id && MAT_CAT_LOOKUP[id]) return MAT_CAT_LOOKUP[id];
    // 2) ID 段兜底
    var n = m.id != null ? Number(m.id) : NaN;
    if (!isNaN(n)) {
      var hit = fallbackCategory(n);
      if (hit) return hit;
    }
    // 3) 名称规则兜底（「XX」的教导/指引/哲学 = 天赋书）
    var name = typeof m.name === 'string' ? m.name : '';
    if (/「[^」]+」的(教导|指引|哲学)$/.test(name)) return SOURCE_LABELS.S;
    if (name === '智识之冕') return SOURCE_LABELS.A;
    return SOURCE_LABELS.O;
  }

  function findSourceKey(m) {
    if (m.material_source) return m.material_source;
    if (m.monster || m.dungeon_calendar) {
      if (m.monster) return 'MT_MONSTER';
      return m.dungeon_calendar.weekly_dungeon || m.dungeon_calendar.weekly ? 'MT_WEEKLY_DUNGEON' : 'MT_DUNGEON';
    }
    // 深度查找：consume 子行或一层嵌套对象里可能带 material_source
    if (Array.isArray(m.consume)) {
      for (var i = 0; i < m.consume.length; i++) {
        var r = m.consume[i];
        if (r && typeof r === 'object' && r.material_source) return r.material_source;
      }
    }
    for (var k in m) {
      if (Object.prototype.hasOwnProperty.call(m, k)) {
        var v = m[k];
        if (v && typeof v === 'object' && !Array.isArray(v) && v.material_source) {
          return v.material_source;
        }
      }
    }
    return null;
  }

  function sourceLabel(m) {
    return classifyMaterial(m);
  }

  // 把"材料列表"展开为 CSV 明细行。
  // 官网口径：列表项是"分组"对象，材料名/图标/来源/数量都在分组上（t.name/t.lack_num/
  // t.material_source），consume 数组只是每个角色/来源的子明细（其 name 不是材料名）。
  // 因此：有 consume 的分组输出为 1 行（名称取分组，数量优先分组值，否则对子行求和）；
  // 扁平条目直接取自身字段。
  function groupNum(m) {
    if (typeof m.num === 'number') return m.num;
    if (Array.isArray(m.consume)) {
      return m.consume.reduce(function (s, r) {
        return s + (r && typeof r.num === 'number' ? r.num : 0);
      }, 0);
    }
    return 0;
  }

  function groupLack(m) {
    if (typeof m.lack_num === 'number') return m.lack_num;
    if (Array.isArray(m.consume)) {
      return m.consume.reduce(function (s, r) {
        return s + (r && typeof r.lack_num === 'number' ? r.lack_num : 0);
      }, 0);
    }
    return 0;
  }

  // 来源分组（overall_material_consume 的条目）的"来源说明"
  function groupSourceDetail(g) {
    if (g.monster && g.monster.monster_name) return '怪物·' + g.monster.monster_name;
    if (g.dungeon_calendar && g.dungeon_calendar.dungeon_name) {
      return '秘境·' + g.dungeon_calendar.dungeon_name;
    }
    if (g.material_source === 'MT_WORLD') return '大世界采集';
    return '';
  }

  function groupSrcToLabel(g) {
    var s = g.material_source;
    if (s === 'MT_MONSTER') return SOURCE_LABELS.M;
    if (s === 'MT_DUNGEON' || s === 'MT_WEEKLY_DUNGEON') return SOURCE_LABELS.S;
    if (s === 'MT_WORLD') return SOURCE_LABELS.C;
    if (s === 'MT_SPECIAL') return SOURCE_LABELS.A;
    return SOURCE_LABELS.O;
  }

  // 判断是否为"来源分组"条目（overall_material_consume）：带 material_source 或
  // avatars/weapons 字段，材料本身在 consume 子行里（一个分组可含多个材料）
  function isSourceGroup(m) {
    return !!(m.material_source || m.avatars || m.weapons);
  }

  function classifyRow(r, fallbackLabel) {
    if (r && r.id != null) return classifyMaterial(r);
    return fallbackLabel || SOURCE_LABELS.O;
  }

  // 全局「仍缺材料」清单：只收 lack_num > 0 的材料。
  // 关键：官方接口里分角色明细（items[].xxx_consume）的 lack_num 恒为 0，
  //       那是各角色各自的消耗量而非缺口；真正的缺口只存在于全局汇总层
  //       （overall_material_consume 分组的 consume 子行 / 顶层 overall_consume）。
  //       因此必须用全局层判定「哪些材料还缺」，再拿去过滤明细行。
  function collectNeedMap(detail, srcGroups, srcDetailById) {
    var byId = {};
    var byName = {};
    var list = [];
    var seen = {};
    var total = 0; // 全局层材料条目总数（用于区分「全部已满足」与「响应结构异常」）

    function add(r, label, srcDetail) {
      if (!r || typeof r !== 'object') return;
      total++;
      var lack = groupLack(r);
      if (!(lack > 0)) return; // 已满足的材料：不进清单
      var name = r.name || 'ID ' + (r.id != null ? r.id : '?');
      var key = r.id != null ? 'i' + r.id : 'n' + name;
      if (seen[key]) return; // 同一材料可能同时出现在多个列表，去重
      seen[key] = 1;
      var item = {
        id: r.id,
        name: name,
        num: groupNum(r),
        lack: lack,
        label: label || classifyMaterial(r),
        srcDetail: srcDetail || (r.id != null ? srcDetailById[r.id] : '') || '',
      };
      if (r.id != null) byId[r.id] = item;
      byName[name] = item;
      list.push(item);
    }

    // 只取「全局汇总层」的单一权威视图，绝不混入分角色条目：
    //   - overall_material_consume 的分组 consume 子行（自带 material_source，优先）
    //   - 顶层 overall_consume（没有分组时的兜底）
    // 注意 single_role_result[0] 是嵌套的完整结果（内部还有 overall_consume），
    // items[].xxx_consume 的 lack_num 恒为 0，两者都不能参与缺口判定。
    var globalRows = [];
    srcGroups.forEach(function (g) {
      if (!g || typeof g !== 'object' || !isSourceGroup(g)) return;
      (g.consume || []).forEach(function (r) {
        globalRows.push({ r: r, label: classifyRow(r, groupSrcToLabel(g)), srcDetail: groupSourceDetail(g) });
      });
    });
    if (!globalRows.length && Array.isArray(detail.overall_consume)) {
      detail.overall_consume.forEach(function (r) {
        globalRows.push({ r: r, label: null, srcDetail: '' });
      });
    }
    globalRows.forEach(function (e) {
      add(e.r, e.label, e.srcDetail);
    });
    return { byId: byId, byName: byName, list: list, total: total };
  }

  // 明细行 → 全局缺口条目（按 id 优先，名称兜底）
  function needOf(needMap, r) {
    if (!needMap || !r || typeof r !== 'object') return null;
    if (r.id != null && needMap.byId[r.id]) return needMap.byId[r.id];
    var name =
      r.name ||
      (Array.isArray(r.consume) && r.consume[0] && r.consume[0].name) ||
      '';
    return name ? needMap.byName[name] : null;
  }

  function pushMaterialRows(list, cat, owner, lines, srcDetailById, needMap) {
    if (!Array.isArray(list)) return;
    list.forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      if (isSourceGroup(m)) {
        // 来源分组：展开 consume 子行，每个子行是一条独立的材料
        var srcDetail = groupSourceDetail(m);
        var gLabel = groupSrcToLabel(m);
        (m.consume || []).forEach(function (r) {
          if (!r || typeof r !== 'object') return;
          var need = needOf(needMap, r);
          if (needMap && !need) return; // 已满足 → 不显示
          if (srcDetail && r.id != null && srcDetailById && !srcDetailById[r.id]) {
            srcDetailById[r.id] = srcDetail;
          }
          var name = r.name || 'ID ' + (r.id != null ? r.id : '?');
          var label = classifyRow(r, gLabel);
          lines.push(
            [label, cat, owner, name, srcDetail, groupNum(r), need ? need.lack : groupLack(r)]
              .map(csvCell)
              .join(',')
          );
        });
        return;
      }
      var need = needOf(needMap, m);
      if (needMap && !need) return; // 已满足 → 不显示
      var grouped = Array.isArray(m.consume) && m.consume.length > 0;
      var name =
        m.name ||
        (grouped && m.consume[0] && m.consume[0].name) ||
        'ID ' + (m.id != null ? m.id : '?');
      var src = sourceLabel(m);
      var detail = srcDetailById && m.id != null ? srcDetailById[m.id] || '' : '';
      lines.push(
        [src, cat, owner, name, detail, groupNum(m), need ? need.lack : groupLack(m)]
          .map(csvCell)
          .join(',')
      );
    });
  }

  // 仅聚合（不产出明细行）。汇总必须只从单一来源累加，避免多列表重复计数。
  function collectAgg(list, agg, groupSrcLabel) {
    if (!Array.isArray(list)) return;
    list.forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      if (isSourceGroup(m)) {
        var gLabel = groupSrcToLabel(m);
        (m.consume || []).forEach(function (r) {
          aggRow(r, agg, groupSrcLabel || gLabel);
        });
        return;
      }
      aggRow(m, agg, groupSrcLabel);
    });
  }

  function aggRow(r, agg, fallbackLabel) {
    if (!r || typeof r !== 'object') return;
    var name = r.name || 'ID ' + (r.id != null ? r.id : '?');
    var label = classifyRow(r, fallbackLabel);
    var byCat = agg[label] || (agg[label] = {});
    var a = byCat[name] || (byCat[name] = { num: 0, lack: 0 });
    a.num += groupNum(r);
    a.lack += groupLack(r);
  }

  // overall_material_consume 可能是数组，也可能是按来源分类的对象（{MT_WORLD:[...],...}）
  function normalizeMaterialList(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) {
        if (Array.isArray(v[k])) out = out.concat(v[k]);
        else if (v[k] && typeof v[k] === 'object') out.push(v[k]);
      });
      return out;
    }
    return null;
  }

  // 解析分角色条目的"对象"名称：角色名/武器名可能挂在多个候选位置
  function resolveOwner(item, idx) {
    var cands = [];
    var push = function (s) {
      if (typeof s === 'string' && s.trim()) cands.push(s.trim());
    };
    push(item.name);
    if (item.avatar && typeof item.avatar === 'object') push(item.avatar.name);
    if (item.weapon && typeof item.weapon === 'object') push(item.weapon.name);
    if (Array.isArray(item.avatars) && item.avatars[0]) {
      push(item.avatars[0].name);
      if (item.avatars[0].avatar && typeof item.avatars[0].avatar === 'object') {
        push(item.avatars[0].avatar.name);
      }
    }
    if (Array.isArray(item.weapons) && item.weapons[0]) {
      var w0 = item.weapons[0];
      push(w0.name || (w0.weapon && w0.weapon.name));
    }
    // 兜底：从该条目各消耗列表的 consume 子行名里收集唯一名（单角色明细里通常就是角色名）
    var names = {};
    [
      'overall_consume',
      'avatar_consume',
      'avatar_skill_consume',
      'weapon_consume',
      'available_material',
    ].forEach(function (key) {
      var list = item[key];
      if (!Array.isArray(list)) return;
      list.forEach(function (m) {
        if (!m || !Array.isArray(m.consume)) return;
        m.consume.forEach(function (r) {
          if (r && typeof r.name === 'string' && r.name.trim()) names[r.name.trim()] = 1;
        });
      });
    });
    var uniq = Object.keys(names);
    if (uniq.length === 1) push(uniq[0]);
    if (cands.length) return cands[0];
    return '对象' + (idx + 1);
  }

  function aggHasContent(agg) {
    return SOURCE_ORDER.some(function (k) {
      return k !== '其他' && agg[k] && Object.keys(agg[k]).length;
    }) || Object.keys(agg).length > 0;
  }

  function buildCSV(detail) {
    var lines = ['来源分类,养成分类,对象,材料,来源说明,需要数量,缺少数量'];

    // 0) 解析"材料汇总"来源分组 + 构建「材料 → 来源说明」映射
    var srcDetailById = {};
    var srcGroups = normalizeMaterialList(detail.overall_material_consume) || [];
    srcGroups.forEach(function (g) {
      if (!g || typeof g !== 'object' || !isSourceGroup(g)) return;
      var srcDetail = groupSourceDetail(g);
      if (!srcDetail) return;
      (g.consume || []).forEach(function (r) {
        if (r && r.id != null && !srcDetailById[r.id]) srcDetailById[r.id] = srcDetail;
      });
    });

    // 1) 全局「仍缺材料」清单（唯一权威口径）
    //    total===0 表示响应结构异常（拿不到全局层缺口），此时关闭过滤，避免误导出空表
    var needMap = collectNeedMap(detail, srcGroups, srcDetailById);
    var filterOn = needMap.total > 0;
    var filter = filterOn ? needMap : null;
    if (filterOn) {
      console.info(TAG, TAG_CSS, '仍缺材料', needMap.list.length, '/', needMap.total, '项');
    }

    // 2) 汇总：沿用原有聚合逻辑（按材料合计需要/缺少），但只输出仍缺少的材料
    var agg = {};
    if (srcGroups.length) {
      srcGroups.forEach(function (g) {
        collectAgg([g], agg);
      });
    }
    if (!aggHasContent(agg)) {
      agg = {};
      var ownerItems = [].concat(detail.items || [], detail.single_role_result || []);
      ownerItems.forEach(function (item) {
        if (item && typeof item === 'object') collectAgg(item.overall_consume, agg);
      });
    }
    if (!aggHasContent(agg)) {
      agg = {};
      ['overall_consume', 'avatar_consume', 'avatar_skill_consume', 'weapon_consume'].forEach(
        function (key) {
          collectAgg(detail[key], agg);
        }
      );
    }

    // 3) 明细：分角色/武器（items / single_role_result）
    //    needMap 过滤掉已满足的材料；「缺少数量」列回填该材料的全局缺口
    //    （分角色明细自身的 lack_num 恒为 0，不是缺口）
    var ownerItems = [].concat(detail.items || [], detail.single_role_result || []);
    ownerItems.forEach(function (item, gi) {
      if (!item || typeof item !== 'object') return;
      var owner = resolveOwner(item, gi);
      [
        ['avatar_consume', '角色升级'],
        ['avatar_skill_consume', '角色天赋'],
        ['weapon_consume', '武器消耗'],
        ['reliquary_consume', '圣遗物消耗'],
      ].forEach(function (sec) {
        if (Array.isArray(item[sec[0]])) {
          pushMaterialRows(item[sec[0]], sec[1], owner, lines, srcDetailById, filter);
        }
      });
    });

    // 4) 兜底：没有分角色明细（单角色计算等场景）时，导出顶层列表
    if (!ownerItems.length) {
      [
        ['avatar_consume', '角色升级'],
        ['avatar_skill_consume', '角色天赋'],
        ['weapon_consume', '武器消耗'],
        ['reliquary_consume', '圣遗物消耗'],
      ].forEach(function (sec) {
        if (Array.isArray(detail[sec[0]])) {
          pushMaterialRows(detail[sec[0]], sec[1], '全部', lines, srcDetailById, filter);
        }
      });
      if (srcGroups.length) {
        pushMaterialRows(srcGroups, '材料汇总', '全部', lines, srcDetailById, filter);
      }
    }

    // 5) 汇总区输出：按获取途径分类，仅列出仍缺少的材料（整类全满足则跳过该类）
    var out = ['=== 汇总（按获取途径分类 · 仅列出仍缺少的材料） ==='];
    var shown = 0;
    SOURCE_ORDER.forEach(function (src) {
      var byName = agg[src];
      if (!byName) return;
      var rows = [];
      Object.keys(byName).forEach(function (name) {
        var a = byName[name];
        if (filterOn && !(a.lack > 0)) return; // 已满足 → 不显示
        rows.push([csvCell(name), a.num, a.lack].join(','));
      });
      if (!rows.length) return;
      out.push('--- ' + src + ' ---');
      out.push('材料,需要数量,缺少数量');
      out = out.concat(rows);
      shown += rows.length;
      out.push('');
    });
    if (!shown) {
      out.push(filterOn ? '（所有材料均已满足，无缺少材料）' : '（无可汇总的材料）');
      out.push('');
    }
    out.push(
      filterOn
        ? '=== 明细（仅列出仍缺少的材料；缺少数量为该材料全局缺口） ==='
        : '=== 明细 ==='
    );
    out = out.concat(lines);
    return '\uFEFF' + out.join('\r\n');
  }

  function exportResult() {
    if (!latestDetail) {
      alert('还没有可导出的计算结果，请先完成一次"开始计算"');
      return;
    }
    var csv = buildCSV(latestDetail);
    var d = new Date();
    var pad = function (n) {
      return (n < 10 ? '0' : '') + n;
    };
    var fname =
      '原神养成计算_' +
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      '_' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      pad(d.getSeconds()) +
      '.csv';
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = origCreate('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
    console.info(TAG, TAG_CSS, '已导出:', fname);
  }

  // 调试：双击导出按钮 = 导出捕获的原始响应 JSON（用于排查数据结构问题）
  function exportRawJSON() {
    if (!latestDetail) {
      alert('还没有可导出的计算结果');
      return;
    }
    var d = new Date();
    var pad = function (n) {
      return (n < 10 ? '0' : '') + n;
    };
    var fname =
      '原神养成计算_原始数据_' +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      '_' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      pad(d.getSeconds()) +
      '.json';
    var blob = new Blob([JSON.stringify(latestDetail, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    var a = origCreate('a');
    a.href = URL.createObjectURL(blob);
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
    console.info(TAG, TAG_CSS, '已导出原始数据:', fname);
  }

  function injectExportBtn() {
    if (exportBtn) return;
    exportBtn = origCreate('button');
    exportBtn.type = 'button';
    exportBtn.textContent = '导出计算结果';
    exportBtn.title =
      '单击：导出仍缺少的材料（汇总+明细 CSV）；双击：导出原始数据 JSON（脚本提供）';
    exportBtn.style.cssText =
      'position:fixed;right:24px;bottom:96px;z-index:2147483000;display:none;' +
      'align-items:center;padding:10px 18px;border-radius:8px;border:1px solid #d3bc8e;' +
      'background:#26221d;color:#ece5d8;cursor:pointer;font-size:14px;font-weight:600;' +
      'box-shadow:0 4px 14px rgba(0,0,0,.35);';
    // 单击导出 CSV，双击导出原始 JSON：单击延迟触发，双击时取消单击
    var clickTimer = null;
    exportBtn.addEventListener('click', function () {
      if (clickTimer) return;
      clickTimer = setTimeout(function () {
        clickTimer = null;
        exportResult();
      }, 260);
    });
    exportBtn.addEventListener('dblclick', function () {
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
      }
      exportRawJSON();
    });
    (document.body || document.documentElement).appendChild(exportBtn);
    console.info(TAG, TAG_CSS, '导出按钮已就绪（完成一次计算后出现）');
  }

  function tryInjectExportBtn() {
    if (exportBtn) return;
    if (document.body) injectExportBtn();
  }

  tryInjectExportBtn();
  document.addEventListener('DOMContentLoaded', function () {
    tryInjectExportBtn();
    ensureButtons();
  });

  console.info(TAG, TAG_CSS, 'v1.5.0 已启动：解除8角色上限 + 选择全部 + 导出计算结果（仅缺少材料·按获取途径分类）');
})();
