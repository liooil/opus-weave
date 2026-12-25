import { DraftPreview, DraftValidationError, ScoreDraft, lineDiff, requestDraft, selectionInstruction, type EditRange } from './state/ai-draft.ts'
import { AI_CONFIG_KEY, AiCredentials, credentialScope, publicConfig, loadPublicConfig } from './state/ai-credentials.ts'
/**
 * OpusWeave browser app — orchestrates the engine, WebMIDI manager,
 * recorder, mapping engine and MIDI learn. No layer reaches into
 * spessasynth classes directly (the engine wraps them).
 */
import { SpessaSynthEngine } from '../audio/spessa-synth-engine.ts'
import { renderMidiToWavBlob } from '../audio/offline-wav-renderer.ts'
import { selectAudioOutputDevice, type AudioOutputDevice, type SavedAudioOutput } from '../audio/audio-output.ts'
import { WebMidiManager, type MidiManagerState } from '../midi/web-midi-manager.ts'
import { MidiRecorder } from '../domain/midi/midi-recorder.ts'
import { MappingEngine, noteName, type BuiltinComputerLayoutId, type ComputerKeyAssignment } from '../domain/devices/mapping-engine.ts'
import { MidiLearn } from '../domain/midi-learn.ts'
import { findProfileForPort, overrideControl, type DeviceProfile } from '../domain/devices/device-profile.ts'
import { midiplusTinyPlusProfile } from '../domain/devices/midiplus-tiny-plus.ts'
import { VirtualKeyboard } from './components/virtual-keyboard.ts'
import { isPressureSensitive, pressureToVelocity } from './pointer-pressure.ts'
import { modelDirectory, type ModelDirectoryModel, type ModelDirectoryProvider } from './model-catalog.ts'
import { enableHorizontalPointerScroll } from './components/horizontal-pointer-scroll.ts'
import { getLocale, resolveLocale, setLocale, t, translateDocument, type TranslationValues } from './i18n.ts'
import { compileScoreText, extractMelodyFromMidi, extractMelodyFromRecording, type MelodyExtractionResult, type MelodyVoiceStrategy } from '../domain/owt/integration.ts'
import { parseOwt, parseOwtLoose } from '../domain/owt/parser.ts'
import { parseRational, rational, rationalToNumber } from '../domain/owt/rational.ts'
import { serializeOwt } from '../domain/owt/serializer.ts'
import { buildOwt01Reference } from '../domain/owt/reference.ts'
import type { OwtDiagnostic, OwtDocument } from '../domain/owt/ast.ts'
import { activeOwtPlaybackIds, activeOwtSourceRanges, buildOwtPlaybackMap, cursorOwtPlaybackTokens, playbackStartForSourceRanges, type OwtPlaybackToken, type OwtSourceRange } from '../domain/owt/playback-map.ts'
import { owtLexicalRanges, renderOwtHighlight, type OwtDecoration, type OwtLexicalRange } from './components/owt-highlighter.ts'
import { ModalOwtEditor, normalizedSelection, owtMotionDestinations, type ModalEditorViewState, type OwtMotionDestination } from './editor/modal-editor.ts'
import { buildOwtSyntaxIndex, objectContaining, replaceOwtEventPitch, semanticDeletionEdits, type OwtDiagnosticRange, type OwtTextObject } from './editor/owt-objects.ts'
import { buildPracticePrompts, PracticeSession } from '../domain/owt/practice-session.ts'
import { BUILTIN_OWT_EXAMPLES, builtinOwtExample } from '../domain/owt/builtin-examples.ts'
import { buildScoreViewModel, type ScoreViewModel } from '../domain/owt/score-views.ts'
import { renderJianpuScore, renderStaffScore } from './components/score-views.ts'
import { buildManualOwtPrompt, createOwtWithAi, defaultOwtAiPromptTemplates, DEFAULT_OWT_AI_CONFIG, hasConfiguredAiApi, testOwtAiConnection, validateOwtAiPromptTemplates, type OwtAiConfig, type OwtAiPromptTemplates, type OwtAiRequest, type OwtAiTransportOptions } from '../domain/ai/owt-ai.ts'
import { aiProviderHint, discoverAiBillingCurrency, discoverAiModels, type AiModelInfo, type AiProtocol, type AiTokenUsage } from '../domain/ai/providers.ts'
import { AI_BILLING_CURRENCIES, AI_USD_CNY_REFERENCE_DATE, AI_USD_CNY_REFERENCE_RATE, normalizeAiBillingCurrencyPreference, resolveAiBillingCurrency, resolveAiTokenRates, type AiBillingCurrency, type AiBillingCurrencyPreference } from '../domain/ai/pricing.ts'
import { RealtimeImprovSession, type ImprovRole } from '../domain/ai/realtime-improv.ts'
import { currentDeepSeekModel, DEEPSEEK_FLASH_MODEL } from '../domain/ai/deepseek-model.ts'
import { generateImprovPlan } from '../domain/ai/realtime-improv-client.ts'
import { improvScore } from '../domain/ai/realtime-improv-score.ts'
import { drawImprovRoll } from './components/improv-roll.ts'
import { mediaFileToAiAttachments } from './ai-media.ts'
import { scoreFileKind } from './open-file.ts'
import { nextThemePreference, normalizeThemePreference, resolveTheme, type ThemePreference } from './theme.ts'
import { decodeOwtHash, encodeOwtHash } from './owt-url-state.ts'
import { createFullCompositionWorkflow } from './controllers/composition-controller.ts'
import type { FullCompositionAnalysis, FullCompositionStage, FullCompositionStreamUpdate } from '../domain/ai/full-composition.ts'
import { repairCommonOwtErrors } from '../domain/owt/repair.ts'
import { attachSourceHover, describeOwtSourceToken, type SourceHoverField } from './views/source-hover-view.ts'
import { computerInputKey, computerKeyLabel, computerKeyWidth, keyboardSectionsForLayout } from './keyboard/layout-view-model.ts'
import { resolveComputerLayoutPreference } from './keyboard/computer-layout-preference.ts'
import { AI_CUSTOM_MODEL_VALUE, resolveAiModelChoice, selectedAiModelId } from './ai-model-choice.ts'
import { findAiDirectoryModel } from './ai-directory-lookup.ts'
import { appendAiUsageRecord, createAiUsageRecord, emptyAiUsageSession, parseAiUsageSession, repriceSingleAiUsageSession, type AiUsageRatesByCurrency, type AiUsageSessionStats } from './ai-usage-stats.ts'
import { defaultManagedConnectionWhenUnset, isManagedProviderBaseUrl, isManagedQuotaExceededError, managedQuotaFromHeaders, MANAGED_PROVIDER, MANAGED_PROVIDER_ID, type ManagedQuota } from './managed-provider.ts'
import { incrementalTextPatch, shouldFollowScrollEnd } from './rendering/incremental-render.ts'
import { byId as $, clearStatus, retranslateTrackedCopy, setStatus, setTranslatedStatus, setTranslatedText, showError } from './views/status-view.ts'
import { WorkspaceStore, type CompositionWorkflowState, type ImprovState, type WorkspaceState } from './state/workspace-store.ts'
import { TransportController } from './controllers/transport-controller.ts'
import appIconUrl from './assets/app-icon.svg' with { type: 'file' }
import appIcon32Url from './assets/app-icon-32.png' with { type: 'file' }
import appIcon256Url from './assets/app-icon-256.png' with { type: 'file' }
import fileIconUrl from './assets/file-icon.svg' with { type: 'file' }
import builtInGmSoundFontUrl from './assets/soundfonts/FluidR3Mono_GM.sf3' with { type: 'file' }
import builtInGmLicenseUrl from './assets/soundfonts/FluidR3Mono_License.md' with { type: 'file' }
import freePianoSoundFontUrl from './assets/freepiano-mda-piano.sf2' with { type: 'file' }

$<HTMLImageElement>('brand-mark').src = appIconUrl
$<HTMLLinkElement>('app-icon-svg').href = appIconUrl
$<HTMLLinkElement>('app-icon-32').href = appIcon32Url
$<HTMLLinkElement>('app-icon-256').href = appIcon256Url
$<HTMLElement>('file-menu-icon').style.setProperty('--control-icon-url', `url("${fileIconUrl}")`)

const localeButton = $<HTMLButtonElement>('language-toggle')
const themeButton = $<HTMLButtonElement>('theme-toggle')
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
let themePreference: ThemePreference = normalizeThemePreference(window.localStorage.getItem('opusweave.theme'))
const initialLocale = resolveLocale(window.localStorage.getItem('opusweave.locale') ?? navigator.language)
setLocale(initialLocale)
renderThemePreference()
translateDocument()
retranslateTrackedCopy()
updateLanguageToggleCopy()

function updateLanguageToggleCopy(): void {
  const key = document.documentElement.lang === 'en'
    ? 'language.switchToChinese'
    : 'language.switchToEnglish'
  localeButton.title = t(key)
  localeButton.setAttribute('aria-label', t(key))
}

function renderThemePreference(): void {
  const effectiveTheme = resolveTheme(themePreference, systemTheme.matches)
  document.documentElement.dataset.theme = themePreference
  document.documentElement.dataset.effectiveTheme = effectiveTheme
  document.documentElement.style.colorScheme = effectiveTheme
  themeButton.dataset.themeState = themePreference
  themeButton.title = t(`theme.${themePreference}`)
  themeButton.setAttribute('aria-label', t(`theme.${themePreference}`))
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute(
    'content',
    effectiveTheme === 'dark' ? '#0b0c10' : '#f4f5ef',
  )
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="settings-theme"]')) {
    radio.checked = radio.value === themePreference
  }
}


themeButton.addEventListener('click', () => {
  themePreference = nextThemePreference(themePreference)
  window.localStorage.setItem('opusweave.theme', themePreference)
  renderThemePreference()
  markSettingsSaved()
})

systemTheme.addEventListener('change', () => {
  if (themePreference === 'system') renderThemePreference()
})

localeButton.addEventListener('click', () => {
  const previousDefaults = defaultOwtAiPromptTemplates(getLocale())
  const templatesUseDefaults = Object.entries(previousDefaults).every(([key, value]) => currentAiPromptTemplates()[key as keyof OwtAiPromptTemplates] === value)
  const locale = document.documentElement.lang === 'en' ? 'zh-CN' : 'en'
  setLocale(locale)
  window.localStorage.setItem('opusweave.locale', locale)
  syncAutomaticComputerKeyboardLayout()
  translateDocument()
  if (templatesUseDefaults) {
    renderAiConfig({ ...currentAiConfig(), locale, promptTemplates: defaultOwtAiPromptTemplates(locale) })
    persistAiConfig()
  }
  retranslateTrackedCopy()
  renderMidiState(midiManager.getState())
  if (timelineModel) renderTimelineView()
  renderLearnBindings()
  populatePresets()
  void refreshAudioOutputs(false)
  renderComputerKeyMap()
  updateComputerMapToggleCopy()
  modalEditor.refresh()
  if (practiceSession) renderPracticeGuide()
  updateRealtimeImprovUi()
  renderAiComposeButton()
  renderAiBillingCurrencyControl()
  renderManagedProviderState()
  applyModelMetadataFromCurrent()
  renderDirectoryDetail()
  renderAiUsageStats()
  renderAiActivity()
  renderScoreViewCycleButton()
  renderOwtReference()
  if (activeScoreView === 'staff' || activeScoreView === 'jianpu') renderNotationViews()
  updateLanguageToggleCopy()
  const settingsLanguage = document.querySelector<HTMLSelectElement>('#settings-language')
  if (settingsLanguage) settingsLanguage.value = locale
  updateAiSettingsState()
  markSettingsSaved()
  renderThemePreference()
})

const workspaceTabs = [...document.querySelectorAll<HTMLButtonElement>('[data-page-target]')]
const workspacePages = [...document.querySelectorAll<HTMLElement>('[data-workspace-page]')]
const studioOnlyTopbarControls = [...document.querySelectorAll<HTMLElement>('[data-studio-only]')]

function showWorkspacePage(pageId: string): void {
  for (const control of studioOnlyTopbarControls) {
    control.hidden = pageId !== 'studio'
  }
  for (const page of workspacePages) {
    const active = page.dataset.workspacePage === pageId
    page.hidden = !active
    page.classList.toggle('active', active)
  }
  for (const tab of workspaceTabs) {
    const active = tab.dataset.pageTarget === pageId
    tab.classList.toggle('active', active)
    if (active) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  }
  window.scrollTo({ top: 0, behavior: 'smooth' })
  if (pageId === 'studio') requestAnimationFrame(scheduleKeyboardLinks)
}

for (const tab of workspaceTabs) {
  tab.addEventListener('click', () => showWorkspacePage(tab.classList.contains('active') ? 'studio' : tab.dataset.pageTarget!))
}

const settingsNavItems = [...document.querySelectorAll<HTMLButtonElement>('[data-settings-target]')]
const settingsPanels = [...document.querySelectorAll<HTMLElement>('[data-settings-panel]')]
const settingsShell = document.querySelector<HTMLElement>('.settings-shell')!

function showSettingsPanel(panelId: string): void {
  for (const item of settingsNavItems) {
    const active = item.dataset.settingsTarget === panelId
    item.classList.toggle('active', active)
    if (active) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  }
  for (const panel of settingsPanels) {
    const active = panel.dataset.settingsPanel === panelId
    panel.hidden = !active
    panel.classList.toggle('active', active)
  }
  settingsShell.classList.add('showing-panel')
  if (matchMedia('(max-width: 700px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' })
}

for (const item of settingsNavItems) item.addEventListener('click', () => showSettingsPanel(item.dataset.settingsTarget!))
$('settings-mobile-back').addEventListener('click', () => settingsShell.classList.remove('showing-panel'))

let settingsSavedTimer: number | undefined

function renderSettingsSaveState(key: 'settings.saved' | 'settings.saving' | 'settings.saveError', kind: 'is-saved' | 'is-saving' | 'is-error'): void {
  const state = $('settings-save-state')
  state.className = `settings-save-state ${kind}`
  const copy = state.querySelector<HTMLElement>('span:last-child')
  if (copy) copy.textContent = t(key)
}

function markSettingsSaving(): void {
  window.clearTimeout(settingsSavedTimer)
  renderSettingsSaveState('settings.saving', 'is-saving')
  settingsSavedTimer = window.setTimeout(markSettingsSaved, 280)
}

function markSettingsSaved(): void {
  window.clearTimeout(settingsSavedTimer)
  renderSettingsSaveState('settings.saved', 'is-saved')
}

for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="settings-theme"]')) {
  radio.checked = radio.value === themePreference
}
$<HTMLSelectElement>('settings-language').value = getLocale()
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="settings-theme"]')) {
  radio.addEventListener('change', () => {
    if (!radio.checked) return
    themePreference = radio.value as ThemePreference
    window.localStorage.setItem('opusweave.theme', themePreference)
    renderThemePreference()
    markSettingsSaved()
  })
}
$<HTMLSelectElement>('settings-language').addEventListener('change', (event) => {
  if ((event.target as HTMLSelectElement).value !== getLocale()) localeButton.click()
})

function fmtTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) secs = 0
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function downloadBuffer(buf: ArrayBuffer, name: string, mime: string): void {
  const blob = new Blob([buf], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function downloadText(text: string, name: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  downloadBlob(blob, name)
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

const DEFAULT_OWT_SCORE = `owt 0.1 score

title "New Melody"
ppq 480
meter 1:1 4/4
tempo 1:1 120
key 1:1 C major

track "Melody" channel=1 program=0 velocity=88

| C4:1 D4:1 E4:1 G4:1 |

end
`

// ─── State ───────────────────────────────────────────────────────────────────

let engine: SpessaSynthEngine | null = null
let loopPlayback = false
let builtInSoundFontPromise: Promise<void> | null = null
let bundledPianoReady = false
let builtInGmReady = false
let customSoundFontName: string | null = null
const BUILT_IN_SOUND_FONT_NAME = 'FreePiano mda Piano + FluidR3Mono GM'
let timelineModel: ScoreViewModel | null = null
let timelineBeatWidth = 64
let playbackPositionFrame = 0
const owtEditor = $<HTMLTextAreaElement>('owt-editor')
const owtHighlight = $<HTMLElement>('owt-highlight')
const owtEditorShell = document.querySelector<HTMLElement>('.owt-editor-shell')!
let owtLexicalTokens: OwtLexicalRange[] = []
let owtPlaybackTokens: OwtPlaybackToken[] = []
let owtPlaybackRanges: OwtSourceRange[] = []
let owtActiveRangeKey = ''
let scoreCursorSeconds = 0
let scoreCursorTokens: OwtPlaybackToken[] = []
let scoreCursorRanges: OwtSourceRange[] = []
let owtSyntaxIndex = buildOwtSyntaxIndex('')
let owtModalView: ModalEditorViewState | undefined
let owtValidationTimer = 0

function updateTextNode(node: Text, text: string): void {
  const patch = incrementalTextPatch(node.data, text)
  if (patch.kind === 'append') node.appendData(patch.text)
  else if (patch.kind === 'replace') node.replaceData(0, node.length, patch.text)
}

const initialWorkspaceState: WorkspaceState = {
  owt: DEFAULT_OWT_SCORE,
  documentVersion: 0,
  selectedRanges: [],
  midiLoaded: false,
  recording: false,
  transport: { kind: 'idle', positionSeconds: 0, loop: false },
  improv: { kind: 'off' },
  composition: { kind: 'idle', mode: 'sketch' },
  activity: { kind: 'idle' },
}
const workspaceStore = new WorkspaceStore(initialWorkspaceState)
const transportController = new TransportController(workspaceStore, {
  pause: () => engine?.pause(),
  stop: () => engine?.stop(),
  panic: () => engine?.panic(),
  clearPlaybackMapping: clearOwtPlaybackContext,
})

function scheduleOwtValidation(): void {
  window.clearTimeout(owtValidationTimer)
  owtValidationTimer = window.setTimeout(() => {
    const result = parseOwt(owtEditor.value)
    renderOwtDiagnostics(result.diagnostics)
    if (!result.document) {
      setTranslatedStatus('owt-status', 'owt.invalid', { count: result.diagnostics.filter((item) => item.severity === 'error').length }, 'err')
    } else if ($('owt-status').dataset.statusKey === 'owt.invalid') {
      clearStatus('owt-status')
    }
  }, 180)
}
let owtDiagnostics: OwtDiagnostic[] = []
let owtHasErrors = false
let selectionPlaybackTimer: number | undefined
type ScoreViewId = 'owt' | 'timeline' | 'staff' | 'jianpu'
const SCORE_VIEW_ORDER: readonly ScoreViewId[] = ['owt', 'timeline', 'staff', 'jianpu']
const SCORE_VIEW_ICONS: Record<ScoreViewId, string> = { owt: '<>', timeline: '▥', staff: '𝄞', jianpu: '1' }
const SCORE_VIEW_PREFERENCE_KEY = 'opusweave.score-view'
const scoreViewTabs = [...document.querySelectorAll<HTMLButtonElement>('[data-score-view-target]')]
const scoreViewPanels = [...document.querySelectorAll<HTMLElement>('[data-score-view]')]
const scoreViewCycleButton = $<HTMLButtonElement>('btn-score-view-cycle')
let activeScoreView: ScoreViewId = 'owt'
let owtRevision = 0
let timelineOwtRevision = -1
function rebuildScoreCursorMap(): boolean {
  if (owtPlaybackTokens.length) return true
  const result = parseOwt(owtEditor.value)
  if (!result.document) return false
  owtPlaybackTokens = buildOwtPlaybackMap(owtEditor.value, result.document)
  return owtPlaybackTokens.length > 0
}

function setScoreCursor(seconds: number, reveal = false): void {
  if (owtPlaybackTokens.length === 0 && !rebuildScoreCursorMap()) return
  scoreCursorSeconds = Math.max(0, seconds)
  const cursors = cursorOwtPlaybackTokens(owtPlaybackTokens, scoreCursorSeconds)
  if (!reveal && playbackActive && cursors.length === scoreCursorTokens.length && cursors.every((token, i) => token === scoreCursorTokens[i])) return
  scoreCursorTokens = cursors
  scoreCursorRanges = scoreCursorTokens.map(({ start, end }) => ({ start, end }))
  renderOwtEditorHighlight()
  updateNotationCursorHighlight()
  updateTimelineCursorHighlight()
  if (reveal && scoreCursorRanges[0]) revealOwtSourceRange(scoreCursorRanges[0])
}

function setScoreCursorFromSelections(selections: readonly { anchor: number; head: number }[]): void {
  if (!rebuildScoreCursorMap()) return
  const ranges = selections.map(normalizedSelection)
  setScoreCursor(playbackStartForSourceRanges(owtPlaybackTokens, ranges))
}

let notationRefreshTimer: number | undefined
let notationActiveEventKey = ''

function renderNotationViews(): void {
  const result = parseOwt(owtEditor.value)
  if (!result.document) {
    const empty = `<div class="notation-empty">${t('scoreViews.invalid')}</div>`
    $('staff-score').innerHTML = empty
    $('jianpu-score').innerHTML = empty
    return
  }
  const model = buildScoreViewModel(result.document)
  $('staff-score').innerHTML = renderStaffScore(model)
  $('jianpu-score').innerHTML = renderJianpuScore(model)
  notationActiveEventKey = ''
  updateNotationPlaybackHighlight(engine?.getPlaybackPosition()?.seconds ?? -1)
  updateNotationCursorHighlight()
  for (const element of document.querySelectorAll<HTMLElement>('#staff-score [data-owt-event], #jianpu-score [data-owt-event]')) {
    element.addEventListener('click', () => {
      const token = owtPlaybackTokens.find((item) => item.playbackId === element.dataset.owtEvent)
      if (!token) return
      modalEditor.selectRange(token.start, token.end, true)
      setScoreCursor(token.startSeconds, true)
    })
    const token = owtPlaybackTokens.find((item) => item.playbackId === element.dataset.owtEvent)
    if (token) {
      const raw = owtEditor.value.slice(token.start, token.end)
      attachSourceHover(element, raw, () => describeOwtSourceToken(raw, t))
    }
  }
}

function scheduleNotationRefresh(): void {
  window.clearTimeout(notationRefreshTimer)
  notationRefreshTimer = window.setTimeout(() => {
    if (activeScoreView === 'staff' || activeScoreView === 'jianpu') renderNotationViews()
  }, 80)
}

function updateNotationCursorHighlight(): void {
  const cursorIds = new Set(scoreCursorTokens.map((token) => token.playbackId))
  document.querySelectorAll<HTMLElement>('#staff-score [data-owt-event], #jianpu-score [data-owt-event]').forEach((element) => {
    const cursor = cursorIds.has(element.dataset.owtEvent ?? '')
    element.classList.toggle('is-cursor', cursor)
    element.classList.toggle('is-selected', cursor)
    element.classList.toggle('is-playing', cursor)
  })
}

function updateTimelineCursorHighlight(): void {
  const root = $('timeline-cursors')
  root.replaceChildren()
  document.querySelectorAll<HTMLElement>('#timeline-tracks [data-owt-event]').forEach((element) => element.classList.remove('is-selected'))
  if (!timelineModel) return
  for (const token of scoreCursorTokens) {
    const trackIndex = Number(token.playbackId.split(':', 1)[0])
    const event = document.querySelector<HTMLElement>(`#timeline-tracks [data-owt-event="${CSS.escape(token.playbackId)}"]`)
    if (!event || !Number.isInteger(trackIndex)) continue
    event.classList.add('is-selected')
    const cursor = document.createElement('span')
    cursor.className = 'timeline-track-cursor is-playing'
    cursor.dataset.trackIndex = String(trackIndex)
    cursor.style.left = event.style.left
    cursor.style.top = `${34 + trackIndex * 62}px`
    cursor.style.height = '62px'
    root.appendChild(cursor)
  }
}

function syncTimelineFromCurrentOwt(): boolean {
  const result = parseOwt(owtEditor.value)
  if (!result.document) {
    timelineModel = null
    renderTimelineView()
    setTranslatedStatus('timeline-status', 'scoreViews.timelineInvalid', {
      error: result.diagnostics.find((item) => item.severity === 'error')?.message ?? t('scoreViews.invalid'),
    }, 'err')
    return false
  }
  timelineModel = buildScoreViewModel(result.document)
  owtPlaybackTokens = buildOwtPlaybackMap(owtEditor.value, result.document)
  scoreCursorTokens = cursorOwtPlaybackTokens(owtPlaybackTokens, scoreCursorSeconds)
  scoreCursorRanges = scoreCursorTokens.map(({ start, end }) => ({ start, end }))
  timelineOwtRevision = owtRevision
  renderTimelineView()
  setTranslatedStatus('timeline-status', 'scoreViews.timelineSynced', {}, 'ok')
  return true
}

function showScoreView(view: ScoreViewId, persist = true): void {
  activeScoreView = view
  for (const panel of scoreViewPanels) {
    const active = panel.dataset.scoreView === view
    panel.hidden = !active
    panel.classList.toggle('active', active)
  }
  for (const tab of scoreViewTabs) {
    const active = tab.dataset.scoreViewTarget === view
    tab.classList.toggle('active', active)
    tab.setAttribute('aria-selected', String(active))
  }
  if (view === 'timeline' && timelineOwtRevision !== owtRevision) syncTimelineFromCurrentOwt()
  if (view === 'staff' || view === 'jianpu') renderNotationViews()
  renderScoreViewCycleButton()
  if (persist) window.localStorage.setItem(SCORE_VIEW_PREFERENCE_KEY, view)
}

function nextScoreView(view: ScoreViewId = activeScoreView): ScoreViewId {
  return SCORE_VIEW_ORDER[(SCORE_VIEW_ORDER.indexOf(view) + 1) % SCORE_VIEW_ORDER.length]!
}

function renderScoreViewCycleButton(): void {
  const next = nextScoreView()
  const currentLabel = t(`scoreViews.${activeScoreView}`)
  const nextLabel = t(`scoreViews.${next}`)
  const action = t('scoreViews.cycle', { current: currentLabel, next: nextLabel })
  const icon = $<HTMLElement>('score-view-cycle-icon')
  icon.textContent = SCORE_VIEW_ICONS[activeScoreView]
  icon.classList.toggle('text-icon', activeScoreView === 'owt' || activeScoreView === 'jianpu')
  $('score-view-cycle-label').textContent = currentLabel
  scoreViewCycleButton.title = action
  scoreViewCycleButton.setAttribute('aria-label', action)
}

function cycleScoreView(): void {
  if (improvOpen) closeRealtimeImprov()
  showScoreView(nextScoreView())
}

for (const tab of scoreViewTabs) tab.addEventListener('click', () => {
  if (improvOpen) closeRealtimeImprov()
  showScoreView(tab.dataset.scoreViewTarget as ScoreViewId)
})
scoreViewCycleButton.addEventListener('click', cycleScoreView)
$('btn-score-view-play').addEventListener('click', () => void Promise.resolve(handleModalCommand('play-pause')).catch((error) => {
  setTranslatedStatus('owt-status', 'owt.error', { error: error instanceof Error ? error.message : String(error) }, 'err')
}))

$('btn-loop-playback').addEventListener('click', () => {
  loopPlayback = !loopPlayback
  transportController.setLoop(loopPlayback)
  if (!improvSession.active) engine?.setLooping(loopPlayback)
  renderLoopPlaybackUi()
  setTranslatedStatus('owt-status', loopPlayback ? 'playback.loopOn' : 'playback.loopOff', {}, 'ok')
})
function syncOwtHighlightScroll(): void {
  owtHighlight.scrollTop = owtEditor.scrollTop
  owtHighlight.scrollLeft = owtEditor.scrollLeft
  if (owtModalView?.selections[owtModalView.primary]) renderMotionDestinations(owtMotionDestinations(owtSyntaxIndex, owtModalView.selections[owtModalView.primary]!))
  renderOwtDiagnosticLines()
  hideOwtDiagnosticTooltip()
}

function modalDecorations(): OwtDecoration[] {
  if (!owtModalView) return []
  const decorations: OwtDecoration[] = []
  for (let index = 0; index < owtModalView.selections.length; index++) {
    const range = normalizedSelection(owtModalView.selections[index]!)
    decorations.push({
      start: range.start,
      end: range.end,
      className: index === owtModalView.primary ? 'owt-selection-primary' : 'owt-selection-secondary',
    })
    if (range.start === range.end && index !== owtModalView.primary) decorations.push({ start: range.start, end: range.end, className: 'owt-modal-cursor' })
  }
  for (const range of owtSyntaxIndex.diagnostics) decorations.push({ start: range.start, end: range.end, className: 'owt-diagnostic-range' })
  for (const range of scoreCursorRanges) decorations.push({ start: range.start, end: range.end, className: 'owt-score-cursor is-playing' })
  return decorations
}

function motionDestinationDecorations(): OwtDecoration[] {
  if (!owtModalView || owtModalView.mode === 'raw' || owtModalView.mode === 'insert' || owtModalView.selections.length === 0) return []
  const unique = new Map<string, OwtDecoration>()
  for (const destination of owtMotionDestinations(owtSyntaxIndex, owtModalView.selections[owtModalView.primary]!)) {
    const decoration = {
      start: destination.start,
      end: destination.end,
      className: destination.kind === 'measure' ? 'owt-motion-target owt-motion-target-measure' : 'owt-motion-target',
    }
    unique.set(`${decoration.start}:${decoration.end}:${decoration.className}`, decoration)
  }
  return [...unique.values()]
}

function owtEditorMetrics(): { lineHeight: number; paddingTop: number; paddingLeft: number } {
  const style = getComputedStyle(owtEditor)
  return {
    lineHeight: Number.parseFloat(style.lineHeight) || 19,
    paddingTop: Number.parseFloat(style.paddingTop) || 0,
    paddingLeft: Number.parseFloat(style.paddingLeft) || 0,
  }
}

function sourceLineEnds(text: string): number[] {
  const ends: number[] = []
  let cursor = 0
  while (true) {
    const newline = text.indexOf('\n', cursor)
    ends.push(newline < 0 ? text.length : newline)
    if (newline < 0) break
    cursor = newline + 1
  }
  return ends
}

function positionForSourceOffset(offset: number): { left: number; top: number } {
  const before = owtEditor.value.slice(0, offset).split('\n')
  const line = before.length - 1
  const column = before.at(-1)?.length ?? 0
  const style = getComputedStyle(owtEditor)
  const metrics = owtEditorMetrics()
  const ruler = document.createElement('canvas').getContext('2d')!
  ruler.font = style.font
  return {
    left: metrics.paddingLeft + ruler.measureText(owtEditor.value.slice(offset - column, offset)).width - owtEditor.scrollLeft,
    top: metrics.paddingTop + line * metrics.lineHeight - owtEditor.scrollTop,
  }
}

function sourceOffsetForClientPoint(clientX: number, clientY: number): number {
  const text = owtEditor.value
  const lineEnds = sourceLineEnds(text)
  const metrics = owtEditorMetrics()
  const rect = owtEditor.getBoundingClientRect()
  const ruler = document.createElement('canvas').getContext('2d')!
  ruler.font = getComputedStyle(owtEditor).font
  const x = clientX - rect.left + owtEditor.scrollLeft - metrics.paddingLeft
  const y = clientY - rect.top + owtEditor.scrollTop - metrics.paddingTop
  const line = Math.max(0, Math.min(lineEnds.length - 1, Math.floor(y / metrics.lineHeight)))
  const lineStart = line === 0 ? 0 : lineEnds[line - 1]! + 1
  const lineEnd = lineEnds[line]!
  const lineText = text.slice(lineStart, lineEnd)
  let low = 0
  let high = lineText.length
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (ruler.measureText(lineText.slice(0, mid)).width <= x) low = mid
    else high = mid - 1
  }
  return lineStart + low
}

function renderMotionDestinations(destinations: readonly OwtMotionDestination[]): void {
  const root = $('owt-motion-destinations')
  root.replaceChildren()
  const groups = new Map<string, OwtMotionDestination[]>()
  for (const destination of destinations) {
    const key = `${destination.kind}:${destination.start}:${destination.end}`
    groups.set(key, [...(groups.get(key) ?? []), destination])
  }
  for (const group of groups.values()) {
    const destination = group[0]!
    const position = positionForSourceOffset(destination.start)
    const badge = document.createElement('span')
    badge.className = `owt-motion-destination ${destination.kind}`
    badge.textContent = group.map((item) => item.keys).join(' / ')
    badge.style.left = `${Math.max(5, position.left)}px`
    badge.style.top = `${Math.max(18, position.top)}px`
    root.appendChild(badge)
  }
}

function renderOwtEditorHighlight(): void {
  const destinations = owtModalView && owtModalView.selections[owtModalView.primary]
    ? owtMotionDestinations(owtSyntaxIndex, owtModalView.selections[owtModalView.primary]!)
    : []
  owtHighlight.innerHTML = renderOwtHighlight(owtEditor.value, owtPlaybackRanges, owtLexicalTokens, [...modalDecorations(), ...motionDestinationDecorations()])
  renderMotionDestinations(destinations)
  syncOwtHighlightScroll()
}

function refreshOwtLexicalHighlight(): void {
  owtLexicalTokens = owtLexicalRanges(owtEditor.value)
}

function clearOwtPlaybackContext(): void {
  window.clearTimeout(selectionPlaybackTimer)
  owtPlaybackTokens = []
  owtPlaybackRanges = []
  owtActiveRangeKey = ''
  updateNotationPlaybackHighlight(-1)
  renderOwtEditorHighlight()
}

function syncOwtUrlHash(text: string): void {
  const hash = encodeOwtHash(text)
  if (window.location.hash === hash) return
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
}

function setOwtEditorText(text: string, record = false): void {
  if (improvSession.active || improvStarting) stopRealtimeImprov(false)
  owtEditor.scrollTop = 0
  owtEditor.scrollLeft = 0
  clearOwtPlaybackContext()
  modalEditor.setText(text, record)
  if (owtModalView?.mode !== 'raw') selectSemanticAt(0)
}

function revealOwtSourceRange(range: OwtSourceRange): void {
  const line = owtEditor.value.slice(0, range.start).split('\n').length - 1
  const style = getComputedStyle(owtEditor)
  const lineHeight = Number.parseFloat(style.lineHeight) || 19
  const paddingTop = Number.parseFloat(style.paddingTop) || 0
  const top = paddingTop + line * lineHeight
  const bottom = top + lineHeight
  if (top < owtEditor.scrollTop || bottom > owtEditor.scrollTop + owtEditor.clientHeight) {
    owtEditor.scrollTop = Math.max(0, top - owtEditor.clientHeight * 0.4)
    syncOwtHighlightScroll()
  }
}

function selectedPlaybackTrackIndex(): number {
  const selection = owtModalView?.selections[owtModalView.primary]
  if (!selection) return 0
  const range = normalizedSelection(selection)
  const token = owtPlaybackTokens.find((candidate) => candidate.start < range.end && candidate.end > range.start)
  return token ? Number(token.playbackId.split(':', 1)[0]) : 0
}

function primaryOwtPlaybackRange(): OwtSourceRange | undefined {
  const primaryTrack = selectedPlaybackTrackIndex()
  const primaryToken = scoreCursorTokens.find((token) => token.playbackId.startsWith(`${primaryTrack}:`))
    ?? scoreCursorTokens[0]
  return primaryToken ? { start: primaryToken.start, end: primaryToken.end } : undefined
}

function updateOwtPlaybackHighlight(seconds: number, duration: number): void {
  if (duration > 0) setScoreCursor(seconds)
  updateNotationPlaybackHighlight(duration > 0 ? seconds : -1)
  if (duration <= 0 || owtPlaybackTokens.length === 0) {
    if (owtActiveRangeKey !== '') {
      owtActiveRangeKey = ''
      owtPlaybackRanges = []
      renderOwtEditorHighlight()
    }
    return
  }
  const ranges = activeOwtSourceRanges(owtPlaybackTokens, seconds)
  const key = ranges.map((range) => `${range.start}:${range.end}`).join(',')
  if (key === owtActiveRangeKey) return
  owtActiveRangeKey = key
  owtPlaybackRanges = ranges
  renderOwtEditorHighlight()
  if (ranges.length > 0) {
    const primaryRange = primaryOwtPlaybackRange()
    if (primaryRange) revealOwtSourceRange(primaryRange)
  }
}

function updateNotationPlaybackHighlight(seconds: number): void {
  const activeIds = seconds < 0 ? [] : activeOwtPlaybackIds(owtPlaybackTokens, seconds)
  const key = `${activeIds.join(',')}|${scoreCursorTokens.map((token) => token.playbackId).join(',')}|${playbackActive}`
  if (key === notationActiveEventKey) return
  notationActiveEventKey = key
  const active = new Set(activeIds)
  const cursors = new Set(scoreCursorTokens.map((token) => token.playbackId))
  document.querySelectorAll<HTMLElement>('#staff-score [data-owt-event], #jianpu-score [data-owt-event]').forEach((element) => {
    const id = element.dataset.owtEvent ?? ''
    const playing = active.has(id) || (!playbackActive && cursors.has(id))
    element.classList.toggle('is-playing', playing)
    if (playing) element.setAttribute('aria-current', 'true')
    else element.removeAttribute('aria-current')
  })
}

function modalHint(prefix: string): string {
  if (prefix === 'space') return t('modal.hintSpace')
  if (prefix === 'space-x') return t('modal.hintObjects')
  if (prefix === 'space-mode') return t('modal.hintModes')
  if (prefix === 'space-view') return t('modal.hintViews')
  if (prefix === 'space-action') return t('modal.hintActions')
  if (prefix === 'space-example') return t('modal.hintExamples')
  if (prefix === 'space-timeline') return t('modal.hintTimeline')
  if (prefix === 'space-ai') return t('modal.hintAi')
  if (prefix === 'g') return t('modal.hintGoto')
  if (prefix === ']' || prefix === '[') return t('modal.hintNavigate')
  return prefix
}

function renderModalStatus(state: ModalEditorViewState): void {
  owtModalView = state
  if (!playbackActive && state.mode !== 'insert' && state.mode !== 'raw') setScoreCursorFromSelections(state.selections)
  const mode = $<HTMLButtonElement>('owt-mode')
  mode.textContent = state.mode.toUpperCase()
  mode.className = `owt-mode ${state.mode}`
  const switchKey = state.mode === 'raw' ? 'simpleEdit.switchToNormal' : 'simpleEdit.switchToRaw'
  mode.dataset.i18nAriaLabel = switchKey
  mode.dataset.i18nTitle = switchKey
  mode.setAttribute('aria-label', t(switchKey))
  mode.title = t(switchKey)
  owtEditorShell.className = `owt-editor-shell ${state.mode}`
  owtEditorShell.dataset.editMode = state.mode === 'raw' ? 'raw' : 'score'
  $('owt-position').textContent = t('modal.position', { line: state.line, column: state.column })
  $('owt-selection-count').textContent = t('modal.selections', { count: state.selections.length })
  $('owt-pending').textContent = state.pending ? t('modal.pending', { keys: state.pending }) : ''
  const hints = $('owt-key-hints')
  if (state.pending) {
    hints.textContent = modalHint(state.pending)
    hints.hidden = false
  }
  renderOwtEditorHighlight()
}

const modalEditor = new ModalOwtEditor(
  owtEditor,
  $<HTMLInputElement>('owt-command'),
  $('owt-key-hints'),
  {
    onChange: () => {
      if (owtPlaybackTokens.length > 0) engine?.stop()
      if (practiceSession) stopPractice()
      owtRevision++
      scheduleNotationRefresh()
      owtPlaybackTokens = []
      owtPlaybackRanges = []
      scoreCursorTokens = []
      scoreCursorRanges = []
      owtSyntaxIndex = buildOwtSyntaxIndex(owtEditor.value, owtDiagnostics)
      owtActiveRangeKey = ''
      refreshOwtLexicalHighlight()
      scheduleOwtValidation()
      syncOwtUrlHash(owtEditor.value)
    },
    onRender: renderModalStatus,
    onCommand: (command, args) => handleModalCommand(command, args),
    getSyntaxIndex: () => owtSyntaxIndex,
  },
)

owtEditor.addEventListener('scroll', syncOwtHighlightScroll)
owtEditor.addEventListener('mousemove', handleOwtEditorMouseMove)
owtEditor.addEventListener('mouseleave', hideOwtDiagnosticTooltip)

type SemanticEditMode = 'replace' | 'insert-before' | 'insert-after'
let semanticEditMode: SemanticEditMode | null = null

const SEMANTIC_EDIT_BUTTONS = ['btn-owt-replace-play', 'btn-owt-insert-before', 'btn-owt-insert-after'] as const

function semanticEditButton(mode: SemanticEditMode): string {
  return mode === 'replace' ? 'btn-owt-replace-play' : mode === 'insert-before' ? 'btn-owt-insert-before' : 'btn-owt-insert-after'
}

type EditableOwtObjectKind = 'event' | 'measure' | 'track'

function selectedSemanticObject(kind: EditableOwtObjectKind): OwtTextObject | undefined {
  const range = modalEditor.primaryRange()
  return objectContaining(owtSyntaxIndex, kind, range.start, range.end)
}

function selectSemanticObject(object: OwtTextObject | undefined, showStatus = true): void {
  if (!object) {
    setTranslatedStatus('owt-edit-status', 'simpleEdit.noObject', {}, 'warn')
    return
  }
  modalEditor.selectRange(object.start, object.end, true)
  if (showStatus) setTranslatedStatus('owt-edit-status', `simpleEdit.selected.${object.kind === 'rest' ? 'event' : object.kind}`, {}, 'ok')
}

function selectSemanticAt(position: number): void {
  const containing = owtSyntaxIndex.events
    .filter((object) => object.start <= position && object.end >= position)
    .sort((left, right) => (left.end - left.start) - (right.end - right.start))[0]
  selectSemanticObject(containing ?? owtSyntaxIndex.events.find((object) => object.start >= position) ?? owtSyntaxIndex.events[0], false)
}


function cancelSemanticPerformanceReplacement(showStatus = false): void {
  semanticEditMode = null
  for (const id of SEMANTIC_EDIT_BUTTONS) {
    const button = $<HTMLButtonElement>(id)
    button.classList.remove('active')
    button.setAttribute('aria-pressed', 'false')
  }
  if (showStatus) setTranslatedStatus('owt-edit-status', 'simpleEdit.replaceCancelled')
}

function setHelixEditingMode(mode: 'normal' | 'raw'): void {
  if (mode === 'normal' && owtModalView?.mode === 'raw') formatEditorOwt(false)
  cancelSemanticPerformanceReplacement()
  modalEditor.setEditingMode(mode)
  $('owt-key-hints').hidden = true
  if (mode === 'normal') selectSemanticAt(modalEditor.primaryRange().start)
  else modalEditor.focus()
  clearStatus('owt-edit-status')
}

$('owt-mode').addEventListener('click', () => setHelixEditingMode(owtModalView?.mode === 'raw' ? 'normal' : 'raw'))

function deleteSelectedSemanticObject(): void {
  const ranges = modalEditor.selections.map(normalizedSelection)
  const edits = semanticDeletionEdits(owtEditor.value, owtSyntaxIndex, ranges)
  if (!edits.length) { setTranslatedStatus('owt-edit-status', 'simpleEdit.noObject', {}, 'warn'); return }
  const start = edits[0]!.from
  modalEditor.applyEdits(edits)
  selectSemanticAt(Math.min(start, owtEditor.value.length))
  setTranslatedStatus('owt-edit-status', 'simpleEdit.deleted', {}, 'ok')
}

function armSemanticPerformanceEdit(mode: SemanticEditMode): void {
  if (semanticEditMode === mode) {
    cancelSemanticPerformanceReplacement(true)
    return
  }
  if (!selectedSemanticObject('event')) {
    setTranslatedStatus('owt-edit-status', 'simpleEdit.eventOnly', {}, 'warn')
    return
  }
  semanticEditMode = mode
  for (const id of SEMANTIC_EDIT_BUTTONS) {
    const button = $<HTMLButtonElement>(id)
    const active = id === semanticEditButton(mode)
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
  setTranslatedStatus('owt-edit-status', 'simpleEdit.playNow', {}, 'warn')
  $('live-panel').scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function handleSemanticPerformanceNote(data: Uint8Array): boolean {
  if (!semanticEditMode || (data[0]! & 0xf0) !== 0x90 || (data[2] ?? 0) === 0) return false
  const object = selectedSemanticObject('event')
  if (!object) { cancelSemanticPerformanceReplacement(); return false }
  const current = owtEditor.value.slice(object.start, object.end)
  const colon = current.lastIndexOf(':')
  if (colon < 0) { cancelSemanticPerformanceReplacement(); return false }
  const played = noteName(data[1]!)
  const mode = semanticEditMode
  if (mode === 'replace') {
    const replacement = replaceOwtEventPitch(current, played)
    if (!replacement) { cancelSemanticPerformanceReplacement(); return false }
    modalEditor.replaceTextRange(object.start, object.end, replacement)
    selectSemanticAt(object.start)
    setTranslatedStatus('owt-edit-status', 'simpleEdit.playReplaced', { note: played }, 'ok')
  } else {
    const token = `${played}${current.slice(colon)}`
    if (mode === 'insert-before') modalEditor.replaceTextRange(object.start, object.start, `${token} `)
    else modalEditor.replaceTextRange(object.end, object.end, ` ${token}`)
    selectSemanticAt(mode === 'insert-before' ? object.start : object.end)
    setTranslatedStatus('owt-edit-status', 'simpleEdit.inserted', {}, 'ok')
  }
  cancelSemanticPerformanceReplacement()
  return true
}

$('btn-ai-improvise').addEventListener('click', () => {
  showWorkspacePage('studio')
  if (improvOpen) closeRealtimeImprov()
  else {
    improvOpen = true
    updateRealtimeImprovUi()
    drawImprovRoll($<HTMLCanvasElement>('improv-canvas'), improvSession, improvNow())
    $('btn-improv-toggle').focus()
  }
})
$('btn-improv-toggle').addEventListener('click', () => {
  if (improvSession.active || improvStarting) stopRealtimeImprov()
  else void startRealtimeImprov()
})
$('btn-improv-close').addEventListener('click', closeRealtimeImprov)
$('btn-improv-settings').addEventListener('click', () => { showWorkspacePage('settings'); showSettingsPanel('ai') })
$('btn-improv-save').addEventListener('click', async () => {
  if (aiBusy || pendingDraft) return
  if (improvSession.active) stopRealtimeImprov(false)
  const now = improvNow()
  try {
    const draft = await ScoreDraft.generate(modalEditor.text, async () =>
      improvScore(improvSession.human(now), improvSession.played(now), improvSession.origin, improvSession.bpm))
    closeRealtimeImprov()
    reviewDraft(draft)
  } catch (error) {
    setStatus('improv-status', String(error), 'err')
  }
})
$('improv-role').addEventListener('change', () => improvSession.requestUpdate())
$('improv-participation').addEventListener('input', () => {
  engine?.setRealtimeVolume(Number($<HTMLInputElement>('improv-participation').value) / 100)
})
$('improv-bpm').addEventListener('change', () => {
  const input = $<HTMLInputElement>('improv-bpm')
  input.value = String(Math.max(40, Math.min(200, Math.round(Number(input.value) || 120))))
  if (!improvSession.active && !improvSession.human(improvNow()).length) improvSession.bpm = Number(input.value)
  drawImprovRoll($<HTMLCanvasElement>('improv-canvas'), improvSession, improvNow())
})
$('btn-owt-delete-object').addEventListener('click', deleteSelectedSemanticObject)
$('btn-owt-replace-play').addEventListener('click', () => armSemanticPerformanceEdit('replace'))
$('btn-owt-insert-before').addEventListener('click', () => armSemanticPerformanceEdit('insert-before'))
$('btn-owt-insert-after').addEventListener('click', () => armSemanticPerformanceEdit('insert-after'))

const recorder = new MidiRecorder()
const improvSession = new RealtimeImprovSession((pitch, velocity, time) => engine?.scheduleRealtimeNote(pitch, velocity, time))
let improvOpen = false
let improvStarting = false
let improvStartSequence = 0
let improvTimer: number | undefined
let improvAbortController: AbortController | undefined
let improvLastUi = 0
let improvLastDraw = 0
let improvStoppedAt = 0
const mapping = new MappingEngine()
let practiceSession: PracticeSession | null = null
let practiceExpectedNotes: number[] = []
const midiLearn = new MidiLearn(window.localStorage)
const profiles: DeviceProfile[] = [midiplusTinyPlusProfile()]
let activeProfile: DeviceProfile | null = null
let highlightedMidiInputId: string | null = null
const PARAM_LABEL_KEYS: Record<string, string> = {
  'master-volume': 'params.masterVolume',
  'octave-up': 'params.octaveUp',
  'octave-down': 'params.octaveDown',
}

function parameterLabel(paramId: string): string {
  return t(PARAM_LABEL_KEYS[paramId] ?? paramId)
}
/** User remaps for profile controls: controlId -> mapping (persisted). */
let profileOverrides: Record<string, { controller: number }> = {}

try {
  profileOverrides = JSON.parse(window.localStorage.getItem('opusweave.profile.overrides') ?? '{}') as Record<string, { controller: number }>
} catch {
  profileOverrides = {}
}

const midiManager = new WebMidiManager(window.localStorage)

const AUDIO_OUTPUT_STORAGE_KEY = 'opusweave.audio.output'
let audioOutputDevices: AudioOutputDevice[] = []
let savedAudioOutput: SavedAudioOutput | null = null
try {
  savedAudioOutput = JSON.parse(window.localStorage.getItem(AUDIO_OUTPUT_STORAGE_KEY) ?? 'null') as SavedAudioOutput | null
} catch {
  savedAudioOutput = null
}

interface MediaDevicesWithOutputSelection extends MediaDevices {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>
}

// Full MIDI keyboard; the viewport follows the two octaves mapped to QWERTY.
const keyboard = new VirtualKeyboard($('virtual-keyboard'), {
  minNote: 0,
  maxNote: 127,
  onNoteOn: (note, velocity) => handleMidiMessage(new Uint8Array([0x90, note, velocity ?? mapping.fixedVelocity]), performance.now()),
  onNoteOff: (note) => handleMidiMessage(new Uint8Array([0x80, note, 0x40]), performance.now()),
})

// ─── Audio engine (lazy, user-gesture created) ───────────────────────────────

async function ensureEngine(): Promise<SpessaSynthEngine> {
  if (engine) return engine
  engine = new SpessaSynthEngine(undefined, new URL('./spessasynth_processor.min.js', document.baseURI).href, {
    onPlaybackTime: (time, duration) => renderPlaybackPosition(time, duration),
    onPlaybackEnded: () => {
      transportController.finish()
      setPlaybackUi(false)
      setTranslatedStatus('timeline-status', 'playback.finished', {}, 'ok')
      updateTimelinePlayhead(scoreCursorSeconds, engine?.getPlaybackPosition()?.duration ?? 0)
    },
    onPlaybackState: (playing) => {
      clearPlaybackNotes()
      setPlaybackUi(playing)
      if (playing) startPlaybackPositionUpdates()
      else {
        const position = engine?.getPlaybackPosition()
        if (!improvSession.active && position && position.duration > 0) setScoreCursor(position.seconds)
        stopPlaybackPositionUpdates()
      }
    },
    onPlaybackNoteOn: (_channel, note) => updatePlaybackNote(note, true),
    onPlaybackNoteOff: (_channel, note) => updatePlaybackNote(note, false),
    onSoundFontLoaded: (info) => {
      setTranslatedText('st-soundfont', 'sound.summary', { name: info.name, count: info.presetCount })
    },
    onError: (msg) => showError(msg),
  })
  await engine.ensureReady()
  if (engine) setTranslatedText('st-audio', 'status.ready')
  engine.setLooping(loopPlayback)
  // Register learnable parameters against the engine.
  midiLearn.register({
    id: 'master-volume',
    label: t('params.masterVolume'),
    apply: (v) => engine?.setMasterVolume(v / 127),
  })
  midiLearn.register({
    id: 'octave-up',
    label: t('params.octaveUp'),
    apply: () => changeOctave(1),
  })

  midiLearn.register({
    id: 'octave-down',
    label: t('params.octaveDown'),
    apply: () => changeOctave(-1),
  })
  return engine
}
function renderPlaybackPosition(time: number, duration: number): void {
  transportController.updatePosition(time)
  $<HTMLProgressElement>('progress').value = duration > 0 ? (time / duration) * 1000 : 0
  $<HTMLProgressElement>('header-playback-progress').value = duration > 0 ? (time / duration) * 1000 : 0
  $<HTMLSpanElement>('playback-time').textContent = `${fmtTime(time)} / ${fmtTime(duration)}`
  updateTimelinePlayhead(time, duration)
  if (!improvSession.active) updateOwtPlaybackHighlight(time, duration)
}

function startPlaybackPositionUpdates(): void {
  cancelAnimationFrame(playbackPositionFrame)
  const update = (): void => {
    const position = engine?.getPlaybackPosition()
    if (!position) return
    renderPlaybackPosition(position.seconds, position.duration)
    if (playbackActive) playbackPositionFrame = requestAnimationFrame(update)
  }
  playbackPositionFrame = requestAnimationFrame(update)
}

function stopPlaybackPositionUpdates(): void {
  cancelAnimationFrame(playbackPositionFrame)
  playbackPositionFrame = 0
}

function audioOutputLabel(device: AudioOutputDevice, index: number): string {
  if (device.deviceId === 'default' || device.deviceId === '') {
    return device.label ? `${t('sound.systemDefault')} — ${device.label}` : t('sound.systemDefault')
  }
  return device.label || t('sound.unnamedOutput', { index: index + 1 })
}

function renderAudioOutputs(selected?: AudioOutputDevice | null): void {
  const select = $<HTMLSelectElement>('audio-output-select')
  select.innerHTML = ''
  for (let index = 0; index < audioOutputDevices.length; index++) {
    const device = audioOutputDevices[index]!
    const option = document.createElement('option')
    option.value = device.deviceId
    option.textContent = audioOutputLabel(device, index)
    select.appendChild(option)
  }
  if (selected) select.value = selected.deviceId
}

async function applyAudioOutput(device: AudioOutputDevice, persist: boolean): Promise<void> {
  const label = audioOutputLabel(device, audioOutputDevices.indexOf(device))
  try {
    const e = await ensureEngine()
    if (!e.supportsAudioOutputSelection()) {
      setTranslatedStatus('audio-output-status', 'sound.outputUnsupported', {}, 'warn')
      setTranslatedText('st-audio-output', 'sound.systemDefault')
      return
    }
    await e.setAudioOutput(device.deviceId)
    if (persist) {
      savedAudioOutput = { deviceId: device.deviceId, label: device.label }
      window.localStorage.setItem(AUDIO_OUTPUT_STORAGE_KEY, JSON.stringify(savedAudioOutput))
      markSettingsSaved()
    }
    $<HTMLElement>('st-audio-output').textContent = label
    setTranslatedStatus('audio-output-status', 'sound.outputReady', { device: label }, 'ok')
  } catch (err) {
    setTranslatedStatus('audio-output-status', 'sound.outputError', {
      device: label,
      error: err instanceof Error ? err.message : String(err),
    }, 'err')
  }
}

async function refreshAudioOutputs(applySaved: boolean): Promise<void> {
  const select = $<HTMLSelectElement>('audio-output-select')
  const chooseButton = $<HTMLButtonElement>('btn-choose-audio-output')
  if (!navigator.mediaDevices || !('setSinkId' in AudioContext.prototype)) {
    audioOutputDevices = [{ deviceId: 'default', label: '' }]
    renderAudioOutputs(audioOutputDevices[0])
    select.disabled = true
    chooseButton.disabled = true
    setTranslatedText('st-audio-output', 'sound.systemDefault')
    setTranslatedStatus('audio-output-status', 'sound.outputUnsupported', {}, 'warn')
    return
  }
  const devices = await navigator.mediaDevices.enumerateDevices()
  audioOutputDevices = devices
    .filter((device) => device.kind === 'audiooutput')
    .map((device) => ({ deviceId: device.deviceId, label: device.label }))
  const mediaDevices = navigator.mediaDevices as MediaDevicesWithOutputSelection
  chooseButton.textContent = t(mediaDevices.selectAudioOutput ? 'sound.chooseOutput' : 'sound.revealOutputs')
  if (audioOutputDevices.length === 0) audioOutputDevices.push({ deviceId: 'default', label: '' })
  const selected = selectAudioOutputDevice(audioOutputDevices, savedAudioOutput)
  renderAudioOutputs(selected)
  select.disabled = false
  chooseButton.disabled = false
  if (selected) {
    $<HTMLElement>('st-audio-output').textContent = audioOutputLabel(selected, audioOutputDevices.indexOf(selected))
    if (applySaved && savedAudioOutput) await applyAudioOutput(selected, false)
    else setTranslatedStatus('audio-output-status', mediaDevices.selectAudioOutput ? 'sound.outputChooseHint' : 'sound.outputPermissionHint')
  }
}

$<HTMLSelectElement>('audio-output-select').addEventListener('change', (event) => {
  const deviceId = (event.target as HTMLSelectElement).value
  const device = audioOutputDevices.find((candidate) => candidate.deviceId === deviceId)
  if (device) void applyAudioOutput(device, true)
})

$('btn-choose-audio-output').addEventListener('click', async () => {
  const mediaDevices = navigator.mediaDevices as MediaDevicesWithOutputSelection
  try {
    if (mediaDevices.selectAudioOutput) {
      const selected = await mediaDevices.selectAudioOutput(savedAudioOutput?.deviceId ? { deviceId: savedAudioOutput.deviceId } : undefined)
      await refreshAudioOutputs(false)
      const device = audioOutputDevices.find((candidate) => candidate.deviceId === selected.deviceId)
        ?? { deviceId: selected.deviceId, label: selected.label }
      if (!audioOutputDevices.some((candidate) => candidate.deviceId === device.deviceId)) audioOutputDevices.push(device)
      renderAudioOutputs(device)
      await applyAudioOutput(device, true)
      return
    }
    const stream = await mediaDevices.getUserMedia({ audio: true })
    for (const track of stream.getTracks()) track.stop()
    await refreshAudioOutputs(true)
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') return
    setTranslatedStatus('audio-output-status', 'sound.outputError', {
      device: savedAudioOutput?.label || t('sound.systemDefault'),
      error: err instanceof Error ? err.message : String(err),
    }, 'err')
  }
})

navigator.mediaDevices?.addEventListener('devicechange', () => {
  void refreshAudioOutputs(true)
})

let playbackActive = false

function setPlaybackUi(playing: boolean): void {
  playbackActive = playing
  $<HTMLButtonElement>('btn-return-to-start').disabled = scoreCursorSeconds <= 0 && !playing
  const button = $<HTMLButtonElement>('btn-score-view-play')
  const actionKey = playing ? 'playback.pause' : 'playback.play'
  const action = t(actionKey)
  button.setAttribute('aria-pressed', String(playing))
  button.dataset.i18nAriaLabel = actionKey
  button.dataset.i18nTitle = actionKey
  button.setAttribute('aria-label', action)
  button.title = action
  const icon = button.querySelector<HTMLElement>('.control-icon')
  if (icon) icon.textContent = playing ? 'Ⅱ' : '▶'
  const label = button.querySelector<HTMLElement>('.control-label')
  if (label) {
    label.dataset.i18n = actionKey
    label.textContent = action
  }
}

function renderLoopPlaybackUi(): void {
  const button = $<HTMLButtonElement>('btn-loop-playback')
  button.classList.toggle('active', loopPlayback)
  button.setAttribute('aria-pressed', String(loopPlayback))
}

function refreshPracticeExpectedVisuals(): void {
  keyboard.setExpected(practiceExpectedNotes)
  for (const keycap of computerKeycaps.values()) keycap.classList.remove('expected')
  for (const assignment of mapping.listComputerKeyAssignments()) {
    if (practiceExpectedNotes.includes(assignment.note)) computerKeycaps.get(assignment.key)?.classList.add('expected')
  }
  if (practiceExpectedNotes.length > 0) keyboard.scrollToRange(Math.min(...practiceExpectedNotes), Math.max(...practiceExpectedNotes), 'smooth')
}

function updatePracticeButton(): void {
  const button = $<HTMLButtonElement>('btn-owt-practice')
  const active = Boolean(practiceSession)
  const key = active ? 'practice.stop' : 'owt.practice'
  const label = button.querySelector<HTMLElement>('.control-label')
  if (label) {
    label.dataset.i18n = key
    label.textContent = t(key)
  }
  button.setAttribute('aria-pressed', String(active))
  button.setAttribute('aria-label', t(key))
  button.title = t(key)
  button.classList.toggle('active', active)
}

function renderPracticeGuide(): void {
  const guide = $('practice-guide')
  const prompt = practiceSession?.current
  if (!practiceSession || !prompt) {
    practiceExpectedNotes = []
    refreshPracticeExpectedVisuals()
    return
  }
  practiceExpectedNotes = prompt.pitches.slice()
  guide.hidden = false
  guide.classList.remove('wrong', 'complete')
  updatePracticeButton()
  $('practice-note').textContent = prompt.pitches.map(noteName).join(' + ')
  const assignment = mapping.listComputerKeyAssignments().find((candidate) => candidate.note === prompt.pitches[0])
  const computerKey = $<HTMLElement>('practice-computer-key')
  computerKey.hidden = !assignment
  computerKey.textContent = assignment?.key.toUpperCase() ?? ''
  $('practice-progress').textContent = t('practice.progress', { current: practiceSession.position + 1, total: practiceSession.prompts.length })
  refreshPracticeExpectedVisuals()
}

function stopPractice(hide = true): void {
  practiceSession = null
  practiceExpectedNotes = []
  refreshPracticeExpectedVisuals()
  updatePracticeButton()
  if (hide) $('practice-guide').hidden = true
}

function startPractice(): void {
  if (improvSession.active || improvStarting) stopRealtimeImprov()
  const score = parseEditorOwt()
  if (!score) return
  const prompts = buildPracticePrompts(score)
  if (prompts.length === 0) {
    setTranslatedStatus('owt-status', 'practice.noNotes', {}, 'warn')
    return
  }
  engine?.stop()
  clearOwtPlaybackContext()
  practiceSession = new PracticeSession(prompts)
  updatePracticeButton()
  renderPracticeGuide()
  setTranslatedStatus('owt-status', 'practice.started', { count: prompts.length }, 'ok')
  $('live-panel').scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function handlePracticeNote(data: Uint8Array): void {
  if (!practiceSession || (data[0]! & 0xf0) !== 0x90 || (data[2] ?? 0) === 0) return
  const result = practiceSession.accept(data[1]!)
  if (!result.matched) {
    const guide = $('practice-guide')
    guide.classList.add('wrong')
    window.setTimeout(() => guide.classList.remove('wrong'), 180)
    return
  }
  if (result.complete) {
    const guide = $('practice-guide')
    guide.classList.add('complete')
    $('practice-note').textContent = t('practice.complete')
    $('practice-progress').textContent = ''
    practiceSession = null
    practiceExpectedNotes = []
    refreshPracticeExpectedVisuals()
    updatePracticeButton()
    setTranslatedStatus('owt-status', 'practice.completed', {}, 'ok')
    return
  }
  renderPracticeGuide()
}

// ─── MIDI message pipeline (hardware + computer keyboard + virtual keys) ─────

function handleMidiMessage(data: Uint8Array, timestampMs: number): void {
  if (data.length < 1) return
  const status = data[0]!

  // MIDI Learn takes precedence (arming).
  if (midiLearn.isArmed) {
    const binding = midiLearn.onMessage(data, midiManager.getState().selectedInputId ?? '')
    if (binding) {
      setTranslatedStatus('learn-status', 'learn.bound', {
        parameter: parameterLabel(binding.paramId),
        kind: binding.kind,
        control: binding.controller ?? binding.note ?? '',
      }, 'ok')
      renderLearnBindings()
    }
    return
  }
  // Learned bindings applied on the fly.
  midiLearn.applyIncoming(data)

  // Device profile remap (editable CC remaps).
  const remapped = applyProfileRemap(data)
  if (!handleSemanticPerformanceNote(remapped)) handleRealtimeImprovInput(remapped, timestampMs)

  handlePracticeNote(remapped)
  // Live play-through to the SoundFont synth.
  if (engine?.hasSoundFont()) engine.send(remapped)

  // Recording.
  if (recorder.isRecording) recorder.push(remapped, timestampMs)

  // Monitor + virtual keyboard.
  appendMonitorLine(remapped)
  updateLiveNotes(remapped)

  // Panic binding guard: a CC123/120 anywhere stops everything.
  if ((status & 0xf0) === 0xb0 && (data[1] === 123 || data[1] === 120)) {
    keyboard.clearAll()
  }
}

/** Apply user-edited profile controller remaps (e.g. K1 CC93 → CC7). */
function applyProfileRemap(data: Uint8Array): Uint8Array {
  if (!activeProfile || (data[0]! & 0xf0) !== 0xb0 || data.length < 3) return data
  for (const [controlId, mapping] of Object.entries(profileOverrides)) {
    const original = activeProfile.controls[controlId]
    if (original?.kind === 'cc' && original.controller === data[1]) {
      const out = Uint8Array.from(data)
      out[1] = mapping.controller
      return out
    }
  }
  return data
}

// ─── Monitor ─────────────────────────────────────────────────────────────────

const MAX_MONITOR_LINES = 100

function appendMonitorLine(data: Uint8Array): void {
  const monitor = $<HTMLDivElement>('midi-monitor')
  const status = data[0]! & 0xf0
  const channel = (data[0]! & 0x0f) + 1
  let cssClass = 'msg-other'
  let text = ''

  if (status === 0x90 && data[2] !== 0) {
    cssClass = 'msg-noteon'
    text = `NOTE ON  ch${channel}  ${noteName(data[1]!)}(${data[1]!})  vel=${data[2]!}`
  } else if (status === 0x80 || (status === 0x90 && data[2] === 0)) {
    cssClass = 'msg-noteoff'
    text = `NOTE OFF ch${channel}  ${noteName(data[1]!)}(${data[1]!})`
  } else if (status === 0xb0) {
    cssClass = 'msg-cc'
    text = `CC       ch${channel}  cc=${data[1]!}  val=${data[2]!}`
  } else if (status === 0xe0) {
    cssClass = 'msg-pb'
    const pb = ((data[2]! << 7) | data[1]!) - 8192
    text = `PITCH BND ch${channel}  val=${pb}`
  } else {
    text = `0x${status.toString(16)} ` + Array.from(data).map((b) => b.toString(16).padStart(2, '0')).join(' ')
  }

  const div = document.createElement('div')
  div.className = cssClass
  div.textContent = text
  monitor.prepend(div)
  while (monitor.children.length > MAX_MONITOR_LINES) monitor.lastElementChild?.remove()
}

// ─── Live notes display ──────────────────────────────────────────────────────

const liveNotes = new Map<number, { el: HTMLElement; count: number }>()
const playbackNotes = new Map<number, number>()

function refreshPianoNote(note: number): void {
  keyboard.setPressed(note, liveNotes.has(note) || (playbackNotes.get(note) ?? 0) > 0)
}

function refreshComputerKeysForNote(note: number): void {
  for (const assignment of mapping.listComputerKeyAssignments()) {
    if (assignment.note === note) setComputerKeyActive(assignment.key)
  }
}

function updatePlaybackNote(note: number, pressed: boolean): void {
  const count = playbackNotes.get(note) ?? 0
  if (pressed) playbackNotes.set(note, count + 1)
  else if (count <= 1) playbackNotes.delete(note)
  else playbackNotes.set(note, count - 1)
  refreshPianoNote(note)
  refreshComputerKeysForNote(note)
}

function clearPlaybackNotes(): void {
  if (playbackNotes.size === 0) return
  const notes = [...playbackNotes.keys()]
  playbackNotes.clear()
  for (const note of notes) {
    refreshPianoNote(note)
    refreshComputerKeysForNote(note)
  }
}

function updateLiveNotes(data: Uint8Array): void {
  const status = data[0]! & 0xf0
  const note = data[1]!
  const vel = data[2] ?? 0
  if (status === 0x90 && vel > 0) {
    let entry = liveNotes.get(note)
    if (!entry) {
      const el = document.createElement('div')
      el.className = 'live-note'
      $('live-notes').appendChild(el)
      entry = { el, count: 0 }
      liveNotes.set(note, entry)
    }
    entry.count++
    entry.el.textContent = `${noteName(note)} ${note} · v${vel}`
    refreshPianoNote(note)
  } else if (status === 0x80 || (status === 0x90 && vel === 0)) {
    const entry = liveNotes.get(note)
    if (entry) {
      entry.count = Math.max(0, entry.count - 1)
      if (entry.count === 0) {
        entry.el.remove()
        liveNotes.delete(note)
      }
    }
    refreshPianoNote(note)
  }
}

// ─── WebMIDI manager wiring ──────────────────────────────────────────────────

function renderMidiState(state: MidiManagerState): void {
  setTranslatedText('st-midi', state.supported ? 'status.supported' : 'status.notSupported')
  setTranslatedText('st-perm', state.permissionGranted ? 'status.granted' : state.error ? 'status.denied' : 'status.notRequested')
  const permissionCard = $('midi-permission-card')
  const configuredView = $('midi-configured-view')
  permissionCard.hidden = state.permissionGranted
  configuredView.hidden = !state.permissionGranted
  $<HTMLButtonElement>('btn-request-midi').disabled = !state.supported
  const midiNavState = $('settings-midi-state')
  midiNavState.textContent = t(state.permissionGranted ? 'status.connected' : 'settings.notEnabled')
  midiNavState.classList.toggle('ok', state.permissionGranted)
  if (state.error) showError(state.error)

  // Input dropdown
  const sel = $<HTMLSelectElement>('midi-input-select')
  const prev = sel.value
  sel.innerHTML = `<option value="">${t('midi.noDevice')}</option>`
  for (const p of state.inputs) {
    const opt = document.createElement('option')
    opt.value = p.id
    opt.textContent = `${p.name}${isVirtual(p) ? ` (${t('midi.virtual')})` : ''}`
    sel.appendChild(opt)
  }
  if (state.selectedInputId && state.inputs.some((p) => p.id === state.selectedInputId)) sel.value = state.selectedInputId
  else if (prev && state.inputs.some((p) => p.id === prev)) sel.value = prev
  if (state.inputNote) $<HTMLSpanElement>('st-input').textContent = state.inputNote
  else if (state.selectedInputId) setTranslatedText('st-input', 'status.connected')
  else $<HTMLSpanElement>('st-input').textContent = '—'
  if (state.inputNote) setStatus('learn-status', state.inputNote, 'warn')

  // Output dropdown
  const outSel = $<HTMLSelectElement>('midi-output-select')
  const prevOut = outSel.value
  outSel.innerHTML = `<option value="">${t('midi.noDevice')}</option>`
  for (const p of state.outputs) {
    const opt = document.createElement('option')
    opt.value = p.id
    opt.textContent = `${p.name}${isVirtual(p) ? ` (${t('midi.virtual')})` : ''}`
    outSel.appendChild(opt)
  }
  if (state.selectedOutputId && state.outputs.some((p) => p.id === state.selectedOutputId)) outSel.value = state.selectedOutputId
  else if (prevOut && state.outputs.some((p) => p.id === prevOut)) outSel.value = prevOut

  renderPortDetails(state)
  wireActiveInput(state)
  syncAutomaticComputerKeyboardLayout(state)
  detectProfile(state)
}

// Render on every state change AND once at boot with the initial state.
midiManager.subscribe(renderMidiState)

$('btn-request-midi').addEventListener('click', () => {
  void midiManager.requestPermission().catch(() => {
    // denial/error is surfaced via the state subscription
  })
})

$('btn-refresh-midi').addEventListener('click', () => {
  void midiManager.requestPermission().catch(() => {
    // denial/error is surfaced via the state subscription
  })
})

function isVirtual(p: { name: string; manufacturer: string }): boolean {
  return /midi through|microsoft gs|synth|virtual|loopback/i.test(`${p.name} ${p.manufacturer}`)
}

function renderPortDetails(state: MidiManagerState): void {
  const box = $<HTMLDivElement>('port-details')
  box.innerHTML = ''
  const lines = [...state.inputs.map((p) => `IN  ${p.id} | ${p.name} | ${p.manufacturer || '?'} | ${p.state}/${p.connection}${isVirtual(p) ? ' | VIRTUAL' : ''}`),
    ...state.outputs.map((p) => `OUT ${p.id} | ${p.name} | ${p.manufacturer || '?'} | ${p.state}/${p.connection}${isVirtual(p) ? ' | VIRTUAL' : ''}`)]
  for (const line of lines) {
    const div = document.createElement('div')
    div.textContent = line
    if (line.includes('VIRTUAL')) div.className = 'virtual'
    box.appendChild(div)
  }
}

function wireActiveInput(state: MidiManagerState): void {
  if (!state.selectedInputId) return
  const input = midiManager.getSelectedInput()
  if (input) {
    input.onmidimessage = (ev) => {
      if (!ev.data) return
      handleMidiMessage(Uint8Array.from(ev.data), performance.now())
    }
  }
}

function detectProfile(state: MidiManagerState): void {
  const selectedInputChanged = state.selectedInputId !== highlightedMidiInputId
  highlightedMidiInputId = state.selectedInputId
  const port = state.inputs.find((p) => p.id === state.selectedInputId)
  activeProfile = port ? findProfileForPort(profiles, port.name, port.manufacturer) : null
  const playableRange = activeProfile?.noteRange ?? null
  keyboard.setMidiPlayableRange(playableRange)
  if (selectedInputChanged && playableRange) {
    requestAnimationFrame(() => {
      keyboard.scrollToRange(playableRange.min, playableRange.max)
      scheduleKeyboardLinks()
    })
  }
  const box = $<HTMLDivElement>('device-profile')
  if (!activeProfile) {
    box.hidden = true
    return
  }
  box.hidden = false
  $<HTMLElement>('profile-name').textContent = t('midi.profileMatched', { profile: activeProfile.name, device: port!.name })
  const controls = $<HTMLDivElement>('profile-controls')
  controls.innerHTML = ''
  for (const [id, control] of Object.entries(activeProfile.controls)) {
    if (control.kind !== 'cc') continue
    const label = document.createElement('label')
    label.textContent = `${id}: CC `
    const input = document.createElement('input')
    input.type = 'number'
    input.min = '0'
    input.max = '127'
    input.value = String(profileOverrides[id]?.controller ?? control.controller ?? 0)
    input.addEventListener('change', () => {
      const v = Number(input.value)
      if (!Number.isInteger(v) || v < 0 || v > 127) return
      profileOverrides = { ...profileOverrides, [id]: { controller: v } }
      window.localStorage.setItem('opusweave.profile.overrides', JSON.stringify(profileOverrides))
      setTranslatedStatus('learn-status', 'midi.remapped', {
        profile: activeProfile!.name,
        control: id,
        controller: v,
      }, 'ok')
    })
    label.appendChild(input)
    controls.appendChild(label)
  }
}

// ─── SoundFont ───────────────────────────────────────────────────────────────

type BuiltInSoundFontState = 'loading' | 'ready' | 'unavailable'

function setBuiltInSoundFontState(state: BuiltInSoundFontState): void {
  $('built-in-soundfont').dataset.state = state
  setTranslatedText('built-in-soundfont-state', `sound.state${state[0]!.toUpperCase()}${state.slice(1)}`)
  $<HTMLButtonElement>('btn-retry-built-in-soundfont').hidden = state !== 'unavailable'
}

async function loadBundledPiano(): Promise<void> {
  if (bundledPianoReady) return
  const response = await fetch(freePianoSoundFontUrl)
  if (!response.ok) throw new Error(`mda Piano: HTTP ${response.status}`)
  const e = await ensureEngine()
  await e.loadSoundBank(await response.arrayBuffer(), 'FreePiano mda Piano')
  bundledPianoReady = true
  setTranslatedText('st-audio', 'status.readyAudio')
  populatePresets()
}

async function loadBuiltInSoundFont(): Promise<void> {
  if (builtInGmReady) return
  setBuiltInSoundFontState('loading')
  setTranslatedStatus('sf-status', 'sound.builtInLoading', {}, 'warn')
  // Start the large request immediately, but keep it independent from the
  // small piano layer and from application startup.
  const gmResponsePromise = fetch(builtInGmSoundFontUrl)

  try {
    await loadBundledPiano()
  } catch (err) {
    console.warn('FreePiano piano layer unavailable', err)
  }

  try {
    const gmResponse = await gmResponsePromise
    if (!gmResponse.ok) throw new Error(`FluidR3Mono GM: HTTP ${gmResponse.status}`)
    const e = await ensureEngine()
    const data = await gmResponse.arrayBuffer()
    const info = e.hasSoundFont()
      ? await e.addSoundBankLayer(data, 'fluid-r3-mono-gm', BUILT_IN_SOUND_FONT_NAME, false)
      : await e.loadSoundBank(data, 'FluidR3Mono GM')
    builtInGmReady = true
    setBuiltInSoundFontState('ready')
    setTranslatedText('st-audio', 'status.readyAudio')
    setTranslatedStatus('sf-status', 'sound.builtInReady', { count: info.presetCount }, 'ok')
    if (customSoundFontName) {
      setTranslatedText('st-soundfont', 'sound.summary', { name: customSoundFontName, count: info.presetCount })
    }
    populatePresets()
  } catch (err) {
    setBuiltInSoundFontState('unavailable')
    setTranslatedStatus('sf-status', bundledPianoReady ? 'sound.builtInUnavailable' : 'sound.builtInError', {
      error: err instanceof Error ? err.message : String(err),
    }, 'warn')
    if (bundledPianoReady) setTranslatedText('st-soundfont', 'sound.pianoOnly')
  }
}

$<HTMLAnchorElement>('fluidr3mono-license').href = builtInGmLicenseUrl

$<HTMLButtonElement>('btn-retry-built-in-soundfont').addEventListener('click', () => {
  if (builtInSoundFontPromise && $('built-in-soundfont').dataset.state === 'loading') return
  builtInSoundFontPromise = loadBuiltInSoundFont()
})

document.querySelectorAll<HTMLButtonElement>('[data-soundfont-download]').forEach((button) => {
  button.addEventListener('click', () => {
    const url = button.dataset.soundfontDownload
    if (!url) return
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.target = '_blank'
    anchor.rel = 'noopener noreferrer'
    anchor.click()
    const name = button.closest('.soundfont-download-option')?.querySelector('strong')?.textContent ?? 'SoundFont'
    setTranslatedStatus('sf-status', 'sound.downloadOpened', { name }, 'warn')
  })
})

$<HTMLInputElement>('sf-file').addEventListener('change', async (ev) => {
  const file = (ev.target as HTMLInputElement).files?.[0]
  if (!file) return
  setTranslatedStatus('sf-status', 'sound.loading', { file: file.name }, 'warn')
  try {
    const e = await ensureEngine()
    const info = await e.loadSoundBank(await file.arrayBuffer(), file.name)
    customSoundFontName = info.name
    setTranslatedStatus('sf-status', 'sound.loaded', { name: info.name, count: info.presetCount }, 'ok')
    populatePresets()
  } catch (err) {
    setTranslatedStatus('sf-status', 'sound.error', { error: err instanceof Error ? err.message : String(err) }, 'err')
  }
})

const GM_PRESET_FAMILIES = [
  { emoji: '🎹', key: 'sound.family.piano' },
  { emoji: '🔔', key: 'sound.family.chromaticPercussion' },
  { emoji: '⛪', key: 'sound.family.organ' },
  { emoji: '🎸', key: 'sound.family.guitar' },
  { emoji: '🎸', key: 'sound.family.bass' },
  { emoji: '🎻', key: 'sound.family.strings' },
  { emoji: '🎼', key: 'sound.family.ensemble' },
  { emoji: '🎺', key: 'sound.family.brass' },
  { emoji: '🎷', key: 'sound.family.reed' },
  { emoji: '🪈', key: 'sound.family.pipe' },
  { emoji: '⚡', key: 'sound.family.synthLead' },
  { emoji: '🌌', key: 'sound.family.synthPad' },
  { emoji: '✨', key: 'sound.family.synthEffects' },
  { emoji: '🪕', key: 'sound.family.ethnic' },
  { emoji: '🥁', key: 'sound.family.percussive' },
  { emoji: '🌊', key: 'sound.family.soundEffects' },
] as const

function presetFamily(program: number): typeof GM_PRESET_FAMILIES[number] {
  return GM_PRESET_FAMILIES[Math.max(0, Math.min(15, Math.floor(program / 8)))]!
}

function appendGroupedPresets(
  select: HTMLSelectElement,
  patches: readonly { program: number; name: string }[],
): void {
  const groups = new Map<number, HTMLOptGroupElement>()
  for (const patch of patches) {
    const familyIndex = Math.max(0, Math.min(15, Math.floor(patch.program / 8)))
    let group = groups.get(familyIndex)
    if (!group) {
      const family = presetFamily(patch.program)
      group = document.createElement('optgroup')
      group.label = `${family.emoji} ${t(family.key)}`
      groups.set(familyIndex, group)
      select.appendChild(group)
    }
    const option = document.createElement('option')
    option.value = String(patch.program)
    option.textContent = `${patch.program}: ${patch.name}`
    group.appendChild(option)
  }
}

function populatePresets(): void {
  const sel = $<HTMLSelectElement>('preset-select')
  sel.disabled = true
  sel.innerHTML = `<option value="">${t(engine?.hasSoundFont() ? 'sound.presets' : 'sound.initializing')}</option>`
  if (!engine?.hasSoundFont()) return
  const patches = engine.listPresets?.() ?? []
  appendGroupedPresets(sel, patches)
  sel.disabled = patches.length === 0
}

$<HTMLSelectElement>('preset-select').addEventListener('change', (ev) => {
  const program = Number((ev.target as HTMLSelectElement).value)
  if (Number.isInteger(program)) engine?.send(new Uint8Array([0xc0, program]))
})

$<HTMLInputElement>('master-volume').addEventListener('input', (ev) => {
  const value = Number((ev.target as HTMLInputElement).value)
  $<HTMLOutputElement>('master-volume-value').value = `${value}%`
  markSettingsSaving()
  void ensureEngine().then((e) => e.setMasterVolume(value / 100))
})

$('btn-test-audio').addEventListener('click', async () => {
  const e = await ensureEngine()
  e.send(new Uint8Array([0x90, 60, 96]))
  window.setTimeout(() => e.send(new Uint8Array([0x80, 60, 0])), 480)
})

// ─── OWT score timeline ──────────────────────────────────────────────────────

function timelineMeasureStarts(model: ScoreViewModel): number[] {
  const starts: number[] = []
  let beat = 0
  for (const measure of model.tracks[0]?.measures ?? []) {
    starts.push(beat)
    beat += measure.quarterLength
  }
  return starts
}

function renderTimelineView(): void {
  const list = $<HTMLDivElement>('track-list')
  const content = $<HTMLDivElement>('timeline-content')
  const ruler = $<HTMLDivElement>('timeline-ruler')
  const tracks = $<HTMLDivElement>('timeline-tracks')
  list.replaceChildren()
  ruler.replaceChildren()
  tracks.replaceChildren()
  $('arranger-grid').classList.toggle('has-score', Boolean(timelineModel))
  if (!timelineModel) {
    content.style.width = '100%'
    updateTimelineCursorHighlight()
    return
  }

  const measureStarts = timelineMeasureStarts(timelineModel)
  const measures = timelineModel.tracks[0]?.measures ?? []
  const totalBeats = Math.max(16, (measureStarts.at(-1) ?? 0) + (measures.at(-1)?.quarterLength ?? 0))
  content.style.width = `${totalBeats * timelineBeatWidth}px`
  content.style.setProperty('--beat-width', `${timelineBeatWidth}px`)

  for (let index = 0; index < measures.length; index++) {
    const measure = measures[index]!
    const start = measureStarts[index] ?? 0
    const bar = document.createElement('div')
    bar.className = 'ruler-beat bar'
    bar.style.left = `${start * timelineBeatWidth}px`
    const label = document.createElement('span')
    label.textContent = String(measure.number)
    bar.appendChild(label)
    ruler.appendChild(bar)
    for (let beat = 1; beat < measure.quarterLength; beat++) {
      const marker = document.createElement('div')
      marker.className = 'ruler-beat'
      marker.style.left = `${(start + beat) * timelineBeatWidth}px`
      ruler.appendChild(marker)
    }
  }

  for (let trackIndex = 0; trackIndex < timelineModel.tracks.length; trackIndex++) {
    const track = timelineModel.tracks[trackIndex]!
    const events = track.measures.flatMap((measure) => measure.events)
    const notes = events.filter((event) => event.kind === 'note')
    const rests = events.length - notes.length
    const header = document.createElement('div')
    header.className = 'track-header'
    const copy = document.createElement('div')
    copy.className = 'track-header-copy'
    const name = document.createElement('strong')
    name.textContent = track.name
    const meta = document.createElement('span')
    meta.textContent = t('arranger.eventSummary', { notes: notes.length, rests })
    copy.append(name, meta)
    header.appendChild(copy)
    list.appendChild(header)

    const lane = document.createElement('div')
    lane.className = 'timeline-track'
    lane.dataset.trackIndex = String(trackIndex)
    const pitches = notes.flatMap((event) => event.pitches)
    const minPitch = pitches.length > 0 ? Math.min(...pitches) : 60
    const maxPitch = pitches.length > 0 ? Math.max(...pitches) : 72
    const pitchSpan = Math.max(1, maxPitch - minPitch)
    for (const measure of track.measures) {
      const measureStart = measureStarts[measure.number - 1] ?? 0
      for (const event of measure.events) {
        const block = document.createElement('span')
        block.className = event.kind === 'rest' ? 'timeline-note timeline-rest' : 'timeline-note'
        block.dataset.owtEvent = event.playbackId
        block.tabIndex = 0
        block.setAttribute('role', 'button')
        const token = owtPlaybackTokens.find((item) => item.playbackId === event.playbackId)
        const raw = token ? owtEditor.value.slice(token.start, token.end) : event.kind === 'rest' ? 'R' : event.pitches.map(noteName).join(' ')
        block.setAttribute('aria-label', raw)
        block.style.left = `${(measureStart + event.beat) * timelineBeatWidth}px`
        block.style.width = `${Math.max(3, event.duration * timelineBeatWidth)}px`
        block.style.top = event.kind === 'rest'
          ? '26px'
          : `${7 + (1 - (Math.max(...event.pitches) - minPitch) / pitchSpan) * 40}px`
        if (token) {
          block.addEventListener('click', () => {
            modalEditor.selectRange(token.start, token.end, true)
            setScoreCursor(token.startSeconds, true)
          })
          attachSourceHover(block, raw, () => describeOwtSourceToken(raw, t))
        }
        lane.appendChild(block)
      }
    }
    tracks.appendChild(lane)
  }
  updateTimelineCursorHighlight()
}

$<HTMLDivElement>('timeline-viewport').addEventListener('scroll', (event) => {
  const viewport = event.currentTarget as HTMLDivElement
  $<HTMLDivElement>('track-list').style.transform = `translateY(${-viewport.scrollTop}px)`
})

$<HTMLInputElement>('arranger-zoom').addEventListener('input', (event) => {
  timelineBeatWidth = Number((event.target as HTMLInputElement).value)
  renderTimelineView()
})

function updateTimelinePlayhead(time: number, duration: number): void {
  const playhead = $<HTMLDivElement>('timeline-playhead')
  if (!timelineModel || duration <= 0 || time <= 0) {
    playhead.hidden = true
    return
  }
  playhead.hidden = false
  const width = $<HTMLDivElement>('timeline-content').getBoundingClientRect().width
  playhead.style.left = `${Math.max(0, Math.min(width, (time / duration) * width))}px`
}

function returnToBeginning(): void {
  if (improvSession.active || improvStarting) stopRealtimeImprov()
  transportController.returnToBeginning()
  setScoreCursor(0)
  $<HTMLProgressElement>('progress').value = 0
  $<HTMLProgressElement>('header-playback-progress').value = 0
  $<HTMLSpanElement>('playback-time').textContent = `0:00 / ${fmtTime(engine?.getPlaybackPosition().duration ?? 0)}`
  updateTimelinePlayhead(0, engine?.getPlaybackPosition().duration ?? 0)
  $<HTMLButtonElement>('btn-return-to-start').disabled = true
}

$('btn-return-to-start').addEventListener('click', returnToBeginning)

// ─── OpusWeave Text workspace ────────────────────────────────────────────────

function renderOwtDiagnostics(diagnostics: OwtDiagnostic[]): void {
  owtDiagnostics = diagnostics
  owtHasErrors = diagnostics.some((diagnostic) => diagnostic.severity === 'error')
  $<HTMLButtonElement>('btn-owt-repair').hidden = !owtHasErrors
  $<HTMLLabelElement>('owt-repair-options').hidden = !owtHasErrors || !diagnostics.some((diagnostic) => diagnostic.code === 'score.bar.misaligned')
  owtSyntaxIndex = buildOwtSyntaxIndex(owtEditor.value, owtDiagnostics)
  $('owt-diagnostics').textContent = diagnostics
    .map((diagnostic) => `${diagnostic.line}:${diagnostic.column} [${diagnostic.code}] ${diagnostic.message}`)
    .join(' · ')
  hideOwtDiagnosticTooltip()
  renderOwtEditorHighlight()
}

function renderOwtDiagnosticLines(): void {
  const root = $('owt-diagnostic-lines')
  root.replaceChildren()
  if (owtDiagnostics.length === 0) return
  const metrics = owtEditorMetrics()
  const lineEnds = sourceLineEnds(owtEditor.value)
  const groups = new Map<number, OwtDiagnosticRange[]>()
  for (const diagnostic of owtSyntaxIndex.diagnostics) {
    const line = groups.get(diagnostic.line) ?? []
    line.push(diagnostic)
    groups.set(diagnostic.line, line)
  }
  for (const [lineNumber, diagnostics] of groups) {
    const lineEnd = lineEnds[lineNumber - 1] ?? owtEditor.value.length
    const position = positionForSourceOffset(lineEnd)
    const row = document.createElement('div')
    row.className = 'owt-diagnostic-line'
    row.style.left = `${position.left + 10}px`
    row.style.top = `${position.top}px`
    row.style.height = `${metrics.lineHeight}px`
    for (const diagnostic of diagnostics) {
      const chip = document.createElement('span')
      chip.className = `owt-diagnostic-chip ${diagnostic.severity}`
      chip.textContent = `[${diagnostic.code}] ${diagnostic.message}`
      chip.addEventListener('mouseenter', () => {
        const chipRect = chip.getBoundingClientRect()
        const shellRect = owtEditorShell.getBoundingClientRect()
        showOwtDiagnosticTooltip(diagnostic, {
          left: chipRect.left - shellRect.left - owtEditorShell.clientLeft,
          top: chipRect.top - shellRect.top - owtEditorShell.clientTop,
        })
      })
      chip.addEventListener('mouseleave', hideOwtDiagnosticTooltip)
      row.appendChild(chip)
    }
    root.appendChild(row)
  }
}

function showOwtDiagnosticTooltip(diagnostic: OwtDiagnosticRange, anchor?: { left: number; top: number }): void {
  const tooltip = $<HTMLElement>('owt-diagnostic-tooltip')
  tooltip.textContent = `${diagnostic.line}:${diagnostic.column} [${diagnostic.code}] ${diagnostic.message}`
  tooltip.className = `owt-diagnostic-tooltip ${diagnostic.severity}`
  tooltip.hidden = false
  positionOwtDiagnosticTooltip(diagnostic, anchor)
}

function positionOwtDiagnosticTooltip(diagnostic: OwtDiagnosticRange, anchor?: { left: number; top: number }): void {
  const tooltip = $<HTMLElement>('owt-diagnostic-tooltip')
  const metrics = owtEditorMetrics()
  const position = anchor ?? positionForSourceOffset(diagnostic.start)
  const shellWidth = owtEditorShell.clientWidth
  const shellHeight = owtEditorShell.clientHeight
  const width = tooltip.offsetWidth
  const height = tooltip.offsetHeight
  const left = Math.max(4, Math.min(position.left, shellWidth - width - 4))
  const below = position.top + metrics.lineHeight + 5
  const above = position.top - height - 5
  tooltip.style.left = `${left}px`
  tooltip.style.top = `${above >= 4 || below + height > shellHeight - 4 ? above : below}px`
}

function hideOwtDiagnosticTooltip(): void {
  const tooltip = $<HTMLElement>('owt-diagnostic-tooltip')
  tooltip.hidden = true
  tooltip.className = 'owt-diagnostic-tooltip'
}

function handleOwtEditorMouseMove(event: MouseEvent): void {
  const offset = sourceOffsetForClientPoint(event.clientX, event.clientY)
  const diagnostic = owtSyntaxIndex.diagnostics.find((item) => item.start <= offset && item.end > offset)
  if (diagnostic) showOwtDiagnosticTooltip(diagnostic)
  else hideOwtDiagnosticTooltip()
}

function owtFileName(document: OwtDocument, extension: 'owt' | 'mid' | 'wav'): string {
  const title = document.title?.trim() || 'opusweave-melody'
  const safe = title.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '') || 'opusweave-melody'
  return `${safe}.${extension}`
}

function parseEditorOwt(): OwtDocument | null {
  const result = parseOwt($<HTMLTextAreaElement>('owt-editor').value)
  renderOwtDiagnostics(result.diagnostics)
  if (!result.document) {
    setTranslatedStatus('owt-status', 'owt.invalid', { count: result.diagnostics.filter((item) => item.severity === 'error').length }, 'err')
    return null
  }
  return result.document
}

function validateEditorOwt(): OwtDocument | null {
  const document = parseEditorOwt()
  if (!document) return null
  const compiled = compileScoreText($<HTMLTextAreaElement>('owt-editor').value)
  const notes = compiled.spec.tracks.reduce((sum, track) => sum + track.notes.length, 0)
  const beats = compiled.spec.tracks.reduce((maximum, track) => Math.max(maximum, ...track.notes.map((note) => note.startBeat + note.durationBeats), 0), 0)
  setTranslatedStatus('owt-status', 'owt.valid', { tracks: compiled.spec.tracks.length, notes, beats }, 'ok')
  return document
}

function parseExtractionGrid(): ReturnType<typeof rational> {
  const text = $<HTMLInputElement>('owt-grid').value.trim()
  const fraction = parseRational(text)
  if (!fraction || fraction.numerator <= 0) throw new Error(`invalid grid: ${text}`)
  return rational(fraction.numerator * 4, fraction.denominator)
}

function extractionVoice(): MelodyVoiceStrategy {
  return $<HTMLSelectElement>('owt-voice').value as MelodyVoiceStrategy
}

function showExtractedMelody(result: MelodyExtractionResult, sourceKey: 'owt.midiImported'): void {
  setOwtEditorText(result.text, true)
  renderOwtDiagnostics([])
  setTranslatedStatus('owt-status', sourceKey, {
    notes: result.report.outputNotes,
    track: result.report.sourceTrackName,
    discarded: result.report.discardedNotes,
  }, 'ok')
}

async function playOwtRange(sourceRange?: { start: number; end?: number }, allowLoop = true): Promise<void> {
  if (improvSession.active || improvStarting) stopRealtimeImprov()
  transportController.beginLoading(sourceRange ? 'selection' : 'owt')
  const document = parseEditorOwt()
  if (!document) return
  const compiled = compileScoreText(owtEditor.value)
  const fileName = owtFileName(document, 'mid')
  if (activeScoreView === 'timeline' && timelineOwtRevision !== owtRevision) syncTimelineFromCurrentOwt()
  owtPlaybackTokens = buildOwtPlaybackMap(owtEditor.value, compiled.score)
  owtPlaybackRanges = []
  owtActiveRangeKey = ''
  let startSeconds = 0
  let endSeconds: number | undefined
  if (sourceRange) {
    const startToken = owtPlaybackTokens.find((token) => token.start <= sourceRange.start && token.end > sourceRange.start)
      ?? owtPlaybackTokens.find((token) => token.start >= sourceRange.start)
    startSeconds = startToken?.startSeconds ?? 0
    if (sourceRange.end !== undefined && sourceRange.end > sourceRange.start) {
      const selected = owtPlaybackTokens.filter((token) => token.start < sourceRange.end! && token.end > sourceRange.start)
      endSeconds = selected.reduce((maximum, token) => Math.max(maximum, token.endSeconds), startSeconds)
    }
  }
  setScoreCursor(startSeconds)
  const player = await ensureEngine()
  player.setLooping(loopPlayback && allowLoop)
  await player.playMidi(compiled.midi, fileName, startSeconds)
  if (endSeconds !== undefined && endSeconds > startSeconds) {
    selectionPlaybackTimer = window.setTimeout(() => {
      if (loopPlayback && playbackActive && allowLoop) void playOwtRange(sourceRange, allowLoop)
      else player.stop()
    }, (endSeconds - startSeconds) * 1000)
  }
  transportController.markPlaying(sourceRange ? 'selection' : 'owt', startSeconds)
  setTranslatedStatus('owt-status', 'owt.playing', {}, 'ok')
  setTranslatedStatus('timeline-status', 'playback.playing')
}

function handleModalCommand(command: string, args = ''): void | Promise<void> {
  const normalized = command === 'w' ? 'save' : command
  switch (normalized) {
    case 'play': case 'play-pause':
      if (playbackActive) transportController.pause()
      else return playOwtRange({ start: scoreCursorRanges[0]?.start ?? modalEditor.primaryRange().start })
      return
    case 'loop': $('btn-loop-playback').click(); return
    case 'play-from-cursor': {
      const range = modalEditor.primaryRange()
      return playOwtRange({ start: range.start })
    }
    case 'play-selection': {
      const range = modalEditor.primaryRange()
      return playOwtRange(range)
    }
    case 'return-to-start': case 'stop': returnToBeginning(); return
    case 'save': $('btn-owt-save').click(); return
    case 'open': $<HTMLInputElement>('owt-file').click(); return
    case 'new': $('btn-owt-new-score').click(); return
    case 'validate': validateCurrentOwt(); return
    case 'format': formatEditorOwt(); return
    case 'export-midi': $('btn-owt-export-midi').click(); return
    case 'pause': transportController.pause(); return
    case 'perform': $('btn-owt-practice').click(); return
    case 'mode-score': setHelixEditingMode('normal'); return
    case 'mode-raw': setHelixEditingMode('raw'); return
    case 'improv': $('btn-ai-improvise').click(); return
    case 'view-owt': case 'view-timeline': case 'view-staff': case 'view-jianpu':
      document.querySelector<HTMLButtonElement>(`[data-score-view-target="${normalized.slice(5)}"]`)?.click(); return
    case 'view-next': cycleScoreView(); return
    case 'delete-object': $('btn-owt-delete-object').click(); return
    case 'replace-by-playing': $('btn-owt-replace-play').click(); return
    case 'insert-before': $('btn-owt-insert-before').click(); return
    case 'insert-after': $('btn-owt-insert-after').click(); return
    case 'play-example': void loadBuiltinExample(BUILTIN_OWT_EXAMPLES[0]?.id, true); return
    case 'timeline-restart': returnToBeginning(); return
    case 'ai-settings': showWorkspacePage('settings'); return
    case 'ai-compose': $('btn-ai-compose').click(); return
    case 'toggle-locale': localeButton.click(); return
    case 'toggle-theme': themeButton.click(); return
    case 'workspace-studio': showWorkspacePage('studio'); return
    case 'workspace-settings': showWorkspacePage('settings'); return
    case 'diagnostics': {
      const diagnostic = buildOwtSyntaxIndex(owtEditor.value, owtDiagnostics).diagnostics[0]
      if (diagnostic) modalEditor.selectRange(diagnostic.start, diagnostic.end)
      return
    }
    case 'set': {
      const [name, value] = args.split(/\s+/, 2)
      if (name === 'grid' && ['1/8', '1/16', '1/32'].includes(value ?? '')) $<HTMLSelectElement>('owt-grid').value = value!
      else if (name === 'voice' && ['continuous', 'highest', 'lowest'].includes(value ?? '')) $<HTMLSelectElement>('owt-voice').value = value!
      else setTranslatedStatus('owt-status', 'modal.unknownCommand', { command: `${command} ${args}` }, 'warn')
      return
    }
    case 'help': showOwtReferenceDialog(); return
    default:
      setTranslatedStatus('owt-status', 'modal.unknownCommand', { command: `${command}${args ? ` ${args}` : ''}` }, 'warn')
  }
}

const GLOBAL_CTRL_SHORTCUTS: Readonly<Record<string, () => void>> = {
  O: () => $<HTMLInputElement>('owt-file').click(),
  N: () => $('btn-owt-new-score').click(),
  S: () => $('btn-owt-save').click(),
  E: () => $('btn-owt-export-midi').click(),
  'Shift+E': () => $('btn-owt-export-wav').click(),
  '/': () => $('btn-owt-reference').click(),
  '1': () => document.querySelector<HTMLButtonElement>('[data-score-view-target="owt"]')?.click(),
  '2': () => document.querySelector<HTMLButtonElement>('[data-score-view-target="timeline"]')?.click(),
  '3': () => document.querySelector<HTMLButtonElement>('[data-score-view-target="staff"]')?.click(),
  '4': () => document.querySelector<HTMLButtonElement>('[data-score-view-target="jianpu"]')?.click(),
  '`': () => cycleScoreView(),
  L: () => $('btn-loop-playback').click(),
  Home: () => returnToBeginning(),
  P: () => $('btn-owt-practice').click(),
  'Shift+P': () => $('btn-practice-stop').click(),
  K: () => $('btn-ai-compose').click(),
  I: () => $('btn-ai-improvise').click(),
  'Shift+I': () => { if (improvOpen) $('btn-improv-toggle').click() },
  'Shift+S': () => { if (improvOpen) $('btn-improv-save').click() },
  ',': () => showWorkspacePage('settings'),
  'Shift+L': () => localeButton.click(),
  'Shift+H': () => themeButton.click(),
}

function globalCtrlShortcutToken(event: KeyboardEvent): string | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return undefined
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key
  if (!key || key === 'CONTROL' || key === 'META' || key === 'SHIFT' || key === 'ALT') return undefined
  return event.shiftKey ? `Shift+${key}` : key
}

window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.repeat) return
  const target = event.target
  if (target instanceof Element && target.closest('dialog[open], #owt-command')) return
  const token = globalCtrlShortcutToken(event)
  const action = token ? GLOBAL_CTRL_SHORTCUTS[token] : undefined
  if (!action) return
  event.preventDefault()
  action()
})

function validateCurrentOwt(): void {
  try {
    validateEditorOwt()
  } catch (err) {
    setTranslatedStatus('owt-status', 'owt.error', { error: err instanceof Error ? err.message : String(err) }, 'err')
  }
}

function formatEditorOwt(showStatus = true): void {
  const document = parseEditorOwt()
  if (!document) return
  setOwtEditorText(serializeOwt(document), true)
  renderOwtDiagnostics([])
  if (showStatus) setTranslatedStatus('owt-status', 'owt.formatted', {}, 'ok')
  else clearStatus('owt-status')
}

$('btn-owt-repair').addEventListener('click', () => {
  const splitCrossBoundaryEvents = $<HTMLInputElement>('owt-repair-split-events').checked
  const result = repairCommonOwtErrors(owtEditor.value, { splitCrossBoundaryEvents })
  if (result.changes.length === 0) {
    setTranslatedStatus('owt-status', 'owt.repairNoChange', {}, 'warn')
    return
  }
  setOwtEditorText(result.text, true)
  validateCurrentOwt()
  setTranslatedStatus('owt-status', result.valid ? 'owt.repaired' : 'owt.repairPartial', { count: result.changes.length }, result.valid ? 'ok' : 'warn')
})

$('btn-owt-practice').addEventListener('click', () => {
  if (practiceSession) stopPractice()
  else startPractice()
})
$('btn-practice-stop').addEventListener('click', () => stopPractice())

$('btn-owt-export-midi').addEventListener('click', () => {
  const document = parseEditorOwt()
  if (!document) return
  try {
    const midi = compileScoreText($<HTMLTextAreaElement>('owt-editor').value).midi
    const fileName = owtFileName(document, 'mid')
    downloadBuffer(midi, fileName, 'audio/midi')
    setTranslatedStatus('owt-status', 'owt.exported', { file: fileName }, 'ok')
  } catch (err) {
    setTranslatedStatus('owt-status', 'owt.error', { error: err instanceof Error ? err.message : String(err) }, 'err')
  }
})

$('btn-owt-export-wav').addEventListener('click', async () => {
  const document = parseEditorOwt()
  if (!document) return
  const button = $<HTMLButtonElement>('btn-owt-export-wav')
  button.disabled = true
  try {
    const midi = compileScoreText($<HTMLTextAreaElement>('owt-editor').value).midi
    const [piano, gm] = await Promise.all([
      fetch(freePianoSoundFontUrl).then(async (response) => {
        if (!response.ok) throw new Error(`mda Piano: HTTP ${response.status}`)
        return response.arrayBuffer()
      }),
      fetch(builtInGmSoundFontUrl).then(async (response) => {
        if (!response.ok) throw new Error(`FluidR3Mono GM: HTTP ${response.status}`)
        return response.arrayBuffer()
      }),
    ])
    const blob = await renderMidiToWavBlob({
      midi,
      soundFonts: [piano, gm],
      workletUrl: new URL('./spessasynth_processor.min.js', globalThis.document.baseURI).href,
    })
    const fileName = owtFileName(document, 'wav')
    downloadBlob(blob, fileName)
    setTranslatedStatus('owt-status', 'owt.exported', { file: fileName }, 'ok')
  } catch (err) {
    setTranslatedStatus('owt-status', 'owt.error', { error: err instanceof Error ? err.message : String(err) }, 'err')
  } finally {
    button.disabled = false
  }
})

$('btn-owt-save').addEventListener('click', () => {
  const document = parseEditorOwt()
  if (!document) return
  const text = serializeOwt(document)
  const fileName = owtFileName(document, 'owt')
  downloadText(text, fileName)
  setTranslatedStatus('owt-status', 'owt.saved', { file: fileName }, 'ok')
})

$('btn-owt-new-score').addEventListener('click', () => {
  setOwtEditorText(DEFAULT_OWT_SCORE, true)
  renderOwtDiagnostics([])
  setTranslatedStatus('owt-status', 'owt.newReady', {}, 'ok')
})

const fileMenu = document.querySelector<HTMLDetailsElement>('.file-menu')!
for (const action of fileMenu.querySelectorAll('button')) action.addEventListener('click', () => { fileMenu.open = false })
fileMenu.addEventListener('toggle', () => {
  if (!fileMenu.open) {
    for (const submenu of fileMenu.querySelectorAll<HTMLDetailsElement>('.file-submenu')) submenu.open = false
  }
})

// ─── Built-in examples, keyboard layouts and AI composition ─────────────────

const exampleMenu = $('owt-example-menu')
for (const example of BUILTIN_OWT_EXAMPLES) {
  const button = document.createElement('button')
  button.type = 'button'
  button.role = 'menuitem'
  button.dataset.exampleId = example.id
  const title = document.createElement('span')
  title.className = 'example-menu-title'
  title.textContent = example.title
  const composer = document.createElement('span')
  composer.className = 'example-menu-composer'
  composer.textContent = example.composer
  button.append(title, composer)
  button.addEventListener('click', () => void loadBuiltinExample(example.id, false))
  exampleMenu.appendChild(button)
}

async function loadBuiltinExample(id: string | undefined, play: boolean): Promise<void> {
  if (!id) return
  const example = builtinOwtExample(id)
  if (!example) return
  setOwtEditorText(example.text, true)
  renderOwtDiagnostics([])
  setTranslatedStatus('owt-status', 'examples.loaded', { title: example.title }, 'ok')
  fileMenu.open = false
  if (play) await playOwtRange()
}

const COMPUTER_LAYOUT_PREFERENCE_KEY = 'opusweave.computer-layout'
const COMPUTER_LAYOUT_IDS: readonly BuiltinComputerLayoutId[] = ['none', 'default', 'english', 'pinyin', 'freepiano']
let keyboardSequenceGeneration = 0
let hardwareKeyboardAvailable: boolean | null = null

function savedComputerLayoutPreference(): BuiltinComputerLayoutId | null {
  const saved = window.localStorage.getItem(COMPUTER_LAYOUT_PREFERENCE_KEY)
  return saved && COMPUTER_LAYOUT_IDS.includes(saved as BuiltinComputerLayoutId) ? saved as BuiltinComputerLayoutId : null
}

function currentComputerLayout(): BuiltinComputerLayoutId {
  return mapping.currentComputerLayoutId as BuiltinComputerLayoutId
}

function preferredComputerLayout(state: MidiManagerState = midiManager.getState()): BuiltinComputerLayoutId {
  return resolveComputerLayoutPreference(savedComputerLayoutPreference(), {
    locale: getLocale(),
    hasHardwareKeyboard: hardwareKeyboardAvailable,
    hasMidiInput: state.inputs.length > 0,
  })
}

function syncAutomaticComputerKeyboardLayout(state: MidiManagerState = midiManager.getState()): void {
  if (savedComputerLayoutPreference()) return
  const layout = preferredComputerLayout(state)
  if (layout !== currentComputerLayout()) setComputerKeyboardLayout(layout, false)
}

function setComputerKeyboardLayout(layout: BuiltinComputerLayoutId, persist = true): void {
  keyboardSequenceGeneration++
  releaseComputerNotes()
  mapping.setComputerLayout(layout)
  $<HTMLSelectElement>('computer-layout').value = layout
  if (persist) window.localStorage.setItem(COMPUTER_LAYOUT_PREFERENCE_KEY, layout)
  updateOctaveLabel()
}

async function soundKeyboardLayoutMessages(messages: readonly Uint8Array[], generation: number): Promise<void> {
  await ensureEngine()
  for (const message of messages) {
    if (generation !== keyboardSequenceGeneration) return
    handleMidiMessage(message, performance.now())
    await new Promise((resolve) => window.setTimeout(resolve, 115))
    handleMidiMessage(new Uint8Array([0x80 | (message[0]! & 0x0f), message[1]!, 0x40]), performance.now())
  }
}

$<HTMLSelectElement>('computer-layout').addEventListener('change', (event) => {
  setComputerKeyboardLayout((event.target as HTMLSelectElement).value as BuiltinComputerLayoutId)
})

const AI_USAGE_SESSION_KEY = 'opusweave.ai.usage.session.v2'
const AI_BILLING_CURRENCY_PREFERENCE_KEY = 'opusweave.ai.billing-currency'

function storedAiUsageSession(): AiUsageSessionStats {
  try {
    return parseAiUsageSession(window.sessionStorage.getItem(AI_USAGE_SESSION_KEY))
  } catch {
    return emptyAiUsageSession()
  }
}

let aiUsageSession = storedAiUsageSession()
let aiBillingCurrencyPreference: AiBillingCurrencyPreference = normalizeAiBillingCurrencyPreference(
  window.localStorage.getItem(AI_BILLING_CURRENCY_PREFERENCE_KEY),
)
let detectedAiBillingCurrency: AiBillingCurrency | undefined
let detectedAiBillingConfigSignature = ''
let aiBillingCurrencyDetectionPending = false
let aiBillingCurrencyDetectionTimer: number | undefined
let aiBillingCurrencyDetectionSequence = 0
let managedQuota: ManagedQuota | undefined
const credentials = new AiCredentials(window.localStorage)
const rememberKey = $<HTMLInputElement>('ai-remember-key')
const keyInput = $<HTMLInputElement>('ai-api-key')
function currentScope(): string {
  return credentialScope($<HTMLSelectElement>('ai-provider').value, $<HTMLInputElement>('ai-endpoint').value.trim())
}
function selectCredentials(): void {
  aiDiscoveryController?.abort()
  sketchController?.abort()
  keyInput.value = ''
  keyInput.type = 'password'
  $('btn-ai-key-visibility').textContent = t('settings.show')
  rememberKey.checked = false
  try {
    keyInput.value = credentials.select(currentScope())
    rememberKey.checked = credentials.remembered
  } catch {
    renderSettingsSaveState('settings.saveError', 'is-error')
  }
}

function storedAiConfig(): OwtAiConfig {
  const defaults = defaultOwtAiPromptTemplates(getLocale())
  try {
    const stored = loadPublicConfig(window.localStorage) as Partial<OwtAiConfig>
    const config: OwtAiConfig = {
      ...DEFAULT_OWT_AI_CONFIG,
      ...stored,
      ...defaultManagedConnectionWhenUnset(stored),
      locale: getLocale(),
      promptTemplates: { ...defaults, ...stored.promptTemplates },
    }
    config.model = currentDeepSeekModel(config.baseUrl, config.model)
    return config
  } catch {
    return {
      ...DEFAULT_OWT_AI_CONFIG,
      ...defaultManagedConnectionWhenUnset({}),
      locale: getLocale(),
      promptTemplates: defaults,
    }
  }
}

type AiProviderChoice = 'managed' | 'openai' | 'anthropic' | 'deepseek' | 'openrouter' | 'ollama' | 'llamacpp' | 'custom'

const AI_PROVIDER_DEFAULTS: Record<Exclude<AiProviderChoice, 'custom'>, { baseUrl: string; protocol: AiProtocol }> = {
  managed: { baseUrl: MANAGED_PROVIDER.api, protocol: MANAGED_PROVIDER.protocol },
  openai: { baseUrl: 'https://api.openai.com/v1', protocol: 'openai-responses' },
  anthropic: { baseUrl: 'https://api.anthropic.com/v1', protocol: 'anthropic-messages' },
  deepseek: { baseUrl: 'https://api.deepseek.com', protocol: 'openai-chat-completions' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', protocol: 'openai-chat-completions' },
  ollama: { baseUrl: 'http://127.0.0.1:11434', protocol: 'ollama-native' },
  llamacpp: { baseUrl: 'http://127.0.0.1:8080', protocol: 'openai-chat-completions' },
}

function inferAiProvider(config: Pick<OwtAiConfig, 'baseUrl' | 'protocol'>): AiProviderChoice {
  const url = config.baseUrl.toLowerCase()
  if (url.includes('ai.xiteng.site')) return 'managed'
  if (url.includes('api.openai.com')) return 'openai'
  if (url.includes('api.anthropic.com')) return 'anthropic'
  if (url.includes('api.deepseek.com')) return 'deepseek'
  if (url.includes('openrouter.ai')) return 'openrouter'
  if ((config.protocol ?? 'auto') === 'ollama-native' || url.includes(':11434')) return 'ollama'
  if (url.includes(':8080') || url.includes('llama.cpp')) return 'llamacpp'
  return config.baseUrl ? 'custom' : 'openai'
}

function renderAiProviderUi(provider: AiProviderChoice): void {
  const local = provider === 'ollama' || provider === 'llamacpp'
  const managed = provider === 'managed' || isManagedProviderBaseUrl($<HTMLInputElement>('ai-endpoint').value)
  $('ai-key-actions').hidden = local || managed
  $('ai-api-key-field').hidden = local || managed
  $('ai-protocol-field').hidden = managed || provider !== 'custom'
  $<HTMLButtonElement>('btn-ai-refresh-models').hidden = false
  if (managed) $<HTMLSelectElement>('ai-protocol').value = MANAGED_PROVIDER.protocol
  renderManagedProviderState()
}

function applyAiProviderPreset(provider: AiProviderChoice): void {
  const keyInput = $<HTMLInputElement>('ai-api-key')
  if (provider !== 'custom') {
    const defaults = AI_PROVIDER_DEFAULTS[provider]
    $<HTMLInputElement>('ai-endpoint').value = defaults.baseUrl
    $<HTMLSelectElement>('ai-protocol').value = defaults.protocol
    if (provider === 'deepseek') {
      renderAiModelOptions([{ id: DEEPSEEK_FLASH_MODEL, name: 'DeepSeek V4.1 Flash' }], DEEPSEEK_FLASH_MODEL)
    }
    if (provider === 'managed') {
      keyInput.value = ''
      renderAiModelOptions([{ id: MANAGED_PROVIDER.defaultModelId, name: t('ai.managedModel') }], MANAGED_PROVIDER.defaultModelId)
      $<HTMLSelectElement>('ai-thinking-mode').value = MANAGED_PROVIDER.defaultThinkingMode
    }
  }
  renderAiProviderUi(provider)
  selectCredentials()
}

function formatManagedQuotaAmount(value: number): string {
  return new Intl.NumberFormat(getLocale(), { minimumFractionDigits: 0, maximumFractionDigits: 4 }).format(value)
}

function managedQuotaText(): string | undefined {
  if (!managedQuota) return undefined
  return t('ai.managedQuota', {
    spent: formatManagedQuotaAmount(managedQuota.spentCny),
    limit: formatManagedQuotaAmount(managedQuota.limitCny),
  })
}

function renderManagedProviderState(): void {
  const managed = isManagedProviderBaseUrl($<HTMLInputElement>('ai-endpoint').value)
  const hint = $<HTMLDivElement>('ai-managed-provider-hint')
  const activityQuota = $<HTMLDivElement>('ai-activity-quota')
  const quotaText = managed ? managedQuotaText() : undefined
  activityQuota.hidden = !quotaText
  activityQuota.textContent = quotaText ?? ''
  hint.hidden = !managed
  if (!managed) {
    hint.textContent = ''
    hint.classList.remove('is-warning')
    return
  }
  hint.classList.remove('is-warning')
  hint.textContent = [quotaText, t('ai.managedHint')].filter(Boolean).join(' · ')
}

function recordManagedQuota(config: OwtAiConfig, headers: Headers): void {
  if (!isManagedProviderBaseUrl(config.baseUrl)) return
  const quota = managedQuotaFromHeaders(headers)
  if (!quota) return
  managedQuota = quota
  renderManagedProviderState()
  if (workspaceStore.state.activity.kind === 'idle') renderAiActivity()
}

function mapAiTransportError(config: OwtAiConfig, error: unknown): Error {
  if (isManagedProviderBaseUrl(config.baseUrl) && isManagedQuotaExceededError(error)) {
    return new Error(t('ai.managedQuotaExceeded'))
  }
  return error instanceof Error ? error : new Error(String(error))
}

function aiModelOption(model: Pick<AiModelInfo, 'id' | 'name'>): HTMLOptionElement {
  const option = document.createElement('option')
  option.value = model.id
  option.textContent = model.name === model.id ? model.id : `${model.name} — ${model.id}`
  return option
}

function aiCustomModelOption(): HTMLOptionElement {
  const option = document.createElement('option')
  option.value = AI_CUSTOM_MODEL_VALUE
  option.dataset.i18n = 'ai.modelCustom'
  option.textContent = t('ai.modelCustom')
  return option
}

function syncAiCustomModelInput(focus = false): void {
  const select = $<HTMLSelectElement>('ai-model')
  const input = $<HTMLInputElement>('ai-model-custom')
  const custom = select.value === AI_CUSTOM_MODEL_VALUE
  input.hidden = !custom
  input.disabled = !custom
  if (custom && focus) input.focus()
}

function setAiModelValue(model: string): void {
  const select = $<HTMLSelectElement>('ai-model')
  const input = $<HTMLInputElement>('ai-model-custom')
  const availableModelIds = [...select.options]
    .map((option) => option.value)
    .filter((id) => id !== AI_CUSTOM_MODEL_VALUE)
  const choice = resolveAiModelChoice(model, availableModelIds)
  select.value = choice.selection
  input.value = choice.customModel
  syncAiCustomModelInput()
}

function renderAiModelOptions(models: readonly Pick<AiModelInfo, 'id' | 'name'>[], selectedModel: string): void {
  const select = $<HTMLSelectElement>('ai-model')
  const seen = new Set<string>()
  const uniqueModels = models.filter((model) => {
    if (!model.id || model.id === AI_CUSTOM_MODEL_VALUE || seen.has(model.id)) return false
    seen.add(model.id)
    return true
  })
  select.replaceChildren(...uniqueModels.map(aiModelOption), aiCustomModelOption())
  setAiModelValue(selectedModel)
}

function currentAiModelId(): string {
  return selectedAiModelId(
    $<HTMLSelectElement>('ai-model').value,
    $<HTMLInputElement>('ai-model-custom').value,
  )
}

function renderAiConfig(config: OwtAiConfig & { provider?: AiProviderChoice }): void {
  const managed = isManagedProviderBaseUrl(config.baseUrl)
  const provider = managed ? 'managed' : config.provider ?? inferAiProvider(config)
  $<HTMLInputElement>('ai-endpoint').value = config.baseUrl
  if (managed) renderAiModelOptions([{ id: MANAGED_PROVIDER.defaultModelId, name: t('ai.managedModel') }], config.model)
  else setAiModelValue(config.model)
  $<HTMLSelectElement>('ai-protocol').value = managed ? MANAGED_PROVIDER.protocol : config.protocol ?? 'auto'
  $<HTMLSelectElement>('ai-provider').value = provider
  renderAiProviderUi(provider)
  selectCredentials()
  $<HTMLSelectElement>('ai-thinking-mode').value = config.thinkingMode ?? ''
  $<HTMLSelectElement>('ai-reasoning-effort').value = config.reasoningEffort ?? ''
  $<HTMLInputElement>('ai-temperature').value = config.temperature === undefined ? '' : String(config.temperature)
  $<HTMLInputElement>('ai-top-p').value = config.topP === undefined ? '' : String(config.topP)
  $<HTMLInputElement>('ai-max-tokens').value = String(config.maxTokens ?? DEFAULT_OWT_AI_CONFIG.maxTokens)
  $<HTMLInputElement>('ai-thinking-budget').value = String(config.thinkingBudgetTokens ?? DEFAULT_OWT_AI_CONFIG.thinkingBudgetTokens)
  $<HTMLInputElement>('ai-retry-count').value = String(config.retryCount ?? DEFAULT_OWT_AI_CONFIG.retryCount)
  $<HTMLInputElement>('ai-auto-repair-on').checked = config.autoRepair !== false
  $<HTMLInputElement>('ai-auto-repair-off').checked = config.autoRepair === false
  const templates = { ...defaultOwtAiPromptTemplates(config.locale ?? getLocale()), ...config.promptTemplates }
  $<HTMLTextAreaElement>('ai-template-system').value = templates.system
  $<HTMLTextAreaElement>('ai-template-prompt').value = templates.prompt
  $<HTMLTextAreaElement>('ai-template-media').value = templates.scoreMedia
  $<HTMLTextAreaElement>('ai-template-improvise').value = templates.improvise
  $<HTMLTextAreaElement>('ai-template-full-plan').value = templates.fullCompositionPlan
  $<HTMLTextAreaElement>('ai-template-full-section').value = templates.fullCompositionSection
  renderAiProviderUi(provider)
  applyModelMetadataFromCurrent()
}

function optionalAiNumber(id: string, minimum: number, maximum: number): number | undefined {
  const input = $<HTMLInputElement>(id)
  if (input.value.trim() === '' || !Number.isFinite(input.valueAsNumber)) return undefined
  return Math.max(minimum, Math.min(maximum, input.valueAsNumber))
}

function currentAiPromptTemplates(): OwtAiPromptTemplates {
  return {
    system: $<HTMLTextAreaElement>('ai-template-system').value,
    prompt: $<HTMLTextAreaElement>('ai-template-prompt').value,
    scoreMedia: $<HTMLTextAreaElement>('ai-template-media').value,
    improvise: $<HTMLTextAreaElement>('ai-template-improvise').value,
    fullCompositionPlan: $<HTMLTextAreaElement>('ai-template-full-plan').value,
    fullCompositionSection: $<HTMLTextAreaElement>('ai-template-full-section').value,
  }
}

function currentAiConfig(): OwtAiConfig & { provider: AiProviderChoice } {
  const thinkingMode = $<HTMLSelectElement>('ai-thinking-mode').value
  const reasoningEffort = $<HTMLSelectElement>('ai-reasoning-effort').value
  const baseUrl = $<HTMLInputElement>('ai-endpoint').value.trim()
  return {
    provider: $<HTMLSelectElement>('ai-provider').value as AiProviderChoice,
    baseUrl,
    model: currentAiModelId(),
    apiKey: isManagedProviderBaseUrl(baseUrl) ? undefined : credentials.key(currentScope()),
    protocol: $<HTMLSelectElement>('ai-protocol').value as AiProtocol,
    locale: getLocale(),
    thinkingMode: thinkingMode ? thinkingMode as NonNullable<OwtAiConfig['thinkingMode']> : undefined,
    reasoningEffort: reasoningEffort ? reasoningEffort as NonNullable<OwtAiConfig['reasoningEffort']> : undefined,
    temperature: optionalAiNumber('ai-temperature', 0, 2),
    topP: optionalAiNumber('ai-top-p', 0, 1),
    maxTokens: Math.trunc(optionalAiNumber('ai-max-tokens', 1, Number($<HTMLInputElement>('ai-max-tokens').max) || 1_000_000) ?? 4096),
    thinkingBudgetTokens: Math.trunc(optionalAiNumber('ai-thinking-budget', 1024, 1_000_000) ?? 2048),
    retryCount: Math.max(0, Math.min(10, Math.trunc($<HTMLInputElement>('ai-retry-count').valueAsNumber || 0))),
    autoRepair: $<HTMLInputElement>('ai-auto-repair-on').checked,
    promptTemplates: currentAiPromptTemplates(),
  }
}

function aiBillingConfigSignature(config: OwtAiConfig): string {
  return `${normalizeDirectoryUrl(config.baseUrl)}\u0000${config.apiKey ?? ''}`
}

function detectedBillingCurrencyForConfig(config = currentAiConfig()): AiBillingCurrency | undefined {
  return aiBillingConfigSignature(config) === detectedAiBillingConfigSignature ? detectedAiBillingCurrency : undefined
}

function currentAiBillingCurrency(): AiBillingCurrency {
  return resolveAiBillingCurrency(aiBillingCurrencyPreference, getLocale(), detectedBillingCurrencyForConfig())
}

function renderAiBillingCurrencyControl(): void {
  const select = $<HTMLSelectElement>('ai-billing-currency')
  const currency = currentAiBillingCurrency()
  select.value = aiBillingCurrencyPreference
  const auto = select.querySelector<HTMLOptionElement>('option[value="auto"]')
  if (auto) auto.textContent = t('ai.billingCurrencyAutoResolved', { currency })
  const source = $('ai-billing-currency-source')
  if (aiBillingCurrencyPreference !== 'auto') {
    source.textContent = t('ai.billingCurrencyManual')
  } else if (aiBillingCurrencyDetectionPending) {
    source.textContent = t('ai.billingCurrencyDetecting')
  } else if (detectedBillingCurrencyForConfig()) {
    source.textContent = t('ai.billingCurrencyDetected', { currency })
  } else {
    source.textContent = t('ai.billingCurrencyLanguage', { currency })
  }
  $('ai-usage-estimate-hint').textContent = t('ai.usageEstimateHint', {
    rate: AI_USD_CNY_REFERENCE_RATE,
    date: AI_USD_CNY_REFERENCE_DATE,
  })
}

function canDetectAiBillingCurrency(config: OwtAiConfig): boolean {
  if (!config.baseUrl || !config.apiKey || aiBillingCurrencyPreference !== 'auto' || isManagedProviderBaseUrl(config.baseUrl)) return false
  try { return aiProviderHint(config.baseUrl) === 'deepseek' } catch { return false }
}

async function refreshDetectedAiBillingCurrency(config = currentAiConfig(), force = false): Promise<void> {
  window.clearTimeout(aiBillingCurrencyDetectionTimer)
  const signature = aiBillingConfigSignature(config)
  const sequence = ++aiBillingCurrencyDetectionSequence
  if (!canDetectAiBillingCurrency(config)) {
    aiBillingCurrencyDetectionPending = false
    renderAiBillingCurrencyControl()
    return
  }
  if (!force && signature === detectedAiBillingConfigSignature) return
  aiBillingCurrencyDetectionPending = true
  renderAiBillingCurrencyControl()
  let currency: AiBillingCurrency | undefined
  try {
    currency = await discoverAiBillingCurrency(config, { signal: AbortSignal.timeout(12_000) })
  } catch {
    currency = undefined
  }
  if (sequence !== aiBillingCurrencyDetectionSequence || signature !== aiBillingConfigSignature(currentAiConfig())) return
  detectedAiBillingConfigSignature = signature
  detectedAiBillingCurrency = currency
  aiBillingCurrencyDetectionPending = false
  renderAiBillingCurrencyControl()
  applyModelMetadataFromCurrent()
  renderDirectoryDetail()
  renderAiUsageStats()
  if (workspaceStore.state.activity.kind === 'idle') renderAiActivity()
}

function scheduleAiBillingCurrencyDetection(): void {
  window.clearTimeout(aiBillingCurrencyDetectionTimer)
  ++aiBillingCurrencyDetectionSequence
  aiBillingCurrencyDetectionPending = false
  renderAiBillingCurrencyControl()
  if (!canDetectAiBillingCurrency(currentAiConfig())) return
  aiBillingCurrencyDetectionTimer = window.setTimeout(() => void refreshDetectedAiBillingCurrency(), 650)
}

function persistAiConfig(): void {
  markSettingsSaving()
  try {
    const config = currentAiConfig()
    window.localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(publicConfig(config)))
    updateAiSettingsState()
  } catch {
    window.clearTimeout(settingsSavedTimer)
    renderSettingsSaveState('settings.saveError', 'is-error')
  }
}

function updateAiSettingsState(): void {
  const config = currentAiConfig()
  const aiState = $('settings-ai-state')
  aiState.textContent = t(config.baseUrl && config.model ? 'settings.configured' : 'settings.notConfigured')
  aiState.classList.toggle('ok', Boolean(config.baseUrl && config.model))
}

function aiTransport(signal?: AbortSignal, config = currentAiConfig()): OwtAiTransportOptions & { signal: AbortSignal } {
  const timeout = AbortSignal.timeout(180_000)
  return {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    onUsage: (usage) => recordAiUsage(config, usage),
    onResponseHeaders: (headers) => recordManagedQuota(config, headers),
    mapError: (error) => mapAiTransportError(config, error),
  }
}

let aiDiscoveryTimer: number | undefined
let aiDiscoveryController: AbortController | undefined

async function refreshAiModels(): Promise<void> {
  const config = currentAiConfig()
  aiDiscoveryController?.abort()
  const refresh = $<HTMLButtonElement>('btn-ai-refresh-models')
  const model = $<HTMLSelectElement>('ai-model')
  if (!config.baseUrl) {
    aiDiscoveryController = undefined
    refresh.disabled = false
    model.removeAttribute('aria-busy')
    return
  }
  const controller = new AbortController()
  aiDiscoveryController = controller
  refresh.disabled = true
  model.setAttribute('aria-busy', 'true')
  setTranslatedStatus('ai-status', 'ai.modelsLoading', {}, 'warn')
  try {
    const discovery = await discoverAiModels(config, aiTransport(controller.signal, config))
    if (controller.signal.aborted || currentAiConfig().baseUrl !== config.baseUrl) return
    renderAiModelOptions(discovery.models, currentAiModelId())
    if ((config.protocol ?? 'auto') === 'auto') $<HTMLSelectElement>('ai-protocol').value = discovery.protocol
    persistAiConfig()
    applyModelMetadataFromCurrent()
    setTranslatedStatus('ai-status', 'ai.modelsLoaded', { count: discovery.models.length, provider: discovery.provider }, 'ok')
  } catch (error) {
    if (controller.signal.aborted) return
    setTranslatedStatus('ai-status', 'ai.modelsError', { error: error instanceof Error ? error.message : String(error) }, 'err')
  } finally {
    if (aiDiscoveryController === controller) {
      aiDiscoveryController = undefined
      refresh.disabled = false
      model.removeAttribute('aria-busy')
      updateRealtimeImprovUi()
    }
  }
}

function scheduleAiModelDiscovery(): void {
  window.clearTimeout(aiDiscoveryTimer)
  aiDiscoveryTimer = window.setTimeout(() => void refreshAiModels(), 500)
}

// ─── Built-in model directory (models.dev snapshot) ─────────────────────────

function directoryProviderChoice(providerId: string): AiProviderChoice {
  switch (providerId) {
    case MANAGED_PROVIDER_ID: return 'managed'
    case 'openai': return 'openai'
    case 'anthropic': return 'anthropic'
    case 'deepseek': return 'deepseek'
    case 'openrouter': return 'openrouter'
    default: return 'custom'
  }
}

function normalizeDirectoryUrl(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '')
}

function findDirectoryModel(config?: OwtAiConfig): { provider: ModelDirectoryProvider; model: ModelDirectoryModel } | undefined {
  return findAiDirectoryModel(config ?? currentAiConfig())
}

function catalogUsdRates(cost: NonNullable<ModelDirectoryModel['cost']>): { input?: number; output?: number; cacheRead?: number; cacheWrite?: number } {
  return { input: cost.input, output: cost.output, cacheRead: cost.cache_read, cacheWrite: cost.cache_write }
}

function usageRatesForModel(config: OwtAiConfig): AiUsageRatesByCurrency {
  const directory = findDirectoryModel(config)
  if (!directory?.model.cost) return {}
  const rates: AiUsageRatesByCurrency = {}
  for (const currency of AI_BILLING_CURRENCIES) {
    const resolved = resolveAiTokenRates(directory.provider.id, directory.model.id, catalogUsdRates(directory.model.cost), currency)
    if (resolved) rates[currency] = resolved.rates
  }
  return rates
}

function formatAiRate(value: number, currency: AiBillingCurrency): string {
  return new Intl.NumberFormat(getLocale(), {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  }).format(value)
}

function modelRateDetails(cost: NonNullable<ModelDirectoryModel['cost']>, providerId: string, modelId: string): string[] {
  const resolved = resolveAiTokenRates(providerId, modelId, catalogUsdRates(cost), currentAiBillingCurrency())
  if (!resolved) return []
  const rates = resolved.rates
  const details: string[] = []
  if (rates.input != null) details.push(t(rates.cacheRead != null ? 'ai.rateInputMiss' : 'ai.rateInput', { rate: formatAiRate(rates.input, resolved.currency) }))
  if (rates.cacheRead != null) details.push(t('ai.rateCacheHit', { rate: formatAiRate(rates.cacheRead, resolved.currency) }))
  if (rates.cacheWrite != null) details.push(t('ai.rateCacheWrite', { rate: formatAiRate(rates.cacheWrite, resolved.currency) }))
  if (rates.output != null) details.push(t('ai.rateOutput', { rate: formatAiRate(rates.output, resolved.currency) }))
  if (resolved.origin === 'provider-cny') details.push(t('ai.rateProviderCny'))
  if (resolved.origin === 'reference-conversion') details.push(t('ai.rateReferenceConverted'))
  return details
}

function formatAiTokenCount(value: number): string {
  return new Intl.NumberFormat(getLocale()).format(value)
}

function formatAiUsageTokens(usage: AiTokenUsage): string {
  const parts = [t('ai.usageInput', { count: formatAiTokenCount(usage.inputTokens) })]
  if (usage.cachedInputTokens > 0) parts.push(t('ai.usageCached', { count: formatAiTokenCount(usage.cachedInputTokens) }))
  if (usage.cacheWriteInputTokens > 0) parts.push(t('ai.usageCacheWrite', { count: formatAiTokenCount(usage.cacheWriteInputTokens) }))
  parts.push(t('ai.usageOutput', { count: formatAiTokenCount(usage.outputTokens) }))
  if (usage.reasoningTokens > 0) parts.push(t('ai.usageReasoning', { count: formatAiTokenCount(usage.reasoningTokens) }))
  return parts.join(' · ')
}

function formatAiMoney(value: number, currency: AiBillingCurrency): string {
  const format = new Intl.NumberFormat(getLocale(), {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  })
  if (value > 0 && value < 0.000001) return `<${format.format(0.000001)}`
  return format.format(value)
}

function renderAiUsageStats(): void {
  const summary = $<HTMLDivElement>('ai-usage-summary')
  const activity = $<HTMLDivElement>('ai-activity-usage')
  const last = aiUsageSession.last
  summary.hidden = !last
  activity.hidden = !last
  if (!last) {
    $('ai-usage-last').textContent = ''
    $('ai-usage-total').textContent = ''
    activity.textContent = ''
    return
  }

  const currency = currentAiBillingCurrency()
  const lastPrefix = t('ai.usageLastRequest', { provider: last.provider, model: last.model })
  const lastCost = last.estimatedCosts[currency] === undefined
    ? t('ai.usageRateUnavailable')
    : t('ai.usageEstimatedCost', { cost: formatAiMoney(last.estimatedCosts[currency], currency) })
  const lastDetails = `${formatAiUsageTokens(last.usage)} · ${lastCost}`
  $('ai-usage-last').textContent = `${lastPrefix} · ${lastDetails}`
  activity.textContent = `${lastPrefix} · ${lastDetails}`

  const sessionParts = [
    t('ai.usageRequests', { count: aiUsageSession.requestCount }),
    formatAiUsageTokens(aiUsageSession.usage),
  ]
  sessionParts.push(aiUsageSession.pricedRequestCounts[currency] > 0
    ? t('ai.usageEstimatedCost', { cost: formatAiMoney(aiUsageSession.estimatedCosts[currency], currency) })
    : t('ai.usageRateUnavailable'))
  if (aiUsageSession.unpricedRequestCounts[currency] > 0) sessionParts.push(t('ai.usageUnpriced', { count: aiUsageSession.unpricedRequestCounts[currency] }))
  $('ai-usage-total').textContent = sessionParts.join(' · ')
}

function recordAiUsage(config: OwtAiConfig, usage: AiTokenUsage): void {
  const directory = findDirectoryModel(config)
  const record = createAiUsageRecord(
    directory?.provider.name ?? aiProviderHint(config.baseUrl),
    config.model,
    usage,
    usageRatesForModel(config),
  )
  aiUsageSession = appendAiUsageRecord(aiUsageSession, record)
  try { window.sessionStorage.setItem(AI_USAGE_SESSION_KEY, JSON.stringify(aiUsageSession)) } catch { /* usage remains available in memory */ }
  renderAiUsageStats()
  if (workspaceStore.state.activity.kind === 'idle') renderAiActivity()
}

function resetAiUsageStats(): void {
  aiUsageSession = emptyAiUsageSession()
  try { window.sessionStorage.removeItem(AI_USAGE_SESSION_KEY) } catch { /* usage was already cleared in memory */ }
  renderAiUsageStats()
  renderAiActivity()
}

function repriceAiUsageStats(config: OwtAiConfig): void {
  const last = aiUsageSession.last
  const directory = findDirectoryModel(config)
  if (!last || !directory || last.model !== directory.model.id) return
  if (last.provider !== directory.provider.id && last.provider !== directory.provider.name) return
  const repriced = repriceSingleAiUsageSession(aiUsageSession, usageRatesForModel(config))
  if (repriced === aiUsageSession) return
  aiUsageSession = repriced
  try { window.sessionStorage.setItem(AI_USAGE_SESSION_KEY, JSON.stringify(aiUsageSession)) } catch { /* repriced usage remains available in memory */ }
}

function applyModelMetadata(meta?: ModelDirectoryModel, provider?: ModelDirectoryProvider): void {
  const effort = $<HTMLSelectElement>('ai-reasoning-effort')
  const thinking = $<HTMLSelectElement>('ai-thinking-mode')
  const tempInput = $<HTMLInputElement>('ai-temperature')
  const tempLabel = tempInput.closest('label')
  const maxInput = $<HTMLInputElement>('ai-max-tokens')

  // Reset to defaults before applying model-specific constraints.
  effort.disabled = false
  thinking.disabled = false
  if (tempLabel) {
    tempLabel.hidden = false
    tempInput.disabled = false
  }
  maxInput.max = '1000000'

  if (meta) {
    if (meta.reasoning === false) {
      effort.value = ''
      thinking.value = ''
      effort.disabled = true
      thinking.disabled = true
    } else {
      const allEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
      let efforts = allEfforts
      if (meta.reasoningOptions && meta.reasoningOptions.length > 0) {
        if (meta.reasoningOptions.includes('toggle')) {
          efforts = []
        } else {
          const allowed = meta.reasoningOptions.filter((value) => allEfforts.includes(value))
          if (allowed.length > 0) efforts = allowed
        }
      }
      const previous = effort.value
      effort.replaceChildren()
      const placeholder = document.createElement('option')
      placeholder.value = ''
      placeholder.textContent = t('ai.providerDefault')
      effort.appendChild(placeholder)
      for (const value of efforts) {
        const option = document.createElement('option')
        option.value = value
        option.textContent = value
        effort.appendChild(option)
      }
      effort.value = [...effort.options].some((option) => option.value === previous) ? previous : ''
      effort.disabled = efforts.length === 0
    }

    if (meta.temperature === false && tempLabel) {
      tempLabel.hidden = true
      tempInput.disabled = true
      tempInput.value = ''
    }

    if (meta.output && meta.output > 0) {
      const max = Math.min(meta.output, 1_000_000)
      maxInput.max = String(max)
      const current = Number(maxInput.value)
      if (Number.isFinite(current) && current > max) maxInput.value = String(max)
    }
  }

  const metaEl = $<HTMLDivElement>('ai-model-meta')
  if (!meta || !provider) {
    metaEl.hidden = true
    metaEl.textContent = ''
    return
  }
  metaEl.hidden = false
  metaEl.textContent = ''
  const line1 = document.createElement('div')
  line1.append(`${provider.name} · ${meta.name} (${meta.id})`)
  metaEl.appendChild(line1)
  const details: string[] = []
  if (meta.context) details.push(`ctx ${meta.context.toLocaleString()}`)
  if (meta.output) details.push(`out ${meta.output.toLocaleString()}`)
  if (meta.cost) details.push(...modelRateDetails(meta.cost, provider.id, meta.id))
  const line2 = document.createElement('div')
  line2.textContent = details.join(' · ')
  metaEl.appendChild(line2)
  const tags: string[] = []
  if (meta.attachment) tags.push('image/PDF')
  if (meta.reasoning) tags.push('reasoning')
  if (meta.toolCall) tags.push('tools')
  if (meta.structuredOutput) tags.push('structured output')
  if (tags.length > 0) {
    const line3 = document.createElement('div')
    for (const tag of tags) {
      const span = document.createElement('span')
      span.className = 'tag'
      span.textContent = tag
      line3.appendChild(span)
    }
    metaEl.appendChild(line3)
  }
}

function applyModelMetadataFromCurrent(): void {
  const directory = findDirectoryModel()
  applyModelMetadata(directory?.model, directory?.provider)
  repriceAiUsageStats(currentAiConfig())
}

function fillDirectoryProviders(): void {
  const select = $<HTMLSelectElement>('ai-directory-provider')
  select.replaceChildren()
  const all = document.createElement('option')
  all.value = ''
  all.textContent = t('ai.directoryAllProviders')
  select.appendChild(all)
  const managed = document.createElement('option')
  managed.value = MANAGED_PROVIDER_ID
  managed.textContent = MANAGED_PROVIDER.name
  select.appendChild(managed)
  for (const provider of modelDirectory) {
    const option = document.createElement('option')
    option.value = provider.id
    option.textContent = provider.name
    select.appendChild(option)
  }
}

function renderDirectoryModels(): void {
  const search = $<HTMLInputElement>('ai-directory-search').value.trim().toLowerCase()
  const providerId = $<HTMLSelectElement>('ai-directory-provider').value
  const select = $<HTMLSelectElement>('ai-directory-model')
  const detail = $<HTMLDivElement>('ai-directory-detail')
  select.replaceChildren()
  detail.hidden = true
  detail.textContent = ''
  let count = 0
  if (!providerId || providerId === MANAGED_PROVIDER_ID) {
    const searchable = `${MANAGED_PROVIDER.name} ${MANAGED_PROVIDER.defaultModelName} ${MANAGED_PROVIDER.defaultModelId}`.toLowerCase()
    if (!search || searchable.includes(search)) {
      const option = document.createElement('option')
      option.textContent = `${MANAGED_PROVIDER.name} — ${MANAGED_PROVIDER.defaultModelName} (${MANAGED_PROVIDER.defaultModelId})`
      option.dataset.provider = MANAGED_PROVIDER_ID
      option.dataset.model = MANAGED_PROVIDER.defaultModelId
      select.appendChild(option)
      count++
    }
  }
  for (const provider of modelDirectory) {
    if (providerId && provider.id !== providerId) continue
    for (const model of provider.models) {
      if (search && !model.id.toLowerCase().includes(search) && !model.name.toLowerCase().includes(search)) continue
      const option = document.createElement('option')
      option.textContent = `${provider.name} — ${model.name} (${model.id})`
      option.dataset.provider = provider.id
      option.dataset.model = model.id
      select.appendChild(option)
      if (++count >= 500) break
    }
    if (count >= 300) break
  }
}

function renderDirectoryDetail(): void {
  const option = $<HTMLSelectElement>('ai-directory-model').selectedOptions[0]
  const providerId = option?.dataset.provider
  const modelId = option?.dataset.model
  const detail = $<HTMLDivElement>('ai-directory-detail')
  if (!providerId || !modelId) {
    detail.hidden = true
    detail.textContent = ''
    return
  }
  if (providerId === MANAGED_PROVIDER_ID && modelId === MANAGED_PROVIDER.defaultModelId) {
    const catalog = findAiDirectoryModel({ baseUrl: MANAGED_PROVIDER.api, model: MANAGED_PROVIDER.defaultModelId })
    const parts: string[] = [`${MANAGED_PROVIDER.name} · ${MANAGED_PROVIDER.defaultModelName}`]
    if (catalog?.model.context) parts.push(`Context: ${catalog.model.context.toLocaleString()}`)
    if (catalog?.model.output) parts.push(`Max output: ${catalog.model.output.toLocaleString()}`)
    if (catalog?.model.cost) parts.push(...modelRateDetails(catalog.model.cost, catalog.provider.id, catalog.model.id))
    parts.push(t('ai.managedHint'))
    detail.hidden = false
    detail.textContent = parts.join(' · ')
    return
  }
  const provider = modelDirectory.find((entry) => entry.id === providerId)
  const model = provider?.models.find((entry) => entry.id === modelId)
  if (!provider || !model) {
    detail.hidden = true
    detail.textContent = ''
    return
  }
  detail.hidden = false
  detail.textContent = ''
  const parts: string[] = [`${provider.name} · ${model.name}`]
  if (model.context) parts.push(`Context: ${model.context.toLocaleString()}`)
  if (model.output) parts.push(`Max output: ${model.output.toLocaleString()}`)
  if (model.cost) parts.push(...modelRateDetails(model.cost, provider.id, model.id))
  if (model.modalities && model.modalities.length > 0) parts.push(`Input: ${model.modalities.join(', ')}`)
  detail.textContent = parts.join(' · ')
}

function applyDirectorySelection(): void {
  const option = $<HTMLSelectElement>('ai-directory-model').selectedOptions[0]
  const providerId = option?.dataset.provider
  const modelId = option?.dataset.model
  if (!providerId || !modelId) return
  if (providerId === MANAGED_PROVIDER_ID && modelId === MANAGED_PROVIDER.defaultModelId) {
    $<HTMLSelectElement>('ai-provider').value = 'managed'
    applyAiProviderPreset('managed')
    persistAiConfig()
    scheduleAiBillingCurrencyDetection()
    applyModelMetadataFromCurrent()
    updateRealtimeImprovUi()
    setTranslatedStatus('ai-status', 'ai.managedReady', {}, 'ok')
    $<HTMLDialogElement>('ai-model-directory-dialog').close()
    return
  }
  const provider = modelDirectory.find((entry) => entry.id === providerId)
  const model = provider?.models.find((entry) => entry.id === modelId)
  if (!provider || !model) return
  const choice = directoryProviderChoice(provider.id)
  $<HTMLSelectElement>('ai-provider').value = choice
  $<HTMLInputElement>('ai-endpoint').value = provider.api
  renderAiProviderUi(choice)
  selectCredentials()
  $<HTMLSelectElement>('ai-protocol').value = provider.protocol
  renderAiModelOptions(provider.models, model.id)
  persistAiConfig()
  scheduleAiBillingCurrencyDetection()
  applyModelMetadata(model, provider)
  updateRealtimeImprovUi()
  $<HTMLDialogElement>('ai-model-directory-dialog').close()
}

function updateAiMediaModelWarning(): void {
  const warning = $<HTMLElement>('ai-media-model-warning')
  const directory = findDirectoryModel()
  const meta = directory?.model
  if (!meta) {
    warning.hidden = true
    warning.textContent = ''
    return
  }
  const supportsMedia = meta.attachment !== false
    && (!meta.modalities || meta.modalities.some((modality) => modality === 'image' || modality === 'pdf'))
  if (supportsMedia) {
    warning.hidden = true
    warning.textContent = ''
  } else {
    warning.textContent = t('ai.mediaModelNoImage', { model: meta.name })
    warning.hidden = false
  }
}

type AiComposeState = 'idle' | 'working' | 'success' | 'error'
let aiComposeState: AiComposeState = 'idle'
let aiBusy = false

function renderAiComposeButton(): void {
  const button = $<HTMLButtonElement>('btn-ai-compose')
  const stateKeys: Record<AiComposeState, string> = {
    idle: 'ai.compose',
    working: 'ai.composing',
    success: 'ai.completed',
    error: 'ai.failed',
  }
  button.dataset.aiState = aiComposeState
  const copy = t(stateKeys[aiComposeState])
  const label = button.querySelector<HTMLElement>('.control-label')
  if (label) label.textContent = copy
  else button.textContent = copy
  button.setAttribute('aria-label', copy)
  button.title = copy
  button.setAttribute('aria-live', 'polite')
}

function setAiComposeState(state: AiComposeState): void {
  aiComposeState = state
  renderAiComposeButton()
}

function setAiBusy(busy: boolean): void {
  if (busy && (improvSession.active || improvStarting)) stopRealtimeImprov(false)
  aiBusy = busy
  $<HTMLButtonElement>('btn-ai-test').disabled = busy
  $<HTMLButtonElement>('btn-ai-refresh-models').disabled = busy
  const composeButton = $<HTMLButtonElement>('btn-ai-compose')
  composeButton.disabled = busy
  composeButton.setAttribute('aria-busy', String(busy))
  $<HTMLButtonElement>('btn-ai-test-templates').disabled = busy
  updateRealtimeImprovUi()
}

const draftDialog = $<HTMLDialogElement>('ai-draft')
const preview = new DraftPreview()
let pendingDraft: ScoreDraft | undefined
let sketchController: AbortController | undefined

function reviewDraft(draft: ScoreDraft, analysis?: FullCompositionAnalysis): void {
  pendingDraft = draft
  $('draft-scope').textContent = draft.range ? t('draft.range', { ...draft.range }) : t('draft.whole')
  const diff = lineDiff(draft.source, draft.text)
  $('draft-diff').textContent = diff || t('draft.same')
  $('draft-status').textContent = draft.source === modalEditor.text ? '' : t('draft.stale')
  $<HTMLButtonElement>('draft-apply').disabled = !diff || draft.source !== modalEditor.text
  const report = $('draft-analysis')
  report.hidden = !analysis
  if (analysis) {
    const flag = (value: boolean | null) => t(value === null ? 'draft.unknown' : value ? 'draft.yes' : 'draft.no')
    report.textContent = [t('draft.metrics', {
      bars: analysis.bars, targetBars: analysis.targetBars, seconds: analysis.durationSeconds.toFixed(1),
      target: analysis.targetDurationSeconds, tempo: flag(analysis.tempoMatchesPlan), density: flag(analysis.climaxDensityIncreased),
    }), ...analysis.sections.map(s => `${s.id}  ${s.bars}/${s.targetBars}   ${s.durationSeconds.toFixed(1)} s`)].join('\n')
  }
  draftDialog.showModal()
}

$('draft-preview').addEventListener('click', async () => {
  const draft = pendingDraft
  if (!draft) return
  try {
    const player = new SpessaSynthEngine(undefined, new URL('./spessasynth_processor.min.js', document.baseURI).href)
    await preview.start(draft, player, async () => {
      player.setMasterVolume($<HTMLInputElement>('master-volume').valueAsNumber / 100)
      const sink = $<HTMLSelectElement>('audio-output-select').value
      if (sink && player.supportsAudioOutputSelection()) await player.setAudioOutput(sink)
      const response = await fetch(freePianoSoundFontUrl)
      if (!response.ok) throw new Error('Piano HTTP ' + response.status)
      await player.loadSoundBank(await response.arrayBuffer(), 'FreePiano mda Piano')
    })
  } catch (error) {
    if (pendingDraft === draft) $('draft-status').textContent = String(error)
  }
})
$('draft-stop').addEventListener('click', () => preview.stop())
$('draft-save').addEventListener('click', () => {
  if (pendingDraft) downloadText(pendingDraft.text, 'draft.owt')
})
$('draft-discard').addEventListener('click', () => draftDialog.close())
$('draft-apply').addEventListener('click', () => {
  if (!pendingDraft?.apply(modalEditor)) {
    $('draft-status').textContent = t('draft.stale')
    return
  }
  window.clearTimeout(selectionPlaybackTimer)
  draftDialog.close()
  validateCurrentOwt()
  setAiComposeState('success')
  setTranslatedStatus('ai-status', 'ai.applied', {}, 'ok')
})
draftDialog.addEventListener('close', () => {
  preview.stop()
  pendingDraft = undefined
  modalEditor.focus()
})

type AiReasoningStream = {
  begin: () => void
  update: (text: string) => void
  finish: () => void
  clear: () => void
}

const aiReasoningPanel = $<HTMLDetailsElement>('ai-reasoning-panel')
const aiReasoningLastLine = $('ai-reasoning-last-line')
const aiReasoningState = $('ai-reasoning-state')
const aiReasoningOutput = $('ai-reasoning-stream')
const aiReasoningTextNode = document.createTextNode('')
const aiReasoningLastLineTextNode = document.createTextNode('')
aiReasoningOutput.replaceChildren(aiReasoningTextNode)
aiReasoningLastLine.replaceChildren(aiReasoningLastLineTextNode)
let aiReasoningFollowEnd = true
let activeAiReasoningStream: AiReasoningStream | undefined

const refreshAiReasoningFollowEnd = (): void => {
  aiReasoningFollowEnd = shouldFollowScrollEnd(aiReasoningOutput.scrollTop, aiReasoningOutput.clientHeight, aiReasoningOutput.scrollHeight)
}
aiReasoningOutput.addEventListener('scroll', refreshAiReasoningFollowEnd)
aiReasoningOutput.addEventListener('pointerdown', () => { aiReasoningFollowEnd = false })
aiReasoningOutput.addEventListener('pointerup', refreshAiReasoningFollowEnd)
aiReasoningOutput.addEventListener('wheel', () => { aiReasoningFollowEnd = false }, { passive: true })

const refreshAiReasoningLastLineClip = (): void => {
  if (aiReasoningPanel.hidden || aiReasoningLastLine.clientWidth === 0) return
  aiReasoningLastLine.classList.toggle('is-overflowing', aiReasoningLastLine.scrollWidth > aiReasoningLastLine.clientWidth)
}
aiReasoningPanel.addEventListener('toggle', refreshAiReasoningLastLineClip)
window.addEventListener('resize', refreshAiReasoningLastLineClip)

function createAiReasoningStream(): AiReasoningStream {
  let pending = ''
  let disposed = false
  let hasRendered = false
  let currentStateKey = ''
  const setState = (key: string): void => {
    if (currentStateKey === key) return
    currentStateKey = key
    aiReasoningState.removeAttribute('data-i18n')
    setTranslatedText('ai-reasoning-state', key)
  }
  const lastLine = (text: string): string => {
    const lines = text.split(/\r?\n/)
    return [...lines].reverse().find((line) => line.trim().length > 0)?.trim() ?? ''
  }
  const renderLastLine = (): void => {
    updateTextNode(aiReasoningLastLineTextNode, lastLine(pending))
    refreshAiReasoningLastLineClip()
  }
  const render = (): void => {
    const followEnd = aiReasoningFollowEnd && shouldFollowScrollEnd(aiReasoningOutput.scrollTop, aiReasoningOutput.clientHeight, aiReasoningOutput.scrollHeight)
    updateTextNode(aiReasoningTextNode, pending)
    renderLastLine()
    if (followEnd) aiReasoningOutput.scrollTop = aiReasoningOutput.scrollHeight
  }
  return {
    begin: () => {
      disposed = false
      hasRendered = false
      pending = ''
      currentStateKey = ''
      aiReasoningFollowEnd = true
      updateTextNode(aiReasoningTextNode, '')
      updateTextNode(aiReasoningLastLineTextNode, '')
      aiReasoningLastLine.classList.remove('is-overflowing')
      aiReasoningPanel.hidden = true
      aiReasoningPanel.open = false
      setState('ai.reasoningStreaming')
    },
    update: (text) => {
      if (disposed) return
      const followEnd = aiReasoningFollowEnd && shouldFollowScrollEnd(aiReasoningOutput.scrollTop, aiReasoningOutput.clientHeight, aiReasoningOutput.scrollHeight)
      pending = text
      updateTextNode(aiReasoningTextNode, pending)
      aiReasoningPanel.hidden = false
      if (!hasRendered) {
        aiReasoningPanel.open = true
        hasRendered = true
      }
      renderLastLine()
      if (followEnd) aiReasoningOutput.scrollTop = aiReasoningOutput.scrollHeight
      setState('ai.reasoningStreaming')
    },
    finish: () => {
      if (disposed) return
      if (!pending.trim()) {
        aiReasoningPanel.hidden = true
        aiReasoningPanel.open = false
        disposed = true
        return
      }
      disposed = true
      pending = pending.trim()
      render()
      setState('ai.reasoningComplete')
    },
    clear: () => {
      disposed = true
      hasRendered = false
      pending = ''
      currentStateKey = ''
      updateTextNode(aiReasoningTextNode, '')
      updateTextNode(aiReasoningLastLineTextNode, '')
      aiReasoningLastLine.classList.remove('is-overflowing')
      aiReasoningPanel.hidden = true
      aiReasoningPanel.open = false
      aiReasoningState.removeAttribute('data-text-key')
      aiReasoningState.removeAttribute('data-text-values')
      aiReasoningState.dataset.i18n = 'ai.reasoningStreaming'
      aiReasoningState.textContent = t('ai.reasoningStreaming')
    },
  }
}

function beginAiReasoningStream(): AiReasoningStream {
  activeAiReasoningStream?.clear()
  const stream = createAiReasoningStream()
  activeAiReasoningStream = stream
  stream.begin()
  return stream
}

function finishAiReasoningStream(stream: AiReasoningStream): void {
  if (activeAiReasoningStream !== stream) {
    stream.clear()
    return
  }
  stream.finish()
  activeAiReasoningStream = undefined
}

function clearAiReasoningStream(): void {
  activeAiReasoningStream?.clear()
  activeAiReasoningStream = undefined
}

// Render cumulative model output independently of the editable document. Keep
// rejected output available for inspection even when strict compilation fails.
const draftStream = $<HTMLDetailsElement>('ai-draft-stream')
const draftOutput = $('ai-draft-output')
const draftOutputText = document.createTextNode('')
draftOutput.append(draftOutputText)
let draftFrame = 0
let pendingOutput = ''

function flushDraftOutput(): void {
  draftFrame = 0
  const follow = shouldFollowScrollEnd(draftOutput.scrollTop, draftOutput.clientHeight, draftOutput.scrollHeight)
  updateTextNode(draftOutputText, pendingOutput)
  draftStream.hidden = !pendingOutput
  if (follow) draftOutput.scrollTop = draftOutput.scrollHeight
}

function streamDraftOutput(text: string): void {
  pendingOutput = text
  if (!draftFrame) draftFrame = requestAnimationFrame(flushDraftOutput)
}

function finishDraftOutput(keep: boolean): void {
  cancelAnimationFrame(draftFrame)
  if (!keep) pendingOutput = ''
  flushDraftOutput()
}

async function applyAiRequest(request: OwtAiRequest, statusKey: string, statusValues: TranslationValues = {},
  range?: EditRange, prepare?: () => Promise<OwtAiRequest['attachments']>,
): Promise<boolean> {
  if (aiBusy || pendingDraft) return false
  if (improvSession.active) stopRealtimeImprov(false)
  persistAiConfig()
  setAiComposeState('working')
  setAiBusy(true)
  const composeTask = request.task === 'score-media' ? 'media' as const : 'prompt' as const
  let composeError: string | undefined
  let diagnostic: string | undefined
  workspaceStore.update({ activity: { kind: 'compose', task: composeTask } })
  renderAiActivity()
  setTranslatedStatus('ai-status', statusKey, statusValues, 'warn')
  const controller = new AbortController()
  sketchController = controller
  finishDraftOutput(false)
  const reasoningStream = beginAiReasoningStream()
  try {
    const draft = await requestDraft(modalEditor.text, currentAiConfig(), request, {
      ...aiTransport(controller.signal), onUpdate: streamDraftOutput, onReasoningUpdate: reasoningStream.update,
    }, range, prepare)
    controller.signal.throwIfAborted()
    reviewDraft(draft)
    setAiComposeState('idle')
    setStatus('ai-status', t('draft.title'), 'ok')
    return true
  } catch (error) {
    if (controller.signal.aborted) {
      setAiComposeState('idle')
      setStatus('ai-status', '')
    } else if (error instanceof DraftValidationError) {
      diagnostic = error.message
      if (!pendingOutput) streamDraftOutput(error.text)
      draftStream.open = true
      setAiComposeState('success')
      setTranslatedStatus('ai-status', 'draft.invalid', { error: diagnostic }, 'warn')
    } else {
      const message = error instanceof Error ? error.message : String(error)
      composeError = message
      setTranslatedStatus('ai-status', 'ai.error', { error: message.includes('outside the selected range') ? t('draft.outside') : message }, 'err')
      setAiComposeState('error')
    }
    return false
  } finally {
    sketchController = undefined
    finishDraftOutput(!!composeError || !!diagnostic)
    finishAiReasoningStream(reasoningStream)
    setAiBusy(false)
    workspaceStore.update({ activity: composeError || diagnostic
      ? { kind: 'compose', task: composeTask, error: composeError, diagnostic }
      : { kind: 'idle' } })
    renderAiActivity()
  }
}

function improvNow(): number {
  return improvSession.active ? (engine?.audioTime ?? 0) : improvStoppedAt
}

function updateRealtimeImprovUi(): void {
  const active = improvSession.active
  const configured = hasConfiguredAiApi(currentAiConfig())
  const button = $<HTMLButtonElement>('btn-ai-improvise')
  button.disabled = aiBusy && !active
  button.classList.toggle('active', improvOpen)
  button.setAttribute('aria-expanded', String(improvOpen))
  button.setAttribute('aria-pressed', String(active))
  button.dataset.improvState = active ? 'live' : 'off'
  button.dataset.i18nAriaLabel = 'simpleEdit.improvMode'
  button.dataset.i18nTitle = 'simpleEdit.improvMode'
  button.setAttribute('aria-label', t('simpleEdit.improvMode'))
  button.title = t('simpleEdit.improvMode')
  button.querySelector<HTMLElement>('.control-label')!.textContent = t('simpleEdit.improvMode')
  $('improv-workspace').hidden = !improvOpen
  document.querySelector<HTMLElement>('[data-workspace-page="studio"]')!.classList.toggle('improv-open', improvOpen)
  $('improv-workspace').classList.toggle('is-live', active)
  const toggle = $<HTMLButtonElement>('btn-improv-toggle')
  toggle.textContent = t(active || improvStarting ? 'improv.stop' : 'improv.start')
  toggle.disabled = !active && !improvStarting && (aiBusy || !configured)
  $<HTMLInputElement>('improv-bpm').disabled = active || improvStarting
  const now = improvNow()
  const hasNotes = improvSession.human(now).length > 0
  $<HTMLButtonElement>('btn-improv-save').disabled = !hasNotes || active || improvStarting
  $('improv-empty').hidden = hasNotes
  const stateKey = improvStarting ? 'improv.connecting' : active
    ? improvSession.buffered(now) > 0 ? 'improv.live' : improvSession.generating ? 'improv.planning' : 'improv.listening'
    : hasNotes ? 'improv.ended' : 'improv.ready'
  const stateText = t(stateKey)
  if ($('improv-state').textContent !== stateText) $('improv-state').textContent = stateText
  $('improv-model').textContent = configured ? currentAiConfig().model : t('ai.improviseNeedsModel')
  const beats = Math.max(0, Math.floor((now - improvSession.origin) * improvSession.bpm / 60))
  $('improv-position').textContent = `${Math.floor(beats / 4) + 1} : ${beats % 4 + 1} · ${improvSession.bpm} BPM`
  $('improv-metrics').textContent = t('improv.metrics', {
    lead: improvSession.timing.lead.toFixed(2), cadence: improvSession.timing.cadence.toFixed(2),
    buffer: improvSession.buffered(now).toFixed(1), latency: improvSession.firstEventMs ?? '—', dropped: improvSession.dropped,
  })
  workspaceStore.update({ improv: active ? { kind: 'live', generating: improvSession.generating } : { kind: 'off' } })
  renderAiActivity()
}

function closeRealtimeImprov(): void {
  if (improvSession.active || improvStarting) stopRealtimeImprov()
  improvOpen = false
  updateRealtimeImprovUi()
  $('btn-ai-improvise').focus()
}

function stopRealtimeImprov(showStatus = true): void {
  improvStartSequence++
  improvStarting = false
  window.clearInterval(improvTimer)
  improvTimer = undefined
  improvAbortController?.abort()
  improvAbortController = undefined
  if (improvSession.active) {
    improvStoppedAt = engine?.audioTime ?? 0
    improvSession.stop(improvStoppedAt)
  }
  engine?.stopRealtimeVoice()
  workspaceStore.update({ activity: { kind: 'idle' } })
  updateRealtimeImprovUi()
  drawImprovRoll($<HTMLCanvasElement>('improv-canvas'), improvSession, improvNow())
  if (showStatus) clearStatus('improv-status')
}

async function startRealtimeImprov(): Promise<void> {
  if (improvStarting || improvSession.active || aiBusy || !hasConfiguredAiApi(currentAiConfig())) return
  const sequence = ++improvStartSequence
  persistAiConfig()
  clearStatus('improv-status')
  improvStarting = true
  updateRealtimeImprovUi()
  try {
    const player = await ensureEngine()
    if (!player.hasSoundFont()) await loadBundledPiano()
    if (sequence !== improvStartSequence) return
    if (!player.hasSoundFont()) throw new Error(t('improv.noSound'))
    if (practiceSession) stopPractice()
    cancelSemanticPerformanceReplacement()
    player.stop()
    clearOwtPlaybackContext()
    await player.beginRealtimeVoice()
    player.setRealtimeVolume(Number($<HTMLInputElement>('improv-participation').value) / 100)
    if (sequence !== improvStartSequence) return
    improvStarting = false
    const bpm = Number($<HTMLInputElement>('improv-bpm').value) || 120
    improvSession.start(player.audioTime, bpm)
    improvStoppedAt = player.audioTime
    workspaceStore.update({ activity: { kind: 'improv' } })
    updateRealtimeImprovUi()
    // Move focus out of form controls so musical typing works immediately.
    $<HTMLElement>('btn-improv-toggle').blur()
    improvTimer = window.setInterval(pumpRealtimeImprov, 25)
  } catch (error) {
    if (sequence !== improvStartSequence) return
    stopRealtimeImprov(false)
    setTranslatedStatus('improv-status', 'ai.error', { error: error instanceof Error ? error.message : String(error) }, 'err')
  }
}

function handleRealtimeImprovInput(data: Uint8Array, _timestampMs: number): void {
  if (improvSession.active) improvSession.input(data, engine?.audioTime ?? 0)
}

function pumpRealtimeImprov(): void {
  if (!improvSession.active) return
  const now = improvNow()
  improvSession.tick(now)
  const plan = improvSession.plan(now)
  if (plan) {
    const controller = new AbortController()
    improvAbortController = controller
    const config = currentAiConfig()
    let received = false
    void generateImprovPlan(config, plan, $<HTMLSelectElement>('improv-role').value as ImprovRole, (offset, duration, pitch, velocity) => {
      const accepted = improvSession.accept(plan, offset, duration, pitch, velocity, improvNow(), 1)
      if (accepted && !received) { received = true; clearStatus('improv-status') }
    }, {
      ...aiTransport(AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]), config),
    }).then(() => {
      improvSession.finish(plan, improvNow())
    }).catch((error) => {
      if (plan.version !== improvSession.version || !improvSession.active) return
      improvSession.finish(plan, improvNow(), true)
      setTranslatedStatus('improv-status', 'improv.retry', { error: error instanceof Error ? error.message : String(error) }, 'warn')
    }).finally(() => {
      if (improvAbortController === controller) improvAbortController = undefined
    })
  }
  if (now - improvLastDraw >= 1 / 30 || now < improvLastDraw) {
    improvLastDraw = now
    if (improvOpen) drawImprovRoll($<HTMLCanvasElement>('improv-canvas'), improvSession, now)
  }
  if (now - improvLastUi >= 0.25 || now < improvLastUi) {
    improvLastUi = now
    updateRealtimeImprovUi()
  }
}

const initialAiConfig = storedAiConfig()
renderAiConfig(initialAiConfig)
if (isManagedProviderBaseUrl(initialAiConfig.baseUrl)) scheduleAiModelDiscovery()
renderAiBillingCurrencyControl()
updateAiSettingsState()
updateRealtimeImprovUi()
renderAiComposeButton()
for (const id of ['ai-protocol', 'ai-thinking-mode', 'ai-reasoning-effort', 'ai-retry-count']) {
  $(id).addEventListener('change', () => { persistAiConfig(); updateRealtimeImprovUi(); applyModelMetadataFromCurrent() })
}
for (const id of ['ai-auto-repair-on', 'ai-auto-repair-off']) {
  $(id).addEventListener('change', () => { persistAiConfig(); updateRealtimeImprovUi(); applyModelMetadataFromCurrent() })
}
$('ai-model').addEventListener('change', () => {
  syncAiCustomModelInput(true)
  persistAiConfig()
  updateRealtimeImprovUi()
  applyModelMetadataFromCurrent()
})
$('ai-model-custom').addEventListener('input', () => { persistAiConfig(); updateRealtimeImprovUi(); applyModelMetadataFromCurrent() })
for (const id of ['ai-temperature', 'ai-top-p', 'ai-max-tokens', 'ai-thinking-budget']) {
  $(id).addEventListener('input', persistAiConfig)
}
$('ai-endpoint').addEventListener('input', () => {
  selectCredentials()
  persistAiConfig()
  updateRealtimeImprovUi()
  scheduleAiModelDiscovery()
  scheduleAiBillingCurrencyDetection()
  renderAiProviderUi($<HTMLSelectElement>('ai-provider').value as AiProviderChoice)
  applyModelMetadataFromCurrent()
  renderAiActivity()
})
function updateCredential(): void {
  aiDiscoveryController?.abort()
  sketchController?.abort()
  try {
    credentials.update(currentScope(), keyInput.value, rememberKey.checked)
    scheduleAiBillingCurrencyDetection()
    applyModelMetadataFromCurrent()
    renderAiActivity()
    persistAiConfig()
  } catch {
    renderSettingsSaveState('settings.saveError', 'is-error')
  }
}
keyInput.addEventListener('input', () => { updateCredential(); scheduleAiModelDiscovery() })
rememberKey.addEventListener('change', updateCredential)
$('ai-forget-key').addEventListener('click', () => {
  keyInput.value = ''
  rememberKey.checked = false
  updateCredential()
})
for (const id of ['ai-template-system', 'ai-template-prompt', 'ai-template-media', 'ai-template-improvise', 'ai-template-full-plan', 'ai-template-full-section']) {
  $(id).addEventListener('input', persistAiConfig)
}

if (initialAiConfig.baseUrl && !isManagedProviderBaseUrl(initialAiConfig.baseUrl)) {
  scheduleAiModelDiscovery()
  scheduleAiBillingCurrencyDetection()
}

$<HTMLSelectElement>('ai-billing-currency').addEventListener('change', (event) => {
  aiBillingCurrencyPreference = normalizeAiBillingCurrencyPreference((event.target as HTMLSelectElement).value)
  window.localStorage.setItem(AI_BILLING_CURRENCY_PREFERENCE_KEY, aiBillingCurrencyPreference)
  scheduleAiBillingCurrencyDetection()
  renderAiBillingCurrencyControl()
  applyModelMetadataFromCurrent()
  renderDirectoryDetail()
  renderAiUsageStats()
  renderAiActivity()
  markSettingsSaved()
})

$<HTMLSelectElement>('ai-provider').addEventListener('change', (event) => {
  const provider = (event.target as HTMLSelectElement).value as AiProviderChoice
  applyAiProviderPreset(provider)
  persistAiConfig()
  updateRealtimeImprovUi()
  scheduleAiModelDiscovery()
  scheduleAiBillingCurrencyDetection()
  applyModelMetadataFromCurrent()
  renderAiActivity()
  if (provider === 'managed') {
    setTranslatedStatus('ai-status', 'ai.managedReady', {}, 'ok')
  }
})

$('btn-ai-key-visibility').addEventListener('click', () => {
  const input = $<HTMLInputElement>('ai-api-key')
  const visible = input.type === 'text'
  input.type = visible ? 'password' : 'text'
  $('btn-ai-key-visibility').textContent = t(visible ? 'settings.show' : 'settings.hide')
})

const promptTemplateTabs = [...document.querySelectorAll<HTMLButtonElement>('[data-prompt-target]')]
const promptTemplatePanels = [...document.querySelectorAll<HTMLElement>('[data-prompt-panel]')]
for (const tab of promptTemplateTabs) {
  tab.addEventListener('click', () => {
    const target = tab.dataset.promptTarget
    for (const item of promptTemplateTabs) {
      const active = item === tab
      item.classList.toggle('active', active)
      item.setAttribute('aria-selected', String(active))
    }
    for (const panel of promptTemplatePanels) {
      const active = panel.dataset.promptPanel === target
      panel.hidden = !active
      panel.classList.toggle('active', active)
    }
  })
}
$('btn-ai-reset-templates').addEventListener('click', () => {
  renderAiConfig({ ...currentAiConfig(), promptTemplates: defaultOwtAiPromptTemplates(getLocale()) })
  persistAiConfig()
  setTranslatedStatus('ai-status', 'ai.promptTemplatesReset', {}, 'ok')
})
const promptTestCases = [
  { id: 'compose', instructionKey: 'ai.promptTest.composeInstruction', currentOwt: DEFAULT_OWT_SCORE },
  { id: 'edit', instructionKey: 'ai.promptTest.editInstruction', currentOwt: BUILTIN_OWT_EXAMPLES[0]!.text },
  { id: 'continue', instructionKey: 'ai.promptTest.continueInstruction', currentOwt: BUILTIN_OWT_EXAMPLES[1]!.text },
] as const
const aiPromptTestDialog = $<HTMLDialogElement>('ai-prompt-test-dialog')

function promptTestResultCard(id: string, instruction: string): HTMLElement {
  const card = document.createElement('article')
  card.className = 'ai-prompt-test-result running'
  card.dataset.testId = id
  const heading = document.createElement('div')
  heading.className = 'ai-prompt-test-result-head'
  const title = document.createElement('strong')
  title.textContent = t(`ai.promptTest.${id}Title`)
  const state = document.createElement('span')
  state.textContent = t('ai.promptTest.running')
  heading.append(title, state)
  const request = document.createElement('p')
  request.textContent = instruction
  const output = document.createElement('pre')
  card.append(heading, request, output)
  return card
}

function summarizePromptTestOwt(text: string): string {
  const parsed = parseOwt(text)
  if (!parsed.document) throw new Error(parsed.diagnostics.map((item) => `${item.line}:${item.column} ${item.message}`).join('; '))
  const notes = parsed.document.tracks.reduce((count, track) => count + track.events.filter((event) => event.kind === 'note').length, 0)
  if (parsed.document.tracks.length === 0 || notes === 0) throw new Error(t('ai.promptTest.noNotes'))
  return t('ai.promptTest.summary', { tracks: parsed.document.tracks.length, notes })
}

async function runPromptTemplateExamples(): Promise<void> {
  const config = currentAiConfig()
  const issues = validateOwtAiPromptTemplates(currentAiPromptTemplates())
  if (issues.length > 0) {
    const issue = issues[0]!
    throw new Error(issue.kind === 'empty'
      ? t('ai.promptTemplateEmpty', { field: issue.field })
      : t('ai.promptUnknownVariable', { field: issue.field, variable: issue.variable ?? '' }))
  }
  if (!hasConfiguredAiApi(config)) throw new Error(t('ai.promptTest.modelRequired'))
  persistAiConfig()
  const results = $('ai-prompt-test-results')
  results.replaceChildren()
  aiPromptTestDialog.showModal()
  setAiBusy(true)
  workspaceStore.update({ activity: { kind: 'prompt-test', passed: 0, total: promptTestCases.length } })
  renderAiActivity()
  let passed = 0
  for (const testCase of promptTestCases) {
    const instruction = t(testCase.instructionKey)
    const card = promptTestResultCard(testCase.id, instruction)
    results.appendChild(card)
    const state = card.querySelector<HTMLElement>('.ai-prompt-test-result-head span')!
    const output = card.querySelector<HTMLPreElement>('pre')!
    try {
      const text = await createOwtWithAi(config, { task: 'prompt', instruction, currentOwt: testCase.currentOwt }, aiTransport(undefined, config))
      const summary = summarizePromptTestOwt(text)
      card.classList.replace('running', 'passed')
      state.textContent = t('ai.promptTest.passed')
      output.textContent = `${summary}\n\n${text}`
      passed++
      workspaceStore.update({ activity: { kind: 'prompt-test', passed, total: promptTestCases.length } })
    } catch (error) {
      card.classList.replace('running', 'failed')
      state.textContent = t('ai.promptTest.failed')
      output.textContent = error instanceof Error ? error.message : String(error)
    }
  }
  setAiBusy(false)
  workspaceStore.update({ activity: { kind: 'idle' } })
  renderAiActivity()
  setTranslatedStatus('ai-status', passed === promptTestCases.length ? 'ai.promptTest.complete' : 'ai.promptTest.incomplete', {
    passed,
    total: promptTestCases.length,
  }, passed === promptTestCases.length ? 'ok' : 'err')
}

$('btn-ai-test-templates').addEventListener('click', () => {
  void runPromptTemplateExamples().catch((error) => {
    setAiBusy(false)
    setTranslatedStatus('ai-status', 'ai.promptTemplatesInvalid', { error: error instanceof Error ? error.message : String(error) }, 'err')
  })
})
$('btn-ai-prompt-test-close').addEventListener('click', () => aiPromptTestDialog.close())
const aiModelDirectoryDialog = $<HTMLDialogElement>('ai-model-directory-dialog')
$('btn-ai-model-directory').addEventListener('click', () => {
  fillDirectoryProviders()
  $<HTMLInputElement>('ai-directory-search').value = ''
  $<HTMLSelectElement>('ai-directory-provider').value = ''
  renderDirectoryModels()
  aiModelDirectoryDialog.showModal()
})
$('btn-ai-directory-cancel').addEventListener('click', () => aiModelDirectoryDialog.close())
$('btn-ai-directory-apply').addEventListener('click', applyDirectorySelection)
$('ai-directory-search').addEventListener('input', renderDirectoryModels)
$('ai-directory-provider').addEventListener('change', renderDirectoryModels)
$('ai-directory-model').addEventListener('change', renderDirectoryDetail)
aiModelDirectoryDialog.addEventListener('click', (event) => {
  if (event.target === aiModelDirectoryDialog) aiModelDirectoryDialog.close()
})
$('btn-ai-refresh-models').addEventListener('click', () => void refreshAiModels())
$('btn-ai-usage-reset').addEventListener('click', resetAiUsageStats)
$('btn-ai-test').addEventListener('click', () => {
  const config = currentAiConfig()
  setAiBusy(true)
  setTranslatedStatus('ai-status', 'ai.testing', { model: config.model }, 'warn')
  void testOwtAiConnection(config, aiTransport(undefined, config)).then(() => {
    persistAiConfig()
    setTranslatedStatus('ai-status', 'ai.connected', { model: config.model }, 'ok')
    void refreshDetectedAiBillingCurrency(config, true)
  }).catch((error) => {
    setTranslatedStatus('ai-status', 'ai.error', { error: error instanceof Error ? error.message : String(error) }, 'err')
  }).finally(() => setAiBusy(false))
})

const aiPromptExampleKeys = [
  'ai.promptExample.rain',
  'ai.promptExample.typhoon',
  'ai.promptExample.firstSnow',
  'ai.promptExample.lastTrain',
  'ai.promptExample.spring',
  'ai.promptExample.seaWind',
] as const
let lastAiPromptExample = -1

function chooseAiPromptExample(): string {
  const offset = Math.floor(Math.random() * (aiPromptExampleKeys.length - (lastAiPromptExample < 0 ? 0 : 1)))
  const index = lastAiPromptExample < 0 || offset < lastAiPromptExample ? offset : offset + 1
  lastAiPromptExample = index
  return t(aiPromptExampleKeys[index]!)
}

const aiComposeDialog = $<HTMLDialogElement>('ai-compose-dialog')
const aiComposeForm = $<HTMLFormElement>('ai-compose-form')
const aiPrompt = $<HTMLTextAreaElement>('ai-prompt')
let fullCompositionWorkflow: ReturnType<typeof createFullCompositionWorkflow> | undefined

let compositionSource = ''
let resumable = false

async function composeDraft(instruction?: string): Promise<void> {
  if (aiBusy || pendingDraft) return
  if (improvSession.active) stopRealtimeImprov(false)
  if (instruction !== undefined) {
    compositionSource = modalEditor.text
    const { signal: _timeout, ...usage } = aiTransport()
    fullCompositionWorkflow = createFullCompositionWorkflow(currentAiConfig, usage, renderFullCompositionStage, renderFullCompositionStream)
  }
  const workflow = fullCompositionWorkflow
  if (!workflow) return
  resumable = false
  setAiComposeState('working')
  setAiBusy(true)
  finishDraftOutput(false)
  let failed = false
  const reasoning = beginAiReasoningStream()
  try {
    const result = await (instruction === undefined ? workflow.resume() : workflow.run(instruction))
    const draft = await ScoreDraft.generate(compositionSource, async () => result.owt)
    reviewDraft(draft, result.analysis)
    setAiComposeState('idle')
  } catch (error) {
    failed = !(error instanceof Error && error.name === 'AbortError')
    resumable = !!workflow.plan
    setAiComposeState(error instanceof Error && error.name === 'AbortError' ? 'idle' : 'error')
    setStatus('ai-status', String(error), 'err')
  } finally {
    finishDraftOutput(failed)
    finishAiReasoningStream(reasoning)
    setAiBusy(false)
  }
}

type AiActivityStepState = 'done' | 'active' | 'pending' | 'failed'
type AiActivityStepDefinition = { key: string; text: string; state: AiActivityStepState; onRetry?: () => void }

function createAiActivityStep(key: string): HTMLLIElement {
  const li = document.createElement('li')
  li.className = 'ai-activity-step'
  li.dataset.stepKey = key
  const icon = document.createElement('span')
  icon.className = 'ai-activity-step-icon'
  icon.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  label.className = 'ai-activity-step-label'
  li.append(icon, label)
  return li
}

function updateAiActivityStep(li: HTMLLIElement, definition: AiActivityStepDefinition): void {
  const className = `ai-activity-step is-${definition.state}`
  if (li.className !== className) li.className = className
  li.dataset.state = definition.state
  if (definition.state === 'active') li.setAttribute('aria-current', 'step')
  else li.removeAttribute('aria-current')

  const icon = li.querySelector<HTMLElement>('.ai-activity-step-icon')!
  const iconText = definition.state === 'done' ? '✓' : definition.state === 'failed' ? '✗' : definition.state === 'active' ? '⟳' : '○'
  if (icon.textContent !== iconText) icon.textContent = iconText
  const label = li.querySelector<HTMLElement>('.ai-activity-step-label')!
  if (label.textContent !== definition.text) label.textContent = definition.text

  let retry = li.querySelector<HTMLButtonElement>('.ai-activity-step-retry')
  if (definition.state === 'failed' && definition.onRetry) {
    if (!retry) {
      retry = document.createElement('button')
      retry.type = 'button'
      retry.className = 'quiet ai-activity-step-retry'
      li.append(retry)
    }
    retry.textContent = t('sound.retry')
    retry.onclick = definition.onRetry
  } else {
    retry?.remove()
  }
}

function reconcileAiActivitySteps(stepper: HTMLOListElement, definitions: readonly AiActivityStepDefinition[]): void {
  const existing = new Map(
    [...stepper.querySelectorAll<HTMLLIElement>(':scope > .ai-activity-step[data-step-key]')]
      .map((element) => [element.dataset.stepKey!, element] as const),
  )
  const retained = new Set<HTMLLIElement>()
  definitions.forEach((definition, index) => {
    const li = existing.get(definition.key) ?? createAiActivityStep(definition.key)
    retained.add(li)
    updateAiActivityStep(li, definition)
    const current = stepper.children.item(index)
    if (current !== li) stepper.insertBefore(li, current)
  })
  for (const child of [...stepper.children]) if (!retained.has(child as HTMLLIElement)) child.remove()
}

function fullCompositionStageText(stage: CompositionWorkflowState): string {
  switch (stage.kind) {
    case 'planning': return t('ai.full.planning')
    case 'composing': return t('ai.full.composing', { section: stage.sectionId })
    case 'repairing': return t('ai.full.repairing', { section: stage.sectionId })
    case 'assembling': return t('ai.full.assembling')
    case 'validating': return t('ai.full.validating')
    case 'complete': return t('ai.full.complete')
    case 'cancelled': return t('ai.full.cancelled')
    case 'error': return t('ai.failed')
    default: return t('ai.composing')
  }
}

function renderFullCompositionStepper(stage: CompositionWorkflowState): void {
  const plan = fullCompositionWorkflow?.plan
  const title = $('ai-activity-title')
  const status = $('ai-activity-status')
  const stepper = $<HTMLOListElement>('ai-activity-stepper')
  const cancel = $<HTMLButtonElement>('btn-ai-activity-cancel')

  title.textContent = plan ? t('ai.activity.fullTitle', { title: plan.title }) : t('ai.fullComposition')
  status.textContent = stage.kind === 'error' ? t('ai.error', { error: stage.message }) : fullCompositionStageText(stage)
  status.classList.toggle('err', stage.kind === 'error')
  stepper.hidden = false
  cancel.hidden = stage.kind === 'complete' || stage.kind === 'cancelled' || stage.kind === 'error'

  const completed = new Set('completed' in stage ? stage.completed : fullCompositionWorkflow?.composedSections.map((section) => section.id))
  const current = 'sectionId' in stage ? stage.sectionId : undefined
  const steps: AiActivityStepDefinition[] = [{ key: 'plan', text: t('ai.activity.plan'), state: plan ? 'done' : stage.kind === 'planning' ? 'active' : 'pending' }]
  for (const section of plan?.sections ?? []) {
    const state: AiActivityStepState = completed.has(section.id)
      ? 'done'
      : current === section.id
        ? (stage.kind === 'error' ? 'failed' : 'active')
        : 'pending'
    const onRetry = state === 'failed' ? () => void composeDraft() : undefined
    steps.push({ key: `section:${section.id}`, text: section.name, state, onRetry })
  }
  steps.push({ key: 'assemble', text: t('ai.activity.assemble'), state: stage.kind === 'assembling' || stage.kind === 'validating' ? 'active' : stage.kind === 'complete' ? 'done' : 'pending' })
  steps.push({ key: 'done', text: t('ai.activity.done'), state: stage.kind === 'complete' ? 'done' : 'pending' })
  reconcileAiActivitySteps(stepper, steps)
}

function improvStateKey(state: ImprovState): string {
  switch (state.kind) {
    case 'live': return 'improv.live'
    case 'listening': return 'ai.improvListeningState'
    case 'recording': return 'ai.improvRecordingState'
    case 'thinking': return 'ai.improvThinkingState'
    case 'responding': return 'ai.improvRespondingState'
    case 'error': return 'ai.failed'
    default: return 'ai.improvOff'
  }
}

function renderAiActivity(): void {
  const activity = workspaceStore.state.activity
  const container = $<HTMLElement>('ai-activity')
  const title = $('ai-activity-title')
  const status = $('ai-activity-status')
  const stepper = $<HTMLOListElement>('ai-activity-stepper')
  const cancel = $<HTMLButtonElement>('btn-ai-activity-cancel')
  renderManagedProviderState()
  if (activity.kind === 'idle') {
    const hasManagedQuota = !$<HTMLDivElement>('ai-activity-quota').hidden
    if (!aiUsageSession.last && !hasManagedQuota) {
      container.hidden = true
      return
    }
    container.hidden = false
    title.textContent = aiUsageSession.last ? t('ai.usageSession') : t('ai.managedProvider')
    const currency = currentAiBillingCurrency()
    const sessionStatus = [t('ai.usageRequests', { count: aiUsageSession.requestCount })]
    if (aiUsageSession.pricedRequestCounts[currency] > 0) sessionStatus.push(t('ai.usageEstimatedCost', { cost: formatAiMoney(aiUsageSession.estimatedCosts[currency], currency) }))
    if (aiUsageSession.unpricedRequestCounts[currency] > 0) sessionStatus.push(t('ai.usageUnpriced', { count: aiUsageSession.unpricedRequestCounts[currency] }))
    status.textContent = aiUsageSession.last ? sessionStatus.join(' · ') : t('ai.managedReady')
    status.classList.remove('err')
    stepper.hidden = true
    cancel.hidden = true
    return
  }
  container.hidden = false
  switch (activity.kind) {
    case 'compose': {
      const status = $('ai-activity-status')
      $('ai-activity-title').textContent = activity.task === 'media' ? t('ai.activity.media') : t('ai.compose')
      status.textContent = activity.diagnostic ? t('draft.invalid', { error: activity.diagnostic })
        : activity.error ? t('ai.error', { error: activity.error }) : t('ai.composing')
      status.classList.toggle('err', Boolean(activity.error))
      stepper.hidden = true
      cancel.hidden = !!activity.error || !!activity.diagnostic
      break
    }
    case 'full':
      renderFullCompositionStepper(workspaceStore.state.composition)
      break
    case 'improv':
      if (!aiUsageSession.last && $('ai-activity-quota').hidden) container.hidden = true
      $('ai-activity-title').textContent = t('simpleEdit.improvMode')
      $('ai-activity-status').textContent = t(improvStateKey(workspaceStore.state.improv))
      stepper.hidden = true
      cancel.hidden = true
      break
    case 'prompt-test':
      $('ai-activity-title').textContent = t('ai.promptTestTitle')
      $('ai-activity-status').textContent = t('ai.activity.testing', { passed: activity.passed, total: activity.total })
      stepper.hidden = true
      cancel.hidden = true
      break
  }
}

function renderFullCompositionStage(stage: FullCompositionStage): void {
  const active = stage.kind === 'planning' || stage.kind === 'composing' || stage.kind === 'repairing' || stage.kind === 'assembling' || stage.kind === 'validating'
  workspaceStore.update({ composition: stage, activity: active || stage.kind === 'error' ? { kind: 'full' } : { kind: 'idle' } })
  renderAiActivity()
}

function renderFullCompositionStream(update: FullCompositionStreamUpdate): void {
  if (update.kind === 'reasoning') activeAiReasoningStream?.update(update.text)
  else streamDraftOutput(update.text)
}

const aiManualDialog = $<HTMLDialogElement>('ai-manual-dialog')
const aiManualForm = $<HTMLFormElement>('ai-manual-form')
const aiManualPrompt = $<HTMLTextAreaElement>('ai-manual-prompt')
const aiManualStatus = $<HTMLElement>('ai-manual-status')
const owtReferenceDialog = $<HTMLDialogElement>('owt-reference-dialog')

function renderOwtReference(): void {
  $('owt-reference-content').textContent = buildOwt01Reference(getLocale())
  const status = $('owt-reference-status')
  status.className = 'manual-ai-status'
  status.textContent = t('owt.referenceReady')
}

function showOwtReferenceDialog(): void {
  renderOwtReference()
  document.querySelector<HTMLDetailsElement>('.file-menu')?.removeAttribute('open')
  owtReferenceDialog.showModal()
  requestAnimationFrame(() => $('owt-reference-content').focus())
}

async function copyOwtReference(): Promise<void> {
  const status = $('owt-reference-status')
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable')
    await navigator.clipboard.writeText(buildOwt01Reference(getLocale()))
    status.className = 'manual-ai-status ok'
    status.textContent = t('owt.referenceCopied')
  } catch {
    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents($('owt-reference-content'))
    selection?.removeAllRanges()
    selection?.addRange(range)
    status.className = 'manual-ai-status err'
    status.textContent = t('owt.referenceCopyFailed')
  }
}

renderOwtReference()
$('btn-owt-reference').addEventListener('click', showOwtReferenceDialog)
$('btn-owt-reference-close').addEventListener('click', () => owtReferenceDialog.close())
$('btn-owt-reference-copy').addEventListener('click', () => void copyOwtReference())
owtReferenceDialog.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return
  event.preventDefault()
  void copyOwtReference()
})

function showManualAiDialog(): void {
  aiManualPrompt.value = buildManualOwtPrompt(owtEditor.value, getLocale())
  aiManualStatus.className = 'manual-ai-status'
  aiManualStatus.textContent = t('ai.manualReady')
  aiManualDialog.showModal()
  requestAnimationFrame(() => aiManualPrompt.focus())
}

async function copyManualAiPrompt(): Promise<void> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable')
    await navigator.clipboard.writeText(aiManualPrompt.value)
    aiManualStatus.className = 'manual-ai-status ok'
    aiManualStatus.textContent = t('ai.manualCopied')
  } catch {
    aiManualPrompt.focus()
    aiManualPrompt.select()
    aiManualStatus.className = 'manual-ai-status err'
    aiManualStatus.textContent = t('ai.manualCopyFailed')
  }
}

const selectionOnly = $<HTMLInputElement>('ai-selected')
const resumeButton = $<HTMLButtonElement>('ai-resume')
const primaryEditRange = () => owtModalView?.mode === 'raw'
  ? { start: owtEditor.selectionStart, end: owtEditor.selectionEnd } : modalEditor.primaryRange()
function updateSelectionChoice(): void {
  const range = primaryEditRange()
  selectionOnly.disabled = range.start === range.end || new FormData(aiComposeForm).get('ai-compose-mode') === 'full'
}
aiComposeForm.addEventListener('change', updateSelectionChoice)
resumeButton.addEventListener('click', () => {
  aiComposeDialog.close()
  void composeDraft()
})
$('btn-ai-compose').addEventListener('click', () => {
  resumeButton.hidden = !resumable
  updateSelectionChoice()
  selectionOnly.checked = !selectionOnly.disabled && (owtModalView?.mode === 'select' || owtModalView?.mode === 'raw')
  aiPrompt.placeholder = chooseAiPromptExample()
  if (aiComposeState !== 'idle') setAiComposeState('idle')
  if (!hasConfiguredAiApi(currentAiConfig())) {
    showManualAiDialog()
    return
  }
  aiComposeDialog.showModal()
  requestAnimationFrame(() => aiPrompt.focus())
})

$('btn-ai-cancel').addEventListener('click', () => aiComposeDialog.close())
$('btn-ai-activity-cancel').addEventListener('click', () => {
  if (sketchController) sketchController.abort()
  else fullCompositionWorkflow?.cancel()
})
$('btn-ai-manual-close').addEventListener('click', () => aiManualDialog.close())

aiManualForm.addEventListener('submit', (event) => {
  event.preventDefault()
  void copyManualAiPrompt()
})

aiManualPrompt.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return
  event.preventDefault()
  aiManualForm.requestSubmit()
})

aiComposeForm.addEventListener('submit', (event) => {
  event.preventDefault()
  const instruction = aiPrompt.value.trim() || aiPrompt.placeholder.trim()
  aiPrompt.setCustomValidity('')
  const mode = new FormData(aiComposeForm).get('ai-compose-mode')
  if (mode !== 'full') {
    aiComposeDialog.close()
    const range = primaryEditRange()
    const limited = selectionOnly.checked && !selectionOnly.disabled
    const context = selectionInstruction(owtEditor.value, range, limited)
    void applyAiRequest({ task: 'prompt', instruction: instruction + '\n' + context, currentOwt: owtEditor.value },
      'ai.working', {}, limited ? range : undefined)
    return
  }
  persistAiConfig()
  aiComposeDialog.close()
  void composeDraft(instruction)
})

aiPrompt.addEventListener('input', () => aiPrompt.setCustomValidity(''))
aiPrompt.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  aiComposeForm.requestSubmit()
})

async function importOwtFile(file: File): Promise<void> {
  setOwtEditorText(await file.text(), true)
  showScoreView('owt')
  setTranslatedStatus('owt-status', 'owt.loaded', { file: file.name }, 'ok')
  validateEditorOwt()
}

async function performMidiImport(file: File): Promise<void> {
  setTranslatedStatus('owt-status', 'owt.importingMidi', { file: file.name }, 'warn')
  const buffer = await file.arrayBuffer()
  showExtractedMelody(extractMelodyFromMidi(buffer, {
    title: file.name.replace(/\.(?:mid|midi)$/i, ''),
    grid: parseExtractionGrid(),
    voiceStrategy: extractionVoice(),
  }), 'owt.midiImported')
  showScoreView('owt')
}

const midiImportDialog = $<HTMLDialogElement>('midi-import-dialog')
const midiImportForm = $<HTMLFormElement>('midi-import-form')
let pendingMidiImport: File | undefined

function requestMidiImport(file: File): void {
  pendingMidiImport = file
  midiImportDialog.showModal()
}

$('btn-midi-import-cancel').addEventListener('click', () => {
  pendingMidiImport = undefined
  midiImportDialog.close()
})

midiImportDialog.addEventListener('cancel', () => { pendingMidiImport = undefined })
midiImportForm.addEventListener('submit', (event) => {
  event.preventDefault()
  const file = pendingMidiImport
  pendingMidiImport = undefined
  midiImportDialog.close()
  if (file) void performMidiImport(file).catch((error) => {
    setTranslatedStatus('owt-status', 'owt.error', { error: error instanceof Error ? error.message : String(error) }, 'err')
  })
})

interface AiMediaImportOptions {
  instruction: string
  includeCurrentScore: boolean
  maxVideoFrames: number
}

async function performAiMediaImport(file: File, options: AiMediaImportOptions): Promise<void> {
  setTranslatedStatus('ai-status', 'ai.mediaReading', { file: file.name }, 'warn')
  await applyAiRequest({
    task: 'score-media',
    instruction: options.instruction,
    currentOwt: options.includeCurrentScore ? owtEditor.value : '',
  }, 'ai.mediaReading', { file: file.name }, undefined, () => mediaFileToAiAttachments(file, options.maxVideoFrames))
}

const aiMediaImportDialog = $<HTMLDialogElement>('ai-media-import-dialog')
const aiMediaImportForm = $<HTMLFormElement>('ai-media-import-form')
const aiMediaPrompt = $<HTMLTextAreaElement>('ai-media-prompt')
const aiMediaMode = $<HTMLSelectElement>('ai-media-mode')
const aiMediaFrames = $<HTMLInputElement>('ai-media-frames')
const aiMediaFramesField = $<HTMLLabelElement>('ai-media-frames-field')
let pendingAiMediaImport: File | undefined

function isMp4File(file: File): boolean {
  return file.type.toLowerCase() === 'video/mp4' || file.name.toLowerCase().endsWith('.mp4')
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function requestAiMediaImport(file: File): void {
  pendingAiMediaImport = file
  $<HTMLElement>('ai-media-file-name').textContent = file.name
  $<HTMLElement>('ai-media-file-meta').textContent = `${file.type || t('ai.mediaUnknownType')} · ${formatFileSize(file.size)}`
  aiMediaMode.value = 'transcribe'
  aiMediaFrames.value = '8'
  aiMediaFramesField.hidden = !isMp4File(file)
  aiMediaPrompt.value = t('ai.mediaPromptDefault')
  aiMediaPrompt.setCustomValidity('')
  updateAiMediaModelWarning()
  if (!aiMediaImportDialog.open) aiMediaImportDialog.showModal()
  requestAnimationFrame(() => aiMediaPrompt.focus())
}

function cancelAiMediaImport(): void {
  pendingAiMediaImport = undefined
  aiMediaImportDialog.close()
}

$('btn-ai-media-cancel').addEventListener('click', cancelAiMediaImport)
aiMediaImportDialog.addEventListener('cancel', () => { pendingAiMediaImport = undefined })
aiMediaPrompt.addEventListener('input', () => aiMediaPrompt.setCustomValidity(''))
aiMediaImportForm.addEventListener('submit', (event) => {
  event.preventDefault()
  const instruction = aiMediaPrompt.value.trim()
  if (!instruction) {
    aiMediaPrompt.setCustomValidity(t('ai.promptRequired'))
    aiMediaPrompt.reportValidity()
    return
  }
  const file = pendingAiMediaImport
  const options: AiMediaImportOptions = {
    instruction,
    includeCurrentScore: aiMediaMode.value === 'edit',
    maxVideoFrames: Math.max(1, Math.min(16, Number(aiMediaFrames.value) || 8)),
  }
  pendingAiMediaImport = undefined
  aiMediaImportDialog.close()
  if (file) void performAiMediaImport(file, options).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    setTranslatedStatus('owt-status', 'owt.error', { error: message }, 'err')
    setTranslatedStatus('ai-status', 'ai.error', { error: message }, 'err')
  })
})

async function openOrImportFile(file: File): Promise<void> {
  try {
    const kind = scoreFileKind(file.name, file.type)
    if (kind === 'owt') await importOwtFile(file)
    else if (kind === 'midi') requestMidiImport(file)
    else requestAiMediaImport(file)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    setTranslatedStatus('owt-status', 'owt.error', { error: message }, 'err')
    setTranslatedStatus('ai-status', 'ai.error', { error: message }, 'err')
  }
}

const unifiedFileInput = $<HTMLInputElement>('owt-file')
unifiedFileInput.addEventListener('change', () => {
  const file = unifiedFileInput.files?.[0]
  if (file) void openOrImportFile(file)
  unifiedFileInput.value = ''
  fileMenu.open = false
})

const studioDropTarget = document.querySelector<HTMLElement>('[data-workspace-page="studio"]')!
for (const eventName of ['dragenter', 'dragover']) studioDropTarget.addEventListener(eventName, (event) => {
  event.preventDefault()
  if (event instanceof DragEvent && event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  studioDropTarget.classList.add('file-drop-active')
})
for (const eventName of ['dragleave', 'drop']) studioDropTarget.addEventListener(eventName, (event) => {
  event.preventDefault()
  studioDropTarget.classList.remove('file-drop-active')
})
studioDropTarget.addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files[0]
  if (file) void openOrImportFile(file)
})
// ─── Computer keyboard (MappingEngine) ───────────────────────────────────────

const TEXT_INPUT: Record<string, true> = { INPUT: true, TEXTAREA: true, SELECT: true }
const VELOCITY_STEP = 10
const activeComputerNotes = new Map<string, Uint8Array[]>()
const pointerComputerKeys = new Set<string>()
const computerKeycaps = new Map<string, HTMLElement>()


let keyboardMapInitialized = false
let keyboardLinkFrame = 0
const COMPUTER_MAP_PREFERENCE_KEY = 'opusweave.computer-map.visibility'
let computerMapExpanded = true

function updateComputerMapToggleCopy(): void {
  const button = $<HTMLButtonElement>('toggle-computer-map')
  const key = computerMapExpanded ? 'live.collapseMap' : 'live.expandMap'
  button.dataset.i18nTitle = key
  button.dataset.i18nAriaLabel = key
  button.title = t(key)
  button.setAttribute('aria-label', t(key))
  button.setAttribute('aria-expanded', String(computerMapExpanded))
}

function setComputerMapExpanded(expanded: boolean, persist = false): void {
  computerMapExpanded = expanded
  $<HTMLDivElement>('computer-map-content').hidden = !expanded
  updateComputerMapToggleCopy()
  if (persist) {
    window.localStorage.setItem(COMPUTER_MAP_PREFERENCE_KEY, expanded ? 'expanded' : 'collapsed')
  }
  if (expanded) requestAnimationFrame(scheduleKeyboardLinks)
  else ($('keyboard-links') as unknown as SVGSVGElement).innerHTML = ''
}

async function detectHardwareKeyboard(): Promise<boolean | null> {
  const keyboardApi = (navigator as Navigator & {
    keyboard?: { getLayoutMap?: () => Promise<{ size: number }> }
  }).keyboard
  if (keyboardApi?.getLayoutMap) {
    try {
      return (await keyboardApi.getLayoutMap()).size > 0
    } catch {
      // Permission or platform limitation; continue with input-capability hints.
    }
  }
  if (window.matchMedia('(any-pointer: fine)').matches) return true
  if (navigator.maxTouchPoints > 0 && window.matchMedia('(any-pointer: coarse)').matches) return false
  return null
}

async function initializeComputerKeyboardExperience(): Promise<void> {
  hardwareKeyboardAvailable = await detectHardwareKeyboard()
  syncAutomaticComputerKeyboardLayout()
  const preference = window.localStorage.getItem(COMPUTER_MAP_PREFERENCE_KEY)
  if (preference === 'expanded' || preference === 'collapsed') {
    setComputerMapExpanded(preference === 'expanded')
    return
  }
  setComputerMapExpanded(hardwareKeyboardAvailable ?? true)
}

function renderComputerKeyMap(): void {
  computerKeycaps.clear()
  const root = $<HTMLDivElement>('computer-key-map')
  root.innerHTML = ''
  const layout = currentComputerLayout()
  root.dataset.layout = layout
  const usesPerformanceShortcuts = layout === 'default'
  for (const hint of document.querySelectorAll<HTMLElement>('.map-shortcut-hint')) {
    hint.hidden = !usesPerformanceShortcuts
  }
  const assignments = new Map(mapping.listComputerKeyAssignments().map((assignment) => [assignment.key, assignment]))
  const actionLabels: Record<string, { label: string; velocity?: boolean }> = usesPerformanceShortcuts ? {
    a: { label: t('live.octaveDownKey') },
    k: { label: t('live.octaveUpKey') },
    f: { label: t('live.velocityDownKey'), velocity: true },
    '4': { label: t('live.velocityUpKey'), velocity: true },
  } : {}

  if (layout === 'none') {
    const empty = document.createElement('div')
    empty.className = 'computer-map-empty'
    empty.textContent = t('live.noComputerMapping')
    root.appendChild(empty)
  }

  for (const sectionSpec of keyboardSectionsForLayout(layout)) {
    const section = document.createElement('div')
    section.className = 'keyboard-map-section'
    section.dataset.keyboardSection = sectionSpec.id
    for (const [rowIndex, rowKeys] of sectionSpec.rows.entries()) {
      const row = document.createElement('div')
      row.className = 'qwerty-row'
      row.style.setProperty('--keyboard-row-offset', `${(sectionSpec.rowOffsets?.[rowIndex] ?? 0) * 49}px`)
      const appendSpacer = (): void => {
        const spacer = document.createElement('span')
        spacer.className = 'computer-key-spacer'
        row.appendChild(spacer)
      }
      for (const keyName of rowKeys) {
        if (keyName === null) {
          appendSpacer()
          continue
        }
        const assignment = assignments.get(keyName)
        const notes = mapping.previewKeyPitches(keyName)
        const action = actionLabels[keyName]
        // Unmapped keys keep their physical slot as an invisible spacer,
        // so the visible keycaps stay aligned with the real keyboard rows.
        if (!assignment && !action) {
          appendSpacer()
          continue
        }
        const keycap = document.createElement('span')
        keycap.className = 'computer-keycap'
        keycap.dataset.key = keyName
        keycap.style.setProperty('--computer-key-width', `${computerKeyWidth(keyName)}px`)

        if (assignment && notes.length > 0) {
          const pitchClass = ((assignment.note % 12) + 12) % 12
          if ([1, 3, 6, 8, 10].includes(pitchClass)) keycap.classList.add('accidental')
          keycap.dataset.note = String(assignment.note)
          const noteCopy = notes.map(noteName).join('→')
          keycap.title = `${computerKeyLabel(keyName)} → ${noteCopy}`
          if (isComputerKeyVisuallyActive(keyName)) keycap.classList.add('active')
          if (notes.some((note) => practiceExpectedNotes.includes(note))) keycap.classList.add('expected')
        } else if (action) {
          keycap.classList.add('action')
          if (action.velocity) keycap.classList.add('velocity-action')
          keycap.title = action.label
        }

        const key = document.createElement('kbd')
        key.textContent = computerKeyLabel(keyName)
        const detail = document.createElement('small')
        detail.textContent = notes.length > 0 ? notes.map(noteName).join('→') : (action?.label ?? '—')
        keycap.append(key, detail)
        row.appendChild(keycap)
        computerKeycaps.set(keyName, keycap)
      }
      section.appendChild(row)
    }
    root.appendChild(section)
  }
  keyboard.setComputerKeyLabels(buildComputerKeyLabels())
  keyboard.setMappedNotes(new Set(mapping.listComputerKeyAssignments().map((assignment) => assignment.note)))
  scheduleKeyboardLinks()
}

function scheduleKeyboardLinks(): void {
  cancelAnimationFrame(keyboardLinkFrame)
  keyboardLinkFrame = requestAnimationFrame(updateKeyboardLinks)
}

function updateKeyboardLinks(): void {
  const svg = $('keyboard-links') as unknown as SVGSVGElement
  svg.innerHTML = ''
  if (!computerMapExpanded) return
  const bridgeRect = svg.getBoundingClientRect()
  if (bridgeRect.width === 0 || bridgeRect.height === 0) return
  const pianoRect = $<HTMLDivElement>('virtual-keyboard').getBoundingClientRect()
  const assignments = mapping.listComputerKeyAssignments()
  svg.setAttribute('viewBox', `0 0 ${bridgeRect.width} ${bridgeRect.height}`)

  for (const assignment of assignments) {
    const keycap = computerKeycaps.get(assignment.key)
    const pianoKey = document.querySelector<HTMLElement>(`#virtual-keyboard [data-note="${assignment.note}"]`)
    if (!keycap || !pianoKey) continue
    const from = keycap.getBoundingClientRect()
    const to = pianoKey.getBoundingClientRect()
    const pianoCenter = to.left + to.width / 2
    if (pianoCenter < pianoRect.left || pianoCenter > pianoRect.right) continue

    const x1 = from.left + from.width / 2 - bridgeRect.left
    const x2 = pianoCenter - bridgeRect.left
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', `M ${x1} 0 C ${x1} ${bridgeRect.height * 0.55}, ${x2} ${bridgeRect.height * 0.45}, ${x2} ${bridgeRect.height}`)
    if (isComputerKeyVisuallyActive(assignment.key)) path.classList.add('active')
    svg.appendChild(path)
  }
}

function buildComputerKeyLabels(): Map<number, string[]> {
  const labels = new Map<number, string[]>()
  for (const assignment of mapping.listComputerKeyAssignments()) {
    const list = labels.get(assignment.note) ?? []
    list.push(computerKeyLabel(assignment.key))
    labels.set(assignment.note, list)
  }
  return labels
}

function syncPianoToComputerMap(behavior: ScrollBehavior): void {
  const assignments = mapping.listComputerKeyAssignments()
  if (assignments.length === 0) return
  const minNote = assignments[0]!.note
  const maxNote = assignments[assignments.length - 1]!.note
  requestAnimationFrame(() => {
    keyboard.scrollToRange(minNote, maxNote, behavior)
    scheduleKeyboardLinks()
  })
}

function isComputerKeyVisuallyActive(key: string): boolean {
  const note = mapping.keyToNote(key)
  return activeComputerNotes.has(key)
    || pointerComputerKeys.has(key)
    || (note !== null && (playbackNotes.get(note) ?? 0) > 0)
}

function setComputerKeyActive(key: string): void {
  computerKeycaps.get(key)?.classList.toggle('active', isComputerKeyVisuallyActive(key))
  scheduleKeyboardLinks()
}

function releaseComputerNotes(): void {
  const timestamp = performance.now()
  const heldNotes = [...activeComputerNotes]
  activeComputerNotes.clear()
  for (const [key, messages] of heldNotes) {
    for (const message of messages) handleMidiMessage(message, timestamp)
    setComputerKeyActive(key)
  }
}

function changeOctave(delta: number): void {
  releaseComputerNotes()
  mapping.shiftOctave(delta)
  updateOctaveLabel()
}

function updateOctaveLabel(): void {
  const octaves = mapping.currentOctaveShift / 12
  $<HTMLSpanElement>('oct-label').textContent = octaves > 0 ? `+${octaves}` : String(octaves)
  renderComputerKeyMap()
  syncPianoToComputerMap(keyboardMapInitialized ? 'smooth' : 'auto')
  keyboardMapInitialized = true
}

function setKeyboardVelocity(value: number): void {
  mapping.setVelocity(value)
  $<HTMLInputElement>('key-velocity').value = String(mapping.fixedVelocity)
}

function changeKeyboardVelocity(delta: number): void {
  setKeyboardVelocity(mapping.fixedVelocity + delta)
}

function startComputerPointerNote(key: string, event?: PointerEvent): (() => void) | undefined {
  const velocity = event && isPressureSensitive(event) ? pressureToVelocity(event.pressure) : undefined
  const messages = mapping.keyDownMessages(key, velocity)
  if (messages.length === 0) return undefined
  renderComputerKeyMap()
  if (messages.length > 1) {
    pointerComputerKeys.add(key)
    setComputerKeyActive(key)
    void soundKeyboardLayoutMessages(messages, keyboardSequenceGeneration).finally(() => {
      pointerComputerKeys.delete(key)
      setComputerKeyActive(key)
    })
    return () => undefined
  }
  const noteOffs = messages.map((message) => new Uint8Array([0x80 | (message[0]! & 0x0f), message[1]!, 0x40]))
  let released = false
  pointerComputerKeys.add(key)
  setComputerKeyActive(key)
  for (const message of messages) handleMidiMessage(message, performance.now())
  return () => {
    if (released) return
    released = true
    for (const message of noteOffs) handleMidiMessage(message, performance.now())
    pointerComputerKeys.delete(key)
    setComputerKeyActive(key)
  }
}

function activateComputerMapControl(key: string): boolean {
  if (currentComputerLayout() !== 'default') return false
  switch (key) {
    case 'a': changeOctave(-1); return true
    case 'k': changeOctave(1); return true
    case 'f': changeKeyboardVelocity(-VELOCITY_STEP); return true
    case '4': changeKeyboardVelocity(VELOCITY_STEP); return true
    default: return false
  }
}

window.addEventListener('keydown', (ev) => {
  if ((draftDialog.open || aiComposeDialog.open) && ev.altKey && !ev.ctrlKey && !ev.metaKey) {
    const action = (draftDialog.open ? draftDialog : aiComposeDialog).querySelector<HTMLButtonElement>(
      'button[aria-keyshortcuts="Alt+' + CSS.escape(ev.key.toUpperCase()) + '"]')
    if (action && !action.hidden) {
      ev.preventDefault()
      if (!ev.repeat) action.click()
    }
  }
  if (draftDialog.open) return
  if (ev.key === 'Escape' && aiBusy && !$('btn-ai-activity-cancel').hidden) {
    ev.preventDefault()
    $('btn-ai-activity-cancel').click()
    return
  }
  const target = ev.target as HTMLElement
  if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === 'F5') {
    ev.preventDefault()
    if (!ev.repeat) {
      void Promise.resolve(handleModalCommand('play-pause')).catch((error) => {
        console.error('Unable to toggle score playback from F5', error)
      })
    }
    return
  }
  // Computer-keyboard performance only owns unmodified keys. Leave Ctrl,
  // Command and Alt combinations to the browser, operating system, or the
  // focused editor so copy/paste and native editing shortcuts keep working.
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return
  if (TEXT_INPUT[target.tagName]) return

  const plainShortcut = !ev.ctrlKey && !ev.metaKey && !ev.altKey
  if (currentComputerLayout() === 'default' && plainShortcut && (ev.code === 'KeyA' || ev.code === 'KeyK')) {
    ev.preventDefault()
    if (!ev.repeat) changeOctave(ev.code === 'KeyA' ? -1 : 1)
    return
  }
  if (currentComputerLayout() === 'default' && plainShortcut && (ev.code === 'KeyF' || ev.code === 'Digit4')) {
    ev.preventDefault()
    changeKeyboardVelocity(ev.code === 'KeyF' ? -VELOCITY_STEP : VELOCITY_STEP)
    return
  }
  if (ev.repeat) return

  const key = computerInputKey(ev)
  const messages = mapping.keyDownMessages(key)
  if (messages.length === 0) return
  ev.preventDefault()
  renderComputerKeyMap()
  if (messages.length > 1) {
    void soundKeyboardLayoutMessages(messages, keyboardSequenceGeneration)
    return
  }
  activeComputerNotes.set(key, messages.map((message) => new Uint8Array([0x80 | (message[0]! & 0x0f), message[1]!, 0x40])))
  setComputerKeyActive(key)
  for (const message of messages) handleMidiMessage(message, performance.now())
})

window.addEventListener('keyup', (ev) => {
  const target = ev.target as HTMLElement
  if (TEXT_INPUT[target.tagName]) return
  const key = computerInputKey(ev)
  const messages = activeComputerNotes.get(key)
  if (!messages) return
  ev.preventDefault()
  activeComputerNotes.delete(key)
  setComputerKeyActive(key)
  for (const message of messages) handleMidiMessage(message, performance.now())
})

window.addEventListener('blur', releaseComputerNotes)
$<HTMLDivElement>('computer-key-map').addEventListener('scroll', scheduleKeyboardLinks)
$<HTMLDivElement>('virtual-keyboard').addEventListener('scroll', scheduleKeyboardLinks)
window.addEventListener('resize', scheduleKeyboardLinks)

enableHorizontalPointerScroll($<HTMLDivElement>('computer-key-map'), {
  targetSelector: '.computer-keycap',
  onHoldStart: (target, event) => startComputerPointerNote(target.dataset.key ?? '', event),
  onTap: (target, _event, startEvent) => {
    const key = target.dataset.key ?? ''
    if (activateComputerMapControl(key)) return
    const release = startComputerPointerNote(key, startEvent)
    if (release) window.setTimeout(release, 160)
  },
})
$('computer-map-head').addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return
  if (event.target.closest('button, select, input, label, .map-performance-controls')) return
  setComputerMapExpanded(!computerMapExpanded, true)
})
$('toggle-computer-map').addEventListener('click', () => setComputerMapExpanded(!computerMapExpanded, true))

$('oct-up').addEventListener('click', () => changeOctave(1))
$('oct-down').addEventListener('click', () => changeOctave(-1))
$('velocity-up').addEventListener('click', () => changeKeyboardVelocity(VELOCITY_STEP))
$('velocity-down').addEventListener('click', () => changeKeyboardVelocity(-VELOCITY_STEP))

$<HTMLInputElement>('key-velocity').addEventListener('change', (ev) => {
  setKeyboardVelocity(Number((ev.target as HTMLInputElement).value))
})

// ─── MIDI Learn ──────────────────────────────────────────────────────────────

document.querySelectorAll<HTMLButtonElement>('[data-learn]').forEach((btn) => {
  btn.addEventListener('click', () => {
    void ensureEngine().then(() => {
      const paramId = btn.dataset.learn!
      if (paramId === 'master-volume') midiLearn.learn('master-volume')
      else if (paramId === 'octave-up') midiLearn.learn('octave-up')
      else if (paramId === 'octave-down') midiLearn.learn('octave-down')
      setTranslatedStatus('learn-status', 'learn.learning', { parameter: parameterLabel(paramId) }, 'warn')
    })
  })
})

function renderLearnBindings(): void {
  const list = $<HTMLUListElement>('learn-bindings')
  list.innerHTML = ''
  for (const b of midiLearn.listBindings()) {
    const li = document.createElement('li')
    li.textContent = `${parameterLabel(b.paramId)} ← ${b.kind} ${b.controller ?? b.note ?? ''}${b.deviceName ? ` (${b.deviceName})` : ''}`
    const remove = document.createElement('button')
    remove.textContent = '✕'
    remove.style.marginLeft = '8px'
    remove.addEventListener('click', () => {
      midiLearn.removeBinding(b.paramId)
      renderLearnBindings()
    })
    li.appendChild(remove)
    list.appendChild(li)
  }
}

// ─── Device disconnect / page close: stop hanging notes ─────────────────────

midiManager.subscribe((state) => {
  if (state.inputs.length === 0) {
    // device disconnected: release everything
    if (improvSession.active || improvStarting) stopRealtimeImprov()
    recorder.stopHeldNotes(performance.now())
    engine?.panic()
    keyboard.clearAll()
  }
})

window.addEventListener('beforeunload', () => {
  if (improvSession.active || improvStarting) stopRealtimeImprov(false)
  recorder.stopHeldNotes(performance.now())
  engine?.panic()
})

// Background tabs can throttle the planning pump. End safely instead of catching up.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (improvSession.active || improvStarting)) {
    stopRealtimeImprov(false)
    setTranslatedStatus('improv-status', 'improv.background', {}, 'warn')
  }
})
window.addEventListener('resize', () => {
  if (improvOpen) drawImprovRoll($<HTMLCanvasElement>('improv-canvas'), improvSession, improvNow())
})

// ─── Boot ────────────────────────────────────────────────────────────────────

renderLearnBindings()
renderAiUsageStats()
const initialComputerLayout = preferredComputerLayout()
setComputerKeyboardLayout(initialComputerLayout, false)
setPlaybackUi(false)
renderLoopPlaybackUi()
const initialOwtHashPresent = window.location.hash.startsWith('#owt=')
const initialOwtFromHash = decodeOwtHash(window.location.hash)
setOwtEditorText(initialOwtFromHash ?? DEFAULT_OWT_SCORE)
setHelixEditingMode('raw')
const savedScoreView = window.localStorage.getItem(SCORE_VIEW_PREFERENCE_KEY)
const initialScoreView: ScoreViewId = ['owt', 'timeline', 'staff', 'jianpu'].includes(savedScoreView ?? '')
  ? savedScoreView as ScoreViewId
  : 'owt'
showScoreView(initialScoreView, false)
renderMidiState(midiManager.getState())
void midiManager.restorePermission()
showWorkspacePage('studio')
renderTimelineView()
if (initialOwtHashPresent && initialOwtFromHash === null) {
  setTranslatedStatus('owt-status', 'owt.shareInvalid', {}, 'err')
} else if (initialOwtFromHash !== null) {
  setTranslatedStatus('owt-status', 'owt.shareLoaded', {}, 'ok')
}
window.addEventListener('hashchange', () => {
  const hashContainsScore = window.location.hash.startsWith('#owt=')
  const sharedOwt = decodeOwtHash(window.location.hash)
  if (sharedOwt === null) {
    if (hashContainsScore) setTranslatedStatus('owt-status', 'owt.shareInvalid', {}, 'err')
    return
  }
  if (sharedOwt === owtEditor.value) return
  setOwtEditorText(sharedOwt, true)
  showWorkspacePage('studio')
  showScoreView('owt')
  setTranslatedStatus('owt-status', 'owt.shareLoaded', {}, 'ok')
})
void initializeComputerKeyboardExperience()
builtInSoundFontPromise = loadBuiltInSoundFont()
void builtInSoundFontPromise.then(() => refreshAudioOutputs(true))

if (initialOwtFromHash === null) {
  void fetch('/api/startup-owt').then(async (response) => {
    if (response.status === 204 || !response.ok) return
    setOwtEditorText(await response.text(), true)
    validateEditorOwt()
    showScoreView('owt')
    setTranslatedStatus('owt-status', 'playback.clickToStart', {}, 'warn')
    window.addEventListener('pointerdown', () => $<HTMLButtonElement>('btn-score-view-play').click(), { once: true, capture: true })
  }).catch((err: unknown) => {
    setTranslatedStatus('owt-status', 'playback.error', { error: err instanceof Error ? err.message : String(err) }, 'err')
  })
}

// Guard: exported MIDI from a take must re-import — validated by round-trip test in the suite.
