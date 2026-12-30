export { Button, buttonVariants } from './controls/button.tsx'
export { Checkbox } from './controls/checkbox.tsx'
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './controls/dropdown-menu.tsx'
export { menuPointOf, PointMenu, type MenuPoint } from './controls/point-menu.tsx'
export { Field, fieldHintId, Section } from './controls/field.tsx'
export { FilePicker } from './controls/file-picker.tsx'
export { Input } from './controls/input.tsx'
export { Label } from './controls/label.tsx'
export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from './controls/popover.tsx'
export { RadioGroup, RadioGroupItem } from './controls/radio-group.tsx'
export { Segmented, type SegmentedOption } from './controls/segmented.tsx'
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './controls/select.tsx'
export {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from './controls/sheet.tsx'
export { Switch } from './controls/switch.tsx'
export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './controls/table.tsx'
export { Textarea } from './controls/textarea.tsx'
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './controls/tooltip.tsx'

export type { Schedule } from './live/again.ts'
export { Follow, type FollowParts, type Link as LiveLink } from './live/follow.ts'
export { Heard, useReadAgain } from './live/heard.ts'
export {
  HoldRow,
  type WiderLock,
  operates,
  useNudge,
  type HoldFact,
  type HoldTurn,
  type HoldWords,
} from './live/hold-row.tsx'
export { LiveHand, type Used } from './live/live-hand.ts'
export { LiveKeys, useLivePointer, type LiveHands } from './live/live-hands.tsx'
export { keyed, LIVE_SHARE, type LiveInput, type LiveKey } from './live/live-input.ts'
export { AgentMark, LiveStage, type StageWords } from './live/live-stage.tsx'
export { calling, Looks, shownOf, type LookAt } from './live/looks.ts'
export { drawnOn, LivePictures, type Draw, type Drawn, type LivePicture } from './live/pictures.ts'
export { useLiveRoom, type LiveRoom } from './live/use-room.ts'

export { Ago } from './patterns/ago.tsx'
export { type DataAttributes } from './patterns/ai/data-attributes.ts'
export { EntityChip, type EntityKind, EntityKindIcon } from './patterns/ai/entity-chip.tsx'
export { GlideMenu } from './patterns/ai/glide-menu.tsx'
export { CopyButton } from './patterns/ai/copy-button.tsx'
export { MediaPile, type MediaPileItem } from './patterns/ai/media-pile.tsx'
export { ProcessLine } from './patterns/ai/process-line.tsx'
export { ReceiptPill, type ReceiptTone } from './patterns/ai/receipt-pill.tsx'
export { STATE_FACT, STATE_LABELS, type StateLabel } from './patterns/ai/state-labels.ts'
export { StateWord } from './patterns/ai/state-word.tsx'
export { type MarkPhase, StatusMark } from './patterns/ai/status-mark.tsx'
export { StatusPill } from './patterns/ai/status-pill.tsx'
export { FACT_INK, FACT_TONE, type Fact, type Tone } from './patterns/ai/tone.ts'
export { TraceRow, TraceRows, type TraceState, type TraceStatus } from './patterns/ai/trace.tsx'
export { ValuePill } from './patterns/ai/value-pill.tsx'
export { BesideChosen } from './patterns/beside-chosen.tsx'
export { ChoiceList, ChoiceRow } from './patterns/choice-list.tsx'
export { CommandPalette, type PaletteItem } from './patterns/command-palette.tsx'
export { CodeSurface } from './patterns/code-surface.tsx'
export { CountPill } from './patterns/count-pill.tsx'
export { ImpactPanel } from './patterns/confirm/impact-panel.tsx'
export { type ConfirmTone, InlineConfirm } from './patterns/confirm/inline-confirm.tsx'
export { Disclosure, DisclosureContent, DisclosureTrigger } from './patterns/disclosure.tsx'
export { type DotMark, DotPager, type PagerDot } from './patterns/dot-pager.tsx'
export { EmptyState } from './patterns/empty-state.tsx'
export { FactList, FactRow } from './patterns/fact-list.tsx'
export { ActionTooltip, AppTooltipProvider, IconButton } from './patterns/icon-button.tsx'
export { KeyCap } from './patterns/key-cap.tsx'
export {
  InlineNotice,
  type InlineNoticeProps,
  NoticeLine,
  PartialNotice,
  type NoticeTone,
  type NoticeAction,
  type NoticeFact,
} from './patterns/inline-notice.tsx'
export { LoadingIndicator, LoadingState, useLoopPause } from './patterns/loading-state.tsx'
export { WorkMark, type WorkKind } from './patterns/work-mark.tsx'
export { type BlockRead, ReadBlock } from './patterns/read-block.tsx'
export {
  DirectorySearch,
  ListReadingDirectory,
  ListReadingMain,
  ListReadingPage,
  ListReadingRow,
  ListReadingWorkspace,
  ReadingDocument,
  ReadingState,
  ReadingToolbar,
} from './patterns/list-reading.tsx'
export { PageColumn } from './patterns/page-column.tsx'
export { PlaceBlock } from './patterns/place-block.tsx'
export {
  placeName,
  placesOf,
  useSteadyPlaces,
  type PlaceGroup,
  type Placing,
  type SteadyPlaces,
} from './patterns/places.ts'
export { PageHeader } from './patterns/page-header.tsx'
export {
  Picture,
  PictureGroup,
  type PictureOriginal,
  type PictureProps,
  type PictureSize,
} from './patterns/picture.tsx'
export { RailPane, type RailItem } from './patterns/rail-pane.tsx'
export { SaveReceipt } from './patterns/save-receipt.tsx'
export { SettingRow } from './patterns/setting-row.tsx'
export { type InSight, SlideStrip } from './patterns/slide-strip.tsx'
export {
  AGE_TICK_MS,
  formatClock,
  formatDay,
  formatInstant,
  formatRelative,
  RELATIVE_WORDS,
  type RelativeWords,
  useAgeClock,
} from './patterns/time.ts'

export { Diagram } from './prose/diagram.tsx'
export { linesChosen, linesOfReading, rangeWithin, type LineRange } from './prose/chosen-lines.ts'
export { pieceMark, Prose, type ProseProps } from './prose/prose.tsx'
export { PROSE_TRANSLATIONS, type ProseTranslations } from './prose/translations.ts'

export * from './icons/index.ts'
export { DisclosureIcon, WrapIcon } from './icons/kit-only.ts'
export { iconNames } from './icons/glyph.ts'
export {
  PIECES,
  RedrawProvider,
  type Piece,
  type Redraw,
  type RedrawKind,
} from './redraw/redraw.ts'

export {
  blockingOverlay,
  currentRegion,
  focusSurface,
  moveRegion,
  navigateWithin,
  ownsTyping,
  reachable,
  rememberFocus,
} from './lib/focus.ts'
export { cn, joinFacts } from './lib/utils.ts'

export {
  Arrive,
  markSurfaceArrival,
  useArrival,
  useMotionCue,
  usePresenceInert,
  useReducedMotion,
  useSettleCue,
} from './motion/motion.ts'
export {
  objectPart,
  objectView,
  type ObjectPart,
  useObjectTransition,
} from './motion/use-object-transition.ts'

export {
  colorSchemeQuery,
  type ColorSchemeQuery,
  createThemeController,
  freezeTransitions,
  resolveTheme,
  type ResolvedTheme,
  type ThemeChoice,
  type ThemeController,
  type ThemeControllerInput,
  type ThemeRoot,
} from './theme/controller.ts'
export {
  createSizeController,
  SIZE_TIERS,
  type SizeController,
  type SizeControllerInput,
  type SizeKeyPlatform,
  type SizeRoot,
  type SizeStep,
  type SizeTier,
  stepSize,
} from './size/controller.ts'
export { useSizeFactor } from './size/use-size-factor.ts'
export {
  CHART_COPY,
  ChartSwatch,
  type ChartCopy,
  type ChartFormat,
  type ChartRow,
  type ChartSeries,
} from './charts/frame.tsx'
export {
  formatAmount,
  formatBytes,
  formatNumber,
  formatPercent,
  UNKNOWN_TEXT,
} from './charts/format.ts'
export { AreaChart, LineChart, StackedBarChart, type SeriesChartProps } from './charts/series.tsx'
export {
  LevelBar,
  ShareBar,
  ShareLine,
  ShareList,
  ShareRing,
  Sparkline,
  SpreadBar,
  StatBlock,
  type SharePart,
} from './charts/simple.tsx'
export type { LineLink, LineRegion, LineStop } from './linemap/layout.ts'
export {
  LineMap,
  type LineBead,
  type LineEnd,
  type LineFaces,
  type LineLinkFace,
  type LineState,
  type LineStopFace,
} from './linemap/line-map.tsx'
export { LaneMap, type LaneFace, type LaneMarkFace, type LaneTone } from './linemap/lane-map.tsx'
export { type Doing, type FigureMoment } from './ink/body.ts'
export { InkBubble } from './ink/ink-bubble.tsx'
export { inkLookChanged, watchInkLook } from './ink/ink-canvas.ts'
export { InkMotes, type InkMotesDoing } from './ink/motes-ink.tsx'
export { OutOfTouch } from './ink/out-of-touch.ts'
export { type BubbleInk } from './ink/note-ink.ts'
export { FigureSeat } from './ink/seat.tsx'
export { FigureStage, type FigureControl } from './ink/figure-stage.tsx'
export { LooseFigure, type LooseControl, type LooseFigureProps } from './ink/loose-figure.tsx'
export { SayBubble, type SayBubbleProps, type SayControl, type SaySaid } from './ink/say-bubble.tsx'
export {
  type SayAct,
  type SayFate,
  type SayInside,
  type SayNote,
  type SayPhrase,
  type SayPicture,
  type SayReply,
  type SayReplyState,
  type SayTarget,
  type SayTold,
  type SayWords,
} from './ink/say.ts'
export { FigureLabel, type FigureLabelLine } from './ink/figure-label.tsx'
export { ObservationFrame, type ObservationFrameProps } from './ink/observation-frame.tsx'
export { pointPicture, type PicturePoint, type PointedPictures } from './ink/point-picture.ts'
export { type LooseHands, type LooseMode, type LooseWhere } from './ink/loose.ts'
export { type FigureHand } from './ink/hand.ts'
export { FIGURE_SIZE } from './ink/store.ts'
export { ToldNote, type Told } from './ink/told-note.tsx'
export { type Box } from './ink/travel.ts'
export {
  PAPER_NAME_LINE,
  type PaperBox,
  type PaperPoint,
  type PaperSheet,
  type PaperView,
  type SizeLimits,
  type ZoomLimits,
} from './paper/geometry.ts'
export { type PaperGesture, type PlaceBox } from './paper/carry.ts'
export { PaperPage } from './paper/paper-page.tsx'
export { PaperStatus } from './paper/paper-status.tsx'
export { PaperPile, type PileLeaf } from './paper/paper-pile.tsx'
export { FlipLayer, useFaceFlip } from './paper/flip-layer.tsx'
export {
  type FaceFlip,
  type FlipPhase,
  type FlipPlan,
  type FlipState,
  type FlipToward,
} from './paper/flip.ts'
export { PaperSpot } from './paper/paper-spot.tsx'
export { PaperSurface, usePaperAt } from './paper/paper-surface.tsx'
