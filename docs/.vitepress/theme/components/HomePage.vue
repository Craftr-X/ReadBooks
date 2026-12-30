<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useData } from 'vitepress'
import books from '../../../../books.json'
import contentStats from '../../../../content-stats.json'
// @ts-expect-error sidebar-generated.json 是 prebuild 生成的构建期产物，无类型声明
import sidebarGenerated from '../../../../sidebar-generated.json'
import { groupBooks, type BookEntry } from '../../genres'
// formatMinutes / splitDuration 与统计页共用同一实现，保证两页时长文案口径一致
import { formatMinutes, splitDuration } from '../statsCore.mjs'
import { getAllProgress } from '../readingProgress'
import { getFavorites, toggleFavorite } from '../favorites'
import {
  filterAndSortBooks,
  isGroupedView,
  parseShelfQuery,
  serializeShelfQuery,
  summarizeBookProgress,
} from '../homeShelfCore.mjs'
import BookCard, { type BookProgressSummary } from './BookCard.vue'
import ContinueReading from './ContinueReading.vue'

type SideFilter = 'all' | 'group' | 'top' | 'link' | 'favorites'
type SortOption = 'default' | 'reading' | 'shortest' | 'longest'

const { site } = useData()
const base = computed(() => site.value.base)
const allBooks = books as BookEntry[]
const statsBooks = (contentStats.books || {}) as Record<string, { chapterCount?: number; readingMinutes?: number }>

// 拼接带 base 前缀的书籍路由
const bookHref = (slug: string) => `${base.value}books/${slug}/`

// 大区与顶部导航共用 genre 注册表：显式 genre 跨 category 生效，
// 未归类的书按 category 兜底（booklet → 技术小册区，ebook → 电子书区）；
// link 侧（文章收藏等）独立成栏，不计入前两者。
const bookletGroups = computed(() => groupBooks(allBooks, 'group'))
const ebookGroups = computed(() => groupBooks(allBooks, 'top'))
const linkGroups = computed(() => groupBooks(allBooks, 'link'))
const groupLabel = (genre: { icon: string; label: string } | null) =>
  genre ? `${genre.icon} ${genre.label}` : '📦 其他'

const sideCount = (groups: { books: BookEntry[] }[]) =>
  groups.reduce((n, g) => n + g.books.length, 0)
const booklets = computed(() => sideCount(bookletGroups.value))
const ebooks = computed(() => sideCount(ebookGroups.value))
const linkCollections = computed(() => sideCount(linkGroups.value))

// 统计卡与下方分区用同一口径（按展示分组求和），避免同页数字打架
const stats = computed(() => [
  { label: '技术小册', value: booklets.value, icon: '📚' },
  { label: '电子书', value: ebooks.value, icon: '📖' },
  { label: '文章收藏', value: linkCollections.value, icon: '📝' },
  // 单位缩小一半：6 列布局下每张卡只有约 127px 宽，28px 的「268 小时」放不下
  { label: '总阅读时长', ...splitDuration(formatMinutes(contentStats.totalReadingMinutes)), icon: '⏱' },
])

// ========== 书架筛选 / 搜索 / 排序状态 ==========
const mounted = ref(false)
const activeSide = ref<SideFilter>('all')
const activeGenre = ref<string>('all')
const searchQuery = ref<string>('')
const activeSort = ref<SortOption>('default')
const progressBySlug = ref<Record<string, BookProgressSummary>>({})
const favoriteSlugs = ref<string[]>([])
const shelfRef = ref<HTMLElement | null>(null)
const gridRef = ref<HTMLElement | null>(null)

const allSlugSet = new Set(allBooks.map(b => b.slug))
const favoriteSet = computed(() => new Set(favoriteSlugs.value.filter(s => allSlugSet.has(s))))

const sideTabs = computed(() => [
  { key: 'all' as const, label: '全部', count: allBooks.length },
  { key: 'group' as const, label: '技术小册', count: booklets.value },
  { key: 'top' as const, label: '电子书', count: ebooks.value },
  { key: 'link' as const, label: '文章收藏', count: linkCollections.value },
  { key: 'favorites' as const, label: '⭐ 我的收藏', count: favoriteSet.value.size },
])

const activeSideGroups = computed(() => {
  if (activeSide.value === 'group') return bookletGroups.value
  if (activeSide.value === 'top') return ebookGroups.value
  return []
})

const genreChips = computed(() => {
  if (activeSide.value !== 'group' && activeSide.value !== 'top') return []
  const groups = activeSideGroups.value
  const total = sideCount(groups)
  return [
    { key: 'all', label: '全部分类', count: total },
    ...groups.map(g => ({
      key: g.genre ? g.genre.key : 'other',
      label: groupLabel(g.genre),
      count: g.books.length,
    })),
  ]
})

const shelfState = computed(() => ({
  side: activeSide.value,
  genre: activeGenre.value,
  q: searchQuery.value,
  sort: activeSort.value,
}))

const groupedMode = computed(() => isGroupedView(shelfState.value))

const hasActiveFilters = computed(
  () =>
    activeSide.value !== 'all' ||
    activeGenre.value !== 'all' ||
    searchQuery.value.trim() !== '' ||
    activeSort.value !== 'default',
)

const filteredBooks = computed(() =>
  filterAndSortBooks(allBooks, shelfState.value, {
    statsBooks,
    progressBySlug: progressBySlug.value,
    favoriteSlugs: favoriteSet.value,
  }),
)

const groupedSections = computed(() => {
  const sections: Array<{
    key: string
    icon: string
    title: string
    countText: string
    showSubtitle: boolean
    groups: ReturnType<typeof groupBooks>
  }> = []
  if (activeSide.value === 'all' || activeSide.value === 'group') {
    if (bookletGroups.value.length > 0) {
      sections.push({
        key: 'group',
        icon: '📚',
        title: '技术小册',
        countText: `${booklets.value} 本`,
        showSubtitle: true,
        groups: bookletGroups.value,
      })
    }
  }
  if (activeSide.value === 'all' || activeSide.value === 'top') {
    if (ebookGroups.value.length > 0) {
      sections.push({
        key: 'top',
        icon: '📖',
        title: '电子书',
        countText: `${ebooks.value} 本`,
        showSubtitle: true,
        groups: ebookGroups.value,
      })
    }
  }
  if (activeSide.value === 'all' || activeSide.value === 'link') {
    if (linkGroups.value.length > 0) {
      sections.push({
        key: 'link',
        icon: '📝',
        title: '文章收藏',
        countText: `${linkCollections.value} 辑`,
        showSubtitle: false,
        groups: linkGroups.value,
      })
    }
  }
  return sections
})

function bookMetaText(slug: string): string {
  const info = statsBooks[slug]
  if (!info) return ''
  const parts: string[] = []
  if (info.chapterCount) parts.push(`${info.chapterCount} 章`)
  if (typeof info.readingMinutes === 'number' && info.readingMinutes > 0) {
    parts.push(`约 ${formatMinutes(info.readingMinutes)}`)
  }
  return parts.join(' · ')
}

function bookProgress(slug: string): BookProgressSummary | null {
  if (!mounted.value) return null
  return progressBySlug.value[slug] || null
}

function isBookFavorited(slug: string): boolean {
  if (!mounted.value) return false
  return favoriteSet.value.has(slug)
}

function handleToggleFavorite(slug: string) {
  favoriteSlugs.value = toggleFavorite(slug)
}

function syncUrlFromState() {
  if (typeof window === 'undefined') return
  const qs = serializeShelfQuery(shelfState.value)
  const nextUrl = `${window.location.pathname}${qs}`
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
  if (nextUrl !== currentUrl) {
    window.history.replaceState(null, '', nextUrl)
  }
}

function applyQueryFromLocation(scrollToShelfIfHashed = false) {
  if (typeof window === 'undefined') return
  const parsed = parseShelfQuery(window.location.search, allBooks)
  activeSide.value = parsed.side
  activeGenre.value = parsed.genre
  searchQuery.value = parsed.q
  activeSort.value = parsed.sort

  if (scrollToShelfIfHashed && window.location.hash === '#shelf') {
    nextTick(() => {
      shelfRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }
}

function selectSide(side: SideFilter) {
  activeSide.value = side
  activeGenre.value = 'all'
  syncUrlFromState()
}

function selectGenre(genreKey: string) {
  activeGenre.value = genreKey
  syncUrlFromState()
}

function clearSearch() {
  searchQuery.value = ''
  syncUrlFromState()
}

function resetAllFilters() {
  activeSide.value = 'all'
  activeGenre.value = 'all'
  searchQuery.value = ''
  activeSort.value = 'default'
  syncUrlFromState()
}

function handleSearchKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (searchQuery.value) {
      event.preventDefault()
      clearSearch()
    }
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    // 遵循 IME 安全输入规范：中文输入法选词回车时不触发跳转
    if (event.isComposing || event.keyCode === 229) return
    const container = gridRef.value ?? shelfRef.value?.parentElement
    const firstCard = container?.querySelector('.book-section a.book-card-link') as HTMLAnchorElement | null
    firstCard?.focus()
  }
}

const onLocationChange = () => applyQueryFromLocation(true)

onMounted(() => {
  mounted.value = true
  progressBySlug.value = summarizeBookProgress(getAllProgress(), sidebarGenerated, statsBooks)
  favoriteSlugs.value = getFavorites()
  applyQueryFromLocation(true)
  window.addEventListener('popstate', onLocationChange)
  window.addEventListener('hashchange', onLocationChange)
  window.addEventListener('craftx:route-change', onLocationChange)
})

onBeforeUnmount(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('popstate', onLocationChange)
  window.removeEventListener('hashchange', onLocationChange)
  window.removeEventListener('craftx:route-change', onLocationChange)
})
</script>

<template>
  <div class="home-section">
    <!-- 继续阅读：有阅读记录时显示，无记录整块隐藏 -->
    <ContinueReading />

    <!-- 统计卡片 -->
    <div class="home-stats">
      <div v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-icon">{{ item.icon }}</span>
        <span class="stat-value">{{ item.value }}<span v-if="item.unit" class="stat-unit">{{ item.unit }}</span></span>
        <span class="stat-label">{{ item.label }}</span>
      </div>
      <!-- 访问量（Vercount，见 theme/vercount.ts）：脚本按 ID 回填数字。
           数组驱动卡片用 {{ }} 插值会转义 HTML，无法内嵌带 id 的 span，故手写同款卡片；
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

    <!-- 书架筛选与即时检索栏 -->
    <div id="shelf" ref="shelfRef" class="shelf-toolbar">
      <div class="shelf-toolbar-top">
        <div class="shelf-tabs" role="group" aria-label="书架大类筛选">
          <button
            v-for="tab in sideTabs"
            :key="tab.key"
            type="button"
            class="shelf-tab"
            :aria-pressed="activeSide === tab.key"
            @click="selectSide(tab.key)"
          >
            <span class="shelf-tab-label">{{ tab.label }}</span>
            <span class="shelf-tab-count">{{ tab.count }}</span>
          </button>
        </div>

        <div class="shelf-controls">
          <div class="shelf-search">
            <label for="shelf-search-input" class="sr-only">搜索书名、作者、标签或简介</label>
            <span class="shelf-search-icon" aria-hidden="true">🔍</span>
            <input
              id="shelf-search-input"
              v-model="searchQuery"
              type="search"
              class="shelf-search-input"
              placeholder="筛选书名、作者、标签或简介…"
              autocomplete="off"
              @input="syncUrlFromState"
              @keydown="handleSearchKeydown"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="shelf-search-clear"
              aria-label="清除筛选关键词"
              @click="clearSearch"
            >
              ×
            </button>
          </div>

          <div class="shelf-sort">
            <label for="shelf-sort-select" class="sr-only">排序方式</label>
            <select
              id="shelf-sort-select"
              v-model="activeSort"
              class="shelf-sort-select"
              @change="syncUrlFromState"
            >
              <option value="default">默认排序</option>
              <option value="reading">最近在读优先</option>
              <option value="shortest">篇幅由短到长</option>
              <option value="longest">篇幅由长到短</option>
            </select>
          </div>
        </div>
      </div>

      <div v-if="genreChips.length > 0" class="genre-chips" role="group" aria-label="细分分类筛选">
        <button
          v-for="chip in genreChips"
          :key="chip.key"
          type="button"
          class="genre-chip"
          :aria-pressed="activeGenre === chip.key"
          @click="selectGenre(chip.key)"
        >
          <span>{{ chip.label }}</span>
          <span class="genre-chip-count">{{ chip.count }}</span>
        </button>
      </div>
    </div>

    <!-- 分组视图（默认态：无具体分类过滤、无搜索、默认排序） -->
    <template v-if="groupedMode">
      <section v-for="section in groupedSections" :key="section.key" class="book-section">
        <h2 class="section-title">
          <span class="section-icon">{{ section.icon }}</span>
          {{ section.title }}
          <span class="section-count">{{ section.countText }}</span>
        </h2>
        <div
          v-for="group in section.groups"
          :key="group.genre?.key || 'other'"
          class="genre-group"
        >
          <h3 v-if="section.showSubtitle" class="genre-subtitle">
            {{ groupLabel(group.genre) }}
            <span class="genre-count">{{ group.books.length }} 本</span>
          </h3>
          <div class="book-grid">
            <BookCard
              v-for="book in group.books"
              :key="book.slug"
              :book="book"
              :href="bookHref(book.slug)"
              :meta-text="bookMetaText(book.slug)"
              :progress="bookProgress(book.slug)"
              :favorited="isBookFavorited(book.slug)"
              @toggle-favorite="handleToggleFavorite"
            />
          </div>
        </div>
      </section>
    </template>

    <!-- 平铺结果视图（选了具体分类 / 输入了搜索 / 切换了排序） -->
    <section v-else ref="gridRef" class="book-section book-section-filtered">
      <div class="filtered-header">
        <span class="filtered-summary">共找到 <strong>{{ filteredBooks.length }}</strong> 本</span>
        <button v-if="hasActiveFilters" type="button" class="reset-btn" @click="resetAllFilters">
          重置筛选
        </button>
      </div>

      <div v-if="filteredBooks.length > 0" class="book-grid">
        <BookCard
          v-for="book in filteredBooks"
          :key="book.slug"
          :book="book"
          :href="bookHref(book.slug)"
          :meta-text="bookMetaText(book.slug)"
          :progress="bookProgress(book.slug)"
          :favorited="isBookFavorited(book.slug)"
          @toggle-favorite="handleToggleFavorite"
        />
      </div>

      <div v-else class="shelf-empty">
        <p class="shelf-empty-title">
          {{ activeSide === 'favorites' && !searchQuery.trim() ? '还没有收藏任何书籍' : '没有找到匹配的书籍' }}
        </p>
        <p class="shelf-empty-desc">
          {{
            activeSide === 'favorites' && !searchQuery.trim()
              ? '点击任意书籍卡片右上角的星标，即可加入本地收藏书架。'
              : '试试更换关键词，或重置分类筛选查看全部馆藏。'
          }}
        </p>
        <button type="button" class="reset-btn reset-btn-primary" @click="resetAllFilters">
          查看全部书籍
        </button>
      </div>
    </section>

    <!-- 统计页入口 -->
    <p class="stats-link">
      <a :href="`${base}stats/`">查看站点统计 →</a>
    </p>
  </div>
</template>

<style scoped>
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.home-section {
  max-width: 1152px;
  margin: 0 auto;
  padding: 0 24px 48px;
}

/* ========== 统计卡片 ==========
 * 列数写死（≥1024px 6 列、641–1023px 3 列、≤640px 2 列）而不用 flex-wrap：
 * 自动换行在 768–1023px 窗口会排出 4+2。
 * 卡片在 .vp-doc 内会继承正文 1.9 的行高，图标与数字需逐层复位才不会被撑高 */
.home-stats {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 16px;
  padding: 40px 0 16px;
}

.stat-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 20px 16px;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 16px;
  line-height: 1.2;
  transition: all 0.3s ease;
}

.stat-card:hover {
  border-color: var(--vp-c-brand-1);
  box-shadow: 0 0 24px rgba(99, 102, 241, 0.15);
  transform: translateY(-4px);
}

.stat-icon {
  font-size: 32px;
  line-height: 1;
}

.stat-value {
  font-size: 28px;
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
  font-size: 14px;
  color: var(--vp-c-text-2);
  font-weight: 500;
  white-space: nowrap;
}

/* ========== 书架筛选工具栏 ========== */
.shelf-toolbar {
  margin-top: 32px;
  padding-top: 8px;
  scroll-margin-top: 76px;
}

.shelf-toolbar-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.shelf-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
  flex-wrap: nowrap;
  scrollbar-width: none;
  padding-bottom: 2px;
}

.shelf-tabs::-webkit-scrollbar {
  display: none;
}

.shelf-tab {
  position: relative;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  cursor: pointer;
  transition: color 0.2s, border-color 0.2s, background-color 0.2s;
}

.shelf-tab:hover {
  color: var(--vp-c-text-1);
  border-color: var(--vp-c-brand-1);
}

.shelf-tab[aria-pressed='true'] {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  border-color: var(--vp-c-brand-1);
}

/* 兼顾 forced-colors / 非纯色区分（WCAG 1.4.1）：用底线边框强化选中态，且不改变按钮尺寸 */
.shelf-tab[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: auto 10px -1px;
  border-block-end: 2px solid var(--vp-c-brand-1);
}

.shelf-tab-count {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.shelf-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 320px;
  justify-content: flex-end;
}

.shelf-search {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1 1 220px;
  max-width: 300px;
}

.shelf-search-icon {
  position: absolute;
  left: 11px;
  font-size: 13px;
  pointer-events: none;
  opacity: 0.7;
}

.shelf-search-input {
  width: 100%;
  height: 38px;
  padding: 0 30px 0 32px;
  font-size: 14px;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  transition: border-color 0.2s, background-color 0.2s;
}

.shelf-search-input:focus {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-bg-elv);
}

.shelf-search-input:focus-visible,
.shelf-sort-select:focus-visible,
.shelf-tab:focus-visible,
.genre-chip:focus-visible,
.shelf-search-clear:focus-visible,
.reset-btn:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.shelf-search-input::-webkit-search-cancel-button {
  -webkit-appearance: none;
  appearance: none;
}

.shelf-search-clear {
  position: absolute;
  right: 8px;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--vp-c-text-2);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.shelf-search-clear:hover {
  color: var(--vp-c-text-1);
  background: var(--vp-c-divider-soft);
}

.shelf-sort-select {
  height: 38px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  cursor: pointer;
  transition: border-color 0.2s;
}

.shelf-sort-select:focus {
  border-color: var(--vp-c-brand-1);
}

.genre-chips {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  overflow-x: auto;
  flex-wrap: nowrap;
  scrollbar-width: none;
  padding-bottom: 2px;
}

.genre-chips::-webkit-scrollbar {
  display: none;
}

.genre-chip {
  position: relative;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  color: var(--vp-c-text-2);
  background: transparent;
  border: 1px solid var(--vp-c-divider);
  border-radius: 999px;
  cursor: pointer;
  transition: color 0.2s, border-color 0.2s, background-color 0.2s;
}

.genre-chip:hover {
  color: var(--vp-c-text-1);
  border-color: var(--vp-c-brand-1);
}

.genre-chip[aria-pressed='true'] {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  border-color: var(--vp-c-brand-1);
}

.genre-chip[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: auto 10px -1px;
  border-block-end: 2px solid var(--vp-c-brand-1);
}

.genre-chip-count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

/* ========== 书籍分区 ========== */
.book-section {
  margin-top: 32px;
}

.book-section-filtered {
  margin-top: 24px;
}

.filtered-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.filtered-summary {
  font-size: 14px;
  color: var(--vp-c-text-2);
}

.reset-btn {
  padding: 5px 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  cursor: pointer;
  transition: color 0.2s, border-color 0.2s;
}

.reset-btn:hover {
  color: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
}

.reset-btn-primary {
  margin-top: 12px;
  color: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

/* ========== genre 子分组 ========== */
.genre-group {
  margin-top: 20px;
}

.genre-group:first-of-type {
  margin-top: 0;
}

.genre-subtitle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 12px;
  color: var(--vp-c-text-1);
}

.genre-count {
  font-size: 12px;
  font-weight: 500;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  padding: 1px 8px;
  border-radius: 10px;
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

/* ========== 书籍卡片网格 ========== */
.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 16px;
}

.shelf-empty {
  padding: 48px 20px;
  text-align: center;
  background: var(--vp-c-bg-soft);
  border: 1px dashed var(--vp-c-divider);
  border-radius: 16px;
}

.shelf-empty-title {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.shelf-empty-desc {
  margin: 0;
  font-size: 14px;
  color: var(--vp-c-text-2);
}

/* ========== 统计页入口 ========== */
.stats-link {
  margin: 40px 0 0;
  text-align: center;
}

.stats-link a {
  font-size: 14px;
  color: var(--vp-c-text-2);
  text-decoration: none;
  transition: color 0.2s;
}

.stats-link a:hover {
  color: var(--vp-c-brand-1);
}

/* ========== 响应式 ========== */
@media (max-width: 1023px) {
  .home-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 768px) {
  .home-section {
    padding: 0 16px 32px;
  }

  .home-stats {
    gap: 12px;
    padding: 24px 0 12px;
  }

  .stat-card {
    padding: 16px 14px;
  }

  .stat-value {
    font-size: 22px;
  }

  .shelf-toolbar {
    margin-top: 24px;
  }

  .shelf-controls {
    flex-basis: 100%;
    justify-content: space-between;
  }

  .shelf-search {
    max-width: none;
  }

  .section-title {
    font-size: 20px;
  }

  .book-grid {
    grid-template-columns: 1fr;
    gap: 12px;
  }
}

@media (max-width: 640px) {
  .home-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
