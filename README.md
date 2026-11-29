# 原神养成计算器 - 解除 8 个角色选择上限

一个油猴（Tampermonkey）脚本，增强原神官方[养成计算器](https://act.mihoyo.com/ys/event/calculator/)：

## 功能

- ✅ **解除"最多选 8 个角色"的限制**，可自由选择任意数量的角色
- ✅ **新增「选择全部」按钮**，一键选中全部角色
- ✅ **修复**选择过多角色后图标溢出遮挡"开始计算"按钮的问题
- ✅ **新增「导出计算结果」CSV 按钮**（计算结果弹窗底部），双击可导出原始 JSON（调试用）
- ✅ 导出 CSV 按**材料来源分类**：采集/区域特产、怪物掉落、首领·周本掉落、秘境产出、基础培养、其他

## 安装

1. 浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展
2. 点击 Tampermonkey 图标 → 添加新脚本
3. 粘贴 [`genshin-calculator-remove-8-limit.user.js`](genshin-calculator-remove-8-limit.user.js) 全部内容并保存
4. 打开/刷新 [原神养成计算器](https://act.mihoyo.com/ys/event/calculator/)

## 使用说明

- 角色选择弹窗左上角会出现「选择全部」按钮
- 点击「开始计算」后，在计算结果弹窗底部会出现「导出计算结果 (CSV)」按钮
- CSV 包含两张表：`汇总`（按来源分类的还需材料总计）与 `明细`（每条材料的需求量/已有量/还需量、所属角色或武器、来源说明）
- 双击导出按钮 = 导出本次计算的原始接口 JSON（用于排查分类问题）

## 工作原理

官方前端在主 bundle 与两个 pc-character chunk 中共 3 处硬编码了 "8 个角色" 上限。脚本通过：

1. Hook `document.createElement` 拦截 webpack chunk 加载，以惰性 src + blob URL 方式注入替换后的代码（文本匹配，不依赖 chunk hash，官网发版不易失效）
2. Hook XHR/fetch 捕获 `/v3/batch_compute` 计算结果
3. 三层来源分类：接口分组 `material_source` 字段 → 分组 `monster`/`map_url` 来源说明 → 社区 [GenshinWikiMap](https://github.com/CMHopeSunshine/GenshinWikiMap) 材料 ID 映射兜底

> 本脚本为社区增强工具，与米哈游官方无关。
