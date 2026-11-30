<!--
  Copyright (C) 2026 James Hickman

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU Affero General Public License as published by
  the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  GNU Affero General Public License for more details.

  You should have received a copy of the GNU Affero General Public License
  along with this program.  If not, see <https://www.gnu.org/licenses/>.
-->

<template>
  <div class="doc-preview">
    <p v-if="error" class="dp-err">{{ error }}</p>
    <p v-else-if="loading" class="dp-muted">Loading preview…</p>

    <template v-else>
      <div
        class="dp-combined"
        :class="{
          'dp-side-by-side': combinedActive && discussionPos === 'side',
          'dp-fit-bottom': combinedActive && discussionPos === 'bottom',
          'dp-full-min': fullWidth && !combinedActive,
          dragging,
        }"
      >
      <div class="dp-main">
      <!-- A chat-generated report carries a hidden "chatlog" provenance child, and
           a version AI extraction has values for has an Extracted data view; with
           either, the preview is split into tabs. -->
      <div v-if="set.chatlog || hasExtracted" class="dp-tabs" role="tablist">
        <button
          class="dp-tab"
          :class="{ active: activeTab === 'document' }"
          role="tab"
          data-test="tab-document"
          :aria-selected="activeTab === 'document'"
          @click="selectDocumentTab"
        >
          {{ hasExtracted ? '💬 Preview & comments' : 'Document' }}
        </button>
        <button
          v-if="hasExtracted"
          class="dp-tab"
          :class="{ active: activeTab === 'extracted' }"
          role="tab"
          data-test="tab-extracted"
          :aria-selected="activeTab === 'extracted'"
          @click="selectExtractedTab"
        >
          🧾 Extracted data
        </button>
        <button
          v-if="set.chatlog"
          class="dp-tab"
          :class="{ active: activeTab === 'chatlog' }"
          role="tab"
          :aria-selected="activeTab === 'chatlog'"
          @click="selectChatlog"
        >
          🧾 Chat log
        </button>
      </div>

      <!-- Document tab: the report preview (PDF / video / still image). -->
      <template v-if="activeTab === 'document'">
      <!-- Inline PDF viewer (Phase 7.1) — PDF.js, replacing the old <iframe>. The
           heavy library is dynamic-imported inside PdfViewer. For a user with WRITE
           the markup toolbar is always shown (editable) so the tools are obvious;
           reshowing a comment's marked-up copy loads that rendition read-only. -->
      <!--
        The preview surface shows ONE of three things, and they are mutually
        exclusive: the live document, a comment's marked-up copy, or a comparison
        between two versions. All three sit in the same frame with the same
        discussion rail beside them, which is what "merged windows" means — a
        reader never loses the conversation by changing what they are looking at.
      -->
      <div v-if="diffView" class="dp-pdf">
        <p v-if="diffLoading" class="dp-hint" role="status" aria-live="polite">
          Preparing the comparison…
          <span v-if="diffSlow">
            A large document can take a while — this stays open while it works.
          </span>
        </p>
        <p v-else-if="diffError" class="dp-diff-dead">{{ diffError }}</p>
        <DiffPageViewer
          v-else-if="diffView.pages.length"
          :pages="diffView.pages"
          :initial-page="diffView.anchor?.page"
          :initial-view="diffView.anchor?.view"
          :initial-zoom="diffView.anchor?.zoom"
          :initial-pan-x="diffView.anchor?.pan_x"
          :initial-pan-y="diffView.anchor?.pan_y"
          @state="diffPos = $event"
        />
        <div class="dp-actions">
          <span class="dp-markup-tag" :title="diffLabelFull">🔀 Comparison — {{ diffLabel }}</span>
          <VersionPairPicker
            :uid="uid"
            :base="diffView.anchor?.base"
            :target="diffView.anchor?.target"
            :busy="diffLoading"
            @compare="runDiff"
          />
          <button
            v-if="!diffLoading && !diffError && hasPreview"
            class="link"
            title="Open a thread anchored to exactly this comparison"
            @click="commentOnDiff"
          >💬 Comment on this comparison</button>
          <button class="link" @click="closeDiffView">← Back to document</button>
        </div>
      </div>

      <div v-else-if="viewerSrc" class="dp-pdf">
        <PdfViewer
          ref="pdfViewerRef"
          :key="markupView ? `markup:${markupView.renditionUid}` : `doc:${viewerNonce}`"
          :src="viewerSrc"
          :editable="canAnnotate"
          :full-width="fullWidth"
          @dirty="pdfDirty = $event"
          @has-markup="pdfHasMarkup = $event"
          @download="downloadPdf"
          @error="error = $event"
        />
        <div class="dp-actions">
          <template v-if="markupView">
            <span class="dp-markup-tag">📄 Marked-up copy{{ markupView.name ? ` — ${markupView.name}` : '' }}</span>
            <button class="link" @click="closeMarkupView">← Back to document</button>
            <button class="link" :disabled="markupDownloading" @click="downloadMarkupView">⬇ Download this copy</button>
          </template>
          <template v-else>
            <!-- No separate save step: markup is uploaded + linked automatically when a
                 comment is posted (attachMarkup). The markup persists after saving, so
                 you can add more and attach it to a further comment. -->
            <span v-if="canAnnotate && pdfDirty" class="dp-hint dp-hint-live">
              ● Your markup will be saved with your next comment
            </span>
            <span v-else-if="canAnnotate" class="dp-hint">✎ Mark up with the toolbar; it saves with your comment</span>
            <!-- The way into a comparison from the document itself. Same window,
                 same discussion rail — changing what you look at must not cost you
                 the conversation beside it. -->
            <button
              v-if="fullWidth"
              class="link"
              title="Compare two versions of this document"
              @click="openDiffPicker"
            >🔀 Compare versions</button>
            <!-- Discard all markup and return to the clean original (guarded). -->
            <button v-if="canAnnotate && pdfHasMarkup" class="link" @click="clearMarkup">↺ Return to original</button>
            <!-- The source file itself (for an Office doc that's the .docx/.xlsx). The
                 PDF being viewed is downloaded from the toolbar's ⬇ button instead. -->
            <button class="link" @click="downloadOriginal">⬇ Download original</button>
            <button v-if="showLocation" class="link" @click="openLocation">📂 Open file location</button>
          </template>
        </div>
      </div>

      <!-- Inline video player — the poster frame becomes the <video> poster. -->
      <div v-else-if="videoUrl" class="dp-pdf">
        <video
          :src="videoUrl"
          @error="onVideoError"
          @loadedmetadata="onVideoMetadata"
          :poster="previewUrl || undefined"
          class="dp-frame dp-video"
          :class="{ 'dp-frame-full': fullWidth }"
          controls
          autoplay
        ></video>
        <div class="dp-actions">
          <!-- Full-length copies, where published: offered, never switched to.
               The 10-second silent preview stays the default (MEDIA_SHARE.md §10). -->
          <template v-if="fullVideos.length">
            <span v-if="playing !== 'preview'" class="dp-muted">
              Full video · {{ playingLabel }}
            </span>
            <button
              v-for="v in fullVideos"
              v-show="playing !== v.key"
              :key="v.key"
              class="link"
              data-test="watch-full"
              :disabled="opening"
              @click="watchFull(v.key)"
            >
              ▶ {{ playing === 'preview' ? 'Watch full video' : 'Switch to' }} · {{ v.label }}
            </button>
            <button
              v-if="playing !== 'preview'"
              class="link"
              data-test="back-to-preview"
              :disabled="opening"
              @click="backToPreview"
            >
              ↺ Back to 10-second preview
            </button>
          </template>
          <!-- No Publish button (MEDIA_SHARE.md §4.3): a full-length copy is
               made because a share was configured. The pointer says where,
               and only where this deployment can actually encode. -->
          <span v-else-if="features.media" class="dp-muted" data-test="share-to-publish">
            Share this video (Share tab) to make it playable outside — that
            prepares a full-length copy.
          </span>
          <button class="link" @click="downloadOriginal">⬇ Download original</button>
          <button v-if="showLocation" class="link" @click="openLocation">📂 Open file location</button>
        </div>
      </div>

      <!-- Lightweight still preview image (PDF/video not fetched yet). -->
      <template v-else>
        <!-- Image controls (overlay only): zoom slider + 1:1 reset + a full-screen
             toggle. Normally teleported into the modal's title-bar slot; while the frame
             is full-screen the title bar is off-screen, so they relocate into an in-frame
             slot instead (fsSlotRef) so zoom/1:1/exit stay usable. Placed before the
             v-if/v-else image pair so it doesn't split them. -->
        <Teleport v-if="titlebar && showImage" :to="isFullscreen ? fsSlotRef : titlebar">
          <div class="dp-imgzoom" role="group" aria-label="Image zoom">
            <input
              class="dp-imgzoom-range"
              type="range"
              min="10"
              max="400"
              step="5"
              v-model.number="imgZoom"
              aria-label="Zoom"
              :title="`Zoom ${imgZoom}%`"
            />
            <span class="dp-imgzoom-pct">{{ imgZoom }}%</span>
            <button class="dp-imgzoom-reset" type="button" title="Actual size (1:1)" @click="resetImgZoom">1:1</button>
            <button
              class="dp-imgzoom-reset dp-imgzoom-fs"
              type="button"
              :title="isFullscreen ? 'Exit full screen' : 'Full screen'"
              :aria-pressed="isFullscreen"
              @click="toggleFullscreen"
            >
              {{ isFullscreen ? '🗗' : '⛶' }}
            </button>
          </div>
        </Teleport>
        <template v-if="previewUrl">
          <!-- Overlay: a dedicated scroll pane so a zoomed image can be panned, plus a
               mini-map navigator. The pane holds ONLY the image, so its scroll metrics
               map cleanly onto the navigator's viewport box. -->
          <div v-if="fullWidth" ref="imgFrameRef" class="dp-img-frame">
            <div ref="imgPaneRef" class="dp-img-pane" @scroll="syncNav">
              <img :src="previewUrl" class="dp-img" :style="imgStyle" alt="Preview" @load="onImgLoad" />
            </div>
            <!-- Mini-map: shown whenever the image is larger than the viewport. The box
                 marks the portion in view; click or drag it to pan. Pinned to the pane's
                 top-left (outside the scrolling content), so it stays put as you pan. -->
            <div
              v-if="showNavigator"
              class="dp-nav"
              title="Drag to pan"
              @pointerdown="startNavDrag"
              @pointermove="onNavMove"
              @pointerup="endNavDrag"
              @pointercancel="endNavDrag"
            >
              <img
                ref="navThumbRef"
                :src="previewUrl"
                class="dp-nav-thumb"
                :style="navThumbStyle"
                alt=""
                aria-hidden="true"
              />
              <div class="dp-nav-box" :style="navBoxStyle"></div>
            </div>
            <!-- Where the image controls relocate while the frame is full-screen (the
                 title-bar slot is off-screen then). Empty + hidden until full-screen. -->
            <div ref="fsSlotRef" class="dp-fs-slot"></div>
          </div>
          <!-- Drawer: a clickable thumbnail that opens the overlay (unchanged). -->
          <img
            v-else
            :src="previewUrl"
            class="dp-img"
            :class="{ clickable: canOpen }"
            alt="Preview"
            :title="canOpen ? openHint : ''"
            @load="onImgLoad"
            @click="canOpen && openMedia()"
          />
        </template>
        <!-- No rendition. Conversion is offered only where an installed plugin
             can render this format (capabilities.conversion); anything else —
             an executable, an archive, a format nothing here converts, or a
             conversion that came back with nothing — gets its type and a
             download, rather than a button that can only produce this frame
             again. -->
        <template v-else-if="canGenerate">
          <p class="dp-muted">{{ generating ? 'Generating preview…' : 'No preview available yet.' }}</p>
          <button class="btn" :disabled="generating" data-test="generate-preview" @click="generate">
            {{ generating ? 'Generating…' : 'Generate preview' }}
          </button>
          <p v-if="genError" class="dp-err">{{ genError }}</p>
          <div class="dp-actions">
            <button class="link" @click="downloadOriginal">⬇ Download original</button>
            <button v-if="showLocation" class="link" @click="openLocation">📂 Open file location</button>
          </div>
        </template>
        <div v-else class="dp-none" data-test="no-preview">
          <span class="dp-none-icon" aria-hidden="true">{{ noPreviewIcon }}</span>
          <p class="dp-none-msg">{{ noPreviewMessage }}</p>
          <button class="btn" data-test="download-original" @click="downloadOriginal">⬇ Download</button>
          <button v-if="showLocation" class="link" @click="openLocation">📂 Open file location</button>
        </div>

        <!-- Inline embed/play button for a PDF/video only. A plain image has no inline
             view — its thumbnail (above) opens the overlay on click instead. -->
        <button
          v-if="previewUrl && mediaKind"
          class="btn"
          :class="{ 'btn-end': mediaKind === 'video' }"
          :disabled="opening"
          @click="openMedia"
        >
          {{ opening ? 'Opening…' : openLabel }}
        </button>

        <!-- Same file actions as the PDF/video views, so an image preview is
             consistent: get the source file, or jump to it in the browser. -->
        <div v-if="previewUrl" class="dp-actions">
          <button class="link" @click="downloadOriginal">⬇ Download original</button>
          <button v-if="showLocation" class="link" @click="openLocation">📂 Open file location</button>
        </div>
      </template>
      </template>

      <!-- Chat log tab: the provenance transcript (who chatted + full transcript
           + sources), fetched on first view. Rendered in a shadow root so its own
           styles stay isolated and any embedded <script> never runs. -->
      <!-- Extracted data tab: the marked-up PDF csai wrote with the values it
           extracted, and those values beside it. Read-only throughout (owner): no
           markup toolbar, even when the plain document stands in for a missing
           marked-up copy, and no discussion — that is the Preview & comments tab. -->
      <div v-else-if="activeTab === 'extracted'" class="dp-pdf">
        <div class="dp-pdf-row dp-extract">
          <PdfViewer
            v-if="extractSrc"
            ref="extractViewerRef"
            :key="`extract:${extractSrc}`"
            :src="extractSrc"
            :full-width="fullWidth"
            dedupe-notes
            @ready="readMarks"
            @download="downloadExtracted"
            @error="error = $event"
          />
          <p v-else class="dp-muted">Loading…</p>
          <ExtractionSidebar
            :entries="extractions"
            :selected="extractIndex"
            :has-markup="!!extractUrl"
            :marks="extractMarks"
            :marks-read="marksRead"
            @select="selectExtraction"
            @go-to-page="extractViewerRef?.goToPage($event)"
          />
        </div>
        <div class="dp-actions">
          <button class="link" @click="downloadOriginal">⬇ Download original</button>
          <button v-if="showLocation" class="link" @click="openLocation">📂 Open file location</button>
        </div>
      </div>

      <div v-else class="dp-chatlog">
        <p v-if="!chatlogHtml" class="dp-muted">Loading chat log…</p>
        <ShadowHtml v-else :html="chatlogHtml" bare class="dp-chatlog-body" />
      </div>
      </div><!-- /dp-main -->

      <!-- Draggable divider between preview and discussion (both orientations). -->
      <div
        v-if="combinedActive"
        class="dp-splitter"
        :class="discussionPos === 'side' ? 'vertical' : 'horizontal'"
        role="separator"
        title="Drag to resize"
        @pointerdown="startDrag"
      ></div>

      <!-- Discussion (§10b): only on the full preview surface (not the compact
           drawer). Shown alongside the preview — side-by-side or stacked, and
           minimizable to a toggle. No preview → a button that opens the overlay. -->
      <section
        v-if="fullWidth && features.discussion"
        v-show="activeTab !== 'extracted'"
        class="dp-discussion"
        :style="discStyle"
      >
        <ThreadPanel
          v-if="hasPreview"
          ref="threadPanelRef"
          :file-uid="uid"
          :focus-thread="focusThread"
          :focus-comment="focusComment"
          embedded
          :titlebar-target="titlebar"
          :pos="discussionPos"
          :markup-provider="attachMarkup"
          :anchor-provider="liveDiffAnchor"
          :active-comment-id="activeMarkupCommentId"
          :active-thread-id="activeThreadId"
          :substitute-active="!!diffView || !!markupView"
          :class="['dp-thread', { 'dp-thread-min': discLayout === 'collapsed' }]"
          @layout="discLayout = $event"
          @update:pos="setPos"
          @show-markup="onShowMarkup"
          @show-diff="onShowDiff"
          @restore-plain="onRestorePlain"
        />
        <button v-else class="btn dp-discuss-btn" @click="discussionOpen = true">
          💬 Discussion
        </button>
      </section>
      </div><!-- /dp-combined -->
    </template>

    <ThreadOverlay
      v-if="fullWidth && features.discussion"
      :open="discussionOpen"
      :file-uid="uid"
      :name="name"
      :focus-thread="focusThread"
      :focus-comment="focusComment"
      @close="discussionOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, onMounted, nextTick } from 'vue'
import {
  loadRenditionSet,
  renditionObjectUrl,
  renditionText,
  revokeRenditionUrl,
  previewImage,
  isVideoRef,
  createMarkupRendition,
  type RenditionSet,
} from '@/services/renditions'
import type { CommentMarkup } from '@/services/discussionService'
import ShadowHtml from '@/components/ShadowHtml.vue'
// The PDF.js viewer is a cheap component to import; it dynamic-imports the heavy
// pdfjs-dist library internally, so the library loads only when a PDF is shown —
// the same lazy posture as the xeokit 3D SDK (loaded inside Model3DViewer).
import PdfViewer from '@/components/PdfViewer.vue'
import { isRangeSource, openPdfSource, rangeSourceUid, releasePdfSource } from '@/services/pdfRangeSource'
import ThreadPanel from '@/components/ThreadPanel.vue'
import DiffPageViewer from '@/components/DiffPageViewer.vue'
import VersionPairPicker from '@/components/VersionPairPicker.vue'
import ExtractionSidebar from '@/components/ExtractionSidebar.vue'
import {
  extractionService,
  findMarkupPdf,
  marksFromNotes,
  type ExtractionEntry,
  type FieldMark,
} from '@/services/extractionService'
import { differenceService, type DiffChildRef } from '@/services/differenceService'
import type { DiffViewAnchor, ThreadAnchor } from '@/services/discussionService'
import { useModel3dStore } from '@/stores/model3d'
import { useDifferenceStore } from '@/stores/difference'
import ThreadOverlay from '@/components/ThreadOverlay.vue'
import { useRoute, useRouter } from 'vue-router'
import { useDiscussionDock } from '@/composables/useDiscussionDock'
import { useCapabilities } from '@/composables/useCapabilities'
import { searchService } from '@/services/searchService'
import { fileService } from '@/services/fileService'
import { usePreviewStore } from '@/stores/preview'
import { useAuthStore } from '@/stores/auth'
import { errorMessage } from '@/services/apiClient'
import { formatVersionMinute, formatVersionTimestamp } from '@/utils/format'
import {
  fileKind, fileIcon, noPreviewReason, conversionOffer, type ConversionOffer,
} from '@/utils/fileKind'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()

// Discussion (§10f deep-link). A ?thread/?comment on the route focuses the panel
// and (when there's no inline panel) auto-opens the overlay.
const discussionOpen = ref(false)
const focusThread = computed(() => (route.query?.thread as string) || undefined)
const focusComment = computed(() => (route.query?.comment as string) || undefined)

// `fullWidth` = the overlay review (PdfPreviewOverlay): the PDF is embedded in a
// full-width iframe and auto-opened. Otherwise (the narrow drawer), opening the
// PDF raises that overlay instead of cramming an iframe into the drawer — an
// overlay, NOT a route change, so the underlying view never resets.
const props = defineProps<{
  uid: string
  name?: string
  hasRenditions?: boolean
  fullWidth?: boolean
  titlebar?: string // CSS selector of the window's title-bar slot (for the minimized chip)
  /**
   * Offer "Open file location". True everywhere the preview stands alone — a
   * preview page, the maximized overlay — where jumping to the containing
   * folder is a real move.
   *
   * The details drawer passes false: it opens FROM the file's row in that very
   * folder, so the link goes where the user already is. Stated as a prop rather
   * than inferred from `fullWidth`, which happens to correlate today and would
   * silently pick the wrong answer the first time a standalone preview is not
   * full width.
   */
  showLocation?: boolean
  /** Start converting at once when there is no preview yet — the file
   *  browser's "Generate preview" opens the overlay with this set, so progress
   *  and the outcome appear where the preview will. Ignored where conversion
   *  is not offered. */
  autoGenerate?: boolean
}>()

const preview = usePreviewStore()
const { features, conversionFormats } = useCapabilities()

// VIDEO_EXTS now lives beside the rendition helpers, so the rule that decides a
// row has a video preview and the player that renders it share one list.
// Video is streamed through a playback ticket, so its type is the bridge's to
// declare (from an allowlist, at mint) rather than ours to stamp on a blob.

const set = ref<RenditionSet>({})
const previewUrl = ref('') // object URL for the still preview/poster image
const pdfUrl = ref('') // object URL for the inline PDF (loaded on demand)
const videoUrl = ref('') // object URL for the inline video clip (loaded on demand)

// --- Image zoom + navigator (overlay only) ---
// imgZoom is a percentage of the image's natural size; 100 = 1:1 (actual pixels). The
// title-bar slider drives it and the "1:1" button resets to 100. A zoomed image is
// sized explicitly (see imgStyle) so it overflows its scroll pane, which pans.
const imgZoom = ref(100)
const imgNaturalW = ref(0) // natural pixel width of the loaded image (0 until it loads)
const imgNaturalH = ref(0) // natural pixel height (for the navigator's aspect ratio)
const imgPaneRef = ref<HTMLElement | null>(null) // the scrolling pane around the image
const navThumbRef = ref<HTMLElement | null>(null) // the mini-map thumbnail element
const imgFrameRef = ref<HTMLElement | null>(null) // the frame we put into full-screen
const fsSlotRef = ref<HTMLElement | null>(null) // in-frame slot the controls relocate to
const isFullscreen = ref(false) // is OUR image frame the current full-screen element?
// Live scroll metrics of the pane, refreshed on scroll / zoom; drives the navigator box.
const paneMetrics = ref({ left: 0, top: 0, cw: 0, ch: 0, sw: 0, sh: 0 })
const NAV_MAX = 168 // px — the mini-map's longer side

// Read the pane's current scroll position/size so the navigator can mirror it.
function syncNav() {
  const el = imgPaneRef.value
  if (!el) return
  paneMetrics.value = {
    left: el.scrollLeft,
    top: el.scrollTop,
    cw: el.clientWidth,
    ch: el.clientHeight,
    sw: el.scrollWidth,
    sh: el.scrollHeight,
  }
}

// --- PDF markup (Phase 7.1) ---
const pdfViewerRef = ref<{
  saveBytes: () => Promise<Uint8Array>
  hasEdits: () => boolean
  markSaved: () => void
} | null>(null)
const pdfDirty = ref(false) // markup not yet attached to a comment (unsaved)
const pdfHasMarkup = ref(false) // any markup on the live document (persists across a save)
const viewerNonce = ref(0) // bump to remount the viewer (the "return to original" clear)
const canWrite = ref(false) // WRITE on the file → may annotate + save
// When set, we're reshowing a comment's saved marked-up copy (read-only) instead of
// the live document; markupUrl is that rendition's object URL.
const markupView = ref<CommentMarkup | null>(null)
const markupUrl = ref('')
const markupDownloading = ref(false)
const activeMarkupCommentId = ref<string | null>(null) // the comment whose copy is shown
// The thread whose view is on screen. Kept apart from activeMarkupCommentId
// because a comparison anchor belongs to the THREAD: feeding a thread id to the
// comment-level highlight matched nothing, which is why a restored comparison
// left its own comment looking untouched.
const activeThreadId = ref<string | null>(null)
// The comparison substitute: the rendering set on screen, the anchor it was
// restored from (null when the reader opened it themselves), and where they are
// looking now. Mutually exclusive with markupView — see the template comment.
const diffView = ref<{ anchor: DiffViewAnchor | null; pages: DiffChildRef[]; manifestUid: string } | null>(null)
// Where the reader is looking, including how far in. On an engineering drawing
// "page 3, difference" is not a location — the zoom and pan are what make a
// comment point at a detail rather than at a sheet.
const diffPos = ref<{
  page: number
  view: 'before' | 'after' | 'difference'
  zoom: number
  panX: number
  panY: number
}>({ page: 0, view: 'difference', zoom: 1, panX: 0, panY: 0 })
const threadPanelRef = ref<InstanceType<typeof ThreadPanel> | null>(null)
const difference = useDifferenceStore()
const diffLoading = ref(false)
// Surfaced once the wait is clearly not instant, rather than spinning silently
// and looking hung. Carried over from the standalone comparison window.
const diffSlow = ref(false)
const diffError = ref('')
const chatlogHtml = ref('') // chat provenance log HTML (fetched on demand)
const activeTab = ref<'document' | 'extracted' | 'chatlog'>('document') // report preview vs. provenance log
const loading = ref(false)
const opening = ref(false)
const generating = ref(false)
const genError = ref('')
// The outcome of a conversion that produced nothing to show. Once set, the
// empty state stops offering a conversion that has just answered.
const convertOutcome = ref<'' | 'unsupported' | 'empty'>('')

const kind = computed(() => fileKind(props.name || ''))
// Until the name is known (the preview page stats it after mounting) nothing is
// settled, so nothing is withheld.
const offer = computed<ConversionOffer>(() =>
  props.name ? conversionOffer(props.name, conversionFormats.value) : 'unknown')
const canGenerate = computed(() => offer.value !== 'none' && !convertOutcome.value)
const noPreviewIcon = computed(() => fileIcon(props.name || ''))
const noPreviewMessage = computed(() => {
  if (convertOutcome.value === 'unsupported') return 'No converter here supports this file type.'
  if (convertOutcome.value === 'empty') return 'The conversion produced no preview for this file.'
  return noPreviewReason(kind.value)
})
const error = ref('')

// A native PDF is its own inline document, so it has no `pdf` rendition — open
// the source itself. Office docs expose a `pdf` rendition instead.
const isNativePdf = computed(() => (props.name || '').toLowerCase().endsWith('.pdf'))
const canOpenPdf = computed(() => !!set.value.pdf || isNativePdf.value)
// Videos expose a web-optimized `preview` MP4 clip (the `poster` is the still).
const videoRef = computed(() => (isVideoRef(set.value.preview) ? set.value.preview : undefined))

// Full-length published copies (MEDIA_SHARE.md §10), where they exist. OFFERED,
// never defaulted: the 10-second silent preview stays what plays first — a quick
// idea of the video without distracting sound — and a full copy is fetched only
// when someone asks for it.
type FullKey = 'media' | 'media_sd'
const fullVideos = computed(() =>
  ([['media', '720p'], ['media_sd', '480p']] as const)
    .map(([key, label]) => ({ key: key as FullKey, label, ref: set.value[key] }))
    .filter((v) => isVideoRef(v.ref)),
)
const playing = ref<'preview' | FullKey>('preview')
const playingLabel = computed(() =>
  fullVideos.value.find((v) => v.key === playing.value)?.label ?? '',
)

// A full video is STREAMED through a playback ticket — as the 10-second clip is
// too: it starts at once, seeks by Range, and never sits in this tab's memory.
async function watchFull(key: FullKey) {
  const target = fullVideos.value.find((v) => v.key === key)?.ref
  if (!target || (playing.value === key && videoUrl.value)) return
  opening.value = true
  error.value = ''
  try {
    const url = await fileService.playbackUrl(target.uid)
    if (videoUrl.value) revokeRenditionUrl(videoUrl.value)
    videoUrl.value = url
    playing.value = key
    lastRenewal = 0
  } catch (e) {
    error.value = errorMessage(e, 'Failed to open the full video')
  } finally {
    opening.value = false
  }
}

// A playback ticket lives at most 30 minutes; a viewing that outlasts it gets a
// failed Range request. Renew once and resume where the viewer was. A second
// failure within a minute is not a lapsed ticket — it is a video that will not
// play — so it stops with a message rather than looping on the server.
const RENEW_WINDOW_MS = 60_000
let lastRenewal = 0
let resumeAt: number | null = null
async function onVideoError(e: Event) {
  const target = playing.value === 'preview'
    ? videoRef.value
    : fullVideos.value.find((v) => v.key === playing.value)?.ref
  if (!target || !videoUrl.value) return
  const now = Date.now()
  if (lastRenewal && now - lastRenewal < RENEW_WINDOW_MS) {
    error.value = playing.value === 'preview'
      ? 'The video preview could not be played.'
      : 'The full video could not be played.'
    return
  }
  lastRenewal = now
  resumeAt = (e.target as HTMLVideoElement | null)?.currentTime || 0
  try {
    videoUrl.value = await fileService.playbackUrl(target.uid)
  } catch (err) {
    error.value = errorMessage(err, 'The full video could not be played.')
  }
}
function onVideoMetadata(e: Event) {
  if (resumeAt !== null) {
    const el = e.target as HTMLVideoElement
    el.currentTime = resumeAt
    resumeAt = null
  }
}

async function backToPreview() {
  if (playing.value === 'preview') return
  if (videoUrl.value) revokeRenditionUrl(videoUrl.value)   // a no-op for a ticket URL
  videoUrl.value = ''
  playing.value = 'preview'
  await openMedia()
}

// What clicking the still opens: an inline PDF, an inline video, or nothing.
const mediaKind = computed<'pdf' | 'video' | null>(() =>
  canOpenPdf.value ? 'pdf' : videoRef.value ? 'video' : null,
)
// Whether the still is clickable-to-open. A PDF/video always is (inline player, or the
// overlay from the drawer). A plain image (mediaKind null) has nothing to embed, but in
// the drawer its thumbnail should still open the full preview overlay; on the full-width
// surface the image is already shown full size, so it stays inert.
const canOpen = computed(() => mediaKind.value !== null || (!props.fullWidth && !!previewUrl.value))
// Whether a document preview is actually on screen (vs. the "no preview" state).
const hasPreview = computed(() =>
  !!(previewUrl.value || pdfUrl.value || videoUrl.value || set.value.chatlog),
)
const openLabel = computed(() => (mediaKind.value === 'video' ? '▶ Preview 10 seconds' : 'Open document (PDF)'))
const openHint = computed(() =>
  mediaKind.value === 'video'
    ? 'Play the video'
    : mediaKind.value === 'pdf'
      ? 'Open the full document'
      : 'Open the full preview',
)

// Names the pair on screen. Timestamps are what a version *is* in this system, so
// the label uses them rather than inventing revision numbers that don't exist.
// The tooltip behind the (clipped) header label. Deliberately the FULLER form —
// a tooltip is where the seconds are worth having, since that is what
// distinguishes two versions saved a minute apart.
const diffLabelFull = computed(() => {
  const a = diffView.value?.anchor
  if (!a) return ''
  const when = (v: string) => (v ? formatVersionTimestamp(v) : 'the previous version')
  return `Comparing ${when(a.base)} with ${when(a.target)}`
})

const diffLabel = computed(() => {
  const a = diffView.value?.anchor
  if (!a) return ''
  const when = (v: string) => (v ? formatVersionMinute(v) : 'previous')
  return `${when(a.base)} → ${when(a.target)}`
})

// What the PDF.js viewer renders: a comment's marked-up copy (read-only) when
// reshowing, else the live document.
const viewerSrc = computed(() => (markupView.value ? markupUrl.value : pdfUrl.value))

// --- The Extracted data tab ---
// A version AI extraction has values for (its `extract` sidecar) gets a second
// tab: the marked-up PDF csai wrote with them, the values in a sidebar. Frontend
// only: csai gives the values; the PDF is found among the renditions by name and
// where each value is marked is read from the PDF's own annotations.
const extractions = ref<ExtractionEntry[]>([])
const extractVersion = ref('')
const extractIndex = ref(0)
const extractUrl = ref('') // object URL of the selected entry's marked-up PDF
const extractMarks = ref<Record<string, FieldMark>>({})
const marksRead = ref(false)
const extractViewerRef = ref<{
  goToPage: (page: number) => void
  annotationNotes: () => Promise<{ page: number; text: string; colour: string }[]>
} | null>(null)
let renditionChildren: { uid: string; name: string }[] = []
const hasExtracted = computed(() => !!props.fullWidth && extractions.value.length > 0)
// The marked-up copy, else the plain document beside the values.
const extractSrc = computed(() => extractUrl.value || pdfUrl.value)
// Whether the markup toolbar is shown + editing enabled: on the full review surface,
// for a writer. Applies to BOTH the live document and a reshown marked-up copy — the
// user can add further markup to a saved copy and attach it to another comment.
const canAnnotate = computed(() => !!props.fullWidth && canWrite.value)

// The still image is the shown media (on the document tab, no PDF/video open) on the
// overlay — gates the title-bar zoom controls and the explicit zoom sizing.
const showImage = computed(
  () =>
    !!props.fullWidth &&
    activeTab.value === 'document' &&
    !viewerSrc.value &&
    !videoUrl.value &&
    !!previewUrl.value,
)
// While an image is shown on the overlay, size it explicitly so zoom is exact (width =
// natural × zoom, 1:1 at 100%) and the pane scrolls to pan. Left unset otherwise, so the
// drawer thumbnail keeps its fit-to-pane CSS (max-width:100%, object-fit).
const imgStyle = computed(() => {
  if (!showImage.value || !imgNaturalW.value) return undefined
  return {
    width: `${Math.round((imgNaturalW.value * imgZoom.value) / 100)}px`,
    maxWidth: 'none',
    maxHeight: 'none',
    height: 'auto',
    objectFit: 'unset' as const,
  }
})

// The mini-map navigator shows whenever the image is larger than the viewport (its pane
// overflows in either axis) — i.e. whenever there is something to pan. This includes a
// tall image at fit-to-width that overflows vertically, not just images zoomed past 1:1.
const showNavigator = computed(
  () =>
    showImage.value &&
    (paneMetrics.value.sw > paneMetrics.value.cw + 1 || paneMetrics.value.sh > paneMetrics.value.ch + 1),
)
// The mini-map thumbnail's rendered size: the image's aspect ratio bounded to NAV_MAX on
// its longer side (computed from natural dims so we needn't measure the DOM node).
const navThumb = computed(() => {
  const w = imgNaturalW.value
  const h = imgNaturalH.value
  if (!w || !h) return { w: 0, h: 0 }
  return w >= h ? { w: NAV_MAX, h: Math.round((NAV_MAX * h) / w) } : { w: Math.round((NAV_MAX * w) / h), h: NAV_MAX }
})
const navThumbStyle = computed(() => ({ width: `${navThumb.value.w}px`, height: `${navThumb.value.h}px` }))
// The viewport box: the visible fraction of the image, mapped onto the thumbnail.
const navBoxStyle = computed(() => {
  const p = paneMetrics.value
  const t = navThumb.value
  if (!p.sw || !p.sh || !t.w || !t.h) return {}
  return {
    left: `${(p.left / p.sw) * t.w}px`,
    top: `${(p.top / p.sh) * t.h}px`,
    width: `${(p.cw / p.sw) * t.w}px`,
    height: `${(p.ch / p.sh) * t.h}px`,
  }
})

// Docking behaviour (orientation, minimize, draggable divider) is shared with the
// 3D viewer via a composable; combined only on the full preview surface.
const { discussionPos, discLayout, dragging, combinedActive, discStyle, setPos, startDrag } =
  // The dock is only meaningful where the discussion service is deployed — its
  // panel can otherwise do nothing but report that it cannot reach anything.
  useDiscussionDock(hasPreview, computed(
    () => !!props.fullWidth && features.discussion && activeTab.value !== 'extracted'))

watch(() => props.uid, async () => {
  convertOutcome.value = ''
  await reload()
  if (props.autoGenerate && canGenerate.value && !hasPreview.value && mediaKind.value === null) {
    await generate()
  }
}, { immediate: true })
onBeforeUnmount(cleanup)

// After a zoom change (or a new image), the pane's scrollable size changes once the new
// width lays out — re-measure so the navigator box tracks it. Also reset the natural
// height alongside the width on a new file.
watch([imgZoom, imgNaturalW, showImage], async () => {
  await nextTick()
  syncNav()
})

async function reload() {
  cleanup()
  set.value = {}
  activeTab.value = 'document'
  // A new file re-fits on the next image load; clear so no stale zoom flashes first.
  imgNaturalW.value = 0
  imgNaturalH.value = 0
  imgZoom.value = 100
  if (!props.uid) return
  loading.value = true
  error.value = ''
  // Whether the user may annotate + save a marked-up copy (WRITE on the file). Only
  // needed on the full review surface; best-effort (a failed check hides Annotate).
  if (props.fullWidth) {
    try {
      canWrite.value = await fileService.checkPermission(props.uid, { permission: 'w' })
    } catch {
      canWrite.value = false
    }
  }
  try {
    set.value = await loadRenditionSet(props.uid)
    // The still image: the preview (documents/images) or a video's poster frame.
    const still = previewImage(set.value)
    if (still) {
      previewUrl.value = await renditionObjectUrl(still.uid, 'image/png')
    }
    // Extracted values open on the Extracted data tab; its marked-up PDF stands in
    // for the document's, which is fetched only when the reader opens that tab.
    const onMarkedCopy = props.fullWidth && !!set.value.extract && (await loadExtractions())
    // On the full-width review overlay, open the media (PDF/video) straight away.
    if (props.fullWidth && canOpen.value && !onMarkedCopy) await openMedia()
  } catch (e) {
    error.value = errorMessage(e, 'Failed to load preview')
  } finally {
    loading.value = false
  }
  // A discussion deep-link with no inline panel (no preview, or the compact drawer)
  // pops the overlay so the linked comment is reachable (§10f/§10g).
  if ((focusThread.value || focusComment.value) && !(props.fullWidth && hasPreview.value)) {
    discussionOpen.value = true
  }
}

async function openMedia() {
  // In the drawer, raise the full-width review overlay rather than embed a
  // cramped player; the bytes are fetched there (only on this explicit action).
  // An overlay — not navigation — so the Files/Chat view is preserved.
  if (!props.fullWidth) {
    preview.open(props.uid, props.name)
    return
  }
  if (mediaKind.value === 'pdf') {
    // Fetch the PDF bytes and embed them in the iframe.
    const pdfUid = set.value.pdf?.uid ?? (isNativePdf.value ? props.uid : '')
    if (!pdfUid || pdfUrl.value) return
    opening.value = true
    error.value = ''
    try {
      pdfUrl.value = await openPdfSource(pdfUid)
    } catch (e) {
      error.value = errorMessage(e, 'Failed to open document')
    } finally {
      opening.value = false
    }
  } else if (mediaKind.value === 'video' && videoRef.value) {
    // Fetch the preview clip and play it inline (poster = the still image).
    if (videoUrl.value) return
    const ref_ = videoRef.value
    opening.value = true
    error.value = ''
    try {
      // Streamed through a playback ticket like the full video — never downloaded
      // whole into a blob first. It starts sooner and holds nothing in memory.
      videoUrl.value = await fileService.playbackUrl(ref_.uid)
      lastRenewal = 0
    } catch (e) {
      error.value = errorMessage(e, 'Failed to open video')
    } finally {
      opening.value = false
    }
  }
}

// On (re)load of the still image, record its natural width and default the zoom to
// fit-to-width — but never upscale a small image past 1:1 — measuring the pane from the
// image's container. The "1:1" button then jumps to actual pixels.
function onImgLoad(e: Event) {
  const el = e.target as HTMLImageElement
  imgNaturalW.value = el.naturalWidth || 0
  imgNaturalH.value = el.naturalHeight || 0
  const paneW = el.parentElement?.clientWidth || el.clientWidth || 0
  imgZoom.value =
    imgNaturalW.value && paneW
      ? Math.min(100, Math.max(10, Math.round((paneW / imgNaturalW.value) * 100)))
      : 100
}

// Reset the image to 1:1 (actual pixel size).
function resetImgZoom() {
  imgZoom.value = 100
}

// Toggle the browser's full-screen on the image frame (immersive, image-only). The
// controls relocate into the frame while full-screen (see the Teleport target). Guarded
// — full-screen can be blocked by policy; ignore the rejection.
async function toggleFullscreen() {
  const el = imgFrameRef.value
  if (!el) return
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await el.requestFullscreen()
  } catch {
    /* full-screen unavailable / denied — leave state as-is */
  }
}

// Track whether OUR frame is the full-screen element (covers Esc / the OS exiting it,
// not just our button). The pane resizes on the transition, so re-sync the navigator.
function onFullscreenChange() {
  isFullscreen.value = !!imgFrameRef.value && document.fullscreenElement === imgFrameRef.value
  nextTick(syncNav)
}

// --- Navigator drag: click or drag the mini-map to recentre the pane's viewport. ---
let navDragging = false

// Scroll the pane so the point (clientX, clientY) within the thumbnail becomes the centre
// of the visible area. Clamping to valid scroll range is left to the browser.
function navMoveTo(clientX: number, clientY: number) {
  const el = imgPaneRef.value
  const thumb = navThumbRef.value
  if (!el || !thumb) return
  const r = thumb.getBoundingClientRect()
  if (!r.width || !r.height) return
  const fx = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
  const fy = Math.min(1, Math.max(0, (clientY - r.top) / r.height))
  el.scrollLeft = fx * el.scrollWidth - el.clientWidth / 2
  el.scrollTop = fy * el.scrollHeight - el.clientHeight / 2
  syncNav()
}
function startNavDrag(e: PointerEvent) {
  navDragging = true
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  navMoveTo(e.clientX, e.clientY)
  e.preventDefault()
}
function onNavMove(e: PointerEvent) {
  if (navDragging) navMoveTo(e.clientX, e.clientY)
}
function endNavDrag(e: PointerEvent) {
  navDragging = false
  ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
}

// Ask CSAI to (re)generate this file's renditions, then reload to show them.
async function generate() {
  generating.value = true
  genError.value = ''
  try {
    const res = await searchService.generatePreview(props.uid)
    await reload()
    // Still nothing to show: say so, and stop offering the same conversion.
    if (!hasPreview.value && mediaKind.value === null) {
      convertOutcome.value = res.status === 'unsupported' ? 'unsupported' : 'empty'
    }
  } catch (e) {
    genError.value = errorMessage(e, 'Failed to generate preview')
  } finally {
    generating.value = false
  }
}

// Deep-link to this file's folder, select it, and open the details drawer.
// Closes the preview overlay (if open) and navigates the Files view there.
function openLocation() {
  preview.close()
  const query: Record<string, string> = { file: props.uid }
  if (auth.tenant) query.tenant = auth.tenant // UIDs are tenant-scoped
  router.push({ name: 'FileBrowser', query })
}

// Handles the PdfViewer toolbar's ⬇ download (the affordance the native browser PDF
// viewer has and the embedded one lacked). Downloads the PDF the viewer is showing —
// any file with a PDF preview, a native PDF or an Office doc's generated `pdf` rendition
// alike (which downloadOriginal does NOT give: that returns the source .docx/.xlsx).
// When the user has marked the
// document up, the download is the marked-up version (annotations baked in via the
// viewer's saveBytes); with no markup it's the plain preview rendition, reusing the
// object URL already loaded into the viewer (viewerSrc) so there's no second fetch. For
// a reshown marked-up copy, viewerSrc already IS that copy, so its bytes come straight
// through (plus any further markup the user layered on).
async function downloadPdf() {
  if (!viewerSrc.value) return
  const base = props.name || props.uid
  const filename = /\.pdf$/i.test(base) ? base : `${base.replace(/\.[^./\\]+$/, '')}.pdf`
  // Any markup on the live document (a fresh drawing, or further edits on a copy) means
  // the on-screen PDF differs from the loaded rendition — bake the annotations in.
  const marked = (pdfViewerRef.value?.hasEdits?.() ?? false) || pdfHasMarkup.value
  let href = viewerSrc.value
  let revoke = false
  try {
    if (marked && pdfViewerRef.value) {
      const bytes = await pdfViewerRef.value.saveBytes()
      href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      revoke = true
    } else if (isRangeSource(href)) {
      // Read by ranges, so the bytes are not all here: let the browser stream
      // the file to disk through a download ticket instead.
      href = await fileService.downloadUrl(rangeSourceUid(href))
    }
    const a = document.createElement('a')
    a.href = href
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  } catch (e) {
    error.value = errorMessage(e, 'Failed to download')
  } finally {
    // Only the baked-markup blob is ours to revoke; viewerSrc stays live for the viewer.
    if (revoke) URL.revokeObjectURL(href)
  }
}

// Download the original source file (with its real filename).
async function downloadOriginal() {
  try {
    // A navigation, not a Blob: saving to disk must not route the whole file
    // through this tab's heap. The ticket is what lets a navigation carry a
    // credential — see fileService.downloadUrl.
    const url = await fileService.downloadUrl(props.uid)
    const a = document.createElement('a')
    a.href = url
    a.download = props.name || props.uid
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    // Nothing to revoke: this is a real URL, not an object URL.
  } catch (e) {
    error.value = errorMessage(e, 'Failed to download')
  }
}

// Save the current markup: read the edited bytes, write them as a `markup` rendition
// (a hidden child of this file), then attach the pointer to the next comment via the
// The markup provider handed to the discussion panel: called right before a comment
// (root or reply) is posted. If the live document carries markup, write the edited
// bytes as a `markup` rendition and return the pointer so it's linked to that
// comment — no separate save step. Then clear the markup from the live document (so
// the next comment starts fresh and navigating away no longer warns). Returns null
// when there's nothing to attach. Throws propagate to the panel, which aborts the
// post and shows the error, so a failed upload never posts an orphaned comment.
async function attachMarkup(): Promise<CommentMarkup | null> {
  const viewer = pdfViewerRef.value
  // Captures whatever is on screen — the live document OR a reshown copy the user has
  // marked up further — as a new rendition child of the source file.
  if (!viewer || !props.uid || !viewer.hasEdits()) return null
  const bytes = await viewer.saveBytes()
  const { uid, name } = await createMarkupRendition(props.uid, auth.user || 'anon', bytes)
  // The markup is now saved to the comment, but it STAYS on the live document so the
  // user can keep adding to it and attach the cumulative state to a further comment.
  // markSaved() just clears the "unsaved" flag (it does not remove the drawing).
  viewer.markSaved()
  return { renditionUid: uid, name }
}

// The "Return to original" action: discard ALL markup and reload the clean document.
// Guarded — if there's unsaved markup, confirm before losing it.
function clearMarkup() {
  if (!confirmDiscard()) return
  viewerNonce.value++ // remount → fresh clean load
}

// Called before any navigation that would lose unsaved markup (overlay close, viewing
// a saved copy, returning to the original). Only prompts when markup is unsaved.
function confirmDiscard(): boolean {
  if (!canAnnotate.value || !pdfDirty.value) return true
  return window.confirm(
    'You have PDF markup that has not been added to a comment yet. Add a comment to save it, ' +
      'or leave and discard the markup?',
  )
}
defineExpose({ confirmDiscard })

// Reshow a comment's saved marked-up copy read-only (from the panel's "View
// marked-up copy" link). Loads the rendition into the same PDF.js viewer.
async function onShowMarkup(markup: CommentMarkup, commentId: string) {
  // Switching to a saved copy replaces the editable viewer; confirm first if there's
  // unsaved markup, so the drawing isn't silently discarded.
  if (!confirmDiscard()) return
  closeMarkupUrl()
  closeDiffView() // the substitutes are mutually exclusive
  error.value = ''
  try {
    markupUrl.value = await openPdfSource(markup.renditionUid)
    markupView.value = markup
    activeMarkupCommentId.value = commentId // highlight the source comment
  } catch (e) {
    markupView.value = null
    activeMarkupCommentId.value = null
    error.value = errorMessage(e, 'Failed to open the marked-up copy')
  }
}

function closeMarkupView() {
  // Guard: returning to the live document discards unsaved further-markup on the copy.
  if (!confirmDiscard()) return
  markupView.value = null
  activeMarkupCommentId.value = null
  closeMarkupUrl()
}

async function downloadMarkupView() {
  const m = markupView.value
  if (!m) return
  markupDownloading.value = true
  try {
    // Same reason as downloadOriginal: a marked-up PDF is still a file being
    // saved to disk, and a large one should not be buffered to get there.
    const url = await fileService.downloadUrl(m.renditionUid)
    const a = document.createElement('a')
    a.href = url
    a.download = m.name || 'marked-up.pdf'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    // Nothing to revoke: this is a real URL, not an object URL.
  } catch (e) {
    error.value = errorMessage(e, 'Failed to download')
  } finally {
    markupDownloading.value = false
  }
}

// Reopen the comparison a comment was made against (ThreadPanel's "🔀 View
// comparison"), the peer of restoring a 3D viewpoint or a marked-up copy.
//
// The anchor names the pipeline's own cache key, not the rendition uids, so this
// re-requests the comparison rather than fetching stored children: a purged
// result is recomputed and the reader still lands where the author was. That
// only holds because the pipeline is deterministic — if it ever stops being, an
// anchor stops being a durable reference and this becomes a lie.
async function onShowDiff(anchor: DiffViewAnchor, threadId: string) {
  if (!confirmDiscard()) return
  closeMarkupView2()
  diffError.value = ''
  diffLoading.value = true
  diffView.value = { anchor, pages: [], manifestUid: '' }
  activeThreadId.value = threadId
  try {
    const res = await differenceService.getWhenReady(anchor.file_uid, {
      version: anchor.target,
      base: anchor.base,
    })
    if (res.status !== 'ready') {
      // A dead end is stated, not silently shown as an empty view: the comment
      // still exists and still means something, but what it points at cannot be
      // reproduced, and the reader needs to know which of the two is true.
      diffError.value = res.detail
        || 'This comparison can no longer be produced. The comment remains, but the '
         + 'versions it compared are no longer available.'
      return
    }
    if (res.is3d) {
      // A 3D comparison is not a document preview. Hand it to the model viewer,
      // which is the surface that can actually render it.
      const model = res.children.find((c) => c.kind === 'model')
      const meta = res.children.find((c) => c.kind === 'metamodel')
      if (model) {
        openComparisonInModelViewer(model.uid, meta?.uid,
          { base: res.baseVersion, target: res.targetVersion })
        return
      }
    }
    diffView.value = {
      anchor,
      pages: res.children.filter((c) => c.kind !== 'metamodel'),
      manifestUid: res.manifest?.key ?? '',
    }
    // The author's differ may have been superseded. The comparison shown is then
    // a *different* rendering of the same two versions — worth saying, because
    // "what changed" can legitimately read differently under a newer differ.
    if (anchor.manifest_uid && res.manifest?.key && anchor.manifest_uid !== res.manifest.key) {
      diffError.value = ''
    }
  } catch (e) {
    diffError.value = errorMessage(e, 'Failed to reopen this comparison')
  } finally {
    diffLoading.value = false
  }
}

// A comparison requested elsewhere (the version list's Compare) arrives as a
// store request rather than a second window: the reader lands on the ordinary
// preview surface, with the document's discussion rail beside the comparison.
//
// Only the full review surface answers. The drawer mounts this component too, as
// a thumbnail, and a comparison rendered in a 200px strip helps nobody.
watch(
  () => (props.fullWidth ? `${difference.uid}|${difference.target}|${difference.base}` : ''),
  () => {
    if (!props.fullWidth || !difference.uid || difference.uid !== props.uid) return
    openDiffPicker()
    runDiff({ base: difference.base, target: difference.target })
  },
  { immediate: true },
)

// Close the surface behind a 3D hand-off, and clear the request so reopening the
// file later does not silently re-enter a comparison the reader has moved on from.
function handOffToModelViewer() {
  difference.close()
  preview.close()
}

// Enter comparison mode with nothing chosen yet — the picker in the action bar
// is then the thing that starts one.
function openDiffPicker() {
  if (!confirmDiscard()) return
  closeMarkupView2()
  diffError.value = ''
  diffView.value = { anchor: null, pages: [], manifestUid: '' }
}

// Run a pair the reader picked. The anchor is built from the RESULT, not the
// request: the reader may have taken the defaults ("newest", "its predecessor"),
// and an anchor that says "newest" would point somewhere else after the next
// upload. Resolving to concrete versions is what makes it a durable reference.
async function runDiff(pair: { base: string; target: string }) {
  diffError.value = ''
  diffSlow.value = false
  diffLoading.value = true
  try {
    const res = await differenceService.getWhenReady(
      props.uid,
      { version: pair.target || undefined, base: pair.base || undefined },
      { onProgress: (attempt: number) => { if (attempt >= 3) diffSlow.value = true } },
    )
    if (res.status !== 'ready') {
      diffError.value = res.detail || diffFailureText(res.status)
      diffView.value = { anchor: null, pages: [], manifestUid: '' }
      return
    }
    if (res.is3d) {
      const model = res.children.find((c) => c.kind === 'model')
      const meta = res.children.find((c) => c.kind === 'metamodel')
      if (model) {
        openComparisonInModelViewer(model.uid, meta?.uid,
          { base: res.baseVersion, target: res.targetVersion })
        return
      }
    }
    diffView.value = {
      anchor: {
        kind: 'diff-view',
        file_uid: props.uid,
        base: res.baseVersion,
        target: res.targetVersion,
        plugin: res.manifest?.plugin ?? '',
        plugin_version: String(res.manifest?.plugin_version ?? ''),
        manifest_uid: res.manifest?.key,
      },
      pages: res.children.filter((c) => c.kind !== 'metamodel'),
      manifestUid: res.manifest?.key ?? '',
    }

  } catch (e) {
    diffError.value = errorMessage(e, 'Failed to compare these versions')
  } finally {
    diffLoading.value = false
  }
}

function diffFailureText(status: string) {
  if (status === 'unsupported') return 'This file type has no comparison tool yet.'
  if (status === 'none') return 'There is nothing to compare — this file has only one version.'
  return 'The comparison could not be produced.'
}

// Attach the comparison on screen to the next comment, so the thread reopens
// exactly here — same pair, same page, same view.
/**
 * Show a 3D comparison in the model viewer.
 *
 * A differenced model is just another 3D model, so everything there — including
 * commenting — behaves exactly as it does on any model: the viewer captures a
 * viewpoint anchor and the thread belongs to the FILE.
 *
 * Hence `props.uid`, not the rendition's. The viewer files threads against the
 * uid it is opened with, so handing it the diff child would attach every comment
 * to a hidden rendition instead of the document, where nobody would find them
 * again. The diff children are passed separately, as the model to render.
 *
 * The store is resolved here rather than at setup: a 3D comparison is one path
 * out of several, and binding it up front made the whole preview component
 * require an active Pinia just to render a PDF.
 */
function openComparisonInModelViewer(
  xktUid: string,
  metamodelUid: string | undefined,
  pair: { base: string; target: string },
) {
  useModel3dStore().open(props.uid, `${props.name || 'model'} — comparison`,
    { xktUid, metamodelUid, diff: pair })
  diffView.value = null
  // A model has no document preview to return to, so leaving this surface open
  // behind the 3D viewer would strand an empty window.
  handOffToModelViewer()
}

function commentOnDiff() {
  const d = diffView.value
  if (!d) return
  const src = d.anchor
  if (!src) return
  threadPanelRef.value?.startAnnotation({
    ...src,
    page: diffPos.value.page,
    view: diffPos.value.view,
    zoom: diffPos.value.zoom,
    pan_x: diffPos.value.panX,
    pan_y: diffPos.value.panY,
  } as DiffViewAnchor)
}

/**
 * The comparison interface as it stands right now, for a comment about to be
 * posted. Everything the interface holds is recorded — which two versions, which
 * page, which of the three views, and how far in and where the reader had zoomed
 * and panned — because on a large drawing only the last of those actually says
 * WHAT the comment is about.
 *
 * Re-read at post time rather than frozen at capture: adjusting the view while
 * writing about what you found is normal, and a comment that restores to the
 * viewport you had before you looked closer points at the wrong thing.
 *
 * Applies whether or not the author pressed "Comment on this comparison". A
 * comment written while looking at a comparison is *about* that comparison —
 * requiring a button press first meant a comment that looked anchored, read as
 * anchored, and silently was not.
 */
function liveDiffAnchor(pending: ThreadAnchor | null): ThreadAnchor | null {
  if (pending && pending.kind !== 'diff-view') return null  // a 3D viewpoint is a moment, not a live feed
  const d = diffView.value
  if (!d?.anchor) return null
  return {
    ...d.anchor,
    page: diffPos.value.page,
    view: diffPos.value.view,
    zoom: diffPos.value.zoom,
    pan_x: diffPos.value.panX,
    pan_y: diffPos.value.panY,
  }
}

// In the difference view the association is assumed: a comment written while
// looking at a comparison is about that comparison. The anchorProvider is what
// guarantees it gets recorded; this only makes it VISIBLE, by showing the chip
// so the author can see what their comment will carry (and detach it if they
// meant something else).
//
// Driven by a watch rather than called when the comparison lands, because the
// two are not ordered: the discussion panel mounts once the document's preview
// resolves, which can be after the comparison is already on screen. Attaching at
// one fixed moment silently did nothing whenever the panel was not there yet.
watch(
  () => [!!diffView.value?.anchor, !!threadPanelRef.value] as const,
  ([hasDiff, hasPanel]) => {
    if (hasDiff && hasPanel) commentOnDiff()
  },
  { immediate: true },
)

// A plain comment is about the document itself, so activating one puts the
// document back — whichever substitute was covering it.
function onRestorePlain(threadId: string) {
  if (markupView.value) closeMarkupView()
  else closeDiffView()
  activeThreadId.value = threadId
}

function closeDiffView() {
  diffView.value = null
  diffError.value = ''
  activeThreadId.value = null
  // Drop the attachment with the comparison it describes. Left behind, the next
  // comment on the live document would quietly carry an anchor to something the
  // author is no longer looking at.
  threadPanelRef.value?.clearPendingAnchor?.()
}

// Close a shown marked-up copy without the discard prompt — the caller has
// already confirmed. Keeps the two substitutes mutually exclusive.
function closeMarkupView2() {
  markupView.value = null
  activeMarkupCommentId.value = null
  closeMarkupUrl()
}

function closeMarkupUrl() {
  if (markupUrl.value) {
    releasePdfSource(markupUrl.value)
    markupUrl.value = ''
  }
}

// Warn before leaving with unsaved markup (no beforeunload guard existed before).
function beforeUnloadGuard(e: BeforeUnloadEvent) {
  if (canAnnotate.value && pdfDirty.value) {
    e.preventDefault()
    e.returnValue = ''
  }
}
onMounted(() => window.addEventListener('beforeunload', beforeUnloadGuard))
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnloadGuard))

// The pane resizes with the window (and the discussion splitter), which changes what
// fraction of the image is visible — keep the navigator box in sync.
onMounted(() => window.addEventListener('resize', syncNav))
onBeforeUnmount(() => window.removeEventListener('resize', syncNav))

// Sync the full-screen flag on any full-screen transition (button, Esc, or the OS).
onMounted(() => document.addEventListener('fullscreenchange', onFullscreenChange))
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange))

function closeMedia() {
  if (pdfUrl.value) {
    releasePdfSource(pdfUrl.value)
    pdfUrl.value = ''
  }
  if (videoUrl.value) {
    revokeRenditionUrl(videoUrl.value)
    videoUrl.value = ''
  }
  // Reset markup/annotate state when the media is torn down (file change / close).
  markupView.value = null
  activeMarkupCommentId.value = null
  closeMarkupUrl()
  pdfDirty.value = false
  pdfHasMarkup.value = false
}

// The current version's extractions. Best-effort: no csai, nothing readable, or
// no entry for this version (the sidecar is an older version's) is simply no tab.
// True when it opened on the marked-up copy (so the document's PDF can wait).
async function loadExtractions(): Promise<boolean> {
  const uid = props.uid
  let found: { version: string; entries: ExtractionEntry[] }
  try {
    found = await extractionService.forDocument(uid)
    renditionChildren = await fileService.listRenditions(uid)
  } catch {
    return false
  }
  if (uid !== props.uid || !found.entries.length) return false
  extractVersion.value = found.version
  extractions.value = found.entries
  activeTab.value = 'extracted'
  // The first entry with a marked-up PDF, else the first.
  const first = Math.max(0, found.entries.findIndex((e) => !!findMarkupPdf(e, found.version, renditionChildren)))
  await selectExtraction(first)
  return !!extractUrl.value
}

async function selectExtraction(index: number) {
  const e = extractions.value[index]
  if (!e) return
  extractIndex.value = index
  closeExtractUrl()
  const pdf = findMarkupPdf(e, extractVersion.value, renditionChildren)
  if (pdf) {
    try {
      const url = await openPdfSource(pdf.uid)
      if (extractions.value[extractIndex.value] === e) extractUrl.value = url
      else releasePdfSource(url)
    } catch {
      /* pruned meanwhile: the plain document stands in, beside the values */
    }
  }
  // No marked-up copy: the values are shown beside the plain document.
  if (!extractUrl.value && !pdfUrl.value && canOpen.value) await openMedia()
}

// Where each value is highlighted, once the PDF is rendered. The plain document
// marks nothing, so its absence of marks says nothing either.
async function readMarks() {
  const e = extractions.value[extractIndex.value]
  if (!e || !extractUrl.value || !extractViewerRef.value) return
  try {
    extractMarks.value = marksFromNotes(e, await extractViewerRef.value.annotationNotes())
    marksRead.value = true
  } catch {
    /* no page links; the values still stand */
  }
}

async function selectDocumentTab() {
  activeTab.value = 'document'
  if (!pdfUrl.value && canOpen.value) await openMedia()
}

function selectExtractedTab() {
  // Leaving the document drops its viewer, and with it unsaved markup.
  if (activeTab.value === 'document' && !confirmDiscard()) return
  activeTab.value = 'extracted'
}

function closeExtractUrl() {
  if (extractUrl.value) {
    releasePdfSource(extractUrl.value)
    extractUrl.value = ''
  }
  extractMarks.value = {}
  marksRead.value = false
}

// The marked-up copy as shown (the viewer's ⬇ on the Extracted data tab).
async function downloadExtracted() {
  let href = extractSrc.value
  if (!href) return
  if (isRangeSource(href)) {
    try {
      href = await fileService.downloadUrl(rangeSourceUid(href))
    } catch (e) {
      error.value = errorMessage(e, 'Failed to download')
      return
    }
  }
  const stem = (props.name || props.uid).replace(/\.[^./\\]+$/, '')
  const a = document.createElement('a')
  a.href = href
  a.download = extractUrl.value ? `${stem}-extracted.pdf` : `${stem}.pdf`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

// Switch to the Chat log tab, fetching the provenance HTML on first view. The
// HTML is injected into a shadow root (ShadowHtml) for style isolation.
async function selectChatlog() {
  activeTab.value = 'chatlog'
  const c = set.value.chatlog
  if (!c || chatlogHtml.value) return
  try {
    chatlogHtml.value = await renditionText(c.uid)
  } catch (e) {
    error.value = errorMessage(e, 'Failed to load the chat log')
  }
}

function cleanup() {
  if (previewUrl.value) {
    revokeRenditionUrl(previewUrl.value)
    previewUrl.value = ''
  }
  chatlogHtml.value = '' // plain text — no blob URL to revoke
  closeMedia()
  // closeMedia() above already clears the MARKUP half of the highlight
  // (markupView, activeMarkupCommentId, its blob URL). The thread half was
  // missed: onRestorePlain() sets activeThreadId when the reader activates any
  // plain comment, and nothing ever put it back. cleanup() runs from reload()
  // and on unmount, so clearing it here covers both a file change on a reused
  // instance and a close/reopen of the overlay.
  //
  // diffView goes with it. It is the substitute activeThreadId points AT, so
  // leaving it behind would keep a comparison of the previous file on screen
  // while its thread highlight had gone. NOT covered by a test: driving
  // onShowDiff from the component tests needs differenceService stubbed
  // (getWhenReady polls), and the panel is mid-teardown while it does. The
  // activeThreadId half above IS covered, both paths.
  //
  // Deliberately not reset: the ?comment=/?thread= deep link (focusComment /
  // focusThread). Those are the caller's intent for the file being opened, and
  // the flash they trigger clears itself after 1.6s.
  activeThreadId.value = null
  diffView.value = null
  diffError.value = ''
  closeExtractUrl()
  extractions.value = []
  extractVersion.value = ''
  extractIndex.value = 0
  renditionChildren = []
}
</script>

<style scoped>
.doc-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-start;
}

.dp-err {
  color: #b00020;
  font-size: 12px;
}

.dp-muted {
  color: var(--muted);
  font-size: 12px;
}

.dp-tabs {
  display: flex;
  gap: 4px;
  width: 100%;
  border-bottom: 1px solid var(--border);
  margin-bottom: 4px;
}

.dp-tab {
  appearance: none;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 6px 10px;
  font-size: 13px;
  color: var(--muted);
  cursor: pointer;
}

.dp-tab:hover {
  color: inherit;
}

.dp-tab.active {
  color: var(--accent, #2563eb);
  border-bottom-color: var(--accent, #2563eb);
  font-weight: 600;
}

.dp-chatlog {
  width: 100%;
  /* The chat-log is a self-contained provenance *document* (dark ink on white
     message bubbles). It renders in a Shadow DOM as a fragment, so its own
     `body { color }` rule never applies and the text would otherwise inherit the
     app's theme ink — light on white in dark mode. Pin it to a light document
     surface: `color` inherits across the shadow boundary, so the whole transcript
     (headings, bubbles, notes) stays readable in any theme, like the PDF preview.
     Fixed values on purpose — do NOT use theme vars here. */
  background: #ffffff;
  color: #1f2937;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 4px 14px;
}

.dp-chatlog-body {
  display: block;
  width: 100%;
}

.dp-img {
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
}

.dp-img.clickable {
  cursor: pointer;
}

/* Image zoom controls, teleported into the modal title-bar slot (#ov-titlebar). They
   still carry this component's scoped style id, so these rules apply after the move. */
.dp-imgzoom {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dp-imgzoom-range {
  width: 130px;
  cursor: pointer;
  accent-color: var(--primary);
}
.dp-imgzoom-pct {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  min-width: 3.2em;
  text-align: right;
}
.dp-imgzoom-reset {
  appearance: none;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--fg);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 12px;
  cursor: pointer;
}
.dp-imgzoom-reset:hover {
  border-color: var(--primary);
  color: var(--primary);
}

/* Overlay image: a frame that clips + a pane that scrolls (so a zoomed image pans). The
   frame is position:relative so the navigator can pin to it, outside the scroll flow.
   Base rules are inert; the overlay layouts below turn on the fill/clip/scroll. */
.dp-img-frame {
  position: relative;
  width: 100%;
}
.dp-img-pane .dp-img {
  display: block;
}
.dp-side-by-side .dp-img-frame,
.dp-fit-bottom .dp-img-frame,
.dp-full-min .dp-img-frame {
  flex: 1 1 auto;
  min-height: 0;
  align-self: stretch;
  overflow: hidden;
}
.dp-side-by-side .dp-img-pane,
.dp-fit-bottom .dp-img-pane,
.dp-full-min .dp-img-pane {
  position: absolute;
  inset: 0;
  overflow: auto;
}

/* Mini-map navigator: pinned to the pane's top-left, above the scrolling image. */
.dp-nav {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 5;
  padding: 3px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  cursor: crosshair;
  line-height: 0;
  touch-action: none; /* pointer-drag to pan, not a scroll gesture */
}
.dp-nav-thumb {
  display: block;
  border-radius: 3px;
  opacity: 0.95;
  user-select: none;
  -webkit-user-drag: none;
}
/* The viewport rectangle — the portion of the image currently in view. Clicks pass
   through to the navigator (which recentres), so the box itself is not a pointer target. */
.dp-nav-box {
  position: absolute;
  box-sizing: border-box;
  border: 2px solid var(--primary);
  background: color-mix(in srgb, var(--primary) 18%, transparent);
  pointer-events: none;
}

/* Full-screen: the frame fills the screen on a dark backdrop; the pane still scrolls
   (so a zoomed image pans) and the navigator + relocated controls overlay it. */
.dp-img-frame:fullscreen {
  width: 100%;
  height: 100%;
  background: #0b0b0c;
}
.dp-img-frame:fullscreen .dp-img-pane {
  position: absolute;
  inset: 0;
  overflow: auto;
}
/* The in-frame slot the image controls relocate into while full-screen. Empty and
   hidden otherwise (the controls live in the title bar then). */
.dp-fs-slot {
  display: none;
}
.dp-img-frame:fullscreen .dp-fs-slot {
  display: flex;
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 6;
  padding: 5px 8px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}

.dp-pdf {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}
/* The viewer, and in the extraction view the sidebar beside it. */
.dp-pdf-row {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 0;
  flex: 1 1 auto;
}
.dp-pdf-row.dp-extract {
  flex-direction: row;
  gap: 10px;
  align-items: stretch;
}
.dp-pdf-row > :first-child {
  flex: 1 1 auto;
  min-width: 0;
}

.dp-none {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 32px 16px;
  text-align: center;
}
.dp-none-icon {
  font-size: 48px;
  line-height: 1;
}
.dp-none-msg {
  margin: 0;
  color: var(--muted);
}
.dp-actions {
  display: flex;
  gap: 16px;
  align-items: center;
  flex-wrap: wrap;
}
.dp-diff-dead {
  padding: 0.75rem 1rem;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--muted);
  background: var(--card);
}

.dp-markup-tag {
  font-size: 12px;
  color: var(--primary);
  font-weight: 600;
  /* The action bar is crowded; clip rather than wrap it onto a second line.
     The title carries the unabbreviated pair. */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 28ch;
}
.dp-hint {
  font-size: 12px;
  color: var(--muted);
}
.dp-save-markup {
  font-weight: 600;
}

.dp-frame {
  width: 100%;
  height: 70vh;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
}

.dp-frame-full {
  height: calc(100vh - 150px);
}

.dp-video {
  background: #000;
  object-fit: contain;
}

.btn {
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--accent, #2563eb);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Right-align the video "Preview" action (the container is left-aligned). */
.btn-end {
  align-self: flex-end;
}

.link {
  align-self: flex-start;
  border: none;
  background: transparent;
  color: var(--accent, #2563eb);
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}

/* Combined preview + discussion (§10b). Stacked by default (e.g. the drawer);
   side-by-side when there's room on a full-width page. */
.dp-combined {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  min-width: 0;
}
.dp-combined.dp-side-by-side {
  flex-direction: row;
  align-items: stretch;
  /* Bound to the viewport so each pane scrolls independently — the document stays
     put while the chat scrolls, and vice versa (no page scroll). */
  height: calc(100vh - 140px);
  min-height: 0;
}
.dp-side-by-side .dp-main {
  overflow: auto;
}
.dp-side-by-side .dp-main .dp-frame,
.dp-side-by-side .dp-frame-full {
  height: 100%;
}
.dp-side-by-side .dp-main .dp-pdf {
  flex: 1 1 auto;
  min-height: 0;
}
.dp-main {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-start;
}
.dp-discussion {
  width: 100%;
  min-width: 0;
}
.dp-combined:not(.dp-side-by-side) .dp-discussion {
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
.dp-side-by-side .dp-discussion {
  flex: 0 0 380px;
  width: 380px;
  min-height: 0;
  border-left: 1px solid var(--border);
  padding-left: 10px;
}

/* Docked below: fit preview + discussion within the viewport (no page scroll) —
   shrink the preview and let each pane scroll internally. */
.dp-fit-bottom {
  height: calc(100vh - 140px);
  min-height: 0;
}
.dp-fit-bottom .dp-main {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.dp-fit-bottom .dp-main .dp-pdf {
  flex: 1 1 auto;
  min-height: 0;
}
.dp-fit-bottom .dp-frame,
.dp-fit-bottom .dp-frame-full {
  height: 100%;
}
.dp-fit-bottom .dp-img {
  max-height: 100%;
  object-fit: contain;
}
.dp-fit-bottom .dp-discussion {
  flex: 0 0 42%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* Minimized discussion on the full overlay: the panel collapses to a title-bar
   chip (combinedActive is false), so the layout gets neither the side-by-side nor
   the fit-bottom height cap. Without one, the fixed frame height (100vh - 150px)
   plus the action links beneath it overflow the overlay and force an outer
   scrollbar. Bound the preview to the viewport and let the PDF/video frame
   flex-shrink so the frame + the links below it fit with no scrolling. */
.dp-full-min {
  height: calc(100vh - 140px);
  min-height: 0;
}
.dp-full-min .dp-main {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.dp-full-min .dp-main .dp-pdf {
  flex: 1 1 auto;
  min-height: 0;
}
.dp-full-min .dp-frame-full {
  flex: 1 1 auto;
  min-height: 0;
  height: auto; /* override the fixed calc; fill the flex space instead */
}
.dp-full-min .dp-img {
  max-height: 100%;
  object-fit: contain;
}

/* Draggable divider (both orientations). */
.dp-splitter {
  flex: 0 0 auto;
  position: relative;
  align-self: stretch;
}
.dp-splitter.vertical {
  width: 9px;
  cursor: col-resize;
}
.dp-splitter.horizontal {
  height: 9px;
  cursor: row-resize;
}
.dp-splitter::before {
  content: '';
  position: absolute;
  background: var(--border);
  border-radius: 2px;
}
.dp-splitter.vertical::before {
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
}
.dp-splitter.horizontal::before {
  left: 0;
  right: 0;
  top: 50%;
  height: 2px;
  transform: translateY(-50%);
}
.dp-splitter:hover::before {
  background: var(--primary);
}
.dp-combined.dragging {
  user-select: none;
}
.dp-combined.dragging iframe {
  pointer-events: none;
}
.dp-fit-bottom .dp-thread {
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
}
.dp-thread {
  display: block;
  height: 65vh;
  border: 1px solid var(--border);
  border-radius: 8px;
}
/* Minimized: the panel is just its toggle button — no fixed height/border. */
.dp-thread-min {
  height: auto;
  border: none;
}
.dp-side-by-side .dp-thread {
  height: 100%;
}
.dp-discuss-btn {
  background: transparent;
  color: var(--accent, #2563eb);
  border: 1px solid var(--border);
}
</style>
