<script setup lang="ts">
import { useData } from 'vitepress'
import books from '../../../../books.json'
import contentStats from '../../../../content-stats.json'
import { categoryStats, formatMinutes, splitDuration } from '../statsCore.mjs'

const { site } = useData()
const base = site.value.base

// 数据构建期冻结（与 HomePage 同口径）：两侧合计即全部书目，计数不会打架
const stats = categoryStats(books)

const summary = [
  { label: '总书籍', value: stats.total, icon: '📚' },
  { label: '展示分类', value: stats.group.length + stats.top.length + stats.link.length, icon: '🏷️' },
  { label: '章节总数', value: contentStats.chapterCount, icon: '📄' },
  // 单位缩小一半，窄格里才放得下「268 小时」
  { label: '总阅读时长', ...splitDuration(formatMinutes(contentStats.totalReadingMinutes)), icon: '⏱' },
]

// 每分区一条数据源：count 供分区标题、max 供比例条按分区内最大值归一化
const sections = [
  { icon: '📚', title: '技术小册分类', rows: stats.group, unit: '本' },
  { icon: '📖', title: '电子书分类', rows: stats.top, unit: '本' },
  { icon: '📝', title: '独立栏目', rows: stats.link, unit: '辑' },
].map(s => ({
  ...s,
  count: s.rows.reduce((n, r) => n + r.count, 0),
  max: Math.max(1, ...s.rows.map(r => r.count)),
}))
</script>

<template>
  <div class="stats-page">
    <!-- 全站汇总：6 个数字并成一条，格间用细分隔线 -->
    <div class="home-stats">
      <div v-for="item in summary" :key="item.label" class="stat-card">
        <span class="stat-icon">{{ item.icon }}</span>
        <span class="stat-value">{{ item.value }}<span v-if="item.unit" class="stat-unit">{{ item.unit }}</span></span>
        <span class="stat-label">{{ item.label }}</span>
      </div>
      <!-- 访问量（Vercount，见 theme/vercount.ts）：与首页同一组 ID、同口径；
           span 无响应式绑定，Vue 不会重渲染覆盖脚本回填的数字 -->
      <div class="stat-card">
        <span class="stat-icon">👁️</span>
        <span class="stat-value"><span id="vercount_value_site_pv">…</span></span>
        <span class="stat-label">累计访问</span>
      </div>
      <div class="stat-card">
        <span class="stat-icon">👣</span>
        <span class="stat-value"><span id="vercount_value_site_uv">…</span></span>
        <span class="stat-label">访客数</span>
      </div>
    </div>

    <!-- 各分类书籍数量：分区口径与首页大区一致 -->
    <section v-for="s in sections" :key="s.title" class="book-section">
      <h2 class="section-title">
        <span class="section-icon">{{ s.icon }}</span>
        {{ s.title }}
        <span class="section-count">{{ s.count }} {{ s.unit }}</span>
      </h2>
      <div v-if="s.rows.length" class="genre-stats">
        <div v-for="row in s.rows" :key="row.key || 'uncategorized'" class="genre-row">
          <span class="genre-name">{{ row.icon }} {{ row.label }}</span>
          <span class="genre-bar-track">
            <span class="genre-bar" :style="{ width: (row.count / s.max) * 100 + '%' }"></span>
          </span>
          <span class="genre-count">{{ row.count }} {{ s.unit }}</span>
        </div>
      </div>
      <p v-else class="genre-empty">该分区暂无书籍</p>
    </section>
  </div>
</template>

<style scoped>
/* ========== 汇总数字条 ==========
 * 6 个数字并成一整条：底色/描边/圆角挂在容器上，格子间只留一道分隔线；
 * overflow: hidden 把过长的数字裁在条内。列数写死而不用 auto-fit：内容区宽
 * 688px（960–1439px 窗口）或 720px（≥1440px）时 auto-fit 会排出 4 列或 5 列，
 * 6 格必然落单。
 * 格子在 .vp-doc 内会继承正文 1.9 的行高，图标与数字需逐层复位才不会被撑高 */
.home-stats {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  overflow: hidden;
  margin: 24px 0 8px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 16px;
}

.stat-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 16px 6px;
  border-left: 1px solid var(--vp-c-divider);
  line-height: 1.2;
}

.stat-card:first-child {
  border-left: 0;
}

.stat-icon {
  font-size: 20px;
  line-height: 1;
}

.stat-value {
  font-size: 22px;
  font-weight: 800;
  line-height: 1.15;
  white-space: nowrap;
  background: linear-gradient(135deg, var(--vp-c-brand-1), #06b6d4);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}

/* 时长文案的单位（小时、分）只有数值的一半大 */
.stat-unit {
  margin-left: 3px;
  font-size: 0.55em;
  font-weight: 600;
}

.stat-label {
  font-size: 12px;
  color: var(--vp-c-text-2);
  font-weight: 500;
  white-space: nowrap;
}

/* ========== 分区标题（与 HomePage 大区标题同风格） ========== */
.book-section {
  margin-top: 48px;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 24px;
  font-weight: 700;
  margin: 0 0 24px;
  padding-bottom: 12px;
  border-bottom: 2px solid var(--vp-c-brand-soft);
}

.section-icon {
  font-size: 28px;
}

.section-count {
  font-size: 14px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  padding: 2px 10px;
  border-radius: 10px;
  margin-left: 4px;
}

/* ========== 分类行：名称 + 比例条 + 数量 ========== */
.genre-row {
  display: grid;
  grid-template-columns: 168px 1fr auto;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
}

.genre-row + .genre-row {
  border-top: 1px dashed var(--vp-c-divider);
}

.genre-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.genre-bar-track {
  height: 10px;
  background: var(--vp-c-bg-soft);
  border-radius: 5px;
  overflow: hidden;
}

.genre-bar {
  display: block;
  height: 100%;
  border-radius: 5px;
  background: linear-gradient(90deg, var(--vp-c-brand-1), #06b6d4);
  transition: width 0.3s ease;
}

.genre-count {
  font-size: 12px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  padding: 1px 8px;
  border-radius: 10px;
  white-space: nowrap;
}

.genre-empty {
  margin: 0;
  font-size: 14px;
  color: var(--vp-c-text-3);
}

/* ========== 响应式（与 HomePage 断点一致） ========== */
@media (max-width: 768px) {
  .section-title {
    font-size: 20px;
  }

  .genre-row {
    grid-template-columns: 120px 1fr auto;
    gap: 8px;
  }
}

/* 窄屏排成 3 列 × 2 行：每行首格不留左边线，第二行起加顶线 */
@media (max-width: 640px) {
  .home-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-top: 16px;
  }

  .stat-card:nth-child(3n + 1) {
    border-left: 0;
  }

  .stat-card:nth-child(n + 4) {
    border-top: 1px solid var(--vp-c-divider);
  }
}
</style>
