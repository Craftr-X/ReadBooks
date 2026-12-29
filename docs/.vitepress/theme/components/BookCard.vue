<script setup lang="ts">
import type { BookEntry } from '../../genres'

export interface BookProgressSummary {
  totalChapters: number
  readChapters: number
  readingChapters: number
  lastUpdatedAt: number
  percent: number
}

const props = defineProps<{
  book: BookEntry
  href: string
  metaText?: string
  progress?: BookProgressSummary | null
  favorited?: boolean
}>()

const emit = defineEmits<{
  toggleFavorite: [slug: string]
}>()

function onToggleFavorite() {
  emit('toggleFavorite', props.book.slug)
}
</script>

<template>
  <div class="book-card">
    <a :href="href" class="book-card-link">
      <div class="book-card-body">
        <h3 class="book-title">{{ book.title }}</h3>
        <p class="book-desc">{{ book.desc }}</p>
        <div v-if="metaText || progress" class="book-meta">
          <span v-if="metaText" class="book-meta-text">{{ metaText }}</span>
          <span
            v-if="progress"
            class="book-progress-pill"
            :class="{ 'is-done': progress.percent === 100 }"
          >
            {{ progress.percent === 100 ? '已读完' : `已读 ${progress.percent}%` }}
          </span>
        </div>
      </div>
      <span class="book-arrow" aria-hidden="true">→</span>
    </a>

    <button
      type="button"
      class="book-fav-btn"
      :aria-pressed="Boolean(favorited)"
      :aria-label="favorited ? `取消收藏《${book.title}》` : `收藏《${book.title}》`"
      :title="favorited ? '取消收藏' : '加入收藏'"
      @click="onToggleFavorite"
    >
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        aria-hidden="true"
        :fill="favorited ? 'currentColor' : 'none'"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    </button>

    <span v-if="progress" class="book-progress-track" aria-hidden="true">
      <span class="book-progress-fill" :style="{ width: `${progress.percent}%` }"></span>
    </span>
  </div>
</template>

<style scoped>
.book-card {
  position: relative;
  overflow: hidden;
  display: flex;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  transition: all 0.3s ease;
  min-height: 108px;
}

.book-card:hover {
  border-color: var(--vp-c-brand-1);
  box-shadow: 0 0 20px rgba(99, 102, 241, 0.15);
  transform: translateY(-2px);
}

.book-card-link {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 42px 18px 20px;
  text-decoration: none;
  color: inherit;
}

.book-card-link:hover .book-arrow {
  color: var(--vp-c-brand-1);
  transform: translateX(4px);
}

.book-card-link:hover .book-title {
  color: var(--vp-c-brand-1);
}

.book-card-link:focus-visible,
.book-fav-btn:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.book-card-body {
  flex: 1;
  min-width: 0;
}

.book-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 6px;
  color: var(--vp-c-text-1);
  transition: color 0.2s;
  /* 超长标题不换行，省略号 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.book-desc {
  font-size: 13px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
  margin: 0;
  /* 简介最多两行 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.book-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--vp-c-text-3);
  line-height: 1.3;
}

.book-meta-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.book-progress-pill {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

.book-progress-pill.is-done {
  color: #10b981;
  background: rgba(16, 185, 129, 0.14);
}

.book-arrow {
  flex-shrink: 0;
  font-size: 18px;
  color: var(--vp-c-text-3);
  transition: all 0.2s;
}

.book-fav-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--vp-c-text-3);
  cursor: pointer;
  transition: color 0.2s, background-color 0.2s, border-color 0.2s, transform 0.15s;
}

.book-fav-btn:hover {
  color: #f59e0b;
  background: rgba(245, 158, 11, 0.1);
}

.book-fav-btn[aria-pressed='true'] {
  color: #f59e0b;
}

.book-fav-btn:active {
  transform: scale(0.92);
}

.book-progress-track {
  position: absolute;
  inset: auto 0 0;
  height: 3px;
  background: var(--vp-c-divider-soft);
}

.book-progress-fill {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, var(--vp-c-brand-1), #06b6d4);
  transition: width 0.3s ease;
}
</style>
