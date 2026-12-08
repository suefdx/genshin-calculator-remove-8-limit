# 原神养成计算器 - 解除 8 个角色选择上限

一个油猴（Tampermonkey）脚本，增强原神官方[养成计算器](https://act.mihoyo.com/ys/event/calculator/)：

## 功能

- ✅ **解除"最多选 8 个角色"的限制**，可自由选择任意数量的角色
- ✅ **新增「选择全部」按钮**，一键选中全部角色
- ✅ **修复**选择过多角色后图标溢出遮挡"开始计算"按钮的问题
- ✅ **新增「导出计算结果」CSV 按钮**（计算结果弹窗底部），双击可导出原始 JSON（调试用）
- ✅ 导出 CSV 按**材料来源分类**：采集/区域特产、怪物掉落、首领·周本掉落、秘境产出、基础培养、其他
- ✅ **只导出仍缺少的材料**：已满足（库存充足、`lack_num = 0`）的材料不会出现在 CSV 中，汇总与明细两层同步过滤

## 安装

1. 浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展
2. 点击 Tampermonkey 图标 → 添加新脚本
3. 粘贴 [`genshin-calculator-remove-8-limit.user.js`](genshin-calculator-remove-8-limit.user.js) 全部内容并保存
4. 打开/刷新 [原神养成计算器](https://act.mihoyo.com/ys/event/calculator/)

## 使用说明

- 角色选择弹窗左上角会出现「选择全部」按钮
- 点击「开始计算」后，在计算结果弹窗底部会出现「导出计算结果 (CSV)」按钮
- CSV 包含两张表：`汇总`（按来源分类的还需材料总计）与 `明细`（每条仍缺材料所属角色/武器、来源说明、需求量与该材料全局缺口）
- **已满足的材料不会导出**（汇总中 `缺少数量 = 0` 的行、明细中对应的材料行都会被过滤）；若全部材料都已满足，CSV 会给出「所有材料均已满足」提示
- 明细行的「缺少数量」显示的是该材料的**全局缺口**（官方分角色明细里的 `lack_num` 恒为 0，不是真实缺口），请勿按行累加
- 双击导出按钮 = 导出本次计算的原始接口 JSON（用于排查分类问题）

## 工作原理

官方前端在主 bundle 与两个 pc-character chunk 中共 3 处硬编码了 "8 个角色" 上限。脚本通过：

1. Hook `document.createElement` 拦截 webpack chunk 加载，以惰性 src + blob URL 方式注入替换后的代码（文本匹配，不依赖 chunk hash，官网发版不易失效）
2. Hook XHR/fetch 捕获 `/v3/batch_compute` 计算结果
3. 三层来源分类：接口分组 `material_source` 字段 → 分组 `monster`/`map_url` 来源说明 → 社区 [GenshinWikiMap](https://github.com/CMHopeSunshine/GenshinWikiMap) 材料 ID 映射兜底
4. 缺口判定：官方只有**全局汇总层**（`overall_material_consume` 分组的 `consume` 子行 / `overall_consume`）带真实 `lack_num`；分角色明细的 `lack_num` 恒为 0。脚本据此建立「仍缺材料」清单（按材料 ID/名称索引），统一过滤汇总与明细，并把全局缺口回填到明细行的「缺少数量」列

> 本脚本为社区增强工具，与米哈游官方无关。
