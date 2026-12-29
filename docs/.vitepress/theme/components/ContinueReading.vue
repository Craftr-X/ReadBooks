<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useData } from 'vitepress'
import { getAllProgress } from '../readingProgress'
import { pickRecentBooks } from '../continueReadingCore.mjs'
import { flattenSidebar, summarizeBookProgress } from '../homeShelfCore.mjs'
import contentStats from '../../../../content-stats.json'
// @ts-expect-error sidebar-generated.json 是 prebuild 生成的构建期产物，无类型声明
import sidebarGenerated from '../../../../sidebar-generated.json'

/**
 * 首页「最近在读」多书横排书架：
 * - 数据全部来自 localStorage 进度表（craftx:reading-progress），零新增存储；
 *   章节标题 / 书名查 sidebar-generated.json（构建期产物，key 与进度表同为归一化路径）
 * - 选书与选章规则见 continueReadingCore.mjs：按书聚合、优先 reading 章节、按时间倒序最多 4 本
 * - 无任何有效阅读记录时整块隐藏，不打扰新访客
 */

interface RecentBookItem {
  slug: string
  book: string
  chapter: string
  path: string
  maxScrollRatio: number
  status: 'reading' | 'read'
  updatedAt: number
  percent: number
  bookPercent: number | null
}

const { site } = useData()
const base = computed(() => site.value.base)
const mounted = ref(false)
const statsBooks = (contentStats.books || {}) as Record<string, { chapterCount?: number; readingMinutes?: number }>

// 章节目录来自 sidebar-generated.json（经 flattenSidebar 递归扁平，兼容「第 01-10 章」
// 这类嵌套分组；只走两层会让全站 29/46 本书在这里整体消失）：
// key 与进度表同为归一化路径，书名取顶层分组 text
const catalog = flattenSidebar(sidebarGenerated).catalog

const recentBooks = ref<RecentBookItem[]>([])

onMounted(() => {
  mounted.value = true
  const progressMap = getAllProgress()
  const picked = pickRecentBooks(progressMap, path => catalog.get(path), 4)
  if (picked.length === 0) return
  const bookSummaries = summarizeBookProgress(progressMap, sidebarGenerated, statsBooks)
  recentBooks.value = picked.map(item => ({
    ...item,
    bookPercent: bookSummaries[item.slug]?.percent ?? null,
  }))
})

const chapterHref = (path: string) => `${base.value.replace(/\/$/, '')}${path}`
</script>

<template>
  <section v-if="mounted && recentBooks.length > 0" class="continue-reading" aria-label="最近在读">
    <div class="cr-header">
      <h2 class="cr-heading">
        <span class="cr-icon" aria-hidden="true">📖</span>
        最近在读
      </h2>
      <span v-if="recentBooks.length > 1" class="cr-count">{{ recentBooks.length }} 本</span>
    </div>

    <div class="cr-grid" :class="{ 'is-single': recentBooks.length === 1 }">
      <a
        v-for="item in recentBooks"
        :key="item.slug"
        :href="chapterHref(item.path)"
        class="cr-card"
      >
        <div class="cr-info">
          <div class="cr-badges">
            <span class="cr-status">{{ item.status === 'read' ? '上次读完' : '正在阅读' }}</span>
            <span v-if="item.bookPercent !== null" class="cr-book-percent">
              全书 {{ item.bookPercent }}%
            </span>
          </div>
          <span class="cr-book">{{ item.book }}</span>
          <span class="cr-chapter">{{ item.chapter }}</span>
          <div class="cr-progress">
            <div class="cr-bar">
              <div class="cr-bar-fill" :style="{ width: `${item.percent}%` }"></div>
            </div>
            <span class="cr-percent">本章 {{ item.percent }}%</span>
          </div>
        </div>
        <span class="cr-action" aria-hidden="true">继续 →</span>
      </a>
    </div>
  </section>
</template>

<style scoped>
.continue-reading {
  margin-top: 32px;
}

.cr-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.cr-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--vp-c-text-1);
}

.cr-icon {
  font-size: 16px;
}

.cr-count {
  font-size: 12px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  padding: 1px 8px;
  border-radius: 10px;
}

.cr-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 14px;
}

/* 卡片观感与 stat-card / book-card 一族保持一致：bg-soft 底 + 品牌描边悬停 */
.cr-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  text-decoration: none;
  color: inherit;
  transition: all 0.3s ease;
  min-width: 0;
}

.cr-card:hover {
  border-color: var(--vp-c-brand-1);
  box-shadow: 0 0 24px rgba(99, 102, 241, 0.15);
  transform: translateY(-2px);
}

.cr-card:hover .cr-action {
  color: var(--vp-c-brand-1);
  transform: translateX(4px);
}

.cr-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cr-badges {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.cr-status {
  font-weight: 600;
  color: var(--vp-c-brand-1);
}

.cr-book-percent {
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-text-3);
}

.cr-book {
  font-size: 16px;
  font-weight: 700;
  color: var(--vp-c-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cr-chapter {
  font-size: 13px;
  color: var(--vp-c-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cr-progress {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 2px;
}

.cr-bar {
  flex: 1;
  height: 5px;
  border-radius: 3px;
  background: var(--vp-c-divider);
  overflow: hidden;
}

.cr-grid.is-single .cr-bar {
  max-width: 320px;
}

.cr-bar-fill {
  height: 100%;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--vp-c-brand-1), #06b6d4);
  transition: width 0.4s ease;
}

.cr-percent {
  flex-shrink: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-text-2);
}

.cr-action {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-text-2);
  transition: all 0.2s;
}

.cr-grid:not(.is-single) .cr-action {
  display: none;
}

@media (max-width: 768px) {
  .continue-reading {
    margin-top: 20px;
  }

  .cr-grid:not(.is-single) {
    display: flex;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    gap: 12px;
    padding-bottom: 4px;
    scrollbar-width: none;
  }

  .cr-grid:not(.is-single)::-webkit-scrollbar {
    display: none;
  }

  .cr-grid:not(.is-single) .cr-card {
    flex: 0 0 82%;
    scroll-snap-align: start;
  }

  .cr-card {
    padding: 14px 16px;
    gap: 12px;
  }
}
</style>
