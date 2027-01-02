import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { takeBar } from '../save/StorageAlertNotice';
import { clearedStore } from '../../control/fieldTable';
import { endPractice, routeHash, startPractice, useRouter, type ProductionSub } from '../../app/router';
import { holdReload } from '../../app/deploySkew';
import { PanelBoundary } from '../PanelBoundary';
import { joinedScenes, obsScenesOf, sceneCuesOf, sceneFolderIds, sceneGraphicNames, sceneLink, type ObsScene } from '../../model/obsScenes';
import { EMPTY_WATCH, forgetScene, loadedScenes, sceneRows, watchScenes, type SceneWatch } from '../../control/obsSceneRows';
import { openedOnCue, openingCue } from '../../control/openingCue';
import { airMark, holdJoin, takeJoined, type HeldJoin, type MarkedAir } from '../../control/sceneJoin';
import { notReadyWords, sceneReadyViews, sendSceneReady } from '../../control/sceneReady';
import { useTemplateStore } from '../../store/templateStore';
import {
  deleteShowProfile,
  duplicateLayers,
  duplicateShowChecked,
  graphicLayer,
  loadShows,
  clearShowPublication,
  setShowOutputSetup,
  setShowOutputSlug,
  setShowProfile,
  setGraphicCopyScript,
  setOwnReaderStops,
  publishedReaderStops,
  productionsContaining,
  updateShowCueChecked,
  updateShowCuesChecked,
  playoutItemOf,
  productionPlayoutSystem,
  fillPlayoutItemFacts,
  renameFolderChecked,
  renameShowChecked,
  setFolderMode,
  setFolderObsScene,
  setFolderObsShared,
  setGraphicSceneRole,
  setCueAlsoInScene,
  setShowObsScenes,
  setFolderPlayback,
  fillWantedFile,
  allowLockedCues,
  recordCueTest,
  setCueDelay,
  setCueAuto,
  setCueStaysOn,
  type PlayoutItem,
  type SheetShowSource,
  type FeedShowSource,
  type FileShowSource,
  hasReaderLine,
  type NoacgReadSource,
  type Show,
  type ShowCue,
  type ShowFolder,
} from '../../model/shows';
import { dataChangeCount } from '../../model/dataChanges';
import { BUTTONS_FOLDER, folderMode } from '../../model/showFolders';
import { cursorRowId, folderName, folderRowId, rangeCueIds, rowCueIds, rowTestId, rundownView, type RundownRow } from '../../model/rundownRows';
import { canAuthorAccount, commitDurableWrites, forgetCueDraftCommit, isDurableStoreActive, libraryInUse, libraryStoredByRecord } from '../../model/durableStore';
import { keptWrite } from '../../model/keptWrite';
import { answerFromAir } from '../../model/teamShowMerge';
import { TeamProductionEdits } from './useDeferredEdits';
import { uuid } from '../../model/id';
import { accentColor, accountCasparDefault, cueColor, destinationUrl, graphicsRouteColor, readOutputSetup, routeColor, wantsAccountOutputDefault, withCasparSwitch, withPlayoutSystem } from '../../model/outputSetup';
import { readDefaultOutput } from '../../backend/auth';
import { CueAccentControl } from './RundownColors';
import {
  act,
  actAtOnce,
  finishCasparAllOut,
  folderSlot,
  itemSlot,
  listLibrary,
  listVmixMedia,
  actVmixMedia,
  actObsCue,
  actOgraf,
  readOgrafPlaces,
  obsSourceName,
  bridgePaired,
  sendOsc,
  pressCompanion,
  changeObsScene,
  readMidiPorts,
  sendHttp,
  sendMidi,
  channelOf,
  vmixPairing,
  vmixMediaFolderRevision,
  watchPlayoutPairing,
  watchVmixMediaFolder,
  currentProductionPlayout,
  loadPlayoutSettings,
  savePlayoutSettings,
  playoutConfigured,
  readState,
  readVmixPlayers,
  readObsCues,
  slotAddress,
  slotOf,
  stateReadable,
  subscribeTargetStatus,
  syncStudio,
  type PlayoutResult,
  type PlayoutSettings,
} from '../../control/playoutLink';
import type { PlayoutAction, Slot } from '../../control/playoutProtocol';
import {
  playNextTarget,
  serverCueLive,
  takeBlocker,
  serverLayers,
  foldersForCueTakes,
  throughPlaces,
  type ThroughRole,
  type ServerVerb,
  type ServerVerbOutcome,
  playoutTrouble,
} from '../../control/serverPlayout';
import { createServerPlayoutStore, type ServerPlayoutStore } from '../../control/serverPlayoutStore';
import { createPlayoutSession, type AirPart, type DraftPart, type LogPart, type PlayoutSession } from '../../control/playoutSession';
import { createCueDraft, unsentFields as fieldsUnsent, unsentNow, type CueDraft, type CueDraftAdapters, type CueEdit, type CueRecord, type CueText } from '../../control/cueDraft';
import { storePart, type StorePart } from '../../control/storePart';
import { createFollowLead, createResultFollow, type FollowFigures } from '../../control/resultFollow';
import { layerOfCue } from '../../control/liveCue';
import { createOwnPicture, type TakenBack } from '../../control/ownPicture';
import { claimAndApply, clockSettingFields, clockSpecsFrom, heldClockData, loggedHere, moveLiveCue, placedLook, programAndRemember, programItems, reportedPoses, restoreProgram as restoredProgram, startsOver, withoutTypedAir, type ClockSpecs } from '../../control/airState';
import { AIR_READ_MS, airUnread } from '../../control/airReading';
import { takenAt } from '../../control/airSince';
import { newestMarkerRow } from '../../control/asRunRead';
import { askTurn } from '../../control/logFollow';
import { startSessionWire, type SessionWireIo, type SessionWirePage } from '../../control/sessionWire';
import { createProductionDataSession } from '../../control/productionDataSession';
import type { FieldDescriptor } from '../../model/fieldModel';
import { followedGraphics } from '../../control/wholeGraphic';
import { createSheetReader, connectedFields, createSourceStatusStore, latestWriter, patchOf, pathValue, type SheetLease, type SheetReader, type SheetReaderOptions } from '../../control/sheetSource';
import { FEED_LEASE_MS, createFeedReader } from '../../control/feedSource';
import { collectionReads, createJsonReader, jsonLeaseMs, projectJson } from '../../control/jsonSource';
import { currentMatchPath, currentToSay, pickMarks, pickOf } from '../../control/bracketAdapter';
import { readExternalRegistration, readFileSettings } from '../../control/externalSource';
import { createFileReader } from '../../control/fileSource';
import { loadFileHandle, tidyBridgeFiles } from '../../control/fileHandles';
import { useStorePart } from './useStorePart';
import { serverTaking } from '../../control/serverTaking';
import { cutTakes, serverTakesOut, stoppedOutcome, type ServerTakeOut, type TakesCut } from '../../control/serverTakesOut';
import { answeredSince, applyClearedSlot, clipClock, followedClip, unmarkedFiles, vmixCueItem, vmixCueUnsure, vmixWithoutCue } from '../../control/serverState';
import { segmentSeconds, type ClipEnd } from '../../control/cuePlayback';
import { cueOnAir, folderAir, folderOrderUp, partOnAir } from '../../control/folderAir';
import { folderLineOver, type FolderLine } from '../../control/folderLine';
import { folderStep, stepMembers, type FolderStep, type StepMember } from '../../control/folderStep';
import { webLockLead } from '../../control/webLockLead';
import { bridgeWindowMissing, watchBridgeWindows } from '../../control/bridgeWindow';
import { offlineServerItems, serverFilesCheck, serverFilesKey, startBridgeWatch, writeBridge, type BridgeWatch, type BridgeWatchIo } from '../../control/bridgeWatch';
import { trimBreaks } from '../../control/trimEffects';
import NormalizeAllDialog from './NormalizeAllDialog';
import LockedCuesDialog from './LockedCuesDialog';
import { serverCueOffRefusal as serverOff, serverCueAdapterMismatch, directBlocker as directBlockerOf, stepBlocker as stepBlockerOf, takeBlockerFor as takeBlockerOf, type SlotRules, type TakeContext } from '../../control/takeBlockers';
import { hiddenObsCues } from '../../control/obsTally';
import { obsCueMaySend, obsCueRefusal, obsSetUp } from '../../control/obsCues';
import { allAnswerForThemselves, answersForItself, ografAllOutOffered, ografDataOf, ografMayBeUp, ografMoveRefusal, ografNextMoves, ografServerRefusal, ografSetUp } from '../../control/ografCues';
import { clearOgraf, runOgrafVerb, type OgrafVerbIo } from '../../control/ografVerbs';
import { isOgrafCue, isOgrafItem, ografDeclared, ografPlaceName, ografStepCount, type OgrafPlace } from '../../model/ografItem';
import { changeEnding, changesEndingOnAir, changeVmixEnding, runAndRecord, finishVmixAllOut, outVmixTake, outVmixUnnamed, READ_LATELY_MS, runVmixAndRecord, type ServerVerbIo, type VmixAllOutCut } from '../../control/serverVerbs';
import { directCue } from '../../model/cueShortcuts';
import { outServerCue } from '../../control/serverCueOut';
import { serverMember, type ServerMember } from '../../control/serverMember';
import { createGraphicVerbs, type GraphicPage, type GraphicVerbIo, type GraphicVerbs, type VerbSelection, type VerbSender } from '../../control/graphicVerbs';
import { crossSceneLayerMates, scenesOfGraphics } from '../../control/sceneLayers';
import { layerMeeting, layerMeetingSays } from '../../control/layerMeeting';
import { createDockPresses, type DockAction, type DockOutcome } from '../../control/dockPress';
import { createMarkWaits } from '../../control/markWaits';
import { createPressMarks } from '../../control/pressFeedback';
import { heldTests } from '../../control/heldTest';
import { createOscMarks, takesUnderWay } from '../../control/oscMarks';
import { decideVerb, judgeTrigger } from '../../control/verbDispatch';
import { takeBounce } from '../../control/takeBounce';
import { dropHeldEnter } from '../../control/heldEnter';
import { rowAfter, type HeldRow } from '../../control/heldRow';
import { folderListOf, leadsButton, takeMeaning, takeTurned, turnedNote, type TakeParty } from '../../control/takeTurned';
import { boardPressed } from '../../control/boardPressed';
import { STILL_DOWN } from '../../control/quickPress';
import { panelSnapshot, verbView } from '../../control/verbView';
import ClipClock from './ClipClock';
import type { SpxTemplate } from '../../model/types';
import { OGRAF_STEPS_READER, actionArgsOf, nativeOf, readOgrafDeclared, typedPublishedSchema, typedReadOnly, typedSendRefusal, typedValuesOf, type DeclaredRead, type TypedSend } from '../../model/ografTyped';
import { typedErrorsByPath, typedSummary, typedUnsent } from '../../control/ografForm';
import { graphicButtons, receivesTypedActions } from '../../control/ografContract';
import { declaredSteps } from '../../control/ografSteps';
import type { OgrafStepsView } from './OgrafSteps';
import { createTypedSaves, createTypedSendMemo, typedActionPart, typedActionSendFor, typedOutputsFor, typedRowValues, TYPED_VALUES_PART } from '../../control/typedSend';
import { connectedSince, createTypedFollow, holdTabAlone, openTabPage, restoreServed, restoreTab, serverFollowMark, stillConnected, tabMemory, watchServerFollow, withServerFollow } from '../../control/typedFollow';
import { createPublishedSchemas } from '../../control/publishedSchemas';
import { getPath, personText, preparedCue, pickedLabel, setPath, resolveBindings, overlayBoundValues, selectedFields, selectionReadOnly, sourceIdOf, sourcePaths, SELECTION_VERSION, type CollectionRecipe, type CueSelection, type JsonObject, type JsonValue, type ResolvedValues } from '../../model/productionData';
import { nativeSamples, typedSamples, unreadFields, unreadReason, valuesOnTheWay, type SampleField } from '../../control/unreadFields';
import { orderRuleOf } from '../../control/listOrder';
import { emptySaid } from '../../control/emptyFields';
import { withListShapes } from '../../control/listShapes';
import { withLitName } from '../../control/litNames';
import { pageLocal, pageName, pageSession, practised } from '../../model/practicePage';
import { loadLiveData, loadSelectionAir, saveLiveData, saveSelectionAir, PRODUCTION_DATA_KEY } from '../../model/productionState';
import { CANDIDATE_READ_MS, airedOf as airedSelectionOf, airedValues, watchSettling, followAired, followsCandidates, protectedFields, foreignSelection, protectedSelections, pressSelection, readSelectionAir, selectionTake, staleSelection, writeSelectionAir, type SelectionAir, type SelectionAirIo, type SelectionFacts, type SelectionTake } from '../../control/selectionAir';
import { collectionEntities, readCollectionRecipe, selectionCheck, selectionGate } from '../../control/sourceMapping';
import SelectionHolds from './SelectionHolds';
import {
  fetchProductionData,
  patchProductionData,
  patchProductionDataBySlug,
  adjustProductionDataBySlug,
  productionDataKey,
} from '../../control/productionDataApi';
import {
  revealCue,
  stepSelection,
  takeFace,
  useSpaceMode,
  type PlayoutVerb,
  type SpaceMode,
  type VerbPress,
  inKeys,
  useKeyCap,
} from '../playoutKeys';
import { useProductionOpen } from './useProductionOpen';
import { useRundownHistory } from './useRundownHistory';
import { liveRundownRefusal, RUNDOWN_CHANGED, type RundownSlice } from '../../model/rundownHistory';
import { handOrdered } from '../../model/handOrdered';
import { firstCue, inOrder, walkRows } from '../../model/onlyPressed';
import { asksFirst } from '../../model/askFirst';
import { PANEL_ASKS, CHANGED_HELD, createFirstAsks, firstKey, firstNames, firstQuestion, type FirstAsk, type FirstIo, type FirstPress, type FirstTarget } from '../../control/askFirst';
import { useAskHold, type Asking } from './useAskHold';
import type { SharedOrder } from '../fields/handOrder';
import { foreignTakeRefusal, isForeignGraphic, productionStage } from '../../model/foreignPackage';
import { acceptOutcome, confirmedLines, layerPeers, layerScenes, packageLayerPeers, readOgrafOutcome, type OgrafOutcome } from '../../control/ografOutcome';
import { SpaceModeToggle } from '../SpaceModeToggle';
import { UnorderedSends } from '../UnorderedSends';
import { PREVIEW_EMPTY_LABEL } from '../../control/spaceMode';
import { cueDataRows, hasSideFields, rowsForSide } from '../../control/cueData';
import { groupCueFields } from '../../control/cueFieldGroups';
import { PROFILE_VERSION, pinnedGraphicsOf, pinnedItemsOf, profileIsEmpty, readPublishedProfile, readShowProfile, serializeShowProfile, withGraphicArrange, withPinnedGraphic, withPinnedItem, withPins, type ArrangeEntry, type PinnedItem, type ShowProfile } from '../../model/profile';
import ProductionDataWorkspace, { type TableSwap } from './ProductionDataWorkspace';
import { useGraphicsOnAir } from './useGraphicsOnAir';
import { DataIndicator, DataWaitingNote, OldValuesNote, ownSheetReader, ownSheetReaders } from './SourcesLine';
import ProductionAudienceWorkspace, { useMessageSources } from './ProductionAudienceWorkspace';
import ProductionHostWorkspace from './ProductionHostWorkspace';
import { resultFigureFields } from '../../control/resultStaging';
import { hasAudienceGraphic, useAudienceInbox, useMessagesBackend } from './useAudienceInbox';
import { createSheetInbox } from '../../audience/sheetMessages';
import { designEditedAt, libraryStoreText, loadGraphics, newerLibraryDesign, templateForSavedGraphic, resolveSavedGraphicDoc, updateGraphic } from '../../model/library';
import { describeProductionGate, productionGateFailures } from '../../validation/productionGate';
import { captureLookFromTemplate, loadLooks, type SavedGraphic } from '../../model/packets';
import { adjustScopes, appearanceEquals, effectiveAdjust, isLogoSrc, keptStyleWords, keptWords, MEASURE_PATIENTLY, MEASURE_QUALIFY, measureId, nudgeRange, placedAppearance, placedDesign, withAnchor, type AppliedLooks, type Measurement } from '../../control/cueAdjust';
import { keepGeometry, publishBox } from '../../control/keptGeometry';
import { stampKey, storedBoxes } from '../../control/publishParts';
import { LIVE_BUILD, checksInOffChannel, liveInstanceId } from '../../control/livePath';
import { needsBox } from '../../control/exportAppearance';
import { NO_GEOMETRY, createMeasurer, cueAdjustState, lookAppearance, measured, pendingWrites, placeWaiting, pressAsksOtherwise, takeAppearance, updateAppearance, type GeometryPart, type MeasureJob } from '../../control/adjustGeometry';
import { brandIsNewer, lightPanel, lookExceptions, lookFiles, lookFilesUnpublished, lookFontRef, lookImportedFace, lookLogoFile, lookPanelImported, lookReach, lookStyleContext, lookSentWords, lookToActivate, onAirLookFile, replacedFacesOnAir, replacedLogoOnAir, withLookAssets } from '../../control/productionLook';
import { createPublishedLogoFiles } from '../../control/publishedLogoFiles';
import { asDesignedPatch, assetDataIn, documentStyle, facePickPatch, hasStyle, styleContextFor, styleReach, weightsFor, COLOUR_VARS } from '../../control/cueStyle';
import { FONTS } from '../../model/fonts';
import type { BookAir } from '../../control/cueBook';
import { getCssVariable } from '../../model/cssVars';
import type { PreviewStyle } from './measureCue';
import { measureCue, PHONE_MEASURE_CAP_MS } from './measureCue';
import { clearCueAdjustRow, clearStyleExceptions, editShowLook, promoteCueAdjust, setCueAdjust, setGraphicAdjust, setShowLookApplied, setShowLookLogo, stepAdjust } from '../../model/shows';
import { ADJUST_ROWS, patchWithin, type AdjustPatch, type AdjustRow, type FontRef } from '../../model/adjust';
import CueAdjust from './CueAdjust';
import ProductionLook from './ProductionLook';
import { measuredBox, publishedAdjustOf } from '../../control/hostedAdjust';
import { formerReaders as storedFormerReaders, setFormerReaders as setStoredFormerReaders, setOwnReaderHolds } from '../../model/ownReaderHolds';
import { hasLiveData, ownReaderRemoval, stripLiveData } from '../../control/liveData';
import { canonical } from '../../model/publishedRecord';
import { setSceneAirCues, updateCopyFromLibrary } from '../../model/shows';
import { dropsSentence } from '../../control/addAgainDrops';
import { setCueHandOrdered, setCueSelection, setCueTyped, setCueTypedArgs, setCueTypedValues, setGraphicSounds, setOgrafManifest, setOgrafPlace, type CuePlayback } from '../../model/shows';
import { cueDraftReceiptUnused, forgetOwedCueEdit, keepOwedCueEdit, readOwedCueEdit } from '../../model/owedCueEdit';
import ProductionSounds from './ProductionSounds';
import { soundTopology } from '../../assets/productionSounds';
import {
  arrangeControls,
  continueEvents,
  arrangeFor,
  eventButtons,
  advanceLabel,
  canAdvance,
  hasSteps,
  allControls,
  type ArrangedControls,
  type EventOpeners,
  eventLegality,
  eventOpeners,
  openerOf,
  fieldDescriptors,
  withPressMins,
  withTypedFigures,
  formatMachineState,
  isEventLegal,
  isShowing,
  backTarget,
  pressEnds,
  machineStateNames,
  movedStateNames,
  resetTarget,
  selfClearing,
  adjustedValue,
  movedKeys,
  pressSend,
  type ControlButton,
} from '../../control/controlModel';
import { withLiveLabels } from '../../blocks/controlLabels';
import {
  clearAllCueBatches,
  headsSay,
  logMark,
  headsStillOn,
  controlOutputSeenAt,
  controlShowBySlug,
  followControlLog,
  bootClockReplay,
  bootMonitorReplay,
  hostedControlHistory,
  hostedControlTail,
  hostedTypedFollowReady,
  readControlLog,
  joinPageUrl,
  presenterPageUrl,
  controlPingSeq,
  outputPageUrl,
  publishedLeaseDoor,
  publishedAssetsNow,
  publishedScenesNow,
  readPublishedStamp,
  firstPublishedSources,
  sendControlVerbs,
  sendStopGeneration,
  stillSendingCount,
  stopSending,
  subscribeStillSending,
  untilAnswered,
  libraryGraphicDigests,
  sendsInOrder,
  sentHere,
  copyDigest,
  verbAired,
  verbStale,
  verbsLanded,
  verbsSkipped,
  verbSentItems,
  writePublishedSources,
  readPublishedPanel,
  type ControlEventRow,
  type ControlFollowStatus,
  type ControlSendItem,
  type CuePublished,
  type LiveCueMap,
  announceSaved,
  readLogNow,
} from '../../control/hostedControl';
import { collectionsRefusal } from '../../control/publishedCollections';
import { createCueShare, createSaveWatch, cuesHash, SHARE_GRAPHIC, type CueShare } from '../../control/cueShare';
import { getSyncState, onSyncState, syncNow, syncReadSince } from '../../backend/syncController';
import { getTeamState, refreshTeams, subscribeTeamState, teamReadSince } from '../../backend/teamProductions';
import { reportedSnap, type ReplayItem } from '../../control/outputRecovery';
import { createSendDebts, stoppedError } from '../../control/failedSends';
import { appendLogEntries, autoEntry, describeLogRow, eventLogLabel, noteEntry, type LogEntry } from '../../control/eventLog';
import { fastEventGraphics, needsServerInstant, needsServerInstantAtZero } from '../../control/matchClockWire';
import { type ProgramStageHandle } from './ProgramStage';
import PlayoutMonitors, { type PreviewCompanionFrame, type PreviewSnap } from './PlayoutMonitors';
import type { MultiviewHandle } from './Multiview';
import { useLocalPayload } from './ProgramStage';
import { multiviewCards, multiviewMode, outdatedPoses, outMoved, outRows, poseClock } from '../../control/multiview';
import { composeDocument } from '../../preview/composeDocument';
import { keptDocuments } from '../../preview/keptDocument';
import { previewCompanions } from '../../control/previewScene';
import { isBackendConfigured } from '../../backend/config';
import { partialWritesOn } from '../../backend/partialWrites';
import { useAuthState } from '../auth/useAuthState';
import SignInPrompt from '../auth/SignInPrompt';
import { useSignInCarry } from './useSignInCarry';
import { prepareBring, useBroughtProduction } from './useSignInBring';
import { takePublishOnOpen } from './signInBringNote';
import { BRING_REASON, BRING_TO_PUBLISH_REASON, offersBring } from './bringOnSignIn';
import { followShowRecord } from '../../backend/savedRevision';
import { useAuthUi } from '../auth/authUi';
import ActionLog from './ActionLog';
import { saveAsRun } from './saveAsRun';
import type { AsRunNames } from '../../control/asRun';
import { cueOverflowKeys } from './CueOverflowNote';
import ProductionExportDialog from './ProductionExportDialog';
import { BridgeSection, BrowserSourceRow, CasparRows, DueActions, ObsRows, ObsSceneRows, ObsScenesSection, PanelProblems, RendererRows, VmixRows } from './PlayoutPanel';
import Operate from './Operate';
import Phone, { type PhoneRow } from './Phone';
import PhoneWaiting, { WAIT_CHANGED } from './PhoneWaiting';
import { fillsByName } from './FillMore';
import type { CompactCard } from './LiveCard';
import OperateText from './OperateText';
import { rundownRuns, sceneBeside } from '../../control/operate';
import { dockLink, multiviewLink, operateLink } from './ObsScenesSettings';
import { ProductionLinksDialog } from './ProductionLinks';
import { PlayoutStatusControl } from './PlayoutStatusControl';
import CueRundown, { nameList } from './CueRundown';
import Dashboard, { groupOfOffer, type BoardHandle, type BoardLists, type BoardPreview } from './Dashboard';
import { useDashboard } from './useDashboard';
import { ownColor, type ButtonFacts, type ButtonOffer, type CueFacts } from '../../control/buttonPress';
import { isBoardFolder, putGroup, type PagesEdit } from '../../model/dashboardEdit';
import type { DashboardButton } from '../../model/dashboardPages';
import { readDashboardView } from '../../model/dashboardView';
import { editDashboardPages, makeCueButtons, setDashboard, setOnlyPressed, takeBackDashboard } from '../../model/shows';
import type { MadeStep, NewCue } from '../../model/buttonCue';
import AccountAuthoringGate, { useAccountAuthoring } from '../AccountAuthoringGate';
import ServerDiagnostics from './ServerDiagnostics';
import { CueEndsRow, ProgramAutoChip } from './CueTiming';
import {
  armStands,
  chipLane,
  nextGraphicCue,
  readAuto,
  takesNext,
} from '../../control/cueAuto';
import { createCueArmWire, type CueArmWire } from '../../control/cueArmWire';
import { workerTimeout } from '../../control/workerTicker';
import type { OwedTakes } from '../../control/failedSends';
import { createFolderPlayout, ownOuts, takesInDoubt, type FolderPage, type FolderPlayoutIo } from '../../control/folderPlayout';
import { startCueArmEngine, writeArms, type CueArmEngine, type CueArmEngineIo, type CueArmPage } from '../../control/cueArmEngine';
import { CUE_ARM_RPC } from '../../control/cueArmRpc';
import CueEditor, { useCueView, type CandidatePicker, type CueCandidate, type CueTypedForm, type CueTypedSwitch, type OwnReader } from './CueEditor';
import { actionButtonFor } from './CueActions';
import LiveControls, { type LiveBlockView } from './LiveControls';
import PinStrip from './PinStrip';
import { cardPlays, folderPlayRefusal, pinChips, pinState, playedCues, TAKE_STILL_OUT, type PinChip, type PinMember } from '../../control/pinChips';
import { createDockUpdates, noOfferWords, type WaitingCue } from '../../control/dockUpdate';
import { createPhonePresses, DOCK_CARDS, ON_PHONE, phonePressLine, phoneStopOf, valuesOf } from '../../control/phonePresses';
import { createAirWait } from '../../control/airWait';
import { airQuestion, createPhoneVerbs, phoneHeld, phoneOuting, phoneTaking, type AirAsk, type PhonePage } from '../../control/phoneVerbs';
import { onBeforeAttempt } from '../../control/beforeAttempt';
import { createTakesOut } from '../../control/takesOut';
import { quickControls } from '../../control/quickControls';
import { waitingAt } from '../../control/waitingFigures';
import { GRAPHIC_GONE, ownAction, type QuickGraphic, type QuickRun } from '../../control/quickButton';
import { cueHeldOnAir } from '../../control/madeCueAir';
import { choiceBack, createListAsk, listOffers, listRows, listState, rowPress, rowValues, stagedFields, TABLE_GONE, type Choice, type ListCue, type ListFacts, type SameRow } from '../../control/listButton';
import { eventMoves, liveBlocks, liveNumberFields as liveNumbersOf, liveSelection, pickFields, pickOptions } from '../../control/liveControls';
import ProductionShell from './ProductionShell';
import LiveDock, { type DockSwitchHost, type DockSwitcher } from './LiveDock';
import { pressesUnsettled, reportingLinks, switchQuestion, switchRefusal, type SwitchFacts } from '../../control/dockPick';
import ServerCueEditor from './ServerCueEditor';
import OgrafCueEditor from './OgrafCueEditor';
import FolderEditor from './FolderEditor';
import { isImageAsset } from '../../assets/assetUtils';
import BrandLogo from '../BrandLogo';
import { publishActions, publishFacts, publishedFacts, useProductionPublish } from './useProductionPublish';
import { rundownActions, useRundownAuthoring } from './useRundownAuthoring';
import RemovalQuestion from './RemovalQuestion';
import SampleNameQuestion, { DrawnQuestion, PressQuestion } from './SampleNameQuestion';
import { createChoiceNotice } from '../../control/choiceNotice';
import { rowChosen, rowsRead, asAired, rowsTurned } from '../../model/rowChoice';
import { mixesOf } from '../../control/mixedRows';
import { answerHeld, createMixGate, type HeldPress, type MixAsk, type MixFacts, type MixGateIo } from '../../control/mixGate';
import { createSampleAsks, pressMade, sampleAired, outEndsAsk, sampleMark, sampleNameOf, sampleStands, type SampleAsk, type SampleGateIo, type SampleTarget } from '../../control/sampleName';
import { removalCues } from '../../control/removalAir';
import { partOut } from '../../control/removalRun';
import { useFolderCollapse } from './useFolderCollapse';
import { withCollapse } from '../../model/folderCollapse';
import PlayoutSettingsDialog from '../PlayoutSettingsDialog';
import CueBookDialog from './CueBookDialog';
import KeysDialog from './KeysDialog';
import ViewSettingsDialog from './ViewSettingsDialog';
import { offerPicture, pictureOffered } from '../../model/pictureChoice';
import { PanelDialog, usePanelAnswer } from '../control/PanelControl';
import { PracticeBand, PracticeList } from './PracticePage';
import { createPracticeStart } from '../../control/practiceStart';
import { usePageTitle } from '../../app/pageTitle';
import { AgentBar, AgentRecordDialog, useAgentPass } from './AgentBar';
import { allOutTargets } from '../../control/allOut';
import { PANEL_VERBS, panelClip, rundownPanelRows, type PanelVerb } from '../../control/panelFeedback';
import { declaredForeign, controlsOffAir, graphicControls, panelGraphic, runCapability, type PressDone, type ControlsMachine, type GraphicControls, type PanelGraphic, type PanelOffer } from '../../control/panelActions';
import StopPublishing from './StopPublishing';
import { useTeamsAvailable } from '../teams/useTeamsAvailable';
import { teamShowsStatus } from '../../model/teamShows';
import { announcedExpected, useExpectedOutputs, useLivePresence, useReadinessView } from '../control/OutputHealth';
import { useClientReport } from './useClientReport';
import { useCopyAdoption } from './useCopyAdoption';
import { useHeldPublication } from './useHeldPublication';
import { FOUND_SINCE, NOT_PUBLISHED, publicationWords, WAS_ONLY_HERE } from '../../control/publicationAsk';
import { usePublishDrift } from './usePublishDrift';
import { type PayloadVersion } from '../../control/payloadVersion';
import { clockWords, sceneScopeBehind, stampWithScenes, unwatchedOutputs, type HeldVersion, type PublishedScenes, type ReadyStamp } from '../../control/readiness';
import { commandPathsOf, requestId, type PrepRequest } from '../../control/prepareLive';
import { oldOutputNames } from '../../control/autoPublish';
import { useAutoPublish } from './useAutoPublish';
import { usePublishNewGraphics } from './usePublishNewGraphics';
import { useProductionLookup } from './useProductionLookup';
import { usePublishedMoved } from './usePublishedMoved';
import { otherDesigns } from '../../control/airDesign';
import { newGraphicNames, notOnOutputsWhy, publishChangesDue, sceneAdditions, stampAfterAdd, type SceneChange } from '../../control/additivePublish';
import { createOffOutputs, withoutSettledNote, type OffOutputsPage } from '../../control/offOutputs';
import { casparOutputTarget, describePlayoutStatus, programAir, relevantPlayout, takeTargets, type StatusFacts } from '../../control/playoutStatus';
import { confirmLines, newerRun, pruneOwed, type ConfirmLink, type ConfirmOutput, type Owed } from '../../control/runConfirm';
import { monitorFresh, monitorSaid, outputsPresent, type SelfClearSpecs } from '../../control/selfClear';
import { keptReport, noteMark, noteRun as trackRun, type OutputTrack } from '../../control/runTrack';
import { epochTag, readRun, withoutRun, type RunReport } from '../../control/runReport';
import { gatherBridgeFacts } from '../../control/prepareBridge';
import { loadReadyMemory, saveReadyMemory } from '../../model/readyMemory';
import { usePrepareForLive } from '../control/PrepareForLive';
import type { CountState } from '../../model/countRecovery';
import { isControlCue, isGraphicCue, isServerCue, readLocked, readWanted } from '../../model/controlCue.ts';
import { oscNote, oscRequest, sendIds } from '../../control/oscSend';
import { companionControlOf, companionTake, companionWarning } from '../../control/companionSend';
import { obsSceneControlOf, obsSceneTake } from '../../control/obsSceneSend';
import { httpControlOf, httpTake } from '../../control/httpSend';
import { midiControlOf, midiTake } from '../../control/midiSend';
import { controlBlocker, neverSent, testBlocker } from '../../control/controlSend';
import { cueToSend } from '../../control/practiceCues';
import { deviceRow, practiceList } from '../../control/practiceList';
import { practiceDoor, type PracticeWays } from '../../control/agentPractice';
import { practiceProof } from '../../control/practiceSeal';
import { showOpen } from '../../model/showOpen';
import { said } from '../../control/practiceWords';
import { createPracticeLayer, practisedCues, practisedItems } from '../../control/practiceLayer';
import { openedCue, testAddress, testsNeeded } from '../../model/heldCue';
import OscCueEditor from './OscCueEditor';
import WantedFileEditor from './WantedFileEditor';
import CompanionCueEditor from './CompanionCueEditor';
import ObsSceneCueEditor from './ObsSceneCueEditor';
import HttpCueEditor from './HttpCueEditor';
import { useCompanionLook } from './useCompanionLook';
import { useObsScenes } from './useObsScenes';
import MidiCueEditor from './MidiCueEditor';

/** The draft's browser moments (control/cueDraft.ts): the page hidden or closing, or the account
 *  pausing, saves at once; the account asking for a save flushes. */
const DRAFT_ADAPTERS: CueDraftAdapters = {
  onPageHide: (run) => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') run(true);
    };
    const going = (event: PageTransitionEvent) => run(true, !event.persisted);
    const pausing = () => run(false);
    window.addEventListener('noacg-account-authoring-pausing', pausing);
    window.addEventListener('pagehide', going);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('noacg-account-authoring-pausing', pausing);
      window.removeEventListener('pagehide', going);
      document.removeEventListener('visibilitychange', hidden);
    };
  },
  // Shown again: visible after hidden, or restored from the back-forward cache.
  onPageShown: (run) => {
    const shown = () => {
      if (document.visibilityState === 'visible') run();
    };
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) run();
    };
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', shown);
    return () => {
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', shown);
    };
  },
  onFlushAsked: (run) => {
    window.addEventListener('noacg-account-authoring-flush', run);
    return () => window.removeEventListener('noacg-account-authoring-flush', run);
  },
  // A control whose press sends before it saves (live-publishing W1) is marked `data-sends-first`.
  // Captured on the window, so the draft hears it before the focus moves and before any handler.
  onSendsFirstPress: (run) => {
    // A mouse press moves the focus while its button is down. A touch or pen press moves it after
    // the pointer is up, with the click the tap makes, so it ends at that click (or 1 s on, if the
    // tap makes none).
    let late: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(late);
      run(false);
    };
    const down = (e: PointerEvent) => {
      clearTimeout(late);
      run(e.target instanceof Element && e.target.closest('[data-sends-first]') !== null);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return end();
      clearTimeout(late);
      late = setTimeout(end, 1000);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('click', end, true);
    window.addEventListener('blur', end);
    return () => {
      clearTimeout(late);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('click', end, true);
      window.removeEventListener('blur', end);
    };
  },
};
/** The page's own clock (ms). */
const pageClock = () => performance.now();
/** Where an item and a Play-through folder play, for the Take refusals and the server verbs. */
const PLAYOUT_SLOTS: SlotRules = { itemSlot, folderSlot };
/** The Bridge watch's browser half (control/bridgeWatch.ts): the link, storage, timers and the tab. */
const BRIDGE_IO: BridgeWatchIo = {
  loadSettings: loadPlayoutSettings,
  configured: playoutConfigured,
  readable: stateReadable,
  subscribeTargetStatus,
  readState,
  readVmixPlayers,
  bridgePaired,
  readObsCues,
  readOgrafPlaces,
  listLibrary,
  listVmixMedia,
  vmixMediaRevision: vmixMediaFolderRevision,
  watchPlayoutPairing,
  syncStudio,
  rememberOutput: (showId, target) => saveReadyMemory(showId, { ...loadReadyMemory(showId), casparOutput: target }),
  loadedOutput: (showId) => loadReadyMemory(showId).casparLoaded ?? null,
  keepLoaded: (showId, next) => {
    const memory = loadReadyMemory(showId);
    return JSON.stringify(memory.casparLoaded ?? null) === JSON.stringify(next ?? null) || saveReadyMemory(showId, { ...memory, casparLoaded: next ?? undefined });
  },
  // Held by one tab of this browser at a time (Web Locks), control/webLockLead.ts.
  lead: (key) => webLockLead(navigator.locks, pageName(key)),
  every: (ms, run) => {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  },
  onVisible: (run) => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  },
  now: () => Date.now(),
  hidden: () => document.visibilityState === 'hidden',
  cutOff: () => bridgeWindowMissing(loadPlayoutSettings().agentUrl),
  onCutOff: watchBridgeWindows,
  onHidden: (run) => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') run();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  },
};

/**
 * THE PLAYOUT DASHBOARD (route `#/production/<id>`) — the surface an operator runs a production
 * from. Its design contract is **docs/PLAYOUT_DASHBOARD.md**; the hosted control page and the
 * exported controller render the same one, and a change here that is not in that doc is a
 * divergence.
 *
 * The job, in one line: **choose a cue → look at it on PREVIEW → TAKE**. Selecting a cue in the
 * rundown IS the preview gesture; nothing about it touches air. Take airs what is on preview.
 *
 * Two monitors, both real: PREVIEW composes the selected cue's graphic locally and settles the
 * cue's values into it; PROGRAM is the actual output renderer (ProgramStage), fed every command
 * that reaches air — this operator's and, on a published production, everyone else's off the
 * shared log.
 *
 * Every graphic is a LAYER holding its OWN on-air cue, so several are up at once and Take never
 * clears another layer. That is why `liveCue` is a MAP and why every verb but Take addresses the
 * selected cue's layer. The layer is a NUMBER the operator types (§5), defaulting to 20.
 */
/** A production with no folders, as one stable empty list. */
const NO_FOLDERS: readonly ShowFolder[] = [];
const DIALOG_FAULT = 'This dialog stopped working.';
/** A hardware panel runs every panel verb here (docs/work-specs/hardware-panel-control/spec.md D5). */
const PRODUCTION_PANEL_VERBS: ReadonlySet<PanelVerb> = new Set<PanelVerb>(PANEL_VERBS);
/** The clip clock as a panel counts it, read at a publish: the store's times are the page's
 *  `performance.now()`, the panel's are wall-clock milliseconds (protocol.md §7.4). */
const panelClipNow = (store: ServerPlayoutStore, items: readonly PlayoutItem[], cues: readonly ShowCue[]) =>
  panelClip(clipClock(store.ownership.get(), store.timing.get(), items, cues, performance.now()), Date.now());

/** This machine's clock (ms): what timed cues count in, and when the log last took a send. */
const wallClock = () => Date.now();
/** The unpublished timed-cue engine's browser half (control/cueArmEngine.ts): the time it counts in,
 *  this machine's own (docs/RUNDOWN_AUTOMATION_PLAN.md §2.0), its timer and the tab. */
const CUE_ARM_IO: CueArmEngineIo = {
  wallClock,
  setTimer: (run, ms) => window.setTimeout(run, ms),
  clearTimer: (timer) => window.clearTimeout(timer as number),
  onVisible: BRIDGE_IO.onVisible,
};

/** A folder's Take's browser half (control/folderPlayout.ts): the clock a server take is stamped with. */
const FOLDER_IO: FolderPlayoutIo = { now: () => performance.now(), later: workerTimeout };
/** Where this tab keeps One-by-one steps that stand on an OSC cue, per production (folderPlayout
 *  `io.oscSteps`): session storage, so a reload keeps it and another tab does not see it. */
const oscStepStore = (showId: string): NonNullable<FolderPlayoutIo['oscSteps']> => {
  const key = `spx-gfx-osc-steps:${showId}`;
  return {
    load: () => {
      try {
        const raw: unknown = JSON.parse(pageSession().getItem(key) ?? '{}');
        return raw && typeof raw === 'object' ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
      } catch {
        return {};
      }
    },
    save: (steps) => {
      try {
        if (Object.keys(steps).length) pageSession().setItem(key, JSON.stringify(steps));
        else pageSession().removeItem(key);
      } catch {
        // Storage refused: the step is kept in memory only, as it was before.
      }
    },
  };
};
/** One stop per playout session (#2655 R3), aborted when that session ends. */
const sessionStops = new WeakMap<PlayoutSession, AbortController>();
function stopOf(session: PlayoutSession): AbortController {
  let stop = sessionStops.get(session);
  if (!stop) sessionStops.set(session, (stop = new AbortController()));
  return stop;
}

/** Which OSC cues each folder owes an On Out message, kept for this tab per production (folderPlayout
 *  `io.oscSent`), so an Out after a reload still brings the lights back. */
const oscSentStore = (showId: string): NonNullable<FolderPlayoutIo['oscSent']> => {
  const key = `spx-gfx-osc-sent:${showId}`;
  return {
    load: () => {
      try {
        const raw: unknown = JSON.parse(pageSession().getItem(key) ?? '{}');
        if (!raw || typeof raw !== 'object') return {};
        return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every((id) => typeof id === 'string')));
      } catch {
        return {};
      }
    },
    save: (sent) => {
      try {
        if (Object.keys(sent).length) pageSession().setItem(key, JSON.stringify(sent));
        else pageSession().removeItem(key);
      } catch {
        // Storage refused: kept in memory only.
      }
    },
  };
};
/** The operator's Stop sending: every press of this page still out, an All out included (#2656). */
const stopEverySend = () => stopSending();
/** THE COST MEASUREMENT ONLY (e2e/instruments/multiview-cost.ts, obs-scene-operations AC-5): a dev
 *  or e2e build can be told, per tab, to draw PROGRAM where the multiview would be, so the same show
 *  is measured with the grid closed. A production build never reads it. */
const MEASURE_GRID_OFF =
  (import.meta.env.DEV || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__)) &&
  typeof sessionStorage !== 'undefined' &&
  sessionStorage.getItem('noacg-measure-multiview-off') === '1';

/** A page whose clock stood still this long was asleep. */
const SLEPT_MS = 10_000;
/** The Live dock's presses read the clock and set timers through this (control/dockPress.ts). */
const DOCK_PRESS_IO = { now: () => Date.now(), setTimeout: (run: () => void, ms: number) => window.setTimeout(run, ms), clearTimeout: (t: unknown) => window.clearTimeout(t as number) };
/** The verbs' browser half (control/graphicVerbs.ts): the wire's doors, the press rules of
 *  control/controlModel.ts (which Node cannot load), the clock and the bound presses' timer. */
const GRAPHIC_VERB_IO: GraphicVerbIo = {
  sendControlVerbs,
  verbStale,
  verbAired,
  verbsLanded,
  verbsSkipped,
  verbSentItems,
  headsSay,
  logMark,
  headsStillOn,
  adjustedValue,
  movedKeys,
  pressSend,
  nameList,
  now: wallClock,
  stopGeneration: sendStopGeneration,
  stopSending,
  sendsInOrder,
  sentHere,
  graphicLog: async (slug, graphic) => (await readControlLog(slug, { after: null, graphic }))?.rows ?? null,
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};
/** In place of Play on the phone page, for a cue the computer has to keep up to date. */
const ON_COMPUTER = 'Use the computer';
/** What a published production's wire calls (control/sessionWire.ts): the backend's, and the timer. */
const SESSION_WIRE_IO: SessionWireIo = {
  controlShowBySlug,
  untilAnswered,
  bootClockReplay,
  bootMonitorReplay,
  hostedControlTail,
  hostedControlHistory,
  newestMarkerRow,
  followControlLog,
  controlOutputSeenAt,
  controlPingSeq,
  createCueArmWire,
  appendLog: appendLogEntries,
  armRpc: CUE_ARM_RPC,
  setInterval: (run, ms) => setInterval(run, ms),
  clearInterval: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
  setTimeout: (run, ms) => setTimeout(run, ms),
};

/**
 * A SESSION PART DRAWN AT REACT'S ORDINARY PACE: a subscription in an effect sets page state, so a
 * write from async code renders when React's scheduler next runs, as the page state it replaced
 * did, and not synchronously as `useStorePart` would (the `folderMemory` note says what that broke).
 * The page only reads what this returns; the part's folds are its writers. `select` is a module
 * function, so the subscription never restarts for it; an unchanged selection renders nothing.
 */
function usePacedPart<T, S>(part: StorePart<T>, select: (value: T) => S): S {
  const [value, setValue] = useState(() => select(part.get()));
  useEffect(() => {
    const read = () => setValue(() => select(part.get()));
    read();
    return part.subscribe(read);
  }, [part, select]);
  return value;
}
/**
 * State whose writers often answer "unchanged" - a monitor's once-a-second report. An updater that
 * returns its previous value still makes React call the page before bailing out whenever the fiber
 * holds a finished update's lane, so a report that changed nothing rendered the whole page (#3660).
 * This judges each update against the last value set and enqueues only a real change: by identity,
 * so an updater still answers `prev` for "unchanged". For data values only, never a function.
 */
function useQuietState<T>(initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState(initial);
  const latest = useRef(value);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const resolved = typeof next === 'function' ? (next as (prev: T) => T)(latest.current) : next;
    if (Object.is(resolved, latest.current)) return;
    latest.current = resolved;
    setValue(resolved);
  }, []);
  return [value, set];
}
/**
 * WHAT THE PAGE DRAWS OF THE DRAFT, AND NOTHING MORE (production-page refactor D12). The answer
 * is `draw`, called in the render from the render's own inputs, and remembered; a draft write
 * renders the page only when `draw`, with the newest inputs, answers something else, compared by
 * value. Typing into a field that already differs from air redraws the editor, the rundown and
 * PREVIEW, which subscribe to the draft themselves, and not the page.
 */
interface DrawnDraft {
  /** The edited cue's unsent fields, and the on-air cues with any (control/cueDraft.ts). */
  unsent: { fields: string[]; cues: string[] };
  /** Typed values waiting to air (E2.1): the edited cue's keys, and the on-air cues with any. */
  typed: { editing: string[]; cues: string[] };
  /** The countdown chip's cue label, as typed. */
  chipLabel: string | null;
  /** Place and size waiting to air (playout adjustments): on the edited cue, and the on-air cues. */
  place: { editing: boolean; cues: string[] };
  /** The pinned cues whose Play would air a graphic without what it needs (#4831), and what is missing. */
  empty: Record<string, string>;
}
/** `also`: another part the drawing reads (what the page measured, `geometry`), so a measurement
 *  after a keystroke renders the page only when what it draws reads differently. */
function useDrawnDraft(part: StorePart<DraftPart | null>, also: StorePart<unknown>): (draw: () => DrawnDraft) => DrawnDraft {
  const latest = useRef<(() => string) | null>(null);
  const drawn = useRef('');
  const [, redraw] = useState(0);
  useEffect(() => {
    const check = () => {
      if (latest.current && latest.current() !== drawn.current) redraw((n) => n + 1);
    };
    check();
    const off = [part.subscribe(check), also.subscribe(check)];
    return () => off.forEach((stop) => stop());
  }, [part, also]);
  return (draw) => {
    const answer = draw();
    latest.current = () => JSON.stringify(draw());
    drawn.current = JSON.stringify(answer);
    return answer;
  };
}
const wholePart = <T,>(value: T) => value;
/** The cue's text as it is typed, for an editor that takes it as a prop (home/ServerCueEditor): this
 *  child redraws with the draft, the page does not (production-page refactor D12). */
function DraftView({ draft, cue, children }: { draft: Pick<CueDraft, 'part'>; cue: ShowCue; children: (view: CueText) => ReactNode }) {
  return <>{children(useCueView(draft, cue))}</>;
}
const liveCueOf = (air: AirPart) => air.liveCue;
/** When each graphic was last taken: with `liveCue`, a Ready confirm's key (control/sceneReady.ts). */
const tookAtOf = (air: AirPart) => air.tookAt;
const selfClearedOf = (air: AirPart) => air.selfClear?.cleared;
const airSinceOf = (air: AirPart) => air.since;
const markerWaitsOf = (air: AirPart) => air.selfClear?.waits;

/** The Live candidate menu's people per tree and recipe, so a render that did not change the tree
 *  reads them again rather than walking and sorting the collection. */
const listedPeople = new WeakMap<object, Map<string, ReturnType<typeof collectionEntities>>>();
function entitiesIn(recipe: CollectionRecipe, tree: object): ReturnType<typeof collectionEntities> {
  let byRecipe = listedPeople.get(tree);
  if (!byRecipe) listedPeople.set(tree, (byRecipe = new Map()));
  const key = JSON.stringify(recipe);
  if (!byRecipe.has(key)) byRecipe.set(key, collectionEntities(recipe, tree));
  return byRecipe.get(key)!;
}
const airedOf = (air: AirPart) => air.aired;
/** The Take button's next meaning after each press that acts on what it stands for (control/takeTurned.ts).
 *  A press that names its own cue is judged by that cue (`askedPress`). */
const LEADS_TO = new Map<string, 'on' | 'off'>([
  ['out', 'off'], ['out-and-stage', 'off'], ['all-out', 'off'], ['folder-out', 'off'], ['folder-out-and-stage', 'off'],
  ['folder-take', 'on'], ['folder-step', 'on'],
]);
const clocksOf = (air: AirPart) => air.clocks;
const speakingOf = (air: AirPart) => air.speaking;
const NO_LOOKS: AppliedLooks = {};
/** The unsent entry a waiting place-and-size change adds: no field has this id. */
const PLACE_UNSENT = '@place';
/** How long Publish waits for the adjusted cues to be measured. */
const PUBLISH_MEASURE_CAP_MS = 8_000;
const looksOf = (air: AirPart) => air.looks ?? NO_LOOKS;
const logosOf = (air: AirPart) => air.logos;
/** A point from a page of buttons that the shared data has not taken by then is given up (quick-rules.md Q5). */
const POINT_LIMIT_MS = 10_000;
const NO_TYPED_AIR: NonNullable<AirPart['typedAired']> = {};
/** No Presence: PREVIEW asks no output whether it reads typed data. */
const NO_PRESENCE = { showId: null, status: 'joined', peers: [] } as const;
const typedAiredOf = (air: AirPart) => air.typedAired ?? NO_TYPED_AIR;
/** What the background measurer composes for one cue. */
interface MeasureInput {
  template: SpxTemplate;
  values: Record<string, string>;
  /** The type and colour the cue airs in (phase 2), applied before the settle. */
  style: PreviewStyle | null;
}
/** Both background measurers compose a cue through measureCue. */
const MEASURE_IO = { measure: (input: unknown) => measureCue((input as MeasureInput).template, (input as MeasureInput).values, (input as MeasureInput).style) };
/** The phone page's: it has no PREVIEW that would measure the cue again (control/cueAdjust.ts). */
const PHONE_MEASURE_IO = { measure: (input: unknown) => measureCue((input as MeasureInput).template, (input as MeasureInput).values, (input as MeasureInput).style, MEASURE_PATIENTLY, PHONE_MEASURE_CAP_MS) };
const bootLiveOf = (air: AirPart) => air.bootLive;
const entriesOf = (log: LogPart) => log.entries;

/** A Sheet source's reader lease and memory, shared by this browser's tabs (control/sheetSource.ts).
 *  Runtime state like the live tree: localStorage, never the show record. */
const SHEET_LEASE_KEY = 'spx-gfx-sheet-reader:';
/** How soon a published production's sources are written again after a write failed. */
const SOURCES_RETRY_MS = 10_000;
function readSheetLease(key: string): SheetLease | null {
  try {
    const raw = pageLocal().getItem(SHEET_LEASE_KEY + key);
    return raw ? (JSON.parse(raw) as SheetLease) : null;
  } catch {
    return null;
  }
}
function writeSheetLease(key: string, lease: SheetLease): boolean {
  try {
    pageLocal().setItem(SHEET_LEASE_KEY + key, JSON.stringify(lease));
    return true;
  } catch {
    // Quota or a private-mode refusal: the reader keeps its lease in memory and still reads.
    return false;
  }
}

/** A source's reader as the page builds it: its id, kind and config, and whether it feeds Messages. */
/** One pool graphic's machine and fields, parsed once per pool resolution: what the activity feed
 *  names, what Next asks, and what a pinned block draws and greys by. */
interface PoolMachine extends ControlsMachine {
  js: string;
  /** The press each greyed button waits for (controlModel `eventOpeners`). */
  openers: EventOpeners;
  /** Where ⟲ Reset snaps it (controlModel `resetTarget`). */
  resetTo: Record<string, string> | null;
  stateNames: Record<string, Record<string, string>>;
  /** An imported OGraf package's declared step count when it has steps to go to (-1: only it knows). */
  steps: number | null;
}
/** The machine of no graphic. */
const NO_MACHINE: Pick<PoolMachine, 'buttons' | 'legality' | 'resetTo' | 'stateNames'> = { buttons: [], legality: {}, resetTo: null, stateNames: {} };

/** The steps an operator can go to on an imported package, or null: none declared, one held step, or
 *  a graphic of ours, whose steps are its state machine's. */
const packageSteps = (template: Pick<SpxTemplate, 'foreign' | 'ograf'>): number | null => {
  if (!isForeignGraphic(template)) return null;
  const count = declaredSteps((template.ograf?.manifest as { stepCount?: unknown } | undefined)?.stepCount);
  return count !== null && (count > 1 || count === -1) ? count : null;
};

/** What a published production's sources write carries (control/hostedControl.ts `writePublishedSources`). */
type PublishedSources = Pick<Show, 'bindings' | 'sources' | 'collections'>;
type ReaderPlan = [
  string,
  Pick<SheetShowSource, 'kind' | 'config'> | Pick<FeedShowSource, 'kind' | 'config'> | Pick<FileShowSource, 'kind' | 'config'> | Pick<NoacgReadSource, 'kind' | 'config'>,
  boolean,
];

/**
 * `dock`: the same page drawn as the LIVE DOCK, a 300 px column for an OBS Custom Browser Dock
 * (docs/work-specs/obs-scenes/spec.md OS6 K1). Every hook, session and wire runs as on the full
 * page; only the render at the end differs. `dockSwitch`: opened from the permanent link (bare
 * `#/dock`, obs-scene-operations AC-9), the dock can switch production; the page judges the switch
 * (control/dockPick.ts) and the host performs it.
 *
 * `operate`: the same page drawn for running the show from its scenes (./Operate.tsx). It airs as this
 * page does and leaves the preparing to it: it publishes nothing and answers no panel, so it can stay
 * open beside a production page.
 *
 * `phone`: the same page drawn for a phone (./Phone.tsx, docs/work-specs/phone-page/spec.md), with only
 * what was pinned. Like Operate it publishes nothing and answers no panel; besides, it reads no source,
 * ends no timed cue and sends nothing on its own, because a phone comes and goes.
 */
export default function ProductionPage({ id, sub, obs = false, dock = false, operate = false, phone = false, dockSwitch }: { id: string; sub?: ProductionSub | null; obs?: boolean; dock?: boolean; operate?: boolean; phone?: boolean; dockSwitch?: DockSwitchHost }) {
  /** Preparing the production and answering panels are the production page's (and the dock's). */
  const runsOnly = operate || phone;
  /** The cards' presses run under the phone page's limit and are drawn without tools (obs-scene-operations AC-11). */
  const compact = phone || dock;
  useProductionOpen();
  const navigate = useRouter((s) => s.navigate);
  const goBack = useRouter((s) => s.goBack);
  /** The changes announced before the first read, taken with it. */
  const [readAt] = useState(dataChangeCount);
  /** The first read missed a change (below), and the page draws the one that replaced it. */
  const readLate = useRef(false);
  const [readAgain, setReadAgain] = useState(false);
  // The mutators return the fresh list — holding it in state (the ControlPanel pattern) keeps
  // an edit from re-parsing every store on every render.
  const [shows, setShows] = useState<Show[]>(() => loadShows());

  /**
   * ANOTHER TAB CHANGED THIS PRODUCTION - re-read it.
   *
   * The workspaces open in their own browser tab, so the ordinary case is now two tabs on one
   * production: the bank is typed on Data over there and loaded into a cue over here. The
   * durable store keeps their MIRRORS honest across tabs (model/durableStore.ts announces every
   * landed write), but a mirror nobody re-reads changes nothing on screen - this surface seeded
   * `shows` once and would go on offering a rundown with no data rows in it.
   *
   * Deliberately a RE-READ of the record and nothing else. The cue DRAFT, the selection and the
   * playhead are this tab's own state and are untouched, so a table appearing in the other tab
   * cannot move what this operator is holding. Re-reading after this tab's OWN write is
   * harmless: it reads back what it just wrote.
   */
  /** Bumped only by this page's own-reader migration (data-sources C6). `library` feeds the monitors,
   *  the measurer and the pool machines, so a library edit elsewhere must not move it: a new identity
   *  rebuilds the program payload and restarts the monitor under the operator. */
  const [libraryRev, setLibraryRev] = useState(0);
  /** Bumped when the stored library moves (a library edit here or in another tab, a sync pull), for
   *  "Newer design in library", Update and the pickers only. What plays is the production's copy,
   *  never this. */
  const [designLibraryRev, setDesignLibraryRev] = useState(0);
  /** The stored library as `designLibrary` read it, by reference. */
  const libraryText = useRef<ReturnType<typeof libraryStoreText>>(null);
  useEffect(() => {
    // The library is read again only when it moved (by reference, no parse), so a cue save costs
    // nothing here and a library edit reaches "Newer design in library" (live-publishing O4).
    const followLibrary = () => { if (libraryStoreText() !== libraryText.current) setDesignLibraryRev((n) => n + 1); };
    const onDataChanged = () => {
      setShows(loadShows());
      followLibrary();
    };
    followLibrary(); // a change between the render and this effect
    // The production page, Operate or dock left as this one opened saves what was still typed there
    // after this page's first read: without this a Take here sends the value before it (#4609).
    if (dataChangeCount() !== readAt) {
      setShows(loadShows());
      readLate.current = true;
      setReadAgain(true);
    }
    window.addEventListener('spx-data-changed', onDataChanged);
    return () => window.removeEventListener('spx-data-changed', onDataChanged);
    // The first read is one per page, and a production has its own page (App.tsx).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read only on this page's own-reader migration
  const library = useMemo(() => loadGraphics(), [libraryRev]);
  // Apart from `library`, so fresh choices never replace the identity running monitor frames hold.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read only when the stored library moved
  const designLibrary = useMemo(() => { const list = loadGraphics(); libraryText.current = libraryStoreText(); return list; }, [libraryRev, designLibraryRev]);
  const show: Show | null = shows.find((s) => s.id === id) ?? null;
  usePageTitle(show?.name || 'Production');

  const backendConfigured = isBackendConfigured();
  const { needsSignIn, status: authStatus, user } = useAuthState();
  // The Live dock runs in OBS's own browser: an edit saved from another browser reaches it only
  // from the server, so it follows its record there (#3377), and so does Operate, whose operator
  // may sit at another computer, and the phone page. The re-read above draws what arrives.
  // Signed in only: the saved record is the account's, and a signed-out dock reads nothing an
  // account alone may read (e2e/configured/anonymous.spec.ts). One follow per account.
  const followAs = (dock || runsOnly) && backendConfigured && authStatus === 'signed-in' ? (user?.id ?? null) : null;
  useEffect(() => (followAs ? followShowRecord(() => loadShows().find((s) => s.id === id) ?? null) : undefined), [followAs, id]);
  const readShows = useCallback(() => setShows(loadShows()), []);
  const lookup = useProductionLookup({ id, hasShow: !!show, backendConfigured, authStatus, onFound: readShows });
  const replaceRoute = useRouter((s) => s.replace);
  const openCarried = useCallback((made: string) => {
    setShows(loadShows());
    replaceRoute({ view: 'production', id: made });
  }, [replaceRoute]);
  useSignInCarry({ routeId: id, show, backendConfigured, authStatus, user, lookedUp: lookup.status === 'unknown', open: openCarried });
  const [accentPreview, setAccentPreview] = useState<{ productionId: string; cueId: string; color: string } | null>(null);
  /** The account's "Use CasparCG in new productions": it decides the CasparCG switch of a new
   *  production until the operator sets it (model/outputSetup.ts), so only a production whose
   *  output was never set asks for it. Undefined until it has answered; null for no default. */
  const [accountCaspar, setAccountCaspar] = useState<boolean | null | undefined>(undefined);
  const wantsAccountDefault = wantsAccountOutputDefault(show?.outputSetup);
  useEffect(() => {
    setAccountCaspar(undefined);
    if (!user?.id || !wantsAccountDefault) return;
    let alive = true;
    void readDefaultOutput(user.id).then((r) => {
      if (alive) setAccountCaspar(accountCasparDefault(r.setup));
    });
    return () => {
      alive = false;
    };
  }, [user?.id, wantsAccountDefault]);
  const teamsOn = useTeamsAvailable();
  /** The teams this account is in: the dock names a team production's team (obs-scene-operations AC-1).
   *  The list alone, so a team save's state flipping does not render the page. */
  const teamList = useSyncExternalStore(subscribeTeamState, () => getTeamState().teams, () => getTeamState().teams);
  const openSignIn = useAuthUi((s) => s.openSignIn);
  const signInOpen = useAuthUi((s) => s.signInOpen);
  /** Opened by a link that leads to the OBS steps. Once: a reload shows the page as ever. */
  const [toObs] = useState(obs);
  useEffect(() => {
    if (obs) useRouter.getState().replace({ view: 'production', id });
  }, [obs, id]);
  const publishState = useProductionPublish({ authStatus, signInOpen, panelOpen: toObs });
  const {
    statusOpen, setStatusOpen, linksOpen, setLinksOpen, busy, publishing, copied, nameDraft, setNameDraft, nameNote,
    setNameNote, renamedFrom, setRenamedFrom, setReplaceAsk, vmixReplace, setVmixReplace, slotBusy,
  } = publishState;

  const [note, setNote] = useState<string | null>(null);
  const noteNow = useRef(note);
  noteNow.current = note;
  const [exportOpen, setExportOpen] = useState(false);
  /** The header's Playout settings dialog (components/PlayoutSettingsDialog.tsx). Closing it bumps
   *  `playoutSettingsRev`, which re-reads the settings for the connection poll below. */
  const [playoutSettingsOpen, setPlayoutSettingsOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const caps = { take: useKeyCap('verb:take'), retake: useKeyCap('verb:retake'), update: useKeyCap('verb:update'), next: useKeyCap('verb:next'), out: useKeyCap('verb:out') };
  const [cueBookOpen, setCueBookOpen] = useState(false);
  /** What is on air and which folders run, for the cues in a spreadsheet, asked right before the write. */
  const bookAirRef = useRef<() => BookAir>(() => ({ cues: null, folders: new Set() }));
  const bookAir = useCallback(() => bookAirRef.current(), []);
  const [picture, setPicture] = useState(pictureOffered);
  const [normalizeOpen, setNormalizeOpen] = useState(false);
  const [lockedOpen, setLockedOpen] = useState(false);
  const [playoutSettingsRev, setPlayoutSettingsRev] = useState(0);
  /** Draws the page again for the Bridge's OBS switch; the Bridge's polls do not start over for it. */
  const [, setObsOutputRev] = useState(0);
  const [obsOutputBusy, setObsOutputBusy] = useState(false);
  const [vmixMediaRev, setVmixMediaRev] = useState(vmixMediaFolderRevision);
  /** Whether a Bridge is paired and a server named - what the header's Playout control shows
   *  before any answer comes back. Re-read with the rev, on the dialog's close. */
  const [playoutIsConfigured, setPlayoutIsConfigured] = useState(() => playoutConfigured(loadPlayoutSettings()));
  // THE KIT WIZARD'S EXPORT DOOR (templateStore `pendingProductionExport`): a kit is exported
  // without the editor ever opening, and the target picker + validation gate it needs are this
  // page's own dialog - so the wizard asks for that surface instead of growing a second one.
  // One-shot, and cleared as it is read, like every other `pending*` in the store.
  useEffect(() => {
    const pending = useTemplateStore.getState().pendingProductionExport;
    if (!pending || pending !== id) return;
    useTemplateStore.setState({ pendingProductionExport: null });
    setExportOpen(true);
  }, [id]);
  /** All out is on its way and the server's heads have not yet said each graphic is off (AC-13). */
  const [clearing, setClearing] = useState(false);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(() => openingCue(id));
  useEffect(openedOnCue, []);
  /**
   * THE FOLDER ROW the cursor is on, when it is on one (docs/CLIP_PLAYBACK_PLAN.md §6.6, phase 4):
   * beside `selectedCueId`, never in it. While it is set and its folder is there, SPACE, TAKE and Out
   * act on the folder and `selectedCue` reads null, so every cue verb stands down by its null path;
   * `selectedCueId` keeps the folder's first cue, so the cursor stays where the folder stood if it goes.
   */
  const [selectedFolderRow, setSelectedFolderRow] = useState<{ folderId: string; rowId: string } | null>(null);
  const authoring = useRundownAuthoring({ id, userId: user?.id });
  /** The Take that would air our own sample name, until it is answered (control/sampleName.ts, #5073). */
  const [sampleAsk, setSampleAsk] = useState<SampleAsk | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one per production
  const sampleAsks = useMemo(() => createSampleAsks(), [id]);
  /** The press that would leave two rows of one table on air, until it is answered (control/mixGate.ts, #5387). */
  const [mixAsk, setMixAsk] = useState<MixAsk | null>(null);
  const [mixGate] = useState(createMixGate);
  /** The line of a cue that asks first (control/askFirst.ts), until it is answered. */
  const [firstAsk, setFirstAsk] = useState<FirstAsk | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one per production
  const firstAsks = useMemo(() => createFirstAsks(), [id]);
  /** The key of the press that our sample name's question holds back, when that press asked first. */
  const sampleFirst = useRef<string | null>(null);
  const asking = useRef<Asking>({ ids: [], key: () => undefined });
  const askHold = useAskHold(asking, firstAsks.let, () => setNote(CHANGED_HELD));
  /** The page's dispatcher as this render has it, for a key held since an earlier one. */
  const verbNow = useRef<((key: PlayoutVerb, press?: VerbPress) => unknown) | null>(null);
  const { rangeIds, setRangeIds, setRangeEnd, rundownNote, setRundownNote, rundownFeedback, refreshingRundown } = authoring;
  /**
   * THE CUE ON PREVIEW in the 'preview-then-take' SPACE mode (docs/PLAYOUT_DASHBOARD.md §2,
   * "Two Space modes"). In 'take' mode the selection IS the preview and this is unused; in the
   * other mode the selection is only a cursor and SPACE is what puts a cue here. Page state,
   * never stored: PREVIEW is a check of what is about to air, and a check does not survive a
   * reload. A FOLDER goes there too, standing for what its Take airs (issue #3381).
   */
  const [staged, setStaged] = useState<{ kind: 'cue' | 'folder'; id: string } | null>(null);
  const [chosenSpaceMode, setSpaceMode] = useSpaceMode();
  // Operate has no Space key: the cue picked there is the one on PREVIEW.
  const spaceMode = operate ? 'take' : chosenSpaceMode;
  /** Operate's picked scene, or the Program card. */
  const [operateSceneId, setOperateSceneId] = useState<string | null>(null);
  const [operateJump, setOperateJump] = useState(0);
  /** Which cue the editor is pointed at: the one on PREVIEW (the default — edits air on Take),
   *  or the one already ON AIR on that layer, where ✎ Update pushes edits live (§2). */
  const [editTarget, setEditTarget] = useState<'preview' | 'air'>('preview');
  /** Per cue, the last data row loaded into it (`datasetId:rowId`) — what Load next row advances from. */
  const [lastLoaded, setLastLoaded] = useState<Record<string, string>>({});
  /** The table a file last replaced on the Data tab, for its Undo (#5421). */
  const [tableSwap, setTableSwap] = useState<TableSwap | null>(null);
  /** Which side of a two-team board the next data-row load fills. */
  const [loadSide, setLoadSide] = useState<'A' | 'B'>('A');

  /**
   * PUBLISHED (phase 2, migration 0075): the same countdowns, kept by the database so every
   * operator page and every reload counts the same second, and run by control/cueArmWire.ts on
   * every page that follows the log. `armsServer` says whether this production's backend keeps
   * them: `missing` on a server without 0075, where a published production does not time its cues.
   */
  const armWire = useRef<CueArmWire | null>(null);
  const [armsServerState, setArmsServer] = useState<'pending' | 'on' | 'missing'>('pending');
  /** What this page believes is up on the PLAYOUT SERVER (control/serverPlayout.ts says what
   *  it is and why the slot is remembered), in the store's OWNERSHIP part, with what the server
   *  itself reports (control/serverState.ts). One store per page, so it lives exactly as long as
   *  the state it replaced. The page never reads the TIMING part: a clock ticking twice a second
   *  must not re-render the whole surface (control/serverPlayoutStore.ts) - the clip clock and the
   *  rows' remaining times subscribe to it themselves. */
  const [serverPlayout] = useState(createServerPlayoutStore);
  /** This production's playout session (control/playoutSession.ts): one per production id, ended
   *  when the id changes or the page goes. The route already keys the page by production
   *  (src/App.tsx), so in practice that is the unmount. The end waits one task and a re-run of the
   *  effect cancels it: StrictMode's extra cleanup in development (src/main.tsx) must not end the
   *  session, because effects that never restart (the log follower) keep the one they first saw. */
  const session = useMemo(() => createPlayoutSession(id), [id]);
  /** The logo files the outputs hold (control/publishedLogoFiles.ts, #4824). */
  const logoFiles = createPublishedLogoFiles(session, {
    hasLogo: () => lookFiles(latestShow.current).some((f) => isLogoSrc(f.path)),
    read: () => publishedAssetsNow(id),
    wait: (run, ms) => void setTimeout(run, ms),
  });
  const sessionEnd = useRef<{ session: PlayoutSession; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** Ends every press this session still sends when the session ends (#2655 R3): one per session,
   *  so a page mounted again in its place keeps its own presses. */
  const sessionStop = useMemo(() => stopOf(session), [session]);
  /** Opens the server's file list for a cue that waits for its file (home/CueRundown). */
  const fillingRef = useRef<((cue: ShowCue) => void) | null>(null);
  /** The Send tests of locked cues, and the saves they wait for (control/heldTest.ts). */
  const [lockedTests] = useState(heldTests);
  /** The open OSC editor's view of its cue, unsaved typing included (home/OscCueEditor). */
  const oscPending = useRef<((cueId: string) => { cue: ShowCue; flush: () => void } | null) | null>(null);
  // On every tab of the page, the dock and the phone page: their buttons press too.
  useEffect(() => dropHeldEnter(window), []);
  // What this page last took, so the second click of a double-click on Take does not take it off.
  const [bounce] = useState(() => takeBounce(() => performance.now()));
  /** What the Take button means, as each render draws it, and when something else changed that (#4835). */
  const [turned] = useState(() => takeTurned(() => performance.now()));
  const takeDrawn = useRef<{ target: string | null; meaning: string; list: string | null } | null>(null);
  useLayoutEffect(() => {
    if (takeDrawn.current) turned.drew(takeDrawn.current.target, takeDrawn.current.meaning, takeDrawn.current.list);
  });
  /** The same of what is on PREVIEW, which a page's Take is about: with SPACE previews first it is not always what
   *  is selected. */
  const [previewTurned] = useState(() => takeTurned(() => performance.now()));
  const previewDrawn = useRef<{ target: string | null; meaning: string; list: string | null; party: TakeParty } | null>(null);
  useLayoutEffect(() => {
    if (previewDrawn.current) previewTurned.drew(previewDrawn.current.target, previewDrawn.current.meaning, previewDrawn.current.list);
  });
  /** The dashboard's own presses, which TAKE just after one would undo (control/boardPressed.ts). */
  const [onBoard] = useState(() => boardPressed(() => performance.now()));
  const askedPreview = (action: 'take' | 'out', pressed: TakeParty) => {
    const leads = previewDrawn.current && leadsButton(previewDrawn.current.party, action, pressed);
    if (leads) previewTurned.asked(leads);
  };
  /** This operator's edit of the rundown, as it will be drawn (null: given up): a step it moves in the
   *  held folder is no surprise (#4876). */
  const rundownIsMine = (edited: Parameters<typeof folderListOf>[0] | null) => {
    const drawn = takeDrawn.current;
    if (drawn?.target && drawn.list !== null) turned.edited(edited && folderListOf(edited, drawn.target));
    const shown = previewDrawn.current;
    if (shown?.target && shown.list !== null) previewTurned.edited(edited && folderListOf(edited, shown.target));
  };
  const setOwnShows = (next: Show[]) => {
    rundownIsMine(next.find((s) => s.id === id) ?? null);
    setShows(next);
  };
  /** The server cues whose Take is still out (control/serverTaking.ts, issue #2384). */
  const [serverTakes] = useState(() => serverTaking());
  /** The CasparCG, OBS and vMix Takes All out must stop too, not yet on air in the page's map (control/serverTakesOut.ts). */
  const drawnOwnership = useRef(serverPlayout.ownership.get());
  const [outTakes] = useState(() => serverTakesOut(() => drawnOwnership.current === serverPlayout.ownership.get()));
  const anyTakeOut = useStorePart(outTakes.part);
  useStorePart(outTakes.marks);
  useStorePart(serverPlayout.sources);
  /** One send id per deliberate OSC press, unique to this page load (control/oscSend.ts). */
  const [nextSendId] = useState(() => sendIds(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now())));
  const mountedSession = useRef<PlayoutSession | null>(null);
  useLayoutEffect(() => {
    mountedSession.current = session;
    if (sessionEnd.current?.session === session) clearTimeout(sessionEnd.current.timer);
    return () => {
      // Revoke Bridge sends at route commit, before the deferred store disposal.
      mountedSession.current = null;
      // A Take still being sent until it lands ends with its production (#2655 R3): it must not air
      // after the operator has moved on. An All out pressed before the end still goes.
      sessionEnd.current = {
        session,
        timer: setTimeout(() => {
          session.dispose();
          sessionStop.abort(stoppedError());
        }),
      };
    };
  }, [session, sessionStop]);
  const pageCanDispatch = () => mountedSession.current === session && session.alive();
  // ── Live status: which cue is on air ON EACH LAYER, and what each graphic was last sent. Several
  // graphics are up at once by design, so the marker is a map keyed by graphic name. Both live in
  // the session's `air` part, written only by the folds of control/airState.ts. The page draws them
  // at React's pace, and the reads after a wait (`liveCueRef`, `airedRef`) take the render's copy,
  // so a press, its checks and the modules it calls all see the one map the render drew. ──
  const liveCue = usePacedPart(session.air, liveCueOf);
  const ownOnAir = useMemo(() => new Set(practised === null ? Object.keys(liveCue).filter((graphic) => liveCue[graphic]) : []), [liveCue]);
  const graphicsOnAir = useGraphicsOnAir(id, ownOnAir);
  // A graphic plays in the page, so the practice's list has no row for it: only that it was tried.
  useEffect(() => {
    if (practised !== null) practiceList.took(Object.values(liveCue).filter((cueId) => !!cueId));
  }, [liveCue]);
  const tookAt = usePacedPart(session.air, tookAtOf);
  const selfCleared = usePacedPart(session.air, selfClearedOf);
  // Since when each graphic is on air: nothing decides by it (control/airSince.ts).
  const airSince = usePacedPart(session.air, airSinceOf);
  const markerWaits = usePacedPart(session.air, markerWaitsOf);
  const graphicTakenAt = useMemo(() => takenAt(airSince, liveCue, markerWaits), [airSince, liveCue, markerWaits]);
  const heldJoins = useStorePart(session.held);
  /** The live map the last render drew, for the verbs and the modules that read it after a wait. */
  const drawnLiveCue = useRef(liveCue);
  drawnLiveCue.current = liveCue;
  // A getter, so the publish flow and the modules hold one stable `{ current }` (the compiler lint
  // reads a plain ref handed to the render-time publish call as read during render).
  const liveCueRef = useMemo(() => ({ get current() { return drawnLiveCue.current; } }), []);
  // OBS scenes OS1b C10: a write never moves a cue on air to a scene's copy. The session's air part,
  // not the paced copy the page draws, so a Take that landed a moment ago counts.
  useEffect(() => {
    setSceneAirCues(id, () => new Set(Object.values(liveCueOf(session.air.get())).filter((cue): cue is string => !!cue)));
    return () => setSceneAirCues(id, null);
  }, [session, id]);
  /** Each ⚡ button's last press and what it came to (control/pressFeedback.ts), dropped as soon as
   *  the session's `air` part puts another instance on its layer, an Out and a Take of the same cue
   *  included. */
  const pressMarks = useMemo(() => createPressMarks(session.air), [session]);
  useEffect(() => pressMarks.follow(), [pressMarks]);
  const airedData = usePacedPart(session.air, airedOf);
  const programClocks = usePacedPart(session.air, clocksOf);
  const programSpeaking = usePacedPart(session.air, speakingOf);
  const airedRef = useRef(airedData);
  airedRef.current = airedData;
  /** When a choice's on-air mark can be trusted: not between this page's send to a graphic and its
   *  answer after it (control/markWaits.ts, #2849). */
  const markWaits = useMemo(() => createMarkWaits({ setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }), []);
  useEffect(() => () => markWaits.dispose(), [markWaits]);
  const waitingMarks = useStorePart(markWaits.part);
  /** The newest drawing's facts of a graphic's own controls, for a press that waited. */
  const quickNow = useRef<(poolId: string) => QuickGraphic | undefined>(() => undefined);
  /** A dashboard list's table, cues and side by the newest drawing. */
  const listNow = useRef<ListFacts>(() => [undefined, [], undefined]);
  /** What the WIRE said was live when this page resolved the production - null until it seeded,
   *  and never written by anything this operator does. The boot recovery below is keyed on it. */
  const bootLive = usePacedPart(session.air, bootLiveOf);
  /** The action log's lines (the session's `log` part): the wire's rows and this page's own. */
  const wireLog = usePacedPart(session.log, entriesOf);
  /**
   * TIMED CUES' COUNTDOWNS, one per graphic layer (control/cueAuto.ts; docs/RUNDOWN_AUTOMATION_PLAN.md
   * §2.0), in the session's `arms` part. Unpublished, this page is the one surface and its PROGRAM
   * monitor the one output, and control/cueArmEngine.ts runs them: they move with the cue markers
   * this page sends, start when PROGRAM says it holds the cue, and fire through `sendVerb` like a
   * press. Page memory, as everything unpublished is. The engine reads the page through `armPage`,
   * set every render, so the send path reads this rundown and never a stale one.
   */
  const cueArms = useStorePart(session.arms);
  const armPage = useRef<CueArmPage | null>(null);
  const armEngine = useRef<CueArmEngine | null>(null);
  useEffect(() => {
    const engine = startCueArmEngine(session, CUE_ARM_IO, () => armPage.current!);
    armEngine.current = engine;
    return () => {
      engine.stop();
      armEngine.current = null;
    };
  }, [session]);
  /**
   * A FOLDER'S TAKE, OUT AND STEP (control/folderPlayout.ts): one per session, with what the folders
   * remember - where each One-by-one folder's step stands, why the last folder Take missed each cue,
   * and which folders are still being sent - in the session's `folders` part. It reads this page
   * through `folderPage`, set every render, so a press sees the render it was made from.
   *
   * The page draws the part at React's ordinary pace, as the page state it replaced did, and not
   * through `useStorePart`, whose updates render synchronously: a second SPACE one task after a
   * folder's Take must still meet the render the first press met, which ignores it (the run is
   * already registered), rather than one that reads the folder as up and takes it off
   * (e2e/playout-air-contract.spec.ts S3).
   */
  const folderMemory = usePacedPart(session.folders, wholePart);
  const { folderSteps, takeMisses, sending: sendingFolders } = folderMemory;
  const folderPage = useRef<FolderPage | null>(null);
  const folderPlayout = useMemo(() => createFolderPlayout(session, { ...FOLDER_IO, oscSteps: oscStepStore(id), oscSent: oscSentStore(id) }, () => folderPage.current!), [session, id]);
  /** Each OSC cue's last send and the On Out messages owed, on its rundown row (control/oscMarks.ts). */
  const [oscMarks] = useState(() => createOscMarks());
  const upBeforePractice = useRef<() => string[]>(() => []);
  const [practiceStart] = useState(createPracticeStart);
  /** Each OSC cue as its last Take sent it: what that Take owes is judged on these values. */
  const takenAs = useRef(new Map<string, ShowCue>());
  const oscMarkMap = useStorePart(oscMarks.part);
  const oscOwed = useStorePart(folderPlayout.owedOuts);
  // A One-by-one step that stood on an OSC cue before a reload stands there again (spec D8). Run
  // after the render that fills the folder page.
  const rundownLoaded = !!show?.cues?.length;
  useEffect(() => {
    if (rundownLoaded && folderPage.current) folderPlayout.restoreOscSteps();
  }, [folderPlayout, rundownLoaded]);
  const serverOwnership = useStorePart(serverPlayout.ownership);
  const serverOnAir = serverOwnership.onAir;
  useEffect(() => {
    drawnOwnership.current = serverOwnership;
    outTakes.drawn();
  }, [outTakes, serverOwnership]);
  /** How many times this page has rendered - published on its root as `data-renders`, which is how
   *  e2e/playout-clock.spec.ts proves the server's readings do not re-render it. */
  const renders = useRef(0);
  renders.current += 1;
  /** What NoaCG Bridge last said: the server's status, the output's slot, the server files and
   *  whether this session saw its output on the slot (control/bridgeWatch.ts asks, below). */
  const { status: bridgeStatus, outputSlot, serverFiles, slotSeenOurs, slotReload } = useStorePart(session.bridge);
  /** The Bridge watch, while it runs: an output action and a server verb reach it here. */
  const bridgeWatch = useRef<BridgeWatch | null>(null);
  /** Bumped by the Playout panel's Check again: the server and the slot are asked again at once. */
  const [checkAgainRev, setCheckAgainRev] = useState(0);
  /** Bumped by Put on air and Take off: only the slot changed, so only the slot is read again. */
  const [slotRev, setSlotRev] = useState(0);
  /** A graphic Take went out while nothing that could air it was reporting (AC-2 "No output"). */
  const [noOutputTake, setNoOutputTake] = useState(false);
  /**
   * THE ONE MARKER WRITE (control/airState.ts `moveLiveCue`), and why every write is counted in the
   * `air` part's `moves`.
   *
   * The boot resolve (control/sessionWire.ts) reads the production over the wire and then SEEDS
   * this map with the answer (control/airState.ts `seedFromResolve`). That read is a round trip - about a millisecond against a local stack and
   * ~170 ms from a runner to hosted staging - and a Take pressed while it is in flight moves
   * the map first. The answer then lands carrying the picture from BEFORE that press and
   * replaces it, so the dashboard says nothing is on air about a graphic that is.
   *
   * Nothing recovers it. The take's own rows come back through `applyCommand`, which claims
   * each message once and already claimed these at send time (`applyHere`), so the row that
   * would restore the marker is dropped as a duplicate - correctly, for its own purpose.
   * The page stays wrong until it is reloaded, with Out, Update and Next all greyed because
   * they are gated on this map, so the operator cannot even take the graphic off.
   *
   * Measured on hosted staging 2026-09-20: `relay-cold-boot` hung for its whole 300 s budget
   * on a disabled Out button, and the page snapshot at that moment read "PROGRAM - ON AIR
   * nothing on air" while the server's `live_cue` held the take the spec had just asserted.
   * Only the hosted tier ever saw it, which is what that tier is for.
   *
   * A Take's write (control/graphicVerbs.ts `mark`) names its layers, so the seed skips only those
   * (#2162). A write through this setter names none (an Out, a timed cue's Out and Take in one
   * fold, the first publish's whole map) and skips the whole seed.
   */
  const setLiveCue = useCallback(
    (next: LiveCueMap | ((map: LiveCueMap) => LiveCueMap)) => session.apply((parts) => ({ ...parts, air: moveLiveCue(parts.air, next) })),
    [session],
  );
  /** Lines only this page writes into the action log (an unpublished send, a timed cue, a note). */
  const logHere = useCallback(
    (lines: ((id: number) => LogEntry | null)[]) => session.apply((parts) => ({ ...parts, log: loggedHere(parts.log, lines, appendLogEntries) })),
    [session],
  );
  /**
   * HAS THE LIVE LOG CONNECTION EVER JOINED, and what Realtime last said about it.
   *
   * `followControlLog` has reported this since it was written, for a surface willing to show
   * it - and until now no surface asked. That is why a production whose channel never joins
   * looks exactly like a quiet one: commands still arrive, on the durable road, whenever the
   * 30-second poll comes round, and nothing on screen says the fast road is missing.
   *
   * It is the question three hosted failures on 2026-09-20 left open and nobody could answer
   * from the artifact, because the answer was never rendered. Null until the follower reports
   * anything, which is also the offline and unpublished case - there is no channel to judge.
   */
  const [follow, setFollow] = useState<ControlFollowStatus | null>(null);
  /** WHAT IS KNOWN OF THE LAST GRAPHIC COMMAND (data-sources C6, AC-16; control/playoutStatus.ts
   *  `programAir`): sends still waiting for the log's answer, whether a failed one is still owed
   *  (`sendDebts`, the one record of that), and when the log last took one. Published only; an
   *  unpublished Take never leaves this page. */
  const [sendingNow, setSendingNow] = useState(0);
  const [sendOwed, setSendOwed] = useState(false);
  const [owedTakes, setOwedTakes] = useState<Readonly<OwedTakes>>({});
  // A page left open across a deploy reloads for a code file it can no longer fetch, but never
  // while this production has anything up or a press on its way (app/deploySkew.ts, issue #758).
  // Set where the layers on air are derived, below.
  const airHeldRef = useRef(false);
  useEffect(() => holdReload(() => airHeldRef.current), []);
  const [loggedAt, setLoggedAt] = useState<number | null>(null);
  /** WHAT THE OUTPUTS OWE AND HAVE RUN (live-publishing G2 section 6): every command position this
   *  page knows of, and each output's newest run report heard on a report row. */
  const [owed, setOwed] = useState<Owed[]>([]);
  const [heardRuns, setHeardRuns] = useState<Record<string, RunReport>>({});
  /** Per output with a boot mark (G2 section 4a, #2608): its reports per boot, first sights, wait. */
  const [runTracks, setRunTracks] = useState<Record<string, OutputTrack>>({});
  const runTracksEmpty = Object.keys(runTracks).length === 0;
  /** When this page took its current epoch: a boot's clocks start no earlier (M6, M7). */
  const epochSinceRef = useRef(0);
  /** The epoch the run reports are read in (its first 8 characters); null: take the next one heard. */
  const runEpochRef = useRef<string | null>(null);
  /** Epochs a republish ended: a report still from one of them is about a log that is gone. */
  const retiredEpochsRef = useRef(new Set<string>());
  /** When this page last learned of a command row: PROGRAM's "ran" is about a send at or before it. */
  const newestOwedRef = useRef(0);
  /** When this page's newest graphic send left. */
  const lastSendRef = useRef(0);
  /** The outputs as last judged, for dropping positions every one of them has confirmed. */
  const confirmOutputsRef = useRef<ConfirmOutput[]>([]);
  const noteRun = useCallback((run: RunReport) => {
    if (retiredEpochsRef.current.has(run.e)) return;
    if (runEpochRef.current === null) {
      runEpochRef.current = run.e;
      epochSinceRef.current = Date.now();
    }
    if (run.e !== runEpochRef.current) return;
    if (run.b) {
      const at = Date.now();
      setRunTracks((m) => {
        const next = trackRun(m[run.o], run, at);
        return next === m[run.o] ? m : { ...m, [run.o]: next };
      });
    }
    setHeardRuns((m) => {
      const next = newerRun(m[run.o], run);
      return next === m[run.o] ? m : { ...m, [run.o]: next };
    });
  }, []);
  /** The browser has no network: nothing from the server reaches this page. */
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  /** The page was away, or without a connection: what it knows of air is old until the log is read again. */
  const wokeUp = useRef(() => {});
  useEffect(() => {
    const on = () => {
      setOffline(false);
      wokeUp.current();
    };
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  /** The FAST road's own join status (null until it reports), for this page's Presence entry. */
  const [commandStatus, setCommandStatus] = useState<string | null>(null);
  /** The follow's resolve has FAILED and is being asked again (a database or PostgREST outage).
   *  Before this the follow gave up on one failure and the page stayed silent until a reload. */
  const [resolveWaiting, setResolveWaiting] = useState(false);
  /** This page's sends have no per-graphic order (protocol 1, hostedControl.ts `sendsInOrder`). */
  const [unordered, setUnordered] = useState(false);
  /** Each graphic's last reported MACHINE state, keyed by pool name. Two sources converge on
   *  the same answer: the local PROGRAM monitor's own state replies (fresh — the stage posts
   *  one after every applied command), and the wire's {t:'live'} report rows, which also cover
   *  what happened before this page opened. The event buttons grey against this. */
  const [machineStates, setMachineStates] = useQuietState<Record<string, { groups?: Record<string, string> } | null>>({});
  const machineStatesRef = useRef(machineStates);
  machineStatesRef.current = machineStates;
  /** Per graphic, how far its countdown has come in the PROGRAM monitor, for PREVIEW (#4414). Never an
   *  output's report: its end is an instant on that computer's clock. */
  const [programCounts, setProgramCounts] = useQuietState<Record<string, CountState | undefined>>({});
  /** Forgets those a command may have moved with no monitor to answer: every one, or those named. */
  const dropCounts = useCallback(
    (graphics?: readonly string[]) =>
      setProgramCounts((m) => {
        const kept = graphics ? Object.entries(m).filter(([g, count]) => count && !graphics.includes(g)) : [];
        return kept.length === Object.values(m).filter(Boolean).length ? m : Object.fromEntries(kept);
      }),
    [setProgramCounts],
  );
  /** Per graphic, the field ids the PROGRAM monitor last reported as too long to fit
   *  (`noacgTextOverflow()`). This is the ON-AIR answer, which is why it is kept apart from the
   *  preview's below: the editor pointed at the live cue must warn about what air is showing,
   *  not about the cue sitting on preview. Only the monitor can answer it - the fit ladder is a
   *  measurement of the rendered graphic, and no source check can stand in for it. */
  const [programOverflow, setProgramOverflow] = useQuietState<Record<string, string[]>>({});
  /** Per graphic, whether the PROGRAM monitor's graphic holds a list on air with a newer one
   *  waiting for the next Take (the styled credits' own `noacgCreditsWaiting`, carried on the
   *  same reply as the overflow). What the source line and the cue editor say it from. */
  const [programWaits, setProgramWaits] = useState<Record<string, boolean>>({});
  const noteProgramWaits = useCallback((graphic: string, waits: boolean) => {
    setProgramWaits((m) => (!!m[graphic] === waits ? m : { ...m, [graphic]: waits }));
  }, []);
  /** Steps of an imported package land without their animation (home/OgrafSteps.tsx). */
  const [skipSteps, setSkipSteps] = useState(false);
  /** What the OUTPUTS say each imported OGraf package did (control/ografOutcome.ts), from their
   *  reports alone: the PROGRAM monitor never loads a package, so nothing here is simulated. */
  const [outputOgraf, setOutputOgraf] = useQuietState<Record<string, OgrafOutcome>>({});
  /** Per package, the instances an output has said it replaced: their late reports are refused. */
  const replacedOgraf = useRef(new Map<string, string[]>());
  const noteOutputOgraf = useCallback((graphic: string, state: unknown) => {
    const o = readOgrafOutcome(state);
    if (!o) return;
    const { accept, replaced } = acceptOutcome(replacedOgraf.current.get(graphic) ?? [], o);
    replacedOgraf.current.set(graphic, replaced);
    if (!accept) return;
    setOutputOgraf((m) => (JSON.stringify(m[graphic] ?? null) === JSON.stringify(o) ? m : { ...m, [graphic]: o }));
  }, [setOutputOgraf]);
  /** When each graphic's pose was reported and when a command last reached it, so a multiview card
   *  rebuilt after a command it never drew does not snap to the pose from before it. */
  const [poses] = useState(poseClock);
  /** What this page's presses still out moved on PROGRAM (control/ownPicture.ts, #5062). */
  const ownPicture = useMemo(() => (void session, createOwnPicture()), [session]);
  const noteMachineState = useCallback(
    (graphic: string, state: { groups?: Record<string, string> } | null, overflow?: string[], answer = false) => {
      // Any answer after a send reflects it: the graphic takes its messages in order.
      markWaits.answered(graphic);
      poses.reported(graphic, answer);
      setMachineStates((m) => {
        if (JSON.stringify(m[graphic] ?? null) === JSON.stringify(state)) return m;
        return { ...m, [graphic]: state };
      });
      // The wire's `live` rows carry no overflow (a report row is the renderer naming its
      // state), so those callers pass nothing and the last monitor answer stands.
      if (!overflow) return;
      setProgramOverflow((m) => {
        if ((m[graphic] ?? []).join(',') === overflow.join(',')) return m;
        return { ...m, [graphic]: overflow };
      });
    },
    [markWaits, poses, setMachineStates, setProgramOverflow],
  );
  /** The outputs' newest check-in with the server, and when this page first read it (its own clock). */
  const [outputSeen, setOutputSeen] = useState<{ at: string | null; readAt: number }>({ at: null, readAt: 0 });
  const outputSeenAt = outputSeen.at;
  const setOutputSeenAt = useCallback((at: string | null) => setOutputSeen((held) => (held.at === at ? held : { at, readAt: Date.now() })), []);
  const [now, setNow] = useState(() => Date.now());
  const hostedSlug = show?.hostedSlug ?? null;
  /** The boot's rebuild of what is on air has run (the `bootLive` effect below), for the publication
   *  this page follows: the next one's cards wait for theirs again. */
  const bootRebuilt = useRef(false);
  // As the publication goes, not as the next one starts: its cards are drawn before its wire asks.
  useEffect(() => () => void (bootRebuilt.current = false), [hostedSlug]);
  // Another production, or the same one published or unpublished: the last answer was not its.
  useEffect(() => {
    setSendOwed(false);
    setOwedTakes({});
    setLoggedAt(null);
    setOutputOgraf({});
    replacedOgraf.current.clear();
  }, [hostedSlug, setOutputOgraf]);
  /** The graphics whose PUBLISHED payload still reads a Sheet in its own code, as this page last saw
   *  it (its resolve, its own successful Publish): what the output runs, not what the copy says, so
   *  a Publish that failed after refreshing the copy unlocks nothing (C6). */
  const [publishedReaders, setPublishedReaders] = useState<ReadonlySet<string>>(() => new Set());
  /** Every graphic this browser has seen with a reader (design, copy or published payload) and not
   *  yet seen gone from every output: the ones whose outputs must be wholly on the published version
   *  before Connect (C6). Kept across a reload (model/ownReaderHolds.ts), because a reloaded page
   *  sees only clean scripts while an output may still run an old on-air frame. */
  const [formerReaders, setFormerReadersState] = useState<ReadonlySet<string>>(() => new Set());
  /** The production's live state is recovered from the wire (its resolve and the rows after it):
   *  until then an empty on-air map is not evidence that a graphic is off air. */
  const [liveRecovered, setLiveRecovered] = useState(false);
  /** The server knows no production at this page's address. */
  const [airMissing, setAirMissing] = useState(false);
  /** The first reading took too long to still call it checking (control/airReading.ts). */
  const [airLate, setAirLate] = useState(false);
  const asksAir = !!hostedSlug && backendConfigured && practised === null;
  useEffect(() => {
    if (!asksAir || liveRecovered) return;
    const timer = window.setTimeout(() => setAirLate(true), AIR_READ_MS);
    return () => {
      window.clearTimeout(timer);
      setAirLate(false);
    };
  }, [asksAir, liveRecovered, hostedSlug]);
  /** False once this page has gone (it is keyed by production): a Take it still owes is dropped. */
  const pageLiveRef = useRef(true);
  useEffect(() => {
    pageLiveRef.current = true;
    return () => {
      pageLiveRef.current = false;
    };
  }, []);
  useEffect(() => {
    setLiveRecovered(false);
    setAirMissing(false);
    setPublishedReaders(new Set());
    setFormerReadersState(show ? storedFormerReaders(show.id) : new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- per production, not per record write
  }, [hostedSlug, show?.id]);
  // Timed cues on a published production need a backend that keeps their arms (0075); with none
  // at all, nothing does.
  const armsServer = hostedSlug && !backendConfigured ? 'missing' : armsServerState;
  /** This page on the production's live topic, and the outputs it hears there (the health line). */
  /** Whether this page offers to send a running vote's counts (announced as `fol`, the follow below). */
  const [followOffers, setFollowOffers] = useState(false);
  const livePresence = useLivePresence(hostedSlug && isBackendConfigured() ? (show?.id ?? null) : null, 'production', {
    log: follow ? follow.status === 'SUBSCRIBED' : null,
    cmd: commandStatus === null ? null : commandStatus === 'SUBSCRIBED',
  });
  // Positions every expected output has confirmed are dropped, so the list holds only what is still
  // unknown (live-publishing G2 section 6).
  useEffect(() => {
    setOwed((list) => {
      const next = pruneOwed(list, confirmOutputsRef.current);
      return next.length === list.length ? list : next;
    });
  }, [heardRuns, runTracks, livePresence.peers]);
  // Each output's Presence entry carries its boot mark and run (G2 section 4a, #2608): noted like a
  // report row, and a mark with no run yet starts that boot's clock.
  useEffect(() => {
    const at = Date.now();
    setRunTracks((m) => {
      let next = m;
      for (const peer of livePresence.peers) {
        if (peer.kind !== 'output' || !peer.ready?.b) continue;
        const run = peer.ready.run;
        const epochOk = !!run && !retiredEpochsRef.current.has(run.e) && run.e === (runEpochRef.current ?? run.e);
        const track = run && run.b && epochOk ? trackRun(next[peer.id], run, at) : noteMark(next[peer.id], peer.ready.b, at);
        if (track !== next[peer.id]) next = { ...next, [peer.id]: track };
      }
      return next;
    });
    // A resolve or a republish empties the tracks; the entries already here are noted again at once
    // rather than at the next Presence change, so their clocks never sit at "now".
  }, [livePresence.peers, runTracksEmpty]);
  // Which outputs can say whether a card is up (control/selfClear.ts): none while unpublished.
  useEffect(() => {
    if (!hostedSlug) session.apply((parts) => ({ ...parts, air: outputsPresent(parts.air, []) }));
    else if (livePresence.status === 'joined') session.apply((parts) => ({ ...parts, air: outputsPresent(parts.air, livePresence.peers.map((p) => p.id)) }));
  }, [hostedSlug, livePresence.status, livePresence.peers, session]);
  /** This page's own Presence link and since when (M6, P4). */
  const [link, setLink] = useState<ConfirmLink>(() => ({ status: 'joining', since: wallClock() }));
  useEffect(() => {
    const status = livePresence.status === 'joined' ? 'joined' : livePresence.status === 'down' ? 'down' : 'joining';
    setLink((l) => (l.status === status ? l : { status, since: Date.now() }));
  }, [livePresence.status]);
  /** READY (components/control/OutputHealth.tsx): the published version this page knows (its
   *  resolve, then each of its own publishes), and the outputs it expects, remembered per production
   *  in this browser and announced on the live topic so the hosted page and the phone count the
   *  same ones. */
  const [publishedStamp, setPublishedStamp] = useState<PayloadVersion | null>(null);
  /** The OBS scenes the published output carries (obs-scene-operations AC-5): its resolve's, then each
   *  publish's. The multiview draws a scene from these, never from saved membership. Null until known. */
  const [publishedScenes, setPublishedScenes] = useState<ObsScene[] | null>(null);
  const publishedVer = useMemo<HeldVersion | null>(() => (hostedSlug && publishedStamp ? { n: publishedStamp.n, h: publishedStamp.h } : null), [hostedSlug, publishedStamp]);
  /** The production's scenes, read again only when the record changes, not with every second's clock. */
  const obsSceneList = useMemo(() => (show?.obsScenes ? obsScenesOf(show) : []), [show]);
  /** The published scenes with the version this page holds: set together, by its resolve and its own
   *  publishes, so only a reading of that version judges a scene link's scope by them. */
  const publishedScenesAt = useMemo<PublishedScenes | null>(
    () => (publishedVer && publishedScenes ? { v: publishedVer, list: publishedScenes, draft: new Set(obsSceneList.map((s) => s.id)) } : null),
    [publishedVer, publishedScenes, obsSceneList],
  );
  /** Changed since the last publish: the record itself, or what the outputs would render (a graphic
   *  edited in the library, which never touches the record) - usePublishDrift. */
  const authoringAllowed = useAccountAuthoring();
  // "SIGN IN AND BRING THIS PRODUCTION" (home/bringOnSignIn.ts, #2948): after the sign-in's reload the
  // noted production is saved in the account and opened; a Publish press that asked
  // for the bring then publishes it, once, as soon as the account may write.
  const brought = useBroughtProduction({ routeId: id, found: !!show, authoring: authoringAllowed, open: openCarried });
  const showIdNow = show?.id;
  useEffect(() => {
    if (!showIdNow || authStatus !== 'signed-in' || !authoringAllowed) return;
    // After this commit, not inside it: the page can mount already signed in (one shared sign-in
    // state, #3608), and the prepare run's reset effect (usePrepareForLive) runs on mount - twice
    // under StrictMode - so a publish started here would be cancelled by it. The cleanup keeps
    // the one-shot note for the effect that actually stays.
    const later = setTimeout(() => {
      if (takePublishOnOpen(showIdNow)) void publishState.publishRef.current();
    }, 0);
    return () => clearTimeout(later);
  }, [showIdNow, authStatus, authoringAllowed, publishState.publishRef]);
  const bringBusyRef = useRef(false);
  const otherDesignRef = useRef<readonly string[]>([]);
  // ADOPTION (live-publishing O5, designs/G1.md section 5): once the production-copies switch is on.
  useCopyAdoption(show, authoringAllowed, setShows);
  // Published on the server though this record does not say so: another device published it and was
  // closed before its save went out (home/useHeldPublication.ts).
  const publicationFound = useRef<(shows: Show[]) => void>(setShows);
  const publication = publicationWords(
    useHeldPublication(show, { canWrite: authoringAllowed && authStatus === 'signed-in', publishing: publishState.publishing, found: publicationFound, waits: dock && backendConfigured && authStatus !== 'signed-out', online: !offline }),
  );
  /** Why the Live dock starts nothing yet, or null (#4989). */
  const dockShut = useRef<string | null>(null);
  dockShut.current = publication.refusal;
  // "Still checking" said for a press goes with the check, so it never stands over what came of it.
  useEffect(() => {
    const said = publication.refusal;
    if (said) return () => setNote((was) => (was?.endsWith(said) ? null : was));
  }, [publication.refusal]);
  const { unpublished: unpublishedChanges, edited: editedDesigns, due: publishDue, check: checkUnpublished } = usePublishDrift(show, publishedStamp?.g ?? null);
  // EXPECTED FOR THIS SESSION ONLY (playout-workflow-simplification D4): an output seen since this
  // page opened and then gone is lost, in red; yesterday's OBS is never expected today, so a page
  // opened before the studio is up stays quiet.
  const { expected: expectedOutputs, forget: forgetOutput } = useExpectedOutputs(
    hostedSlug && isBackendConfigured() ? (show?.id ?? null) : null,
    livePresence,
    false,
    publishedScenesAt,
  );
  /** What this page has heard of the OBS scene links since it opened (obs-scenes OS3 M3, M5): when
   *  each scene's link was last present and the OBS scenes it went on program in. */
  const [sceneWatch, setSceneWatch] = useState<SceneWatch>(EMPTY_WATCH);
  /** PROGRAM, or the multiview in its place (obs-scene-operations AC-5): the multiview with OBS scenes
   *  on and a scene, never on the dock, which mounts no monitors (OS6 K9). */
  const monitorMode = multiviewMode(!!show?.obsScenes, obsSceneList);
  const gridShown = monitorMode === 'grid' && !dock && !phone && !MEASURE_GRID_OFF;
  // Another monitor stands in PROGRAM's place, and says again what counts.
  useEffect(() => dropCounts(), [gridShown, dropCounts]);
  /** The look's logo files the outputs hold; a production that is not published has no outputs. */
  const heldLogos = usePacedPart(session.air, logosOf);
  const outputLogos = hostedSlug ? heldLogos : undefined;
  /** The local payload the cards scope, built only while they show (PROGRAM builds its own). */
  const gridPayload = useLocalPayload(show ?? null, library, gridShown, outputLogos);
  // Another production's published scenes are not this one's: its resolve or publish says them again.
  useEffect(() => setPublishedScenes(null), [show?.id]);
  /** Every scene of each scene graphic, in rundown order (one cue can be in several,
   *  obs-overlay-default AC-6): a Take of one never takes off a graphic of another scene
   *  (obs-scene-operations AC-2, control/sceneLayers.ts). Empty with the switch off. */
  const scenesOfGraphic = useMemo(() => scenesOfGraphics(obsSceneList), [obsSceneList]);
  /** The same from the scenes the outputs carry, null while unpublished or not known yet. */
  const publishedScenesOfGraphic = useMemo(() => (hostedSlug && publishedScenes ? scenesOfGraphics(publishedScenes) : null), [hostedSlug, publishedScenes]);
  /** The Live dock's presses, each bound to its cue and its action (control/dockPress.ts): what each
   *  came to, per cue, for this production. The air part still says what is on air. */
  const dockPresses = useMemo(
    () => createDockPresses(DOCK_PRESS_IO),
    // One per production: a route to another starts clean.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );
  useEffect(() => () => dockPresses.dispose(), [dockPresses]);
  /** The multiview cards' Outs, by graphic name: a graphic's Out takes off whichever cue holds it. */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one per production, as the dock's
  const cardOutPresses = useMemo(() => createDockPresses(DOCK_PRESS_IO), [id]);
  useEffect(() => () => cardOutPresses.dispose(), [cardOutPresses]);
  /** The verbs and the dashboard as this page has them, for what is made before them. */
  const verbsNow = useRef<GraphicVerbs | null>(null);
  const boardHandle = useRef<BoardHandle | null>(null);
  const dashboard = useDashboard(id, show && !dock && !runsOnly ? !!show.dashboard : undefined);
  /** The Takes a live card's Play and a dashboard button are held by (control/takesOut.ts, #4685). */
  const takesOut = useMemo(() => {
    const verbs = () => verbsNow.current!;
    return createTakesOut({
      ...DOCK_PRESS_IO,
      mayBeUp: (graphic, cueId) => verbs().mayBeUp(graphic, cueId),
      next: (graphic) => verbs().onLayer(graphic),
      ended: (cueId) => boardHandle.current?.over(cueId),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one per production, as the dock's
  }, [id]);
  useEffect(() => () => takesOut.dispose(), [takesOut]);
  const takesNow = useSyncExternalStore(takesOut.subscribe, takesOut.get);
  // After every render, not only when the marker moved: what a press came to can say it with the marker as it was.
  useEffect(() => takesOut.reconcile(liveCue));
  /** The page was away or lost its connection, and has not read the log since: what it shows is what it last heard. */
  const [phoneBehind, setPhoneBehind] = useState(false);
  const wokeAt = useRef(0);
  wokeUp.current = () => {
    wokeAt.current = askTurn();
    setPhoneBehind(true);
    if (hostedSlug) readLogNow(hostedSlug);
  };
  // A dashboard is pressed without looking at the rundown, so after a hidden tab or a computer that slept its
  // buttons say that what is on air is not known until the log is read again.
  const boardOpen = dashboard?.view === 'dashboard';
  const boardTurnedOff = boardOpen && !!show && !show.dashboard;
  useEffect(() => {
    if (boardTurnedOff) setNote('The dashboard was turned off on another screen. It stays here until you open the rundown.');
  }, [boardTurnedOff]);
  /** The rundown is folded away or covered: no key adds, moves or removes a cue nobody sees. */
  const rundownHidden = boardOpen && (dashboard.folded || dashboard.side !== null);
  useEffect(() => {
    if (!boardOpen || !hostedSlug) return;
    let last = Date.now();
    const seen = () => {
      if (document.visibilityState !== 'visible') return;
      // One wake counts once: the beat would find the same gap, and drop the read asked since.
      last = Date.now();
      wokeUp.current();
    };
    const beat = window.setInterval(() => {
      const slept = Date.now() - last > SLEPT_MS;
      last = Date.now();
      if (slept) seen();
    }, 2_000);
    document.addEventListener('visibilitychange', seen);
    return () => {
      window.clearInterval(beat);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [boardOpen, hostedSlug]);
  /** The phone page's lock and its presses (control/phonePresses.ts), or the presses of the Live dock's cards, for this production. */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one per production, as the dock's
  const phonePresses = useMemo(() => createPhonePresses({ ...DOCK_PRESS_IO, stopSending: () => { stopSending(); wokeUp.current(); } }, dock ? DOCK_CARDS : ON_PHONE), [id, dock]);
  const phoneState = useSyncExternalStore(phonePresses.subscribe, phonePresses.get);
  useEffect(() => {
    if (!phone) return;
    // Hidden comes before the phone stops the page, so what was started ends while it still can.
    const seen = () => {
      if (document.visibilityState === 'hidden') return phonePresses.lock();
      phonePresses.check();
      wokeUp.current();
    };
    const gone = () => phonePresses.lock();
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('pagehide', gone);
    const unlook = onBeforeAttempt(phonePresses.check);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('pagehide', gone);
      unlook();
      phonePresses.dispose();
    };
  }, [phone, phonePresses]);
  // The dock goes on while it is hidden. A press's age is still read before each attempt of it.
  useEffect(() => {
    if (!dock) return;
    const unlook = onBeforeAttempt(phonePresses.check);
    return () => {
      unlook();
      phonePresses.dispose();
    };
  }, [dock, phonePresses]);
  /** The saved text that the dock offers to send (control/dockUpdate.ts). */
  const dockUpdates = useMemo(() => createDockUpdates(DOCK_PRESS_IO.now), []);
  /** What the dock's cards and its Update say of their last press. */
  const [cardNote, setCardNote] = useState<string | null>(null);
  /** The last "Play now …" said of a graphic cue that went up. It goes once that cue is off air, or it reads as on air. */
  const playSaid = useRef<{ graphic: string; cueId: string; note: string } | null>(null);
  useEffect(() => {
    const said = playSaid.current;
    if (!said || liveCue[said.graphic] === said.cueId) return;
    playSaid.current = null;
    setNote((shown) => (shown === said.note ? null : shown));
  }, [liveCue]);
  useEffect(() => setSceneWatch(EMPTY_WATCH), [show?.id]);
  const sceneWatchJoined = livePresence.status === 'joined' && livePresence.showId === (show?.id ?? null);
  // Only while the switch is on (M1): a production without OBS scenes reads nothing new.
  const watchingScenes = sceneWatchJoined && !!show?.obsScenes;
  useEffect(() => {
    if (watchingScenes) setSceneWatch((w) => watchScenes(w, livePresence.peers, Date.now()));
  }, [watchingScenes, livePresence.peers]);
  // Another operator's publish: the scenes and the version it stored, or this page's multiview, Ready
  // and PROGRAM's design tag would go on judging by what this page last read or published itself, and
  // a graphic another operator put on the outputs would read as missing from them (#4120).
  const heldStamp = useRef({ id, stamp: publishedStamp });
  heldStamp.current = { id, stamp: publishedStamp };
  usePublishedMoved({
    id,
    topic: livePresence,
    held: publishedVer,
    active: sceneWatchJoined && !!publishedVer,
    read: async () => {
      const from = heldStamp.current.stamp;
      const stored = await publishedScenesNow(id);
      if (!stored || heldStamp.current.id !== id) return false;
      // A publish of this page's own that landed meanwhile stands over an older read.
      if (stampAfterAdd(heldStamp.current.stamp, stored.ver, from) !== stored.ver) return true;
      // The same `h`, a publish of cue edits alone or this page's own, carries the same files.
      if (heldStamp.current.stamp?.h !== stored.ver.h) void logoFiles.readAgain();
      setPublishedStamp(stored.ver);
      setPublishedScenes(stored.scenes);
      return true;
    },
  });
  /** PREPARE FOR LIVE (components/control/PrepareForLive.tsx): the last stamp, kept per production
   *  in this browser, and the request to the outputs while a run is out. Both are announced. */
  const [readyStamp, setReadyStamp] = useState<ReadyStamp | null>(null);
  const [prepRequest, setPrepRequest] = useState<PrepRequest | null>(null);
  useEffect(() => {
    setReadyStamp(show?.id ? loadReadyMemory(show.id).stamp : null);
    setPrepRequest(null);
  }, [show?.id]);
  /** Take out request `id`, and only that one: Prepare for Live and every publish each put one in,
   *  and the newer stays when the older one's time is up. */
  const dropPrep = useCallback((id: string) => setPrepRequest((cur) => (cur?.id === id ? null : cur)), []);
  // AUTOMATIC UPDATES (live-publishing designs/G3.md): once the server's guard is installed and its
  // switch is on, every save of this published production is published with no press, and each
  // publish asks every output to prepare at once, old ones included.
  const appearanceForRef = useRef<((s: Show, base?: PayloadVersion | null) => Promise<CuePublished | undefined>) | undefined>(undefined);
  /** The scene-join step after any publish, a press's or an automatic one (set below, once the
   *  verbs it takes with exist). */
  const sceneJoinRef = useRef<((published: { version: PayloadVersion; scenes: { before: ObsScene[]; after: ObsScene[] } }) => void) | null>(null);
  const autoPublish = useAutoPublish({
    show,
    mayPublish: !runsOnly && backendConfigured && authStatus === 'signed-in' && authoringAllowed,
    account: user?.id ?? null,
    appearanceFor: appearanceForRef,
    // The same after-publish steps a press's publish runs (useProductionPublish): the stamp, which
    // graphics' events need the server's time and which still read a Sheet, and a graphic that
    // joined an OBS scene taken there. Then the outputs are asked to prepare the new version.
    onPublished: ({ version: ver, scenes, record }) => {
      setPublishedStamp(ver);
      if (scenes) setPublishedScenes(scenes.after);
      logoFiles.carried(lookFiles(record));
      const facts = publishedFacts(record.graphics);
      fastEventGraphicsRef.current = facts.fast;
      setPublishedReaders(facts.readers);
      if (scenes) sceneJoinRef.current?.({ version: ver, scenes });
      // A development build lets a spec withhold the request, to prove outputs find it alone.
      if ((import.meta.env.DEV || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__)) && (window as unknown as { __noacgWithholdPrep?: boolean }).__noacgWithholdPrep) return;
      setPrepRequest({ id: requestId(), n: ver.n, h: ver.h });
    },
  });
  /** Graphics the published payload does not carry, so the outputs cannot play them yet (studio
   *  session, 2026-11-23): the status names them and their cues are marked in the rundown. */
  const notOnOutputs = show && publishedStamp?.g && !autoPublish.active ? newGraphicNames(show.graphics.map((g) => g.name), publishedStamp.g) : null;
  /** Published graphics put into a published OBS scene (#3528): read against the scenes the page
   *  knows are published, and again against the stored row by the attempt. */
  const publishedG = publishedStamp?.g;
  const sceneMoves = useMemo(
    () => (hostedSlug && publishedScenes && publishedG && !autoPublish.active ? sceneAdditions(obsSceneList, publishedScenes, publishedG) : null),
    [obsSceneList, hostedSlug, publishedScenes, publishedG, autoPublish.active],
  );
  /** The join of an add that put a graphic in an OBS scene, run once the page has drawn the add's
   *  stamp: a Take sent before that would still find the graphic "not on the outputs yet". */
  const [addedJoins, setAddedJoins] = useState<{ showId: string; version: PayloadVersion; scenes: SceneChange }[]>([]);
  // NEW GRAPHICS WITHOUT A PUBLISH (live-production-reliability P2, AC-2): with automatic updates
  // off, a graphic added to the published production goes out by itself, alone, with its cues (and
  // into a published OBS scene, #3389); everything already published stays as it is. Then the
  // outputs are asked to take it in.
  const newGraphics = usePublishNewGraphics({
    show,
    // Only while automatic updates are switched off: with the switch on they are the designed path,
    // and a page whose publisher does not run yet keeps Publish changes (live-publishing G3 section 8).
    enabled: !runsOnly && !!hostedSlug && autoPublish.switchOn === false && backendConfigured && authStatus === 'signed-in' && authoringAllowed,
    names: notOnOutputs,
    moves: sceneMoves,
    // A readiness run waits for the outputs to settle on the version it read: a publish in between
    // would move them off it and the run would wait out its time, so the add waits for the run.
    busy: () => publishing || prepareFlow.phase === 'publishing' || prepareFlow.phase === 'preparing' || !!autoPublish.view?.running,
    appearanceFor: appearanceForRef,
    held: publishedStamp,
    onStamp: (ver, output, record, from, scenes) => {
      // A graphic this write put in an OBS scene is taken there, as a publish's is (#3389): even under
      // a newer press's stamp, whose publish read this row as before and so joins nothing of it.
      if (output && scenes && show) setAddedJoins((prev) => [...prev, { showId: show.id, version: ver, scenes }]);
      // Never back over a newer stamp a press's publish set meanwhile, nor its readers and request.
      // Numbers start again after an unpublish, so the add's own stamp stands while the page still
      // holds the one the add started from (#3345).
      if (stampAfterAdd(publishedStamp, ver, from) !== ver) return;
      setPublishedStamp((cur) => stampAfterAdd(cur, ver, from));
      // Written or read, the stored scenes: the multiview draws them, and a scene move already
      // published elsewhere is not tried again.
      if (scenes) setPublishedScenes((cur) => (cur && JSON.stringify(cur) === JSON.stringify(scenes.after) ? cur : scenes.after));
      if (!output) return from?.h === ver.h ? undefined : void logoFiles.readAgain();
      logoFiles.carried(output.graphics.flatMap((g) => g.assets));
      // Adding was the record's only change: it is the published record now, so nothing is left due.
      const at = show ? loadShows().find((s) => s.id === show.id) : undefined;
      if (record && at?.outputSlug) setShows(setShowOutputSlug(at.id, at.outputSlug, record));
      fastEventGraphicsRef.current = fastEventGraphics(output.graphics);
      setPublishedReaders(new Set(output.graphics.filter((g) => hasLiveData(g.js)).map((g) => g.key)));
      setPrepRequest({ id: requestId(), n: ver.n, h: ver.h });
    },
  });
  useEffect(() => {
    if (!addedJoins.length || !show) return;
    setAddedJoins([]);
    for (const j of addedJoins) if (j.showId === show.id) sceneJoinRef.current?.(j);
  }, [addedJoins, show]);
  /** Whether this page adds them by itself, and why it will not when it will not. While only the
   *  account or the automatic updates switch is still being read, it will as far as anything else
   *  says: the status, the cue and the header agree on that, so no press appears and then goes. */
  const addsWhileSigningIn = !!hostedSlug && autoPublish.switchOn !== true && backendConfigured && authoringAllowed && (authStatus === 'loading' || (authStatus === 'signed-in' && autoPublish.switchOn === null));
  const newGraphicsAdds = newGraphics.enabled ? { refusal: newGraphics.refusal } : addsWhileSigningIn ? { refusal: null } : null;
  /** Publish changes is due for what only it can send: never for graphics this page adds itself. */
  const requiresPreparation = publishChangesDue({ ...publishDue, moved: !!sceneMoves?.length }, !!newGraphicsAdds && !newGraphicsAdds.refusal);
  const offOutputs = hostedSlug && notOnOutputs?.length ? { graphics: new Set(notOnOutputs), why: notOnOutputsWhy(newGraphicsAdds) } : null;
  /** Why a Take of a graphic cannot go yet (control/offOutputs.ts, #4120). */
  const offOutputsPage = useRef<OffOutputsPage | null>(null);
  offOutputsPage.current = {
    id,
    stamp: hostedSlug ? publishedStamp : null,
    ...(autoPublish.active ? { updating: { line: autoPublish.view?.line ?? null } } : {}),
    addsByItself: !!newGraphicsAdds && !newGraphicsAdds.refusal,
    waitsFor: () => notOnOutputsWhy(newGraphicsAdds),
  };
  const [notYet] = useState(() => createOffOutputs({ read: readPublishedStamp }, () => offOutputsPage.current!));
  // The outputs have it now: its Take can go, so the line saying it did not is done.
  useEffect(() => {
    const g = publishedStamp?.g;
    if (!g || !show) return;
    const on = (show.cues ?? []).filter((c) => show.graphics.some((x) => x.id === c.sourceId && x.name in g)).map((c) => c.label);
    setNote((shown) => withoutSettledNote(shown, on));
  }, [publishedStamp, show]);
  const relevanceSettings = loadPlayoutSettings();
  const casparTarget = casparOutputTarget(relevanceSettings);
  const onAirChanged = (what: 'air' | 'stop', result: PlayoutResult, target: string) => {
    bridgeWatch.current?.slotActed();
    if (show && result.state === 'ok') {
      // Loaded here, the output is this page's to bring back after a server restart (#1657).
      bridgeWatch.current?.slotOwned(what === 'air', target);
      saveReadyMemory(show.id, { ...loadReadyMemory(show.id), casparOutput: what === 'air' ? target : undefined });
      // Unloading on purpose is not losing the slot.
      if (what === 'stop') writeBridge(session, { slotSeenOurs: false });
    }
    setSlotRev((n) => n + 1);
  };
  /** THE CASPARCG SWITCH (playout-workflow-simplification AC-4): what the operator set, else what
   *  this production already does (model/outputSetup.ts `playoutSystem`). Everything CasparCG on
   *  this page follows it: the Bridge poll, the slot, the add actions, Load and the status. */
  /** Where this production was last put on its CasparCG slot from this browser (model/readyMemory). */
  const casparOutputMemory = show ? loadReadyMemory(show.id).casparOutput : undefined;
  const legacyCasparActivity = casparOutputMemory === casparTarget;
  const playoutSystem = show && productionPlayoutSystem(show, legacyCasparActivity, accountCaspar ?? null);
  const casparOn = playoutSystem === 'casparcg';
  const vmixOn = playoutSystem === 'vmix';
  /** Playout settings hold a playout system's setup only, so they are offered while one is on (#2302). */
  const ografShown = !!relevanceSettings.ograf || !!show?.cues?.some(isOgrafCue);
  const playoutSystemOn = casparOn || vmixOn || ografShown || !!show?.obsScenes;
  useEffect(() => {
    if (!vmixOn) return;
    const refresh = () => setVmixMediaRev(vmixMediaFolderRevision());
    refresh();
    return watchVmixMediaFolder(refresh);
  }, [vmixOn]);
  const currentVmixShow = (settings: PlayoutSettings, pairing: ReturnType<ServerPlayoutStore['vmixBinding']>, acceptedCut = false) => {
    const key = vmixPairing(settings);
    if (!show || (!acceptedCut && !pageCanDispatch()) || serverPlayout.vmixBinding() !== pairing
      || (pairing?.key ?? null) !== (bridgePaired(settings) ? key : null)
      || vmixPairing(loadPlayoutSettings()) !== key) return null;
    return currentProductionPlayout(show.id, legacyCasparActivity, accountCaspar ?? null, 'vmix');
  };
  /** The cue still plays this file on this player, in a production still on this vMix pairing. */
  const currentVmixCue = (cue: ShowCue, item: PlayoutItem, settings: PlayoutSettings, pairing: ReturnType<ServerPlayoutStore['vmixBinding']>, acceptedCut = false) => {
    const current = currentVmixShow(settings, pairing, acceptedCut);
    const saved = vmixCueItem(current?.cues?.find(row => row.id === cue.id), current?.playoutItems ?? []);
    return !!saved && saved.id === item.id && saved.name === item.name
      && slotAddress(itemSlot(settings, saved)) === slotAddress(itemSlot(settings, item));
  };
  const vmixReadinessKey = (record: Show | null | undefined) =>
    record ? serverFilesKey(record.id, null, record.cues ?? [], record.playoutItems ?? [], true, 0) : null;
  const playoutRelevance = relevantPlayout({ configured: playoutConfigured(relevanceSettings), casparOn });
  /** Prepare for Live's own publish, set once `publishNow` exists below. */
  const preparePublishRef = useRef<ReturnType<typeof publishActions>['publishNow']>(async () => null);
  const prepareFlow = usePrepareForLive({
    showId: show?.id ?? null,
    presence: livePresence,
    expected: expectedOutputs,
    published: publishedVer,
    scenes: publishedScenesAt,
    unpublishedChanges,
    recheckChanges: checkUnpublished,
    publish: () => preparePublishRef.current(),
    onPrep: (prep, endOf) => (prep ? setPrepRequest(prep) : endOf ? dropPrep(endOf) : setPrepRequest(null)),
    onStamp: (checked) => {
      if (!show) return;
      // With the scenes it checked: a later publish that moves graphics between scenes is not covered.
      const stamp = stampWithScenes(checked, publishedScenesAt);
      setReadyStamp(stamp);
      saveReadyMemory(show.id, { ...loadReadyMemory(show.id), stamp });
    },
    vmix: vmixOn,
    requiresVmixFiles: () => vmixOn && vmixReadinessKey(show) !== null,
    bridge: () => {
      if (playoutRelevance.bridge || vmixOn) setCheckAgainRev((n) => n + 1);
      const settings = loadPlayoutSettings();
      const pairing = serverPlayout.vmixBinding();
      const revision = vmixMediaFolderRevision();
      const files = vmixOn ? vmixReadinessKey(show) : null;
      const vmixCurrent = () => {
        const saved = currentVmixShow(settings, pairing);
        return !!saved && vmixMediaFolderRevision() === revision && vmixReadinessKey(saved) === files;
      };
      return gatherBridgeFacts(settings, show ?? {}, { ...playoutRelevance, ...(vmixOn ? { vmixCurrent } : {}) });
    },
    ping: (id) => (hostedSlug ? controlPingSeq(hostedSlug, id) : Promise.resolve({ ok: false, unavailable: true, detail: 'not published' })),
  });
  const { announce } = livePresence;
  useEffect(() => {
    announce({ pub: publishedVer, exp: announcedExpected(expectedOutputs, livePresence), stamp: readyStamp, prep: prepRequest, fol: followOffers });
  }, [announce, publishedVer, expectedOutputs, livePresence, readyStamp, prepRequest, followOffers]);
  /** READY as this page reads it (components/control/OutputHealth.tsx): rolled into the one playout
   *  status, with its output cards listed in the Playout panel. */
  const readiness = useReadinessView({
    presence: livePresence,
    seenAt: outputSeenAt,
    heartbeatLive: true,
    known: !!show?.outputOpenedAt,
    now,
    published: publishedVer,
    expected: expectedOutputs,
    stamp: readyStamp,
    scenes: publishedScenesAt,
    updating: prepareFlow.phase === 'preparing',
    onForget: forgetOutput,
  });
  /** WHAT THIS PAGE HAS SEEN THE PUBLISHED OUTPUT RUN, for the own-reader gate (C6): the payload's
   *  readers, and the graphics an output keeps on an earlier frame until they are cleared (its
   *  per-graphic replacement report, `chg.w`). */
  // An output that reports anything still pending (preparing, failed, waiting for clear), or that
  // holds another version than the published one, has not taken it wholly.
  // A scene link that missed a scene-only publish holds the same graphics in another scope (#3541).
  const outputsBehind = livePresence.peers.some(
    (p) => p.kind === 'output' && !!p.ready && (!!p.ready.chg || (!!publishedVer && p.ready.v?.h !== publishedVer.h) || sceneScopeBehind(p, publishedVer, publishedScenesAt)),
  );
  // A stop recorded on the production (`ownReaderStops`, by whichever browser published it) holds
  // here too: this browser may never have seen the reader the output still runs.
  const stopsKey = show ? publishedReaderStops(show).join('\n') : '';
  const stops = useMemo(() => (stopsKey ? stopsKey.split('\n') : []), [stopsKey]);
  const outputObservations = useMemo(() => ({ reads: publishedReaders, former: formerReaders, stops }), [publishedReaders, formerReaders, stops]);
  const ownReaders = useMemo(
    () => (show ? ownSheetReaders(show.graphics, library, !!hostedSlug, outputObservations) : []),
    [show, library, hostedSlug, outputObservations],
  );
  // What Connect data… holds back, recorded for the binding write path and the Data view's tab
  // (model/ownReaderHolds.ts), so no door binds a field the old reader may still write.
  useEffect(() => {
    if (!show) return;
    setOwnReaderHolds(show.id, show.graphics.filter((g) => ownSheetReader(g, library, !!hostedSlug, outputObservations).gate !== 'none').map((g) => g.name));
  }, [show, library, hostedSlug, outputObservations]);
  useEffect(() => {
    if (!show) return;
    const seen = [...publishedReaders, ...ownReaders.map((r) => r.graphic)].filter((name) => !formerReaders.has(name));
    // Gone only on positive evidence, never on an output's absence (one can drop out of Presence and
    // keep its frames): the graphic is off air, so every output still following the log has taken
    // its Out and swaps it to the published version (output/swapPlan.ts); presence has joined and no
    // output reports anything pending or another version; and nothing reads in the design, the copy
    // or the published payload. An output that connects later loads the published version afresh.
    // An empty on-air map before the live state is recovered is not evidence (a page reopened
    // onto a graphic that is still up), so nothing clears until the resolve has answered.
    const verified = !!hostedSlug && liveRecovered && livePresence.status === 'joined' && !outputsBehind;
    const gone = verified
      ? [...new Set([...formerReaders, ...stops])].filter((name) => !liveCue[name] && !publishedReaders.has(name) && !ownReaders.some((r) => r.graphic === name))
      : [];
    // The production's own record clears on the same evidence, for every browser.
    const stopsGone = gone.filter((name) => stops.includes(name));
    if (stopsGone.length > 0) {
      // A background write: a refused one keeps the hold, and the app-level dialog reports it.
      const cleared = setOwnReaderStops(show.id, { clear: stopsGone });
      if (!cleared.error) setShows(cleared.shows);
    }
    const formerGone = gone.filter((name) => formerReaders.has(name));
    if (seen.length === 0 && formerGone.length === 0) return;
    const next = new Set([...formerReaders, ...seen].filter((name) => !gone.includes(name)));
    setFormerReadersState(next);
    setStoredFormerReaders(show.id, next);
  }, [show, hostedSlug, liveRecovered, publishedReaders, ownReaders, formerReaders, stops, livePresence.status, outputsBehind, liveCue]);
  /** Something that can air a graphic is reporting right now: a renderer on the live channel, one
   *  that left it and has checked in with the server since (#4740), or this production on its
   *  CasparCG slot. Read by the send path, which decides "No output" (AC-2). */
  const usableOutput =
    readiness.outputs.some((line) => line.present && !line.retired) ||
    (readiness.summary.source !== 'ready' && readiness.summary.outputs > 0) ||
    checksInOffChannel({ presence: livePresence.status, peers: livePresence.peers, seenAt: outputSeenAt, readAt: outputSeen.readAt, outputLeftAt: livePresence.outputLeftAt, now }) ||
    outputSlot?.holds === 'ours';
  const usableOutputRef = useRef(usableOutput);
  usableOutputRef.current = usableOutput;
  useEffect(() => {
    if (usableOutput || !hostedSlug) setNoOutputTake(false);
  }, [usableOutput, hostedSlug]);
  /** The production's row id — the command channel's key on the fast road. Read out here rather
   *  than inside the verbs so a send depends on the ID and not on the whole show record. */
  const showId = show?.id ?? null;

  const programRef = useRef<ProgramStageHandle>(null);
  /** The multiview, in PROGRAM's place while OBS scenes are on with a scene: the same feed. */
  const multiviewRef = useRef<MultiviewHandle>(null);
  /**
   * What each graphic was last SENT (`airedData`, the `air` part's `aired`) is the input to
   * rebuilding the PROGRAM monitor after it is unmounted (the Data-workspace round trip): the wire
   * report is a snapshot taken when this page resolved the published show and never moves again,
   * and an unpublished production has no report at all, so after the first take it is the only
   * current answer to "what is on air". It also answers whether the values in front of the
   * operator have actually been SENT: an on-air cue whose draft has moved past what air is showing
   * has to say so rather than wait to be noticed. control/airState.ts `programAndRemember` merges it.
   */
  /** The graphics a failed send left on this monitor alone, so its notice comes down once they
   *  have all been sent again (failedSends.ts `createSendDebts`). Per production: the page stays
   *  mounted across a switch, and a graphic's name is only unique within one production. */
  const sendDebts = useRef(createSendDebts());
  useEffect(() => {
    sendDebts.current = createSendDebts();
  }, [showId]);

  /**
   * THE MATCH CLOCK ON THE LOCAL PROGRAM MONITOR (docs/SPORTS_PACK.md, control/matchClockWire.ts).
   *
   * This monitor follows the same commands air does but never ran `clockRowEffect`, so it let
   * the runtime mint its OWN origin when `clockStart` arrived: it could sit a second off the
   * published renderer, and — the part that actually showed — a stage remount rebuilt it from
   * the last SENT value, so a running clock came back at its seed. It now makes the same
   * decision the hosted renderer makes, against the LOCAL receive instant rather than a server
   * row's `created_at`: the two therefore agree within delivery skew rather than exactly, which
   * is the honest ceiling for a monitor. **It is a monitor, not air** — nothing here reaches a
   * production's renderers.
   *
   * The clock, or a debate board's PAIR of speaking clocks, is read out of each graphic's own
   * published markup (control/airState.ts `clockSpecsFrom`), keyed by the name the wire uses
   * (`buildOutputPayload` keys the payload by `g.name`, and so does every command), and read
   * through a ref so the ONE entry point (`applyProgram`) is stable: the log follower binds
   * it once and must still see a pool the operator has changed since.
   */
  const clockSpecs = useMemo(
    () => clockSpecsFrom((show?.graphics ?? []).map((g) => {
      const { html, js } = templateForSavedGraphic(g, library);
      return { key: g.name, html, js };
    })),
    [show, library],
  );
  const clockSpecsRef = useRef(clockSpecs);
  clockSpecsRef.current = clockSpecs;
  const newRunOn = (graphic: string) => startsOver(clockSpecs, graphic);
  /**
   * The graphics whose machine EVENTS may ride the fast road like a Take: every one that runs no
   * clock, so needs no server instant (matchClockWire `eventsNeedServerTime`, and
   * SLOW_AFTER_EVENT_MS in hostedControl.ts for why a clock's events stay slow). This is what
   * lets a quiz's Select and Reveal reach air as quickly as an Update.
   *
   * READ OFF THE PUBLISHED PAYLOAD, not the library, because the renderer runs the published
   * snapshot: a clock edited away in the editor and not republished would otherwise send the
   * still-published clock's events fast and put this laptop's skew on air. Empty until the
   * published show is in hand, so the slow road is what an unanswered question gets. The hosted
   * page derives the same set from the same payload.
   */
  const fastEventGraphicsRef = useRef<Set<string>>(new Set());
  /**
   * The clocks the production's graphics carry, as control/airState.ts reads them. The monitor's
   * clock memory (each clock field's value ON THE WIRE, stamped with its origin, and a debate
   * board's pair) is the `air` part's `clocks` and `speaking`: deliberately NOT folded into
   * `airedData`, which also answers "are the operator's values on air yet", and a stamped clock
   * value differs from the cue's plain one forever.
   */
  const clockSpecsOf = useCallback((): ClockSpecs => clockSpecsRef.current, []);
  /**
   * The ONE way a command reaches the PROGRAM monitor, so the clock cannot be handled on one
   * route and missed on the other (the wire follower and the offline verbs both come here).
   * control/airState.ts `programItems` writes each clock's value around its verb, against the
   * LOCAL receive instant, and the stage is handed what that fold returns. `remember` also
   * records the items as aired, in the same write (an unpublished send).
   */
  const foldProgram = useCallback(
    (fold: (air: AirPart, specs: ClockSpecs, now: number) => { air: AirPart; out: ControlSendItem[] }, to?: (out: ControlSendItem[]) => void) => {
      let out: ControlSendItem[] = [];
      session.apply((parts) => {
        const run = fold(parts.air, clockSpecsOf(), Date.now());
        out = run.out;
        return { ...parts, air: run.air };
      });
      if (to) {
        to(out);
        return { missed: [], out };
      }
      // PROGRAM, or in its place the multiview's cards (obs-scene-operations AC-5): one is mounted.
      // The answer is the graphics whose last pose is not theirs any more (`poses`): those no card's
      // stage took (`deliverItems`), and those PROGRAM has not answered for since (`outdatedPoses`).
      const took = programRef.current?.apply(out) ?? false;
      const cards = multiviewRef.current;
      const untaken = cards?.apply(out) ?? [];
      // PREVIEW counts by the last answer, and no answer follows a command no stage took.
      const sent = out.map((item) => item.graphic);
      dropCounts(cards ? sent.filter((g) => untaken.includes(g) || !cards.draws(g)) : took ? [] : sent);
      return { missed: [...new Set([...untaken, ...outdatedPoses(out, !!cards || took)])], out };
    },
    [session, clockSpecsOf, dropCounts],
  );
  const applyProgram = useCallback(
    (items: ReplayItem[], remember = false) => {
      const { missed, out } = foldProgram((air, specs, now) => (remember ? programAndRemember : programItems)(air, items, specs, now));
      poses.missed(missed, out);
    },
    [foldProgram, poses],
  );
  /** REHEARSAL ENDS WHERE A PUBLICATION STARTS: what a Take put up here played on this page only, so it
   *  leaves PROGRAM rather than be mistaken for air. */
  const endRehearsal = useCallback((rehearsed: string[]) => {
    applyProgram(clearAllCueBatches(rehearsed).flat());
    setLiveCue({});
  }, [applyProgram, setLiveCue]);
  publicationFound.current = (shows) => {
    const rehearsed = Object.keys(liveCueRef.current).filter((graphic) => liveCueRef.current[graphic]);
    if (rehearsed.length) {
      endRehearsal(rehearsed);
      setNote(WAS_ONLY_HERE);
    }
    setShows(shows);
  };
  // The addresses can also come with the record's own sync.
  const slugWas = useRef({ id, slug: hostedSlug });
  /** What a stop on this page has to say beyond that it stopped. */
  const stopSaid = useRef<string | null>(null);
  const missing = !show;
  useEffect(() => {
    // A record that is away for a moment (the team's list loads again) says nothing about publishing.
    if (missing) return;
    const was = slugWas.current;
    slugWas.current = { id, slug: hostedSlug };
    if (was.id !== id || !was.slug === !hostedSlug) return;
    const { liveCue: up } = session.air.get();
    const rehearsed = Object.keys(up).filter((graphic) => up[graphic]);
    if (!hostedSlug) {
      // PUBLISHING STOPPED, here or on another page (#5031): no graphic of it is on air from here any more,
      // and no timed cue may fire. What plays on a playout server keeps its marks and its Out.
      writeArms(session, {});
      if (rehearsed.length) endRehearsal(rehearsed);
      setNote(stopSaid.current ?? NOT_PUBLISHED);
      stopSaid.current = null;
      return;
    }
    setNote((note) => (note === NOT_PUBLISHED ? null : note));
    if (!rehearsed.length) return;
    endRehearsal(rehearsed);
    setNote(WAS_ONLY_HERE);
  }, [id, missing, hostedSlug, session, endRehearsal]);

  /**
   * WHAT THE OPERATOR SEES, from whichever road the command arrived on.
   *
   * A published verb travels twice (src/control/commandRoads.ts): the database's broadcast on the
   * production's private topic, about 100 ms after the press, and the durable row behind it at
   * 130-650 with a slow mode past 600. This page also presses the verbs itself, so
   * there is a third arrival that is faster than either - its own send. All three end up here and
   * the session's `applied` decides which one counts, on the id the press minted
   * (control/airState.ts `claimAndApply`, which also moves the ON AIR marker on the same road as
   * the picture: split across the two, the graphic would be up for a third of a second while the
   * rundown still said the layer was clear).
   *
   * Getting that wrong is invisible. A second `play` re-runs an entrance and settles on the
   * picture that was already there, which is why `PayloadStage` counts them and why
   * e2e/configured/playout-both-roads.spec.ts reads the count rather than the screen.
   *
   * The DURABLE half of a row - the action log line, the renderer's own reports, the signal that
   * the data API wrote - stays in the wire's `onRow` (control/sessionWire.ts), because that half
   * must happen once per ROW and is not what an operator is waiting for.
   */
  const applyCommand = useCallback(
    (items: { graphic: string; msg: ControlEventRow['msg'] }[], press?: string) => {
      const { missed, out } = foldProgram((air, specs, now) => {
        const news = items.filter((item) => !session.applied.has(item.msg));
        ownPicture.moving(air, news, now, (graphic) => ({ pose: poses.fresh(machineStatesRef.current)[graphic], steps: poses.steps().get(graphic) }), press);
        return claimAndApply(air, items, session.applied, specs, now);
      });
      poses.missed(missed, out);
    },
    [session, foldProgram, poses, ownPicture],
  );
  /** A press was dropped and nothing of it is on air (#5062): PROGRAM goes back to what stands without it. */
  const takeBack = useCallback(
    (press: string) => {
      if (!session.alive()) return false;
      let back: TakenBack | null = null;
      const { missed, out } = foldProgram((air, specs, now) => (back = ownPicture.dropped(press, air, specs, now)));
      const { clear, stood } = back as unknown as TakenBack;
      // The pose it was rebuilt from is where it stands, should the next stage be the first to draw it.
      for (const [graphic, { pose }] of stood) if (pose) poses.reported(graphic);
      setMachineStates((m) => ({ ...m, ...Object.fromEntries([...stood].flatMap(([graphic, { pose }]) => (pose?.groups ? [[graphic, m[graphic] === undefined ? pose : { ...m[graphic], ...pose }]] : []))) }));
      poses.missed(missed, out);
      return clear;
    },
    [session, foldProgram, poses, ownPicture, setMachineStates],
  );
  /** Another screen's commands, told to the live candidates (control/selectionAir.ts
   *  `foreignSelection`); set below, once the layers' io exists. */
  const heardFromOthers = useRef<(items: { graphic: string; msg: ControlEventRow['msg'] }[]) => void>(() => {});
  /** Which typed graphics this page follows (control/typedFollow.ts, #1760): the commands heard back say. */
  const [typedMemory] = useState(() => tabMemory(id));
  const [typedFollow] = useState(() => createTypedFollow(typedMemory));
  /** Counts what the follow learned outside its pass's inputs: a restore, or the tab's lock. */
  const [typedFollowTurn, setTypedFollowTurn] = useState(0);
  /** What the sender makes of commands heard back (control/graphicVerbs.ts `heard`): a marker press
   *  that got no answer landing after all, and this page's own markers left to it. Set below, once
   *  the verbs exist. */
  const heardMarkers = useRef<
    (items: { graphic: string; msg: ControlEventRow['msg'] }[], applied: (msg: unknown) => boolean) => { graphic: string; msg: ControlEventRow['msg'] }[]
  >((items) => items);
  /** Commands the server sent back, on either road. One of a send that failed here landed after
   *  all, so the notice about it comes down (failedSends.ts `heard`). */
  const cueShareRef = useRef<CueShare | null>(null);
  const hearCommand = useCallback(
    (items: { graphic: string; msg: ControlEventRow['msg'] }[]) => {
      const settle = sendDebts.current.heard(items);
      if (settle) {
        setNote(settle);
        // A failed send landed after all: the log has it now.
        setSendOwed(sendDebts.current.owed() > 0);
        setOwedTakes(sendDebts.current.owedTakes());
        setLoggedAt(Date.now());
        // A folder Take keeps each member's failure beside its cue; one that landed is no miss.
        folderPlayout.settleMisses(settle);
      }
      folderPlayout.hear(items, sentHere);
      // Another page's save announced on the log: pull it now (control/cueShare.ts, #783).
      for (const item of items) cueShareRef.current?.heard(item.graphic, item.msg as { t: string; data?: Record<string, string> });
      typedFollow.heard(items, sentHere);
      ownPicture.heard(items);
      // Each command once, on whichever road came first.
      heardFromOthers.current(items.filter((item) => !session.applied.has(item.msg)));
      // This page's own markers are the sender's to write (control/graphicVerbs.ts `heard`).
      applyCommand(heardMarkers.current(items, (msg) => session.applied.has(msg)));
    },
    [applyCommand, folderPlayout, session, typedFollow, ownPicture],
  );

  /** What presses changed while this page practises (control/practiceLayer.ts); empty on an ordinary page. */
  const storedCues = useRef(show?.cues); storedCues.current = show?.cues;
  const [practice] = useState(() => createPracticeLayer((cueId) => storedCues.current?.find((c) => c.id === cueId)?.values, practised !== null));
  const inPractice = useStorePart(practice.part);
  const cues = useMemo(() => practisedCues(show?.cues ?? [], inPractice), [show, inPractice]);
  /** Which folders THIS browser has closed (show-control-surfaces AC-5): drawn from here, never
   *  written to the production. */
  const folderCollapse = useFolderCollapse(show);
  const storedFolders = show?.folders;
  const folders = useMemo(() => withCollapse(storedFolders ?? NO_FOLDERS, folderCollapse.collapsed), [storedFolders, folderCollapse.collapsed]);
  /** The rundown as it is drawn: a header for each run of a folder, its cues under it unless it is
   *  collapsed (model/rundownRows.ts). It only reads: nothing reorders here. */
  const rundown = useMemo(() => rundownView({ cues, folders }), [cues, folders]);
  const graphicByPoolId = useMemo(() => new Map((show?.graphics ?? []).map((g) => [g.id, g] as const)), [show]);
  /** The folder the operator holds, while it is there: a folder that has gone reads as none. */
  const selectedFolder = selectedFolderRow ? (rundown.folders.get(selectedFolderRow.folderId) ?? null) : null;
  // THE ONE GATE: a held folder row reads as "no cue selected", so every cue-derived value - the
  // Take check, SPACE's decision, Re-take, Update, Next, the editor, the ⚡ actions - stands down by
  // the null path the empty rundown already proves.
  const selectedCue = selectedFolder ? null : (cues.find((c) => c.id === selectedCueId) ?? firstCue(cues));
  /** THE CURSOR MOVED AND NOBODY HERE MOVED IT (#5014): the held row was removed elsewhere, or came back, or
   *  a cue landed above the first one while none was picked. A press meant for the row before is held. With
   *  the removed row's graphic still up the cursor stays on that graphic, so Out reaches it
   *  (control/heldRow.ts). `row` is the held cue, or the one behind a held folder. */
  const cursorWas = useRef<{ showId: string; picked: string; target: string | null; row: HeldRow | null } | null>(null);
  useLayoutEffect(() => {
    if (!show) return;
    const was = cursorWas.current;
    const now = cues.find((c) => c.id === selectedCueId) ?? firstCue(cues);
    const at = now ? cues.indexOf(now) : 0;
    const picked = JSON.stringify([selectedCueId, selectedFolderRow]);
    const target = selectedFolder?.id ?? now?.id ?? null;
    cursorWas.current = { showId: show.id, picked, target, row: now ? { id: now.id, sourceId: now.sourceId, at } : null };
    // The operator's own choice stands, whatever else came with it.
    if (!was || was.showId !== show.id || was.picked !== picked) return;
    const gone = was.row && !cues.some((c) => c.id === was.row!.id) ? was.row : null;
    const graphic = gone && graphicByPoolId.get(gone.sourceId)?.name;
    const next = gone && graphic ? rowAfter(gone, cues, session.air.get().liveCue[graphic]) : null;
    if (next && next !== selectedCueId) {
      setSelectedCueId(next);
      const scene = cues.find((c) => c.id === next)?.folderId;
      setOperateSceneId((id) => (id === scene ? id : null));
    }
    const to = selectedFolder ? target : next ?? target;
    if (to && was.target && to !== was.target) turned.moved(to);
  }, [show, cues, selectedCueId, selectedFolderRow, selectedFolder, graphicByPoolId, session, turned]);
  /** Only whether the SELECTED cue's Take is out (control/serverTaking.ts): another cue's renders nothing here. */
  const selectedTaking = useSyncExternalStore(serverTakes.part.subscribe, () => !!selectedCue && serverTakes.has(selectedCue.id));
  /** Where the keyboard stands: the held header, or the row showing the selected cue - its folder's
   *  header while it is collapsed. */
  const cursorRow = cursorRowId(rundown, selectedFolder ? selectedFolderRow : null, selectedCue?.id ?? null);
  /** The range as it stands: a cue removed since reads as not in it. */
  const range = useMemo(() => new Set(rangeIds.filter((id) => rundown.rowOf.has(id))), [rangeIds, rundown]);
  const heldMembers = selectedFolder ? (rundown.members.get(selectedFolder.id) ?? []) : [];
  const cueGraphicName = useCallback(
    (cue: ShowCue) => graphicByPoolId.get(cue.sourceId)?.name ?? null,
    [graphicByPoolId],
  );
  /** The playout server's item a cue drives, when it is that kind of cue (null for a graphic). */
  const playoutItems = useMemo(() => practisedItems(show?.playoutItems ?? [], inPractice), [show, inPractice]);
  const playoutItemFor = useCallback(
    (cue: ShowCue): PlayoutItem | null => playoutItemOf({ playoutItems }, cue),
    [playoutItems],
  );
  /** What is on air of each folder - every state its header, or a hardware button standing for it,
   *  lights (control/folderAir.ts). From the OWNERSHIP part and liveCue only, never the timing part,
   *  so a reading that moves only a clip's position does not re-render the page. */
  const folderStates = useMemo(
    () => folderAir({ folders, cues, items: playoutItems, ownership: serverOwnership, liveCue, graphicName: cueGraphicName, graphicsAir: !!hostedSlug }),
    [folders, cues, playoutItems, serverOwnership, liveCue, cueGraphicName, hostedSlug],
  );
  /** A One-by-one folder's cues as its step reads them (control/folderStep.ts). */
  const stepMembersOf = useCallback(
    (folderId: string): StepMember[] => stepMembers(rundown.members.get(folderId) ?? [], playoutItemFor),
    [rundown, playoutItemFor],
  );
  /** What one press on a One-by-one folder's header does, from what this render shows. The press
   *  itself decides again from the store as it stands then (`stepFolder`). */
  const stepOf = (folderId: string): FolderStep => {
    const members = stepMembersOf(folderId);
    const up = new Set(members.filter((m) => folderStates[folderId]?.onAir.includes(m.id)).map((m) => m.id));
    return folderStep(members, folderSteps[folderId], up);
  };
  /** The held header's step, when it is a One-by-one folder's with cues: an empty one (#3382) has no
   *  step, and its Take says why it would not go. */
  const heldStep = selectedFolder && folderMode(selectedFolder) === 'manual' && inOrder(heldMembers).length ? stepOf(selectedFolder.id) : null;
  /** The folder PREVIEW stands for: the held one in 'take' mode, the staged one otherwise. A staged
   *  folder that has since gone reads as nothing. */
  const previewFolder =
    spaceMode === 'take' ? selectedFolder : staged?.kind === 'folder' ? (rundown.folders.get(staged.id) ?? null) : null;
  const previewStep = previewFolder
    ? previewFolder === selectedFolder
      ? heldStep
      : folderMode(previewFolder) === 'manual' && stepMembersOf(previewFolder.id).length ? stepOf(previewFolder.id) : null
    : null;
  /** What the PREVIEW monitor shows: the selection in 'take' mode, the staged cue otherwise -
   *  and nothing at all in that mode until SPACE has put something there. A staged cue that
   *  has since been deleted reads as nothing rather than as a dangling id. A folder shows the
   *  cue that airs first: a Play-through or All-together folder's first, a One-by-one folder's next. */
  const previewCue = previewFolder
    ? previewStep
      ? previewStep.kind === 'take'
        ? (cues.find((c) => c.id === previewStep.cueId) ?? null)
        : null
      : (inOrder(rundown.members.get(previewFolder.id) ?? [])[0] ?? null)
    : spaceMode === 'take'
      ? selectedCue
      : staged?.kind === 'cue' ? (cues.find((c) => c.id === staged.id) ?? null) : null;
  /** Every One-by-one folder's next cue, marked NEXT on its row once the folder has been started (or
   *  while its header is held, when PREVIEW shows it too). */
  const stepNext = new Set<string>();
  for (const folder of rundown.folders.values()) {
    if (folderMode(folder) !== 'manual') continue;
    const started = typeof folderSteps[folder.id] === 'string' || folderOrderUp(folderStates[folder.id]);
    if (!started && selectedFolder?.id !== folder.id) continue;
    const step = stepOf(folder.id);
    if (step.kind === 'take') stepNext.add(step.cueId);
  }
  /** Every clip's place in its Play-through folder, worked out once per rundown: what its row, its
   *  panel and the two-slot check read. */
  const places = useMemo(() => throughPlaces(cues, playoutItems, folders), [cues, playoutItems, folders]);
  // EVERYTHING THIS PAGE ASKS NOACG BRIDGE ON ITS OWN (control/bridgeWatch.ts): whether the server
  // answers, the studio setup the Bridge keeps, what the output's slot holds, whether the rundown's
  // server files are there, what an older clip is, and what each channel the rundown uses holds.
  // One watch per session; after each render it is handed what the page knows, and each poll
  // restarts on its own key (the module lists them), with the status read from the `bridge` part.
  // The status is asked only while a playout server is SET UP and this production's CasparCG switch
  // is on - one loopback request every few seconds, so a browser never paired with a Bridge meets
  // no local-network prompt (playout-workflow-simplification AC-4). It restarts only when WHERE it
  // asks changes - the Bridge, its token, the server - or on Check again.
  const linkSettings = loadPlayoutSettings();
  const vmixBinding = vmixOn && bridgePaired(linkSettings) ? vmixPairing(linkSettings) : null;
  const statusTarget = casparOn && playoutConfigured(linkSettings)
    ? [linkSettings.agentUrl, linkSettings.agentToken, linkSettings.host.trim(), linkSettings.amcpPort].join(' ')
    : vmixBinding;
  const slotReadable = casparOn && stateReadable(bridgeStatus);
  const bridgeOk = bridgeStatus?.state === 'ok';
  const vmixMediaReady = !!vmixBinding && !!bridgeStatus?.features?.includes('vmix-media');
  const serverFileKey = serverFilesKey(showId, statusTarget, cues, playoutItems, vmixOn, vmixMediaRev);
  const offlineItems = offlineServerItems(serverFileKey, serverFiles, bridgeStatus, vmixOn);
  /** Load the lost output again (useProductionPublish.ts `reloadOnSlot`), set once it exists below. */
  const reloadRef = useRef<() => Promise<PlayoutResult | null>>(async () => null);
  const rundownRef = useRef({ cues, playoutItems, folders });
  rundownRef.current = { cues, playoutItems, folders };
  const vmixPlaybackDefaults = useRef({ legacyCasparActivity, accountCaspar });
  vmixPlaybackDefaults.current = { legacyCasparActivity, accountCaspar };
  useEffect(() => {
    const watch = startBridgeWatch(session, BRIDGE_IO, {
      rundown: () => rundownRef.current,
      vmixRundown: production => {
        if (mountedSession.current !== session || !session.alive() || production !== session.key) return null;
        const { legacyCasparActivity: legacy, accountCaspar: account } = vmixPlaybackDefaults.current;
        const record = currentProductionPlayout(production, legacy, account ?? null, 'vmix');
        return record ? { cues: record.cues ?? [], playoutItems: record.playoutItems ?? [] } : null;
      },
      slots: { itemSlot, folderSlot },
      serverPlayout,
      settingsChanged: () => {
        setPlayoutSettingsRev((n) => n + 1);
        setVmixMediaRev(vmixMediaFolderRevision());
      },
      learnt: (showId, facts) => (practised === null ? setShows(fillPlayoutItemFacts(showId, facts)) : practice.learnt(facts)),
      reload: () => reloadRef.current(),
    });
    bridgeWatch.current = watch;
    return () => {
      watch.stop();
      bridgeWatch.current = null;
    };
  }, [session, serverPlayout, practice]);
  useEffect(() => {
    bridgeWatch.current?.update({
      target: statusTarget,
      hostedSlug,
      casparOn,
      vmixOn,
      vmixPairing: vmixBinding,
      mediaRev: vmixMediaRev,
      outputSlug: show?.outputSlug ?? null,
      showId,
      casparTarget,
      serverFiles: serverFileKey,
      playoutItems,
      checkAgain: checkAgainRev,
      settingsRev: playoutSettingsRev,
      slotRev,
    });
  });

  // ── THE CUE DRAFT (control/cueDraft.ts): the selected cue's UNSAVED edits, in the session's
  // `draft` part. Local echo for instant typing, flushed to the record on a 300 ms idle (a keystroke
  // must not parse + rewrite the whole shows store — the store embeds full template snapshots, so
  // that is a visible input-lag class of cost), on a switch, before a verb reads it and when the page
  // may go. The editor, the rundown and the PREVIEW monitor subscribe to the part themselves; the page
  // only to whether anything is unsent (D12), so typing does not re-render it. ──
  /** The production this render is of: what the rundown's long-lived writes check before they land. */
  const draftOwner = useRef(id); draftOwner.current = id;
  const historyRef = useRef<ReturnType<typeof useRundownHistory> | null>(null);
  const historySafety = useRef<(expected: RundownSlice, replacement: RundownSlice) => string | null>(() => 'Wait for the production to finish loading.');
  /** The rundown's cues as the last render held them: the record a draft falls back to. */
  const cuesRef = useRef<readonly ShowCue[]>([]);
  const personal = useRef(false); personal.current = !!show && !show.teamId;
  /** A running vote's counts over its result cue (control/resultFollow.ts, #3423): live data laid
   *  over the cue wherever it is read and sent, never typed and never saved by the draft. */
  const followPart = useMemo(() => storePart<FollowFigures>({}), []);
  const followFigures = useStorePart(followPart);
  const cueDraft = useMemo(
    () =>
      createCueDraft(session, {
        canWrite: canAuthorAccount,
        editing: (group, freshCue) => {
          window.dispatchEvent(new CustomEvent('spx-account-edit-pending', { detail: { teamOnly: !personal.current } }));
          // The history compares what is stored, never what a practice laid over it.
          historyRef.current?.beginGroup(group, practice.typing(freshCue));
        },
        // The history is the page's, which moves on with the page: a draft of a production the
        // page has left is not written through it, and is saved at its session's end instead.
        writeCue: (cueId, fields, recoveredFrom, confirm, commit, laterSaves) =>
          draftOwner.current === session.key
            ? historyRef.current!.writeDraft(cueId, (expectedText, options, carry) => {
              const text = carry ? carry(fields) : fields;
              return text ? updateShowCueChecked(session.key, cueId, text, expectedText, options) : { shows: loadShows(), error: RUNDOWN_CHANGED };
            }, recoveredFrom, confirm, commit, laterSaves)
            : Promise.resolve(false),
        retainCue: (cueId, fields, confirm, commit) => historyRef.current?.retainDraft(cueId,
          (expectedText, options) => updateShowCueChecked(session.key, cueId, fields, expectedText, options), confirm, commit) ?? false,
        hasUnstoredDraft: (cueId, fields) => historyRef.current?.hasUnstoredDraft(cueId, fields) ?? false,
        record: (cueId) => cuesRef.current.find((c) => c.id === cueId),
        overlay: (cueId) => followPart.get()[cueId],
        practice,
        owed: {
          keep: (edit) => keepOwedCueEdit(session.key, edit, libraryInUse()),
          read: () => readOwedCueEdit(session.key, libraryInUse()),
          forget: () => forgetOwedCueEdit(session.key, libraryInUse()),
        },
        commit: {
          start: () => personal.current && isDurableStoreActive() ? uuid() : undefined,
          account: libraryInUse,
          unused: stream => cueDraftReceiptUnused(session.key, stream, libraryInUse()),
          recover: (edit, valid, writing) => draftOwner.current === session.key
            ? historyRef.current!.recoverDraft(edit, valid, writing) : Promise.resolve(false),
          forget: (id, canRelease) => forgetCueDraftCommit(session.key, id, canRelease),
        },
        // A team save goes to the server, where a teammate could take half a word; a library stored as
        // one text is written whole, which would hold up the letters.
        savesWhileTyping: () => personal.current && libraryStoredByRecord('spx-gfx-shows'),
        setTimeout: (run, ms) => setTimeout(run, ms),
        clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      }),
    [session, followPart, practice],
  );
  const { flush: flushCueDraft, cancel: cancelDraft } = cueDraft;
  /** A typed form's edit still settling (home/TypedForm, E2.1) lands with the draft: every verb's
   *  wait covers it, a key or a panel's Take as much as a click that blurred the box. */
  const typedFlushers = useRef(new Map<() => void, () => boolean>());
  const registerTypedFlush = useCallback((flush: () => void, typing: () => boolean) => {
    typedFlushers.current.set(flush, typing);
    return () => void typedFlushers.current.delete(flush);
  }, []);
  /** The typed form's writes still landing through the rundown's history, awaited by the same wait,
   *  and whether the last one failed: then nothing typed is sent, since what is stored is not what the
   *  operator typed, until a later typed write lands. */
  const typedWrites = useRef<Promise<unknown>>(Promise.resolve());
  const typedSaves = useRef(createTypedSaves());
  const flushDraft = useCallback(() => {
    for (const flush of typedFlushers.current.keys()) flush();
    // Started at once, as before: a caller cancels the draft right after asking (`selectCue`).
    const native = flushCueDraft();
    return typedWrites.current.then(() => native);
  }, [flushCueDraft]);
  const drawnDraft = useDrawnDraft(cueDraft.part, session.geometry as StorePart<unknown>);
  // Operate has no Undo, so a change elsewhere is said there only when it dropped typed text.
  /** The cue whose typed text was just dropped, by name (#4125). */
  const typedDropped = useRef<string | null>(null);
  /** The verbs' `cuesEdited`, set once they exist below. */
  const rundownEdited = useRef<GraphicVerbs['cuesEdited']>(() => {});
  const history = useRundownHistory(
    show ?? null,
    setShows,
    (said, lost) => {
      const gone = lost !== undefined && cueDraft.part.get()?.cueId !== lost;
      const dropped = typedDropped.current ?? (gone ? cuesRef.current.find((c) => c.id === lost)?.label ?? null : null);
      typedDropped.current = null;
      if (said !== RUNDOWN_CHANGED) setRundownNote(said);
      else if (operate) setRundownNote(dropped === null ? null : 'This text was changed on another page, so what you typed was not kept.');
      else setRundownNote(dropped === null ? said : `${said} What you typed in “${dropped}” was not kept.`);
    },
    (a, b) => historySafety.current(a, b),
    () => {
      const typed = cueDraft.part.get();
      typedDropped.current = typed && (cuesRef.current.find((c) => c.id === typed.cueId)?.label ?? typed.label);
      cancelDraft();
    },
    cueDraft.rebased,
    (before, after) => { rundownIsMine(after); rundownEdited.current(before, after); },
    cueDraft.carried,
    cueDraft.pressed,
    rundownIsMine,
  );
  historyRef.current = history;
  useEffect(() => cueDraft.listen(DRAFT_ADAPTERS), [cueDraft]);
  // An edit recorded when a page of this production last went (control/cueDraft.ts `recover`),
  // once its cues are here (a team production arrives a moment after the page), against the
  // production as first loaded: the effect runs after the render that has them.
  const showHere = !!show;
  useEffect(() => {
    // Judged on the production as read again, when its first read missed a change (#4609).
    if (!showHere || (readLate.current && !readAgain)) return;
    cueDraft.recover();
    // An account's page can open before its session lets it write: the record waits for that.
    const again = () => cueDraft.recover();
    window.addEventListener('noacg-account-authoring', again);
    return () => window.removeEventListener('noacg-account-authoring', again);
  }, [cueDraft, showHere, readAgain]);
  useEffect(() => { void flushDraft(); void historyRef.current?.closeGroup(); }, [sub, flushDraft]);

  // ── PRODUCTION DATA: the tree, and what it resolves to (docs/PRODUCTION_DATA_PLAN.md) ────
  // The tree, its key and its two write roads are the session's `data` part, written only by
  // control/productionDataSession.ts, which says the rules. The page hands it the browser doors,
  // enters the mode the show is in, and reads the part. The DISPATCH sits further down, beside
  // `runVerb`, the sender it is handed.
  const startsFrom = useRef<JsonObject | undefined>(undefined);
  startsFrom.current = hostedSlug ? undefined : show?.data;
  /** The seed this page holds as its live tree, until somebody changes a value. */
  const seedTree = useRef<JsonObject | null>(null);
  /** What was connected when the page started from that seed, and is since (control/typedFollow.ts `stillConnected`). */
  const seedBindings = useRef<Show['bindings']>(undefined);
  const dataSession = useMemo(
    () =>
      createProductionDataSession(session, {
        backendConfigured,
        // A production this browser has not run yet starts from its own seed, so shared values that
        // came with it (a delivery, a copy) are there without Reset. Unpublished only: published, the
        // server's tree is the authority.
        loadLiveData: (showId) => {
          const tree = loadLiveData(showId, startsFrom.current);
          seedTree.current = tree === startsFrom.current ? tree : null;
          seedBindings.current = bindingsRef.current;
          return tree;
        },
        startsFrom: (tree) => tree === seedTree.current,
        saveLiveData,
        productionDataKey,
        fetchProductionData,
        patchProductionData,
        patchProductionDataBySlug,
        adjustProductionDataBySlug,
        every: (ms, run) => {
          const timer = window.setInterval(run, ms);
          return () => window.clearInterval(timer);
        },
        onStorage: (listener) => {
          const onStorage = (e: StorageEvent) => {
            if (e.key === null || e.key === PRODUCTION_DATA_KEY) listener();
          };
          window.addEventListener('storage', onStorage);
          return () => window.removeEventListener('storage', onStorage);
        },
        note: setNote,
      }),
    [session, backendConfigured],
  );
  // Entered again when the production arrives (a link opened before this browser had pulled it): the
  // seed was not there to start from until now.
  const canStart = hostedSlug !== null || !!show;
  useEffect(() => dataSession.published(hostedSlug), [dataSession, hostedSlug, canStart]);
  const { liveData, dataKey, treeRead, unsent: pressesUnsent, optimistic: treeOptimistic } = useStorePart(session.data);
  /** A Take sent until it lands has been out past the old 4 s window (#2655 R6). */
  const stillSending = useSyncExternalStore(subscribeStillSending, stillSendingCount) > 0;
  const { setLiveData, pressBound } = dataSession;

  /** Refuse a press on a shared value this page cannot count from yet, and say why. Bound presses
   *  are the only thing that has to wait: everything else on this surface reads the cue. */
  const boundPressReady = (): boolean => {
    if (!hostedSlug || treeRead) return true;
    setNote('This production’s shared values are still loading. Try that again in a moment.');
    return false;
  };

  const bindings = show?.bindings;
  /** What every bound field SHOULD be showing right now. */
  const resolved = useMemo(() => resolveBindings(liveData, bindings), [liveData, bindings]);
  const resolvedRef = useRef<ResolvedValues>(resolved);
  resolvedRef.current = resolved;
  /** One graphic's bound values from the newest tree: the ref a press's write moves at once, where
   *  `resolved` waits for the next render. */
  const boundNow = (graphic: string): Record<string, string> => resolveBindings(session.data.get().liveData, bindings)[graphic] ?? {};


  /**
   * The values a Take, an Update or the PREVIEW must carry for one graphic — bound fields
   * overlaid on the cue's own.
   *
   * THE RULE (plan §2.7): a bound field is never a stored cue value, so taking a cue prepared
   * at 1–0 while the tree says 3–2 airs 3–2. Read through a ref so long-lived callbacks do not
   * need this render's closure.
   */
  const withBoundValues = useCallback(
    (graphic: string, values: Record<string, string>) => overlayBoundValues(values, resolvedRef.current[graphic]),
    [],
  );

  // ── SHEET SOURCES: one browser reader per source while this page is open, under a lease, writing
  // through the session's source writer (control/sheetSource.ts says the rules). A reader is made
  // per source, tab and world (unpublished, or the published slug), and reads the bindings and
  // Pause at every read, so connecting a field or pausing needs no new reader.
  // The route keys this page by production (S4, #1566), so both live exactly as long as it does.
  const [clearedCues] = useState(clearedStore);
  /** What this page last chose with each list of the dashboard (control/listButton.ts), and the question its Update asked. */
  const [listChoices] = useState(() => new Map<string, Choice>());
  const [sameRow] = useState((): SameRow => new Map());
  const [listAsk] = useState(createListAsk);
  const [sourceStatus] = useState(createSourceStatusStore);
  const [readerTab] = useState(() => `tab-${Math.random().toString(36).slice(2, 10)}`);
  const sourcesRef = useRef(show?.sources);
  sourcesRef.current = show?.sources;
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  /** The tree as this page holds it, for the current match's picker. */
  const liveDataRef = useRef(liveData);
  liveDataRef.current = liveData;
  /** This page's source readers, by source id, while they run. */
  const readersRef = useRef(new Map<string, SheetReader>());
  /** Bracket sources whose last read came before the production's data (`currentToSay`). */
  const awaitingPick = useRef(new Set<string>());
  /** Sources the operator picked a current match on, under this page's lease, since its last read
   *  of them: that read takes the pick as new, so "None" then the held match recovers whatever the
   *  timing (control/bracketAdapter.ts `pickMarks`, #2473). */
  const [freshPicks] = useState(() => pickMarks((sourceId) => readersRef.current.get(sourceId)?.claim() ?? null));
  /** An operator's write of one value to the tree: the current match's pick, and the Live dock's
   *  break deadline (OS6 K7). Published, the tree is written with the production's data key; without
   *  it the value would stay in this browser, so it is refused and said. Onto the newest tree, so a
   *  write that landed since the last render keeps its value. */
  const writeTree = useCallback(
    (path: string, value: JsonValue, refused: string): boolean => {
      const data = session.data.get();
      if (dockShut.current) {
        setNote(`${refused}: ${dockShut.current}`);
        return false;
      }
      if (hostedSlug && !data.dataKey) {
        setNote(`${refused}: this page cannot write the production’s data yet.`);
        return false;
      }
      setLiveData(setPath(data.liveData, path, value));
      return true;
    },
    [session, hostedSlug, setLiveData],
  );
  /** The operator's current match of a bracket source (OS5b, B11, B14): written to the tree, and
   *  this page's reader reads at once (another tab's at its next read). */
  const currentMatch = useMemo(
    () => ({
      get: (sourceId: string) => pickOf(getPath(liveDataRef.current, currentMatchPath(sourceId))),
      pick: (sourceId: string, matchId: string | null) => {
        freshPicks.mark(sourceId);
        if (!writeTree(currentMatchPath(sourceId), matchId ?? '', 'The current match was not picked')) {
          freshPicks.unmark(sourceId);
          return;
        }
        sourceStatus.poke(sourceId);
      },
    }),
    [writeTree, sourceStatus, freshPicks],
  );
  const graphicsRef = useRef(show?.graphics);
  graphicsRef.current = show?.graphics;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  /** A pool graphic's fields as the editor draws them: its library version, not the snapshot. */
  const fieldsOf = useCallback((name: string): FieldDescriptor[] | null => {
    const graphic = graphicsRef.current?.find((g) => g.name === name);
    return graphic ? fieldDescriptors(templateForSavedGraphic(graphic, libraryRef.current).fields) : null;
  }, []);
  /** A pool graphic's OGraf declaration (E1.2a), from its library version as its fields are. */
  const templateOgrafOf = useCallback((name: string): unknown => {
    const graphic = graphicsRef.current?.find((g) => g.name === name);
    return graphic ? templateForSavedGraphic(graphic, libraryRef.current).ograf : undefined;
  }, []);
  const declaredOf = useCallback((name: string): DeclaredRead => readOgrafDeclared(templateOgrafOf(name)), [templateOgrafOf]);
  const livePresenceRef = useRef(livePresence);
  livePresenceRef.current = livePresence;

  // ── LIVE CANDIDATES (E7.1; control/selectionAir.ts): what a cue's selection resolves to in the
  // newest tree, and the instances this page aired, kept in this browser across a reload. ──
  const collectionsRef = useRef(show?.collections);
  collectionsRef.current = show?.collections;
  const publishedRef = useRef(!!hostedSlug);
  publishedRef.current = !!hostedSlug;
  const hostedSlugRef = useRef(hostedSlug);
  hostedSlugRef.current = hostedSlug;
  // ── ONE SET OF VALUES ACROSS PAGES (control/cueShare.ts, #783): this page announces each save of
  // its own that reached the server, and pulls at once when another page announces one, so a key
  // fixed on a phone is what this page's Reveal sends. ──
  const renderWaiters = useRef<(() => void)[]>([]);
  const teamShowRef = useRef(false);
  teamShowRef.current = !!show?.teamId;
  useEffect(() => {
    const waiting = renderWaiters.current.splice(0);
    for (const done of waiting) done();
  });
  const [cueShare] = useState(() =>
    createCueShare(uuid(), {
      stage: (data) => (hostedSlugRef.current ? announceSaved(hostedSlugRef.current, SHARE_GRAPHIC, data) : null),
      pull: async () => {
        const at = Date.now();
        if (teamShowRef.current) {
          await refreshTeams();
          return teamReadSince(id, at) ? 'read' : 'away';
        }
        const { retrying } = await syncNow();
        return syncReadSince(id, at) ? 'read' : retrying ? 'away' : 'refused';
      },
      readSince: (at) => (teamShowRef.current ? teamReadSince : syncReadSince)(id, at),
      mayLookAgain: () => !teamShowRef.current && getSyncState().phase === 'synced',
      unsaid: () => setNote('Other open pages of this production may not have your last change yet.'),
      hash: () => cuesHash(cuesRef.current, graphicsRef.current),
      // The render of what the pull wrote; a pull that changed nothing renders nothing, so a short
      // wait answers too.
      rendered: () => new Promise<void>((resolve) => {
        renderWaiters.current.push(resolve);
        setTimeout(resolve, 250);
      }),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    }),
  );
  useEffect(() => {
    cueShareRef.current = cueShare;
    return () => {
      cueShareRef.current = null;
      cueShare.dispose();
    };
  }, [cueShare]);
  useEffect(() => {
    // A record that is away for a moment says nothing about publishing.
    if (!missing && !hostedSlug) cueShare.logEnded();
  }, [cueShare, missing, hostedSlug]);
  /** A press on the phone page wrote its figure into the cue. */
  const phoneWrote = useRef(false);
  // What counts as this page's own save landing is control/cueShare.ts `createSaveWatch`.
  const teamShow = show ? !!show.teamId : null;
  useEffect(() => {
    if (teamShow === null) return;
    // The phone page saves only what a press left in its cue, and opening it announces nothing.
    const watch = createSaveWatch(() => { if (!phone || phoneWrote.current) cueShare.saved(); });
    if (!teamShow) return onSyncState((s) => watch.syncPhase(s.phase));
    return subscribeTeamState(() => watch.teamSaving(getTeamState().saving[id]));
  }, [cueShare, id, teamShow, phone]);
  /** The newest tree and records a selection resolves against; a published tree still unread is
   *  not one to take or judge from (control/selectionAir.ts `readable`). */
  const selectionFacts = useCallback(
    (): SelectionFacts => {
      const data = session.data.get();
      const slug = publishedRef.current ? hostedSlugRef.current : null;
      return { collections: collectionsRef.current, bindings: bindingsRef.current, tree: data.liveData, fieldsOf, readable: !publishedRef.current || data.treeRead, ordered: !slug || sendsInOrder(slug) };
    },
    [session, fieldsOf],
  );
  /** WHAT A TAKE OR AN UPDATE SENDS FOR A CUE'S TYPED DATA (E1.2a, model/ografTyped.ts): its
   *  envelope with each bound field's value from the newest tree, read by the typed target adapter
   *  (never as text), validated whole; then only while every output this page sees reads it. */
  const typedMemo = useRef(createTypedSendMemo());
  // The server follows a marked typed command (control/typedFollow.ts, #3085): asked again for each
  // production this page publishes or opens.
  const typedServerFollows = useRef(false);
  useEffect(
    () => (hostedSlug ? watchServerFollow(hostedTypedFollowReady, (ready) => (typedServerFollows.current = ready)) : void (typedServerFollows.current = false)),
    [hostedSlug],
  );
  const typedSendOf = useCallback(
    (cue: ShowCue, graphic: string): TypedSend => {
      const data = session.data.get();
      return typedMemo.current(cue, {
        declared: declaredOf(graphic),
        bindings: bindingsRef.current?.[graphic],
        tree: data.liveData,
        treeRead: data.treeRead,
        published: publishedRef.current,
        presence: livePresenceRef.current,
        showId: id,
      });
    },
    [session, declaredOf, id],
  );
  // THE PUBLISHED SCHEMAS (control/publishedSchemas.ts, #3287): the published panel's `typedSchema`
  // per graphic, read again once this page knows of a newer publication: its own, or one another
  // page or an output announces.
  const showIdRef = useRef(showId);
  showIdRef.current = showId;
  const [publishedSchemas] = useState(() =>
    createPublishedSchemas({
      read: () => readPublishedPanel(showIdRef.current ?? ''),
      later: (ms, run) => {
        const timer = window.setTimeout(run, ms);
        return () => window.clearTimeout(timer);
      },
    }),
  );
  // Every publication known, not only the highest number: one announced from before an unpublish
  // can outnumber the current one, and the store finds it stale by reading (#3341).
  const announcedKey = JSON.stringify(
    [publishedStamp, ...livePresence.operators.map((o) => o.pub), ...livePresence.peers.map((p) => p.ready?.v)]
      .flatMap((v) => (v ? [[v.n, v.h] as const] : []))
      .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
  );
  const announcedVersions = useMemo(
    () => (JSON.parse(announcedKey) as [number, string][]).map(([n, h]): HeldVersion => ({ n, h })),
    [announcedKey],
  );
  const typedShow = useMemo(() => !!show?.graphics.some((g) => typedPublishedSchema(templateOgrafOf(g.name))), [show, templateOgrafOf]);
  useEffect(
    () => publishedSchemas.newest(announcedVersions, !!hostedSlug && !!showId && typedShow),
    [publishedSchemas, announcedVersions, hostedSlug, showId, typedShow],
  );
  useEffect(() => () => publishedSchemas.reset(), [publishedSchemas]);
  /** What decides whether this page's typed command of a graphic carries the server's mark: one
   *  reading for a Take, an Update and the follow's own sends. */
  const markFactsOf = useCallback(
    (graphic: string) => {
      const declared = declaredOf(graphic);
      return {
        published: publishedRef.current,
        serverFollows: typedServerFollows.current,
        optimistic: !!session.data.get().optimistic,
        schemaPublished: publishedSchemas.published(graphic, declared),
        declared,
      };
    },
    [session, declaredOf, publishedSchemas],
  );
  const typedFor = useCallback(
    (cue: ShowCue, graphic: string): TypedSend => withServerFollow(typedSendOf(cue, graphic), markFactsOf(graphic)),
    [typedSendOf, markFactsOf],
  );
  /** The connected fields of a cue that would air the graphic's sample, since the newest tree holds
   *  nothing for them (control/unreadFields.ts, #4119). `values`: the cue's own, as they stand. */
  const unreadOf = useCallback(
    (cue: ShowCue, graphic: string, values: Readonly<Record<string, JsonValue>>): SampleField[] =>
      unreadFields({
        bound: bindingsRef.current?.[graphic],
        tree: session.data.get().liveData,
        values: typedValuesOf(cue.typed)?.values ?? values,
        typed: cue.typed !== undefined,
        samples: () => (cue.typed === undefined ? nativeSamples(fieldsOf(graphic) ?? []) : typedSamples(declaredOf(graphic))),
      }),
    [session, fieldsOf, declaredOf],
  );
  /** Until the shared values are read, the tree here says nothing about the source. */
  const unreadWords = (unread: readonly SampleField[], graphic: string): string | null =>
    unread.length > 0 && valuesOnTheWay(publishedRef.current, session.data.get())
      ? 'This production’s shared values are still loading.'
      : unreadReason(unread, bindingsRef.current?.[graphic], sourcesRef.current);
  const unreadReasonOf = (cue: ShowCue, graphic: string): string | null => unreadWords(unreadOf(cue, graphic, cueDraft.view(cue).values), graphic);
  /** The typed values a Take of this cue would carry, for PREVIEW: the same envelope and adapter,
   *  without the outputs' capability, which is no question for a monitor on this page. */
  const typedPreviewMemo = useRef(createTypedSendMemo());
  const typedPreviewOf = (cue: ShowCue, graphic: string): TypedSend => {
    const data = session.data.get();
    return typedPreviewMemo.current(cue, {
      declared: declaredOf(graphic),
      bindings: bindingsRef.current?.[graphic],
      tree: data.liveData,
      treeRead: data.treeRead,
      published: false,
      presence: NO_PRESENCE,
      showId: id,
    });
  };
  /** The fields of a cue nothing typed or pressed here may move (E7.1): its candidate's, and every
   *  field of a cue this build reads only (a later version's selection). */
  const candidateFields = (cue: ShowCue): string[] =>
    selectionReadOnly(cue, collectionsRef.current) ? (fieldsOf(cueGraphicName(cue) ?? '') ?? []).map((d) => d.key) : selectedFields(cue, collectionsRef.current);
  useEffect(() => session.selections.set(readSelectionAir(loadSelectionAir(id))), [session, id]);
  const keepSelections = useCallback(
    (next: SelectionAir) => {
      if (next === session.selections.get()) return;
      session.selections.set(next);
      saveSelectionAir(id, writeSelectionAir(next));
    },
    [session, id],
  );
  /** The follow pass, as the effect below runs it; set every render so it reads this render's facts. */
  const followRef = useRef<() => void>(() => {});
  // A layer whose sends' answers are lost (restored, or a press with no answer) waits out its
  // settling before it decides or sends: one follow pass when it ends, so a quiet tree still gets one.
  useEffect(
    () =>
      watchSettling(session.selections, {
        now: () => Date.now(),
        follow: () => followRef.current(),
        setTimeout: (run, ms) => window.setTimeout(run, ms),
        clearTimeout: (timer) => window.clearTimeout(timer),
      }),
    [session, id],
  );
  const selectionIo = useMemo<SelectionAirIo>(
    () => ({ part: session.selections, keep: keepSelections, now: () => Date.now(), followNow: () => followRef.current(), alive: session.alive }),
    [session, keepSelections],
  );
  heardFromOthers.current = (items) => foreignSelection(selectionIo, items, sentHere);
  /** A Take or an Update put this cue's selection on the layer (control/selectionAir.ts). */
  const selectionAired = useCallback(
    (graphic: string, cueId: string, take: SelectionTake, moves?: boolean) => pressSelection(selectionIo, graphic, cueId, take, moves),
    [selectionIo],
  );
  /** Every candidate cue's resolution in this render's tree, made once: the rundown, PREVIEW, the
   *  editor and the Take refusals all read it. A press resolves again from the newest tree. */
  const candidates = useMemo(() => {
    const facts = selectionFacts();
    return new Map(cues.filter((c) => c.selection !== undefined).map((c) => [c.id, selectionTake(c, cueGraphicName(c), facts)] as const));
    // The facts are read through refs; these are what they move with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cues, liveData, treeRead, hostedSlug, show?.collections, bindings, selectionFacts, cueGraphicName]);
  const candidateTake = (cue: ShowCue): SelectionTake => candidates.get(cue.id) ?? selectionTake(cue, cueGraphicName(cue), selectionFacts());
  /** The edited cue's live candidate as the editor shows it (E7.1). A cue carrying typed OGraf
   *  data is read-only here, with the reason (model/ografTyped.ts, E1.1). */
  const candidateOf = (cue: ShowCue | null): CueCandidate | null => {
    const typed = cue && typedReadOnly(cue) ? typedSendRefusal(cue) : null;
    if (typed) return { readOnly: typed, label: '', fields: new Set(), values: {}, notReady: null };
    // A running vote's counts read out like a live candidate's: the vote moves them (#3423).
    // A field bound to production data keeps its own readout: the tree's value is what airs.
    const bound = cue ? boundFields(cueGraphicName(cue) ?? '') : {};
    const live = cue && cue.selection === undefined ? Object.entries(followFigures[cue.id] ?? {}).filter(([f]) => !bound[f]) : [];
    if (live.length && !typedUndrawn(cue)) return { readOnly: null, mark: 'Follows the vote', label: '', fields: new Set(live.map(([f]) => f)), values: Object.fromEntries(live), notReady: null };
    if (!cue || cue.selection === undefined) return typedUndrawn(cue);
    const fields = new Set(selectedFields(cue, show?.collections));
    const gate = selectionGate(cue, show?.collections, cueGraphicName(cue), bindings);
    if (gate.status === 'read-only') return { readOnly: gate.reason, label: '', fields, values: {}, notReady: null };
    const take = candidateTake(cue);
    const label = gate.status === 'ok' ? `Live candidate: ${gate.recipe.key.map((path, i) => `${path} ${String(gate.selection.key[i])}`).join(', ')}` : 'Live candidate';
    return { readOnly: null, label, fields, values: take.status === 'ok' ? take.values : {}, notReady: take.status === 'refused' ? take.reason : null };
  };
  /** A cue whose typed data is on but whose graphic's schema this page cannot draw now (its
   *  declaration lost or unreadable): its envelope's values read out, read-only, as E1.2a showed
   *  them, so its native strings never look editable for air. */
  const typedUndrawn = (cue: ShowCue | null): CueCandidate | null => {
    const envelope = cue ? typedValuesOf(cue.typed) : null;
    if (!cue || !envelope) return null;
    const declared = declaredOf(cueGraphicName(cue) ?? '');
    if (declared.status === 'ok' && declared.fields) return null;
    const bound = boundFields(cueGraphicName(cue));
    const values = nativeOf(envelope);
    return { readOnly: null, label: '', mark: 'Typed', fields: new Set(Object.keys(values).filter((k) => !bound[k])), values, notReady: null };
  };
  /** The editor's typed data switch (E1.2a), for a cue whose graphic declares an OGraf schema. */
  const [typedNote, setTypedNote] = useState<{ cueId: string; note: string } | null>(null);
  const typedSwitch = (cue: ShowCue | null): CueTypedSwitch | null => {
    const graphic = cue ? cueGraphicName(cue) : null;
    const declared = graphic ? declaredOf(graphic) : null;
    if (!isGraphicCue(cue) || cue.selection !== undefined || declared?.status !== 'ok' || !declared.fields || typedReadOnly(cue)) return null;
    return {
      on: cue.typed !== undefined,
      note: typedNote?.cueId === cue.id ? typedNote.note : null,
      toggle: async (on) => {
        if (!show || !(await flushDraft())) return;
        const result = keptWrite(() => setCueTyped(show.id, cue.id, on, templateOgrafOf(graphic!)));
        setShows(result.shows);
        const failure = await result.kept;
        setTypedNote(failure ? { cueId: cue.id, note: failure } : null);
        // The form now shows what is stored, so an earlier failed typed edit no longer stands.
        if (!failure) typedSaves.current.landed(cue.id, TYPED_VALUES_PART, true);
      },
    };
  };
  /** Each typed cue's rundown summary from its typed values, bound ones from the tree (E2.1,
   *  `typedSummary`), made once per rundown, graphics and tree, not per row and render. */
  const typedSummaries = useMemo(() => {
    const out = new Map<string, string>();
    for (const cue of cues) {
      const envelope = typedValuesOf(cue.typed);
      const graphic = envelope ? cueGraphicName(cue) : null;
      const declared = graphic ? declaredOf(graphic) : envelope && isOgrafCue(cue) ? ografDeclared(playoutItemFor(cue)) : null;
      if (envelope && declared?.status === 'ok' && declared.fields) out.set(cue.id, typedSummary(declared.fields, typedRowValues(declared.fields, envelope.values, graphic ? bindings?.[graphic] : undefined, liveData)));
    }
    return out;
  }, [cues, cueGraphicName, declaredOf, playoutItemFor, liveData, bindings]);
  /** A cue as stored now, read after a verb's wait (E2.1): the typed form writes the record itself,
   *  so its last edit is newer than the render the press was made from. */
  const storedCue = (cue: ShowCue): ShowCue => loadShows().find((s) => s.id === id)?.cues?.find((c) => c.id === cue.id) ?? cue;
  /** A typed form's write through the rundown's history, like every authored edit: undoable, and never
   *  read as another tab's change that clears the stacks. A refusal is the history's note. */
  const keepTyped = (cue: ShowCue) => (write: () => { error: string | null; shows: Show[] }, label: string, part: string) => {
    const landing = history.write(write, label).then((ok) => {
      typedSaves.current.landed(cue.id, part, ok);
      return ok;
    });
    typedWrites.current = typedWrites.current.then(() => landing);
  };
  /** The same form for a graphic on an OGraf server, from the definition kept with it. */
  const ografFormOf = (cue: ShowCue, item: PlayoutItem): CueTypedForm | null => {
    const declared = ografDeclared(item);
    const envelope = typedValuesOf(cue.typed);
    if (!show || !envelope || declared.status !== 'ok' || !declared.fields || typedReadOnly(cue)) return null;
    const values = {
      fields: declared.fields,
      value: envelope.values,
      errors: typedErrorsByPath(declared.fields, envelope.values),
      onChange: (update: (current: JsonValue | undefined) => JsonValue | undefined) => keepTyped(cue)(() => setCueTypedValues(show.id, cue.id, update), 'Edit typed data', TYPED_VALUES_PART),
    };
    return { values, actions: [], register: registerTypedFlush, onAir: false };
  };
  /** The edited cue's TYPED FORM (E2.1, home/TypedForm): its typed values while they are on, and
   *  each declared action's arguments. Every edit is one write of the draft as it is; a value that
   *  does not fit is marked, kept, and refused only by what would send it. A field bound to the
   *  production's data is judged by the value the tree gives it, so its kept value marks nothing. */
  const typedFormOf = (cue: ShowCue | null): CueTypedForm | null => {
    const item = cue && isOgrafCue(cue) ? playoutItemFor(cue) : null;
    if (cue && isOgrafItem(item)) return ografFormOf(cue, item);
    const graphic = cue ? cueGraphicName(cue) : null;
    const declared = graphic ? declaredOf(graphic) : null;
    if (!show || !isGraphicCue(cue) || declared?.status !== 'ok' || typedReadOnly(cue)) return null;
    const envelope = typedValuesOf(cue.typed);
    const bound = boundFields(graphic);
    const fields = declared.fields;
    const kept = keepTyped(cue);
    const values = envelope && fields
      ? {
          fields,
          value: envelope.values,
          errors: new Map([...typedErrorsByPath(fields, envelope.values)].filter(([at]) => !bound[at.split(/[.[]/)[0]])),
          onChange: (update: (current: JsonValue | undefined) => JsonValue | undefined) => kept(() => setCueTypedValues(show.id, cue.id, update), 'Edit typed data', TYPED_VALUES_PART),
        }
      : null;
    // Argument forms only where a press can be received (`receivesTypedActions`), as its ⚡ button.
    const pooled = graphicsRef.current?.find((g) => g.name === graphic);
    const receives = !!pooled && receivesTypedActions(templateForSavedGraphic(pooled, libraryRef.current));
    const actions = declared.description.actions.flatMap((a) => {
      if (!a.args || !receives) return [];
      const value = actionArgsOf(a, cue.typedArgs);
      return [{ id: a.id, name: a.name, node: a.args, value, errors: typedErrorsByPath(a.args, value), onChange: (update: (current: JsonValue | undefined) => JsonValue | undefined) => kept(() => setCueTypedArgs(show.id, cue.id, a, update), `Edit ${a.name}`, typedActionPart(a.id)) }];
    });
    return values || actions.length ? { values, actions, register: registerTypedFlush, onAir: !!graphic && liveCue[graphic] === cue.id } : null;
  };
  /** The writer's menu for the edited cue (E7.2a): the people each of its graphic's recipes
   *  offers in this render's tree, and the cue's pick. Null for a cue no recipe serves, or one this
   *  build reads only. */
  const candidatePicker = (cue: ShowCue | null): CandidatePicker | null => {
    const graphic = cue ? cueGraphicName(cue) : null;
    if (!cue || !graphic || !isGraphicCue(cue) || selectionReadOnly(cue, show?.collections)) return null;
    const recipes = (show?.collections ?? []).flatMap((raw) => {
      const read = readCollectionRecipe(raw);
      return read.status === 'ok' && read.recipe.graphic === graphic && read.recipe.key.length >= 2 ? [read.recipe] : [];
    });
    if (recipes.length === 0) return null;
    const gate = selectionGate(cue, show?.collections, graphic, bindings);
    const pick = gate.status === 'ok' ? JSON.stringify([gate.selection.recipe, gate.selection.key]) : null;
    return {
      // This cue on air with another person than it now picks: the picture changes at ✎ Update.
      // Read by the editor from the session's own part, so a capture landing redraws the note.
      waitsForUpdate:
        liveCue[graphic] === cue.id
          ? {
              part: session.selections,
              differs: (air) => {
                const aired = airedSelectionOf(air, graphic);
                return !!aired?.known && aired.cueId === cue.id && JSON.stringify([aired.selection.recipe, aired.selection.key]) !== pick;
              },
            }
          : null,
      options: recipes.map((recipe) => {
        const listed = entitiesIn(recipe, liveData);
        return { recipe: recipe.id, ...('problem' in listed ? { entities: [], problem: listed.problem } : { entities: listed.entities, problem: null }) };
      }),
      value: pick ?? (cue.selection === undefined ? '' : 'invalid'),
      onPick: (recipe, key) => void pickCandidate(cue, recipe && key ? { v: SELECTION_VERSION, recipe, key } : null),
    };
  };
  /** THE SELECTION WRITER's one door from this page (model/shows.ts `setCueSelection`): the
   *  record is checked by the reader inside the write, on the record each door writes. Detaching
   *  (Fill) keeps what the candidate shows now as the cue's own values. A cue on air keeps its
   *  captured candidate until ✎ Update. */
  const pickCandidate = async (cue: ShowCue, selection: CueSelection | null) => {
    if (!show) return;
    const take = selection === null ? candidateTake(cue) : null;
    const snapshot = take?.status === 'ok' ? take.values : undefined;
    // The label follows the pick when it named a person the recipe lists (#1726).
    const raw = selection && (show.collections ?? []).map(readCollectionRecipe).find((r) => r.status === 'ok' && r.recipe.id === selection.recipe);
    const listed = raw?.status === 'ok' ? entitiesIn(raw.recipe, liveData) : null;
    const people = listed && 'entities' in listed ? listed.entities : [];
    const next = selection && people.find((e) => JSON.stringify(e.key) === JSON.stringify(selection.key));
    const label = next ? (current: string) => pickedLabel(current, people, personText(next)) : undefined;
    // A rundown edit like any other: one undoable step, said only once it lands.
    const saved = await writeRundown(
      () => setCueSelection(show.id, cue.id, selection, selectionCheck, snapshot, label),
      'Live candidate',
      'The live candidate was not saved',
    );
    // Nothing resolved to hold: the cue keeps the values it had, and says so.
    if (saved && cue.selection !== undefined && selection === null && !snapshot) setNote('Fixed values: the candidate could not be read, so the cue keeps its own values.');
  };
  /** `text` in the one form every field connected to `path` takes ("TRUE" is "1" for a toggle), or
   *  null when one cannot hold it or they need different forms (control/sheetSource.ts). */
  const sourceAccept = useCallback(
    (path: string, text: string): string | null => pathValue(connectedFields(bindingsRef.current, path, fieldsOf), text),
    [fieldsOf],
  );
  // A message Sheet's rows go to the production's inbox through the operator door (data-sources C3).
  const messages = useMessagesBackend(show ?? null).backend;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  // Its YouTube live chat keeps reading while the page is open, and reconnects on reload.
  useMessageSources(phone ? null : (show ?? null), messages);
  // Sheet tabs, news feeds (data-sources C4) and local files (#2184) each have one reader; a feed's
  // reads go through the guarded feed route, every 5 minutes (control/feedSource.ts); a file is read
  // through this browser's handle for it, every 5 s like a tab (control/fileSource.ts).
  // Only what a reader is built from, so a rename or a Pause never restarts one.
  // A connector NoaCG reads itself (obs-scenes OS5a) has a reader too: its payload through the route.
  // A disconnected source's file is forgotten by NoaCG Bridge too, now or when it next runs.
  const sourcesSeen = useRef(new Set<string>());
  const sourceIds = show ? show.sources?.map((s) => s.id).join(' ') ?? '' : null;
  useEffect(() => {
    if (sourceIds === null || phone) return;
    const now = new Set(sourceIds.split(' '));
    void tidyBridgeFiles(id, now, new Set(sourcesSeen.current));
    for (const source of now) sourcesSeen.current.add(source);
  }, [id, sourceIds, phone]);
  const readerPlan = JSON.stringify(
    (phone ? [] : (show?.sources ?? [])).filter(hasReaderLine).map((s) => [s.id, { kind: s.kind, config: s.config }, s.kind !== 'external' && Boolean(s.inbox)] as ReaderPlan),
  );
  useEffect(() => {
    const plan = JSON.parse(readerPlan) as ReaderPlan[];
    const world = hostedSlug ?? 'local';
    const inboxes = new Map(
      plan
        .filter(([, , inbox]) => inbox)
        .map(([sourceId]) => [
          sourceId,
          createSheetInbox({
            sourceId,
            label: () => sourcesRef.current?.find((s) => s.id === sourceId)?.label ?? 'Messages',
            backend: () => messagesRef.current,
            holds: (): boolean => readers.get(sourceId)?.holds() ?? false,
            // The note is this Sheet's only while the problem lasts.
            onProblem: (problem) =>
              setNote((prev) => (problem ? `Message Sheet: ${problem}.` : prev?.startsWith('Message Sheet:') ? null : prev)),
          }),
        ]),
    );
    const readers: Map<string, SheetReader> = new Map(
      plan.map(([sourceId, source]) => {
        const common: Omit<SheetReaderOptions, 'shape'> = {
          key: `${id}:${sourceId}`,
          sourceId,
          tab: readerTab,
          world,
          io: {
            now: Date.now,
            setTimer: (run, ms) => setTimeout(run, ms),
            clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
            fetch: (url, init) => fetch(url, init),
            readLease: readSheetLease,
            writeLease: writeSheetLease,
            reportError: (error) => queueMicrotask(() => { throw error; }),
            // Published, the lease lives on the row, shared with the other pages and the tick.
            door: hostedSlug
              ? publishedLeaseDoor({
                  slug: hostedSlug,
                  sourceId,
                  owner: readerTab,
                  hold: dataSession.holdServerTree,
                  note: setNote,
                  leaseMs: source.kind === 'feed' ? FEED_LEASE_MS : source.kind === 'external' ? jsonLeaseMs(source.config.read.everyMs) : undefined,
                })
              : undefined,
          },
          connected: () => new Set(sourcePaths(bindingsRef.current, sourceId).map((p) => p.path)),
          accept: sourceAccept,
          graphics: () => followedGraphics(bindingsRef.current, sourceId, fieldsOf),
          shown: () => {
            const { liveData: tree, treeRead: read, optimistic } = session.data.get();
            if (hostedSlug && (!read || optimistic)) return null;
            return (path) => {
              const value = getPath(tree, path);
              return value === undefined || value === null ? undefined : String(value);
            };
          },
          readShown: dataSession.readTree,
          paused: () => Boolean(sourcesRef.current?.find((s) => s.id === sourceId)?.paused),
          write: dataSession.applySourcePatch,
          onStatus: (status) => sourceStatus.set(sourceId, status),
        };
        if (source.kind === 'external') {
          // The registration as the route reads it: its lists and recipe evaluate each payload.
          const registration = readExternalRegistration({ id: sourceId, kind: 'external', config: source.config });
          return [
            sourceId,
            createJsonReader({
              ...common,
              url: source.config.endpoint,
              everyMs: source.config.read.everyMs,
              // Another page's pick (the Live dock's) writes only the tree, which tells no page, so a
              // published bracket's reader reads the tree beside its source (B14). Not while this
              // page's own write is out: a read ahead of it would put the old pick back.
              ...(hostedSlug && registration.ok && registration.registration.adapter !== undefined
                ? { freshen: async () => (session.data.get().optimistic ? undefined : dataSession.refresh()) }
                : {}),
              // An open page knows the operator's current match (obs-scenes OS5b, B11, B12).
              project: (payload, previous) => {
                const current = currentToSay(!!hostedSlug, session.data.get(), sourceId, previous, freshPicks);
                if (!current && registration.ok && registration.registration.adapter !== undefined) awaitingPick.current.add(sourceId);
                return projectJson({
                  sourceId,
                  payload,
                  bindings: bindingsRef.current,
                  fieldsOf,
                  registration,
                  collections: collectionReads(collectionsRef.current, sourceId),
                  current,
                });
              },
            }),
          ] as const;
        }
        // A JSON file's lists and mapping evaluate each payload, as a JSON address's do.
        const fileSettings = source.kind === 'file' && source.config.format === 'json' ? readFileSettings(source.config) : null;
        const reader =
          source.kind === 'feed'
            ? createFeedReader({ ...common, url: source.config.url })
            : source.kind === 'file'
              ? createFileReader({
                ...common,
                shape: source.config.shape,
                file: source.config,
                handle: () => loadFileHandle({ production: id, id: sourceId, config: source.config }),
                ...(fileSettings
                  ? { project: (payload: unknown) => projectJson({ sourceId, kind: 'file', payload, bindings: bindingsRef.current, fieldsOf, registration: fileSettings }) }
                  : {}),
              })
              : createSheetReader({
                ...common,
                link: { sheetId: source.config.sheetId, gid: source.config.gid, published: source.config.published },
                shape: source.config.shape,
                inbox: inboxes.get(sourceId)?.take,
              });
        return [sourceId, reader] as const;
      }),
    );
    readersRef.current = readers;
    sourceStatus.onPoke((sourceId) => readers.get(sourceId)?.poke());
    // A reload or a closed tab runs no cleanup: let the leases go as the page leaves, so the
    // next page (or, published, the tick) reads at once instead of waiting the lease out.
    const leave = () => {
      for (const reader of readers.values()) reader.release();
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      for (const inbox of inboxes.values()) inbox.stop();
      readersRef.current = new Map();
      for (const [sourceId, reader] of readers) {
        reader.stop();
        sourceStatus.set(sourceId, undefined);
      }
    };
  }, [readerPlan, hostedSlug, id, readerTab, session, dataSession, sourceStatus, sourceAccept, fieldsOf, freshPicks]);
  // A read that could not say the current match, the production's data being unread, is made again
  // once that data arrives, instead of a whole interval later (#4420).
  useEffect(() => {
    if (!treeRead) return;
    for (const sourceId of awaitingPick.current) readersRef.current.get(sourceId)?.poke();
    awaitingPick.current.clear();
  }, [treeRead]);
  // PUBLISHED, a connection, a disconnection and a Pause reach the row at once (data-sources C2):
  // the operator door then takes the new path, the tick honours the Pause with every page closed,
  // and nothing waits for the next publish. One writer per published production, one write at a
  // time with the newest value last (control/sheetSource.ts `latestWriter`). The value the page
  // opens with (or publishes) is not written, so a page holding an older copy cannot overwrite
  // newer sources, unless the row has never had any (published before migration 0097); every
  // change after it is, a return to that first value included. Operate writes none: it follows the
  // record a little behind, so its write could put an older binding over the production page's.
  // Keys sorted: a record read back from the server (jsonb reorders keys) is not a change.
  const sourcesPlan = hostedSlug ? canonical({ bindings: bindings ?? {}, sources: show?.sources ?? [], collections: show?.collections ?? [] }) : null;
  const sourcesPlanRef = useRef(sourcesPlan);
  sourcesPlanRef.current = sourcesPlan;
  const sourcesWriter = useRef<ReturnType<typeof latestWriter<string>> | null>(null);
  useEffect(() => {
    if (!hostedSlug || runsOnly) return;
    let noted = false;
    const writer = latestWriter(
      async (plan: string) => {
        const planned = JSON.parse(plan) as PublishedSources;
        const held = await writePublishedSources(id, planned);
        if (held) setNote(`The change has not reached the published production: ${held}`);
        for (const source of planned.sources ?? []) sourceStatus.poke(source.id);
      },
      {
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
        retryMs: SOURCES_RETRY_MS,
        failed: (error) => {
          if (!noted) setNote(`The change has not reached the published production: ${error.message}`);
          noted = true;
        },
      },
    );
    sourcesWriter.current = writer;
    // A row published before migration 0097 has no sources yet: this page's become its first, by a
    // write that lands only while the row is still without them, retried as the same condition.
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const first = () => {
      const plan = sourcesPlanRef.current;
      if (!live || !plan) return;
      const planned = JSON.parse(plan) as PublishedSources;
      const planSources = planned.sources;
      if (!planSources?.length) return;
      firstPublishedSources(id, planned)
        .then((wrote) => {
          if (live && wrote) for (const source of planSources) sourceStatus.poke(source.id);
        })
        .catch(() => {
          if (live) retry = setTimeout(first, SOURCES_RETRY_MS);
        });
    };
    first();
    return () => {
      live = false;
      clearTimeout(retry);
      writer.stop();
      if (sourcesWriter.current === writer) sourcesWriter.current = null;
    };
  }, [hostedSlug, id, sourceStatus, runsOnly]);
  /** The first value seen for this slug, and whether the page has changed it since: the first
   *  value seen again before any change is no change (an effect run twice, as React does in
   *  development, or a reload), and after one it is (Resume back to it). */
  const firstFor = useRef<{ slug: string; plan: string; changed: boolean } | null>(null);
  useEffect(() => {
    if (!sourcesPlan || !hostedSlug || runsOnly) return;
    const first = firstFor.current;
    if (first?.slug !== hostedSlug) {
      firstFor.current = { slug: hostedSlug, plan: sourcesPlan, changed: false };
      // Collections already over the cap are on no write of this page (#3179): say so on open,
      // as the writer does after a change, without writing anything.
      const held = collectionsRefusal((JSON.parse(sourcesPlan) as PublishedSources).collections);
      if (held) setNote(held);
      return;
    }
    if (!first.changed && first.plan === sourcesPlan) return;
    first.changed = true;
    sourcesWriter.current?.push(sourcesPlan);
  }, [sourcesPlan, hostedSlug, runsOnly]);
  /** A Connect review's values, shown on the PREVIEW monitor while the review is open. */
  const [connectPreview, setConnectPreview] = useState<{ graphic: string; values: Record<string, string> } | null>(null);

  /** The paths this production has bound, per graphic — what the cue editor greys out. */
  const boundFields = useCallback(
    (graphic: string | null): Record<string, string> => (graphic ? (bindings?.[graphic] ?? {}) : {}),
    [bindings],
  );

  cuesRef.current = cues;
  /** The cue as the operator currently sees it — draft over the latest mounted record, read from the
   *  part at the call: what a verb reads after its wait (control/cueDraft.ts). */
  const cueView = cueDraft.view;

  // The log names cues by the LABEL the operator wrote, the draft's while one is typed. It is read
  // from long-lived callbacks, so it reads the part and the record at the call.
  const cueLabel = cueDraft.label;
  // A ⚡ press is logged by its BUTTON's name, not the machine's event id (control/eventLog.ts).
  // Read through a ref for the same reason as the cue names: the log callbacks are long-lived.
  // Filled from `poolMachines` below, which parses every graphic in the production once.
  /** The graphics that can take themselves off (control/selfClear.ts), read from the same. */
  const selfClearingRef = useRef<SelfClearSpecs>(new Map());
  const poolButtonsRef = useRef(new Map<string, ControlButton[]>());
  // A button naming a player ("+1 ANNA") is logged by the name on air when the row arrives.
  const eventLabel = useCallback(
    (graphic: string, event: string) =>
      eventLogLabel(withLiveLabels(poolButtonsRef.current.get(graphic) ?? [], airedRef.current[graphic] ?? null), event),
    [],
  );

  // ── Live tracking (control/sessionWire.ts): resolve the production, seed the marker from the
  // wire's answer, then follow the log on both roads. Rows also drive the PROGRAM monitor, so it
  // shows what is really on air — including another operator's take. The wire reads this page
  // through `wirePage`, set every render; it writes the `air` and `log` parts itself. ──
  const wirePage = useRef<SessionWirePage | null>(null);
  wirePage.current = {
    resolveWaiting: (waiting) => {
      // The request failed and is asked again: the next answer holds what was sent before it.
      if (waiting) poses.asked();
      setResolveWaiting(waiting);
    },
    // The page is reused when the route moves to another production: the previous show's answer
    // must not decide this one's road while the round trip is in flight. Graphic keys are
    // per-production layer names and collide freely.
    starting: () => {
      // Read anew, the revisions are known without the rows: an Out of another page could be among them.
      folderPlayout.endWaiting('this page read the show again');
      poses.asked();
      setAirMissing(false);
      fastEventGraphicsRef.current = new Set();
      publishedSchemas.reset();
    },
    resolved: (resolved) => {
      // The seed: every expected output must have reached the head this page opened on.
      // A production with no head yet has no epoch: the first report heard names it.
      runEpochRef.current = resolved.seq && resolved.seq.epoch ? epochTag(resolved.seq.epoch) : null;
      epochSinceRef.current = wallClock();
      setHeardRuns({});
      setRunTracks({});
      setOwed(resolved.seq ? [{ at: resolved.seq.from, graphic: null, learnedAt: wallClock() }] : []);
      // Protocol 1 is the whole document's for good (hostedControl.ts `seqRoad`), so the mark is
      // never cleared, not even while a reconnect's resolve waits.
      if (!resolved.seq) setUnordered(true);
      setOutputSeenAt(resolved.outputSeenAt);
      setPublishedStamp(resolved.output?.ver ?? null);
      logoFiles.carried(resolved.output ? resolved.output.graphics.flatMap((g) => g.assets) : null);
      setPublishedScenes(resolved.output ? (resolved.output.scenes ?? []) : null);
      publishedSchemas.held(resolved.output?.ver ?? null, resolved.panel);
      fastEventGraphicsRef.current = fastEventGraphics(resolved.output?.graphics ?? []);
      setPublishedReaders(new Set((resolved.output?.graphics ?? []).filter((g) => hasLiveData(g.js)).map((g) => g.key)));
    },
    behind: (joinedAt, again) => {
      wokeAt.current = Math.max(wokeAt.current, joinedAt);
      setPhoneBehind(true);
      // A page somebody presses on does not wait for the spread: a scorer's +1 is held until the read is in.
      if (again && hostedSlug && (compact || boardOpen)) readLogNow(hostedSlug);
    },
    level: () => setPhoneBehind(false),
    wokeAt: () => wokeAt.current,
    unresolved: () => setAirMissing(true),
    recovered: (resolved) => {
      // What air holds is now known here: the wire's own answer and the rows after it.
      setLiveRecovered(true);
      // A reloaded page follows again the typed graphics its tab aired (control/typedFollow.ts, #3085).
      const slug = hostedSlugRef.current;
      if (slug) {
        // …and learns which typed graphics on air the server follows, which the tab never keeps.
        const typedOnAir = Object.keys(session.air.get().typedAired ?? {});
        const readTyped = async (graphic: string, after: number | null) => (await readControlLog(slug, { after, graphic }))?.rows ?? null;
        void Promise.all([
          restoreTab(typedFollow, typedMemory, resolved.lastEventId, readTyped),
          restoreServed(typedFollow, typedMemory, typedOnAir, resolved.lastEventId, (graphic) => readTyped(graphic, null)),
        ])
          .catch(() => {})
          .finally(() => setTypedFollowTurn((n) => n + 1));
      }
      bootPoses.current = reportedPoses(resolved.live);
      // A seed skipped for an Out pressed meanwhile (`seedFromResolve`) rebuilds nothing: no card waits for it.
      if (session.air.get().bootLive === recoveredRef.current) bootRebuilt.current = true;
      // Seed each graphic's machine state from its last published report — the page may be
      // opening onto a production another operator drove mid-sequence.
      for (const [graphic, report] of Object.entries(resolved.live)) {
        if (report && typeof report === 'object' && 'state' in report) {
          noteMachineState(graphic, (report as { state?: { groups?: Record<string, string> } | null }).state ?? null, undefined, true);
          noteOutputOgraf(graphic, (report as { state?: unknown }).state);
        }
      }
    },
    cues: () => cuesRef.current,
    clocks: clockSpecsOf,
    selfClearing: () => selfClearingRef.current,
    armWire: (wire) => {
      armWire.current = wire;
    },
    armsServer: setArmsServer,
    fire: (graphic, arm) => armEngine.current?.fire(graphic, arm),
    fireUnready: (arm) => armEngine.current?.unready(arm) ?? false,
    note: setNote,
    // Reported on every status change AND on every poll tick, so this stays true rather than
    // recording only the first answer.
    follow: setFollow,
    commandStatus: setCommandStatus,
    hear: hearCommand,
    // A 'live' row is the renderer REPORTING what it applied — machine state included, which is
    // what keeps the action buttons' greying honest about air.
    machineState: (graphic, state) => {
      // What the output has run rides its report (G2 section 1); the buttons read the rest.
      const run = readRun((state as { run?: unknown } | null)?.run);
      if (run) noteRun(run);
      const machine = withoutRun(state);
      noteMachineState(graphic, machine);
      noteOutputOgraf(graphic, machine);
    },
    owe: (at, graphic) => {
      const learnedAt = wallClock();
      newestOwedRef.current = learnedAt;
      setOwed((list) => {
        if (list.some((o) => o.at === at && o.graphic === graphic)) return list;
        const next = list.concat({ at, graphic, learnedAt });
        // Bounded through a long outage: the oldest position decides the age, the newest are kept.
        return next.length > 1000 ? [next[0]].concat(next.slice(-999)) : next;
      });
    },
    epochReset: () => {
      cueShare.logReplaced();
      folderPlayout.endWaiting('this page read the show again');
      if (runEpochRef.current !== null) retiredEpochsRef.current.add(runEpochRef.current);
      runEpochRef.current = null;
      epochSinceRef.current = wallClock();
      setHeardRuns({});
      // The tracks stay: a retired epoch's reports never count (keptReport), and a wait's age and a
      // boot's first sight outlive a republish (G2 section 4a, M4, M6).
      // The new log's seed: every output owes a report from it before anything reads green.
      setOwed([{ at: 0, graphic: null, learnedAt: wallClock() }]);
    },
    // THE TREE MOVED SERVER-SIDE: re-read it, rather than subscribing to `control_shows` a second
    // time. Any `src`, not `api` alone: this page's own `withBoundValues` airs the tree on the next
    // Take, so missing a hosted press would put its figure back the moment somebody took a cue.
    refreshData: () => void dataSession.refresh(),
    describe: (row) => describeLogRow(row, cueLabel, eventLabel),
    seenAt: setOutputSeenAt,
    tick: () => setNow(wallClock()),
  };
  useEffect(() => {
    if (!hostedSlug || !backendConfigured || !show) return;
    return startSessionWire(session, SESSION_WIRE_IO, { slug: hostedSlug, showId: show.id, page: () => wirePage.current!, followArms: phone });
  }, [session, hostedSlug, backendConfigured, show?.id, phone]); // eslint-disable-line react-hooks/exhaustive-deps
  useClientReport(hostedSlug && backendConfigured ? hostedSlug : null, 'production');

  // RECOVERY for the PROGRAM monitor (docs/CLOUD_PLAYOUT.md's recovery discipline). The log
  // follower only sees rows that arrive AFTER this page opened, so reopening a production that
  // has been on air showed an empty PROGRAM box beside a rundown row marked ON AIR — the surface
  // contradicting itself. Replay each live layer with the full recipe — data, snap to the
  // reported state, data again — never a bare play(): the bare replay left the monitor at the
  // entrance while air sat mid-sequence, and its state reply then OVERWROTE the wire-seeded
  // truth, so the chip claimed the entrance state and greyed the one legal recovery event.
  // (The trailing data write is what lets call-painted looks repaint — the G9 rule.)
  // It drives nothing but the local monitor, which is why this is safe here and was not in an
  // exported package.
  //
  // THIS IS NOT ONLY A BOOT CONCERN, which is what the acceptance pass of 2026-08-06 found:
  // switching to the Data workspace unmounts the monitors, and coming back builds a BLANK
  // stage — so the graphic disappeared from PROGRAM while it was still live on CasparCG. It
  // is the same shape as the Phase 2 defect on this exact round trip (the preview came back
  // unscaled because the measurement was keyed on the unchanged document): the state lives
  // outside the remounted thing and nothing re-established it. So the replay is keyed on the
  // STAGE being fresh, not on the page being new.
  // Read through the part and a ref: the replay must use the FRESHEST answer at the moment a stage
  // comes up, and it must not re-run every time a take changes either of them.
  /** Rebuild a fresh PROGRAM stage from what air holds (control/airState.ts `restoreProgram`): at
   *  boot the reports and the rows after them, later what this page aired. */
  const restoreProgram = useCallback(
    (only?: LiveCueMap, to?: (out: ControlSendItem[]) => void, states = machineStatesRef.current, steps?: ReturnType<typeof poses.steps>) =>
      poses.missed(foldProgram((air, specs, now) => restoredProgram(air, states, specs, now, only, steps), to).missed),
    [foldProgram, poses],
  );
  /** The poses the boot's rebuild snaps to, from the wire's answer (the `bootLive` effect below). */
  const bootPoses = useRef<ReturnType<typeof reportedPoses>>({});
  /** A multiview card's stage is new (first drawn, or back in view): its own on-air graphics are
   *  rebuilt into it and nowhere else, as PROGRAM's are into a fresh PROGRAM. */
  const restoreCard = useCallback(
    (cardId: string, graphics: string[]) => {
      // Published, the boot's own rebuild (the `bootLive` effect below) reaches every card drawn by
      // then: a card waits for it rather than being rebuilt twice.
      if (hostedSlugRef.current && isBackendConfigured() && !bootRebuilt.current) return;
      const live = session.air.get().liveCue;
      const only = Object.fromEntries(graphics.filter((g) => !!live[g]).map((g) => [g, live[g]]));
      if (Object.keys(only).length === 0) return;
      restoreProgram(only, (out) => multiviewRef.current?.applyTo(cardId, out), poses.fresh(machineStatesRef.current), poses.steps());
    },
    [restoreProgram, session, poses],
  );
  /** A fresh PROGRAM stage: it has said nothing yet about a list waiting, so nothing is said
   *  until it does, and it is rebuilt from air. */
  const programReady = useCallback(() => {
    setProgramWaits({});
    session.apply((parts) => ({ ...parts, air: monitorFresh(parts.air) }));
    restoreProgram(undefined, undefined, poses.fresh(machineStatesRef.current), poses.steps());
  }, [restoreProgram, poses, session]);
  // The boot half: the wire resolve lands after the stage is already up, so the first time the
  // WIRE says a layer is live there is nothing to have signalled.
  //
  // It is keyed on the wire's own answer (`bootLive`), NOT on `liveCue`, and that is the whole
  // point rather than a refactor. `liveCue` also moves when THIS operator takes a cue, so the
  // recovery used to fire on the first Take of every session: it replayed `snap` to the machine
  // state last reported — "off", because the stage reports that once a second and the reply to
  // the play in flight had not landed yet — and put the graphic straight back off air. The
  // monitor went black, the state chip read Off and every ⚡ action greyed, with nothing said.
  // Offline it was every take, since with no wire `liveCue` can only ever move locally. Every
  // spec took a cue and asserted immediately, inside the window before the first state poll, so
  // the whole suite stayed green over it (`e2e/production-controls.spec.ts` now waits first).
  // Once for each publication this page follows (#4135): the wire answers again after an Unpublish
  // and a Publish, and what a teammate took before that answer is rebuilt from it too.
  const recoveredRef = useRef<LiveCueMap | null>(null);
  useEffect(() => {
    if (!bootLive || recoveredRef.current === bootLive) return;
    recoveredRef.current = bootLive;
    bootRebuilt.current = true;
    if (!Object.values(bootLive).some(Boolean)) return;
    restoreProgram(bootLive, undefined, poses.fresh(bootPoses.current), poses.steps());
  }, [bootLive, restoreProgram, poses]);

  // The header clock ticks on its own — the heartbeat poll above is every 30 s, far too slow
  // for a running timer.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // ── PREVIEW: the previewed cue's graphic, composed ONCE per template, its values pushed as
  // settle commands (rebuilding the document per edit re-parses GSAP and reloads every asset on
  // the most common gesture a rundown has). Local by construction; it never touches the wire.
  //
  // TWO TEMPLATES. The editor, the ⚡ actions and the cue settings are the SELECTED cue's on
  // every surface (the exported controller has always edited the selection), while the monitor
  // shows the PREVIEW cue. In 'take' mode those are one cue; in 'preview-then-take' mode they
  // differ whenever the operator has walked on from what is on PREVIEW. ──
  const poolGraphic = selectedCue ? graphicByPoolId.get(selectedCue.sourceId) ?? null : null;
  const editorKey = poolGraphic ? `${poolGraphic.id}:${poolGraphic.savedAt}` : '';
  const previewGraphic = previewCue ? graphicByPoolId.get(previewCue.sourceId) ?? null : null;
  const previewKey = previewGraphic ? `${previewGraphic.id}:${previewGraphic.savedAt}` : '';
  /* eslint-disable react-hooks/exhaustive-deps */
  const editorTemplate = useMemo(
    () => (poolGraphic ? templateForSavedGraphic(poolGraphic, library) : null),
    [editorKey, library],
  );
  // The same shape as the editor's: `templateForSavedGraphic` is a library lookup, not a parse,
  // so there is nothing to save by sharing the object when the two cues are one graphic.
  const previewTemplate = useMemo(
    () => (previewGraphic ? templateForSavedGraphic(previewGraphic, library) : null),
    [previewKey, library],
  );
  const [previewDocument] = useState(() => keptDocuments((template: SpxTemplate) => composeDocument(template, { liveControl: true })));
  const previewDoc = useMemo(
    () => (previewTemplate ? previewDocument(previewTemplate) : ''),
    [previewTemplate, previewDocument],
  );
  /* eslint-enable react-hooks/exhaustive-deps */
  const pool = show?.graphics;
  // The name too: the machines below are found by it, and a rename keeps `savedAt`.
  const poolResolutionKey = (pool ?? []).map((g) => `${g.id}:${g.savedAt}:${g.name}`).join('|');
  /**
   * EVERY POOL GRAPHIC'S MACHINE, not just the selected one.
   *
   * The ⚡ block below reads one graphic — the cue in the editor — because that is what an action
   * acts on. The activity feed names whichever graphic a row is for, so the whole pool is parsed
   * here, once per resolution, and a pick reads its graphic from it. Keyed by NAME because that is
   * the routing key the log, `staged` and `live` use, and a Map because a pool graphic's name is
   * somebody's typed text.
   */
  const poolMachines = useMemo(() => {
    const out = new Map<string, PoolMachine>();
    for (const g of pool ?? []) {
      const tpl = templateForSavedGraphic(g, library);
      // `js` rides along for the Next verb, which asks the same machine whether a press would
      // move anything (`canAdvance`). The rest is what a PINNED block of this graphic draws and
      // greys by (home/LiveControls.tsx), read from the same template the editor reads.
      const buttons = graphicButtons(eventButtons(tpl.js), tpl);
      out.set(g.name, {
        buttons,
        js: tpl.js,
        descriptors: withTypedFigures(withPressMins(fieldDescriptors(tpl.fields), buttons), tpl.js),
        path: continueEvents(tpl.js),
        legality: eventLegality(tpl.js),
        openers: eventOpeners(tpl.js),
        foreign: declaredForeign(tpl.ograf),
        resetTo: resetTarget(tpl.js),
        stateNames: machineStateNames(tpl.js),
        steps: packageSteps(tpl),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolResolutionKey, library]);
  // The machine's side of the selected graphic (docs/CONTROL_LAYER.md): its ⚡ buttons, the
  // structural guard they grey by, and the first step ⟲ Reset snaps it to. Read from the same copy the
  // editor's fields come from, so the panel can never describe a different graphic than the fields do.
  // Empty on a template with no explicit machine. The NAMES for the chip come from their own resolver:
  // a machine-less graphic's `enter` still has to read "Enter" (controlModel.ts says why).
  const { buttons: events, legality, resetTo, stateNames } = (poolGraphic && poolMachines.get(poolGraphic.name)) ?? NO_MACHINE;
  /** What a cue's live candidate puts on PREVIEW: its resolved values, or its fields blank while
   *  it is not ready, so a preview never shows another candidate's values, or a stale prepared one. */
  const candidateOverlay = (cue: ShowCue): Record<string, string> => {
    const fields = selectedFields(cue, show?.collections);
    if (!fields.length) return {};
    const take = candidateTake(cue);
    return take.status === 'ok' ? take.values : Object.fromEntries(fields.map((f) => [f, '']));
  };
  /** The native values a Take of this cue would air, over its own: bound fields and the live
   *  candidate. PREVIEW settles with them and the rundown row names the cue by them (#4123). */
  const takeValuesOf = (cue: ShowCue, values: Record<string, string>): Record<string, string> => ({
    ...withBoundValues(cueGraphicName(cue) ?? '', { ...values, ...followFigures[cue.id] }),
    // A field its source has not filled yet is blank, never the graphic's sample (#4119). One bound
    // to a shared value nobody set keeps its own text here; its Take says why it does not go.
    ...Object.fromEntries(unreadOf(cue, cueGraphicName(cue) ?? '', values).filter((f) => sourceIdOf(bindings?.[cueGraphicName(cue) ?? '']?.[f.key])).map((f) => [f.key, ''])),
    ...candidateOverlay(cue),
  });
  /** Our own sample of a person's name that a Take of this cue would air (#5073), or null. A field that
   *  follows a source is the user's data. `values`: the cue's own, as typed. */
  const sampleOf = (cue: ShowCue, values: Record<string, string>): string | null => {
    const graphic = cue.typed === undefined ? show?.graphics.find((g) => g.id === cue.sourceId) : undefined;
    if (!graphic || isForeignGraphic(graphic.template)) return null;
    const follows = new Set([...Object.keys(boundFields(graphic.name)), ...candidateFields(cue), ...Object.keys(followPart.get()[cue.id] ?? {})]);
    return sampleNameOf(nativeSamples(fieldsOf(graphic.name) ?? []), (key) => values[key], (key) => follows.has(key));
  };
  /** What a Take of this cue would air a graphic without (#4831), or null. Not while a field waits for its
   *  source: its Take is refused then, and says why (`unreadOf`). `values`: the cue's own, as typed. */
  const emptyOf = (cue: ShowCue, values: Record<string, string>): string | null => {
    const graphic = cue.typed === undefined ? show?.graphics.find((g) => g.id === cue.sourceId) : undefined;
    if (!graphic) return null;
    let airs: Record<string, string> | undefined;
    const said = emptySaid(graphic.template.html, (key) => (airs ??= takeValuesOf(cue, values))[key] ?? graphic.template.fields.find((f) => f.field === key)?.value ?? '');
    if (said && unreadOf(cue, graphic.name, values).length === 0) return said;
    const name = sampleOf(cue, values);
    return name && sampleMark(name);
  };
  // The PREVIEW settles with bound fields overlaid too, for the same reason Take does: the
  // monitor has to show what a Take would actually put on air, not the cue's prepared value. The
  // monitor reads the cue's values from the draft itself (D12) and settles them through this.
  const nativeSettleOf = (cue: ShowCue, values: Record<string, string>) =>
    JSON.stringify({
      ...takeValuesOf(cue, values),
      ...(connectPreview && connectPreview.graphic === cueGraphicName(cue) ? connectPreview.values : {}),
    });
  // A cue with typed data settles PREVIEW with the values its Take carries, as they are (E1.2a), so
  // a number or a list looks on PREVIEW as it will on PROGRAM.
  const settleOf = (cue: ShowCue, values: Record<string, string>) => {
    const graphic = cueGraphicName(cue);
    const typed = graphic && cue.typed !== undefined && connectPreview?.graphic !== graphic ? typedPreviewOf(cue, graphic) : null;
    return typed?.status === 'ok' ? JSON.stringify(typed.typed.values) : nativeSettleOf(cue, values);
  };
  /** Which of the values being typed PREVIEW says do not fit - measured by the monitor
   *  (PlayoutMonitors), read here by the editor's field marks. */
  const [previewOverflow, setPreviewOverflow] = useQuietState<string[]>([]);
  const notePreviewOverflow = useCallback((next: string[]) => {
    setPreviewOverflow((prev) => (prev.join(',') === next.join(',') ? prev : next));
  }, [setPreviewOverflow]);
  /**
   * THE STAGE THE PRODUCTION DRAWS ON - both monitors' shape, and never the selected cue's.
   *
   * Derived exactly as `buildOutputPayload` derives it (and as the exported controller bakes it
   * from the payload), so all three surfaces agree on one canvas. The monitor cap is a grid
   * TRACK WIDTH scaled by this ratio, which is why it has to be the production's: keyed on the
   * PREVIEWED graphic it re-sized both monitors every time an operator selected a differently
   * shaped cue - the "monitors don't jump between scales depending on what graphic we are
   * looking at" rule (docs/PLAYOUT_DASHBOARD.md §2), broken by the mechanism enforcing the cap.
   * A cue that is not this shape is LETTERBOXED into it below, which is what the /output
   * renderer has always done with the same payload.
   */
  const stage = useMemo(
    () =>
      productionStage((pool ?? []).map((g) => templateForSavedGraphic(g, library))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [poolResolutionKey, library],
  );

  // ── PLACE AND SIZE (docs/work-specs/playout-adjustments/spec.md, phase 1). The records live on the
  // show (model/shows.ts setGraphicAdjust, setCueAdjust, promoteCueAdjust), written through the
  // rundown history so Ctrl+Z reverts a press; what the page measured lives in the session's
  // `geometry` part (control/adjustGeometry.ts), what each graphic holds applied in the `air` part's
  // `looks`; one answer per cue comes from `cueAdjustState`. ──
  // Read through `get()`, never subscribed here: the block and PREVIEW subscribe themselves, and the
  // page draws only what `drawnDraft` says changed ("typing a value never renders the page").
  const appliedLooks = usePacedPart(session.air, looksOf);
  const [adjustOpen, setAdjustOpen] = useState(false);
  /** THE CUES EDITED ON THEIR OWN (issues #3421, #3442): the rows of a cue's block (place and
   *  size, type and colour) the operator set to "Only this cue" before the cue has a record of its
   *  own there, kept per cue and row while the page is open, as `<cue id>:<row>`. A copy (Duplicate
   *  or paste) starts with both, so its first change is its own and the cue it was copied from
   *  stays as it is. Page state: another operator's page starts on the graphic. */
  const [ownScope, setOwnScope] = useState<ReadonlySet<string>>(() => new Set());
  const scopeKey = (cueId: string, row: AdjustRow) => `${cueId}:${row}`;
  const scopeOwn = (cueId: string, rows: readonly AdjustRow[], on: boolean) =>
    setOwnScope((was) => {
      const keys = rows.map((row) => scopeKey(cueId, row));
      if (keys.every((k) => was.has(k) === on)) return was;
      const next = new Set(was);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  const frameOf = (g: SavedGraphic, lib = library) => templateForSavedGraphic(g, lib).resolution;
  /** A graphic as a measurement identity sees it: `savedAt` is when the design it resolves to was
   *  last edited, so a box measured of an older design is never taken for a newer one's. */
  const designed = (g: SavedGraphic, lib = library) => ({ ...g, savedAt: designEditedAt(g, lib), design: placedDesign(publishedStamp, g.name, designEditedAt(g, lib)) });
  /** The values a Take of the cue settles and airs, which name its measurement. */
  const airedValuesOf = (cue: ShowCue): Record<string, string> => JSON.parse(nativeSettleOf(cue, cueDraft.view(cue).values)) as Record<string, string>;
  /** The newest record this page rendered, read at the moment of a press after its wait (a Take's
   *  page object is the one of its press, which can be seconds older). */
  const latestShow = useRef(show);
  latestShow.current = show;
  /** Adjust writes still in the history's queue: a Take waits for them (`appearanceOf`). */
  const adjustWrites = useMemo(() => pendingWrites(), []);
  const writeAdjust = (mutation: () => { shows: Show[]; error: string | null }, label: string) => adjustWrites.hold(history.write(mutation, label));
  /** The production's own templates: where an imported face's bytes and a graphic's heading come from. */
  const poolTemplates = useMemo(() => (show?.graphics ?? []).map((g) => templateForSavedGraphic(g, library)), [show?.graphics, library]);
  // THE PRODUCTION LOOK (phase 3, control/productionLook.ts): while it is on, the widest scope of
  // every graphic's style, limited per graphic to what its stylesheet paints with.
  const styleCtxOf = (record: Show | null | undefined, templates: typeof poolTemplates) => lookStyleContext(record, templates);
  /** Where a face's bytes are read by path: the pool, and the look's own imported face. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const faceAssets = useMemo(() => withLookAssets(show, poolTemplates), [poolTemplates, show?.look, show?.lookApplied, show?.lookLogo]);
  /** A file of the look as a picture of what is on air draws it (control/productionLook.ts). */
  const onAirFile = (src: string) => (isLogoSrc(src) ? onAirLookFile(show, outputLogos, src) : assetDataIn(faceAssets)(src));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const styleCtx = useMemo(() => styleCtxOf(show, poolTemplates), [poolTemplates, show?.look, show?.lookApplied, show?.lookLogo]);
  const adjustStateOf = (cue: ShowCue, record: Show | null = latestShow.current ?? null, lib = library, ctx = styleCtx) => {
    const g = record?.graphics.find((x) => x.id === cue.sourceId);
    if (!g || !isGraphicCue(cue)) return null;
    const elsewhere = (record?.cues ?? []).some((c) => c.sourceId === g.id && c.id !== cue.id && c.adjust !== undefined);
    // An imported OGraf package takes no look or style: cueAdjustState reads its template.
    return cueAdjustState(designed(g, lib), cue, frameOf(g, lib), stage, airedValuesOf(cue), session.geometry.get(), session.air.get().looks?.[g.name], elsewhere, ctx);
  };
  // SETUP › LOOK (home/ProductionLook.tsx): the look, its activation, what it reaches and the bulk
  // send. Its writes go straight to the record (the look is not part of the rundown's history);
  // "Clear exceptions" edits the records, so it joins the history and Ctrl+Z reverts it.
  const [lookOpen, setLookOpen] = useState(false);
  const [lookSent, setLookSent] = useState<string | null>(null);
  const [lookSending, setLookSending] = useState(false);
  const savedBrands = useMemo(() => (lookOpen ? loadLooks() : []), [lookOpen]);
  /** The style context a send to on-air graphics resolves with, for the record it was built from. */
  const lookCtx = useRef<{ key: string; ctx: ReturnType<typeof styleContextFor> } | null>(null);
  // What the panel counts, once per change of what it counts (each count scans every stylesheet).
  // The look the panel starts from: the production's own, else one captured off its first graphic,
  // so a production made from library graphics (which captures none) can take a look without a
  // saved brand. Nothing is written until it is turned on or edited.
  const panelLook = useMemo(
    () => (show ? (show.look ?? lookToActivate(show, savedBrands) ?? (lookOpen && poolTemplates[0] ? captureLookFromTemplate(poolTemplates[0]) : null)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [show?.look, show?.brandId, savedBrands, lookOpen, poolTemplates],
  );
  const lookCounts = useMemo(
    () => (lookOpen && show && panelLook ? { reach: lookReach(show.graphics.map((g, i) => ({ name: g.name, template: poolTemplates[i] })), panelLook, lookPanelImported(panelLook, styleCtx.imported), !!show.lookLogo), exceptions: lookExceptions(show) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookOpen, panelLook, show?.graphics, show?.cues, show?.lookLogo, poolTemplates, styleCtx.imported],
  );
  /** Compared by content, a logo's and a typeface's bytes among it: once per change, never per render. */
  const newerBrand = useMemo(
    () => lookOpen && !!show && brandIsNewer(show, savedBrands),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lookOpen, show?.look, show?.brandId, savedBrands],
  );
  const lookWrite = (result: { shows: Show[]; error: string | null }) => {
    setShows(result.shows);
    if (!result.error) verbs.looksEdited(cues);
    if (result.error) setNote(result.error);
  };
  const sendLookToAir = async () => {
    setLookSending(true);
    try {
      const sent = await verbs.sendLook();
      // A published output reads the look's files from what was published; a send carries none.
      const files = [...(lookImportedFace(show) ? ['typeface'] : []), ...(show?.lookLogo && lookLogoFile(show) ? ['logo'] : [])];
      const unpublished = !!show && files.length > 0 && lookFilesUnpublished(show, await libraryGraphicDigests(show, loadGraphics()), publishedStamp?.g);
      setLookSent(lookSentWords(sent, unpublished ? files : []));
    } finally {
      setLookSending(false);
    }
  };
  /** What a document is told to draw a cue's style in: its variables and the faces they name, the
   *  imported ones' bytes from the production's own copies. A surface compares it by `id`, never
   *  by its text, which an imported face can run to megabytes. */
  const previewStyleOf = (state: ReturnType<typeof adjustStateOf> | null | undefined): PreviewStyle | null => {
    const style = state?.style;
    return state && style ? { id: state.styleId, ...documentStyle(style, assetDataIn(faceAssets)) } : null;
  };
  /** One document at a time measures the adjusted cues PREVIEW has not shown (components/home/measureCue.ts). */
  const measurer = useMemo(
    () => createMeasurer(session.geometry, phone ? PHONE_MEASURE_IO : MEASURE_IO, session.alive),
    [session, phone],
  );
  /** THE OVERLAP BOXES (issue #3626 AC-2): where the previewed cue and each graphic up behind it
   *  paint, adjusted or not, measured by a measurer of their own into a part of their own. Never the
   *  session's `geometry`, which Publish and the kept boxes read: an overlap line must not change
   *  what any cue publishes (D5). PlayoutMonitors says what to measure and reads the answers. */
  const overlapBoxes = useMemo(() => storePart<GeometryPart>(NO_GEOMETRY), []);
  const overlapMeasurer = useMemo(
    () => createMeasurer(overlapBoxes, MEASURE_IO, session.alive),
    [overlapBoxes, session],
  );
  /** One overlap box to measure: the cue's graphic with these values, in this style. */
  const overlapJob = (cue: ShowCue, g: SavedGraphic, values: Record<string, string>, style: PreviewStyle | null): MeasureJob => ({
    cueId: cue.id,
    graphicId: g.id,
    id: measureId(g.id, designEditedAt(g, library), cue.id, values, stage, style?.id ?? ''),
    input: { template: templateForSavedGraphic(g, library), values, style } satisfies MeasureInput,
  });
  /** `everyGraphic`: also one cue of each graphic nobody adjusted, for
   *  Publish, so the hosted page's Adjust block has a box to resolve its presets against (a
   *  graphic's other cues read its last box). */
  const measureJobs = (record: Show, lib = library, everyGraphic = false): MeasureJob[] => {
    const seen = new Set<string>();
    return (record.cues ?? []).flatMap((cue) => {
      const g = record.graphics.find((x) => x.id === cue.sourceId);
      // A package is never measured here: this page does not load one (it has no measurement).
      if (!g || !isGraphicCue(cue) || isForeignGraphic(g.template)) return [];
      if (g.adjust === undefined && cue.adjust === undefined) {
        if (!everyGraphic || seen.has(g.id)) return [];
        seen.add(g.id);
      }
      const { id, values, state } = identityOf(cue, g, record, lib);
      const input: MeasureInput = { template: templateForSavedGraphic(g, lib), values, style: previewStyleOf(state) };
      return [{ cueId: cue.id, graphicId: g.id, id, input }];
    });
  };
  /** A graphic cue's measurement identity: what a Take of it airs, in the style it airs in. */
  const identityOf = (cue: ShowCue, g: SavedGraphic, record: Show, lib = library) => {
    const values = airedValuesOf(cue);
    const state = adjustStateOf(cue, record, lib);
    return { id: measureId(g.id, designEditedAt(g, lib), cue.id, values, stage, state?.measureStyleId ?? ''), values, state };
  };
  // Saves and publishes in parts (live-publishing G4): measuring ahead and keeping boxes follow it.
  // Null until the switch is read: the background measurer waits for it, so a box measured anew
  // never wins over a kept one for the same identity (a Take or Publish measures on its own).
  const [boxesAhead, setBoxesAhead] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void partialWritesOn().then((on) => { if (live) setBoxesAhead(on); });
    return () => { live = false; };
  }, []);
  /** What this page measured, kept in this browser across a reload (control/keptGeometry.ts, #2532):
   *  a reopened page takes a cue's kept box when its identity is unchanged, so the first publish after
   *  a reload carries the boxes the last one did rather than resending cues nobody changed. */
  const keptBoxes = useMemo(
    () =>
      keepGeometry(
        session.geometry,
        id,
        () => new Map((latestShow.current?.cues ?? []).filter(isGraphicCue).map((c) => [c.id, c.sourceId] as const)),
        {
          getItem: (k) => localStorage.getItem(k),
          setItem: (k, v) => localStorage.setItem(k, v),
          setTimeout: (run, ms) => setTimeout(run, ms),
          clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
          build: LIVE_BUILD,
        },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session],
  );
  useEffect(() => {
    if (!boxesAhead) return;
    const stop = keptBoxes.watch();
    // A reload or a closed tab runs no cleanup: the write a measurement owes goes as the page leaves.
    window.addEventListener('pagehide', keptBoxes.flush);
    return () => {
      window.removeEventListener('pagehide', keptBoxes.flush);
      stop();
    };
  }, [keptBoxes, boxesAhead]);
  /** Takes the kept boxes of `record`'s graphic cues this session has not measured yet, with saves
   *  and publishes in parts on (`boxesAhead`): with them off nothing is kept or taken, as before. */
  const adoptKeptBoxes = (record: Show, lib = library) =>
    boxesAhead === true &&
    keptBoxes.adopt((owed) =>
      (record.cues ?? []).flatMap((cue) => {
        const g = owed.has(cue.id) ? record.graphics.find((x) => x.id === cue.sourceId) : undefined;
        if (!g || !isGraphicCue(cue) || isForeignGraphic(g.template)) return [];
        return [{ cueId: cue.id, graphicId: g.id, id: identityOf(cue, g, record, lib).id }];
      }),
    );
  /** The phone page can play this cue, and its place cannot be worked out without its box. The outputs do
   *  not work it out for a Take that also takes a graphic off its layer, so the page measures it first. */
  const playsPlaced = (record: Show, cueId: string): boolean => {
    const cue = record.cues?.find((c) => c.id === cueId);
    const g = cue && record.graphics.find((x) => x.id === cue.sourceId);
    if (!g || !preparedCue(cue) || !needsBox(g.adjust, cue.adjust)) return false;
    const pins = pinnedItemsOf(record.profile);
    const own = (record.cues ?? []).filter((c) => isGraphicCue(c) && c.sourceId === g.id);
    return pins.some((p) => p.kind === 'cue' && p.id === cueId) || (pinnedGraphicsOf(record.profile).includes(g.name) && playedCues(own, pins).includes(cue));
  };
  // With saves and publishes in parts (live-publishing G4), every graphic as Publish asks, measured
  // in the background from the moment the page opens, so the first publish after a reload has each
  // box and does not drop one it published before (a cue resent for nothing). Otherwise only the
  // adjusted cues, as before. A phone measures only what it can play and has to.
  // Again when a bound value moves (a feed, the data panel): it is part of what a Take airs, so of
  // the identity a cue's box was measured for.
  useEffect(() => {
    if (!show || boxesAhead === null) return;
    adoptKeptBoxes(show);
    measurer.want(phone ? measureJobs(show).filter((job) => playsPlaced(show, job.cueId)) : measureJobs(show, library, boxesAhead));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, library, stage, measurer, resolved, boxesAhead, phone]);

  const selfClearingSpecs = useMemo(() => selfClearing([...poolMachines].map(([key, m]) => ({ key, js: m.js }))), [poolMachines]);
  selfClearingRef.current = selfClearingSpecs;
  poolButtonsRef.current = new Map([...poolMachines].map(([name, m]) => [name, m.buttons]));

  /**
   * DOES THIS BROWSER TAB OWN A PLAYOUT SURFACE?
   *
   * The workspaces open in their own tab now, so "am I on a sub-route" stopped being the same
   * question as "should the playout column exist". A tab that STARTED on Playout keeps it
   * mounted behind Data forever, because unmounting restarts every live graphic. A tab that
   * OPENED onto Data never had one, and building it there would put a SECOND renderer on a
   * production that already has one - the same log followed twice, every asset re-inlined, and
   * a PROGRAM monitor nobody is looking at.
   *
   * A ref rather than state: it only ever latches ON, and re-rendering when it does would be a
   * render for a value this same render already read.
   */
  const ownsPlayout = useRef(sub === null);
  if (sub === null) ownsPlayout.current = true;
  const keepPlayout = ownsPlayout.current;

  /** The operator picked a row, which is then on PREVIEW too unless SPACE previews first. */
  const pickedRow = useCallback(() => {
    turned.picked();
    if (spaceMode === 'take') onBoard.put();
  }, [turned, onBoard, spaceMode]);
  const selectCue = useCallback(
    (cueId: string, keepTyped?: 'keep typed') => {
      void flushDraft(); void historyRef.current?.closeGroup();
      if (!keepTyped) cancelDraft();
      pickedRow();
      setSelectedCueId(cueId);
      setSelectedFolderRow(null);
      setRangeIds([]);
      setEditTarget('preview');
    },
    [flushDraft, cancelDraft, setRangeIds, pickedRow],
  );
  /** Hold a folder's header: its panel opens, and SPACE, TAKE and Out act on the folder. Its first cue
   *  becomes the selected cue behind it, so if the folder goes the cursor stays where it stood. */
  const selectFolder = useCallback(
    (folderId: string, rowId: string) => {
      void flushDraft(); void historyRef.current?.closeGroup();
      cancelDraft();
      pickedRow();
      const first = rundown.members.get(folderId)?.[0];
      if (first) setSelectedCueId(first.id);
      setSelectedFolderRow({ folderId, rowId });
      setRangeIds([]);
      setEditTarget('preview');
    },
    [flushDraft, rundown, cancelDraft, setRangeIds, pickedRow],
  );
  /** A row clicked in the rundown. With shift, the range runs from the cursor to it and nothing else
   *  moves: not the cursor, not PREVIEW, not what SPACE takes. */
  /** Cue ids in the order the rundown plays them. */
  const inRundownOrder = (ids: Iterable<string>) => [...ids].sort((a, b) => (rundown.indexOf.get(a) ?? 0) - (rundown.indexOf.get(b) ?? 0));
  const clickRow = (row: RundownRow, shift: boolean, toggle: boolean, hidden: ReadonlySet<string>) => {
    if (shift) {
      // Nobody saw the hidden ones between the two rows. A folder's header still stands for all of its cues.
      const ids = rangeCueIds({ ...rundown, rows: rundown.rows.filter((r) => !hidden.has(r.id)) }, cursorRow, row.id);
      const left = rangeCueIds(rundown, cursorRow, row.id).length - ids.length;
      if (left) setRundownNote(`${left} hidden ${left === 1 ? 'cue was' : 'cues were'} left out.`);
      setRangeIds(ids);
      setRangeEnd(row.id);
      return;
    }
    // Ctrl (Cmd on a Mac) adds the row to the selection, or drops it; a first one takes the cursor's
    // row with it, as a shift-click's range does. Nothing else moves.
    if (toggle) {
      const own = rowCueIds(rundown, row);
      setRangeIds((ids) => {
        const at = cursorRow ? rundown.rows.find((r) => r.id === cursorRow) : undefined;
        const set = new Set(ids.length ? ids : at ? rowCueIds(rundown, at) : []);
        const all = own.every((id) => set.has(id));
        for (const id of own) {
          if (all) set.delete(id);
          else set.add(id);
        }
        return inRundownOrder(set);
      });
      setRangeEnd(row.id);
      return;
    }
    if (row.kind === 'cue') selectCue(row.cue.id);
    else selectFolder(row.folder.id, row.id);
  };
  /** The graphic whose editor has its Advanced part (the playout layer) open by the operator's
   *  hand, if any: every other graphic's editor shows it closed. */
  const [advancedFor, setAdvancedFor] = useState<string | null>(null);
  /** The graphics (pool ids) whose SETUP FIELDS the operator folded away under the live actions.
   *  Per graphic rather than per cue, because a scorebug's team names are set once for the game
   *  and every cue of it reads the same; page memory, because a fold is a working posture, not
   *  production data. Only a graphic with ⚡ actions offers the fold: with none, the fields ARE
   *  the panel. */
  const [foldedFields, setFoldedFields] = useState<ReadonlySet<string>>(() => new Set());
  /** The graphic whose ⚡ block is in its ARRANGE posture (home/ActionArranger): its buttons are
   *  chips that pin, hide and rename, and nothing fires until Done. Keyed on the graphic, so
   *  selecting another graphic's cue never lands on a block whose buttons do not fire. */
  const [arrangingFor, setArrangingFor] = useState<string | null>(null);
  /** Bumped by a rundown row's shared-layer badge, so its fix is brought into view once it renders. */
  const [repairAsk, setRepairAsk] = useState(0);
  const clashFix = useRef<HTMLButtonElement>(null);
  /** THE SHARED-LAYER BADGE'S DOOR (docs/CLIP_PLAYBACK_PLAN.md §6.5): select the cue, unfold its
   *  setup fields and open Advanced; then the move to a free layer is scrolled to and focused. */
  const openLayerRepair = useCallback(
    (cueId: string) => {
      selectCue(cueId);
      const graphicId = cues.find((c) => c.id === cueId)?.sourceId;
      if (graphicId) {
        setAdvancedFor(graphicId);
        setFoldedFields((s) => (s.has(graphicId) ? new Set([...s].filter((id) => id !== graphicId)) : s));
      }
      setRepairAsk((n) => n + 1);
    },
    [selectCue, cues],
  );
  useEffect(() => {
    if (!repairAsk) return;
    clashFix.current?.scrollIntoView({ block: 'nearest' });
    clashFix.current?.focus({ preventScroll: true });
  }, [repairAsk]);
  /**
   * Switching modes keeps the picture still. Into 'preview-then-take', what the operator was
   * looking at (the selection) stays on PREVIEW rather than the monitor going blank under
   * them; back into 'take' the selection is the preview again and the staged cue is moot.
   */
  const changeSpaceMode = (mode: SpaceMode) => {
    if (mode === 'preview-then-take') setStaged(selectedFolder ? { kind: 'folder', id: selectedFolder.id } : previewCue ? { kind: 'cue', id: previewCue.id } : null);
    setSpaceMode(mode);
  };

  // ── The verbs (control/graphicVerbs.ts): the ONE sender, the wire when published and the local
  // PROGRAM monitor always, and the operator's verbs over it. They read this page through
  // `verbSender` (what a send needs, set here, before the production may still be opening) and
  // `verbPage` (the rest, set below), both set every render, so a press reads the render it was
  // made from, as the page's closures did. ──
  const verbSender = useRef<VerbSender | null>(null);
  verbSender.current = {
    published: hostedSlug,
    notHere: () => dockShut.current ?? (hostedSlugRef.current ? FOUND_SINCE : null),
    showId,
    here: (batch) => {
      applyProgram(batch, true);
      // A cue marker moves its layer's countdown (control/cueArmEngine.ts `onMarker`).
      armEngine.current?.onMarker(batch);
    },
    logSent: (items) => {
      const at = new Date().toISOString();
      logHere(items.map((item) => (id: number) => describeLogRow({ id, graphic: item.graphic, msg: item.msg, created_at: at }, cueLabel, eventLabel)));
    },
    armSpecFor: (cueId) => armEngine.current?.specFor(cueId) ?? null,
    applyHere: applyCommand,
    pressEnded: ownPicture.ended,
    takeBack,
    leaving: typedFollow.sending,
    fastEvent: (graphic) => fastEventGraphicsRef.current.has(graphic),
    // An imported duration's Take and a running clock's correction go slow, stamped by their row
    // (#1886): judged against the clock as this page's PROGRAM holds it.
    serverInstant: (item) => {
      const { clocks, declared } = clockSpecsRef.current;
      const air = session.air.get();
      const match = clocks.get(item.graphic);
      const matchHeld = air.clocks[item.graphic];
      return needsServerInstant(match, item.msg, matchHeld) ||
        !!declared?.get(item.graphic)?.some((clock) => {
          const held = air.speaking[item.graphic]?.[clock.field];
          return needsServerInstant(clock, item.msg, held) || needsServerInstantAtZero(match, clock, item.msg, matchHeld, held);
        });
    },
    debts: () => sendDebts.current,
    stop: sessionStop.signal,
    outputUsable: () => usableOutputRef.current,
    sending: (delta) => {
      // When this page's newest send left: its row can arrive before its answer does.
      if (delta > 0) lastSendRef.current = wallClock();
      setSendingNow((n) => Math.max(0, n + delta));
      markWaits.sending(delta);
    },
    sent: markWaits.sent,
    owed: (still) => {
      setSendOwed(still);
      setOwedTakes(sendDebts.current.owedTakes());
    },
    loggedAt: setLoggedAt,
    noOutput: () => setNoOutputTake(true),
    offOutputs: notYet.ask,
    note: setNote,
  };
  const verbPage = useRef<GraphicPage | null>(null);
  const verbs = useMemo(() => createGraphicVerbs(session, { ...GRAPHIC_VERB_IO, seenEnds: folderPlayout.seenEnds }, () => verbSender.current!, () => verbPage.current!), [session, folderPlayout]);
  verbsNow.current = verbs;
  heardMarkers.current = (items, applied) => verbs.heard(items, applied);
  /** What the phone page's buttons do (control/phoneVerbs.ts). */
  const phonePage = useRef<PhonePage | null>(null);
  /** A press of the phone page or the dock that waits for a yes, because the page cannot see what is on air. */
  const [airAsk, setAirAsk] = useState<AirAsk | null>(null);
  const phoneVerbs = useMemo(
    () => createPhoneVerbs(phonePresses, { verbs: () => verbs, page: () => phonePage.current!, liveCue: () => session.air.get().liveCue, online: () => navigator.onLine, note: dock ? setCardNote : setNote, ask: setAirAsk }),
    [phonePresses, verbs, session, dock],
  );
  /** The figures that wait for an Update (control/waitingFigures.ts). */
  const figuresWait = useStorePart(verbs.waiting.part);
  useEffect(() => verbs.cuesRead(cues), [verbs, cues]);
  /** What was counted or typed here and is gone with a row that another computer chose (control/choiceNotice.ts). */
  const [choiceNotice] = useState(createChoiceNotice);
  useEffect(() => {
    if (!show) return;
    rowsRead(show);
    const air = session.air.get();
    const gone = choiceNotice.read(show, (cueId, field) => {
      const graphic = Object.keys(air.liveCue).find((g) => air.liveCue[g] === cueId);
      return graphic === undefined ? undefined : air.aired[graphic]?.[field];
    });
    if (gone) setNote(gone);
  }, [choiceNotice, session, show]);
  // A row chosen for a cue is newer than what was counted on air before it (#5468): one that a save brings, and on
  // a page that just read what is on air, one that the cue holds already.
  const rowsRef = useRef<{ show: Show; air: boolean } | null>(null);
  useEffect(() => {
    if (!show) return;
    const { liveCue, aired } = session.air.get();
    const last = rowsRef.current?.show.id === show.id ? rowsRef.current : null;
    rowsRef.current = { show, air: liveRecovered };
    const onAir = new Map(Object.entries(liveCue).flatMap(([graphic, cueId]) => (cueId && aired[graphic] ? [[cueId, aired[graphic]] as const] : [])));
    const was = liveRecovered && !last?.air ? asAired(show, onAir) : last?.show;
    if (was) for (const [cueId, fields] of rowsTurned(was, show)) verbs.rowCame(cueId, fields);
  }, [liveRecovered, session, show, verbs]);
  // Two people's saves of one field: the figure pressed last stands (#4187).
  useEffect(() => answerFromAir(id, verbs.airedFirst, verbs.countHeard), [id, verbs]);
  // A yes to two rows ends with the rows it was about.
  useEffect(() => mixGate.settle((listId) => {
    const list = show?.dashboardPages?.flatMap((p) => p.groups).flatMap((g) => g.buttons).find((b) => b.id === listId);
    return list ? listNow.current(list) : null;
  }), [mixGate, show]);
  rundownEdited.current = verbs.cuesEdited;

  /** A RUNNING VOTE'S COUNTS FOLLOW IT (control/resultFollow.ts, #3423), read here rather than on
   *  the Interaction tab, which is not mounted while the operator is on Playout. Published, one page
   *  sends them to air (#3467): of this browser's tabs, the one holding the production's lock, which
   *  a tab out of view hands to one in view; of the operators' browsers, the one `followSends` picks
   *  from the pages that announce `fol` on Presence. */
  const followShowId = show?.id ?? null;
  const followOperators = useRef(livePresence.operators);
  followOperators.current = livePresence.operators;
  useEffect(() => {
    if (!messages || !followShowId || phone) return;
    const lead = createFollowLead({
      ask: (granted) => webLockLead(typeof navigator !== 'undefined' ? navigator.locks : undefined, pageName(`noacg-result-follow-${followShowId}`), granted),
      hidden: BRIDGE_IO.hidden,
      onVisibility: (run) => {
        document.addEventListener('visibilitychange', run);
        return () => document.removeEventListener('visibilitychange', run);
      },
      id: liveInstanceId,
      others: () => followOperators.current,
      offered: setFollowOffers,
    });
    const follow = createResultFollow(
      {
        rounds: () => messages.rounds(),
        tally: (roundId) => messages.tally(roundId),
        show: () => latestShow.current ?? null,
        onAir: (cueId) => layerOfCue(session.air.get().liveCue, cueId),
        airing: (cueId) => {
          const { liveCue, aired } = session.air.get();
          const graphic = layerOfCue(liveCue, cueId);
          return (graphic && aired[graphic]) || null;
        },
        airs: () => !verbSender.current?.published || lead.sends(),
        air: (cueId, values, mark) => verbs.followFigures(cueId, values, mark),
        read: lead.look,
        setTimeout: (run, ms) => setTimeout(run, ms),
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
      followPart,
    );
    const off = messages.onChange(() => follow.poke());
    return () => {
      off();
      follow.dispose();
      lead.dispose();
      followPart.set({});
    };
  }, [messages, followShowId, session, verbs, followPart, phone]);
  const { send: sendVerb, run: runVerb, runSent } = verbs;

  /** PRODUCTION DATA, the dispatch half: the tree's changes go out through this page's sender,
   *  unpublished only (control/productionDataSession.ts `dispatch` says why). */
  // A graphic airing typed data (E1.2a) is left out: its bound values are typed and go with ✎ Update
  // in its envelope, never as the text this dispatch resolves. What it airs is what was last
  // applied to it (the air part's `typedAired`), never what its cue is set to now.
  const typedAired = usePacedPart(session.air, typedAiredOf);
  const dispatched = useMemo(() => withoutTypedAir(resolved, typedAired), [resolved, typedAired]);
  useEffect(() => {
    dataSession.dispatch(dispatched, liveData, runVerb);
  }, [dataSession, dispatched, liveData, dataKey, runVerb]);
  // Those graphics follow the tree here instead, in both worlds (#1760, control/typedFollow.ts): a
  // moved bound value sends the envelope the graphic airs again with the new typed values. Published,
  // only from the page whose own command last aired that graphic's typed data.
  const typedFollowMemo = useRef(createTypedSendMemo());
  // A duplicated tab never follows what the tab it copied aired: the open page's mark, then the lock,
  // named for the id that same open chose.
  useEffect(() => {
    const page = openTabPage(id);
    if (!hostedSlug) return page.close;
    const open = new AbortController();
    void holdTabAlone(page.lock, open.signal).then((alone) => {
      if (open.signal.aborted) return;
      typedFollow.alone(alone);
      setTypedFollowTurn((n) => n + 1);
    });
    return () => {
      open.abort();
      page.close();
    };
  }, [typedFollow, hostedSlug, id]);
  useEffect(() => {
    // The phone page airs no typed data, so none is its to follow.
    if (phone) return;
    const published = !!hostedSlug;
    // Unpublished, an untouched seed: only the fields connected since the page started from it.
    seedBindings.current = stillConnected(seedBindings.current, bindings);
    const connected = !published && liveData === seedTree.current ? connectedSince(seedBindings.current, bindings) : null;
    typedFollow.pass(
      {
        typedAired,
        unpublished: !published,
        readable: !published || (treeRead && !treeOptimistic),
        // The values alone (`published: false`): the outputs are asked only when something moved.
        decide: (graphic, aired) =>
          connected && !Object.keys(connected).includes(graphic) ? { status: 'none' } : typedFollowMemo.current({ typed: aired }, { declared: declaredOf(graphic), bindings: (connected ?? bindings)?.[graphic], tree: liveData, treeRead, published: false, presence: NO_PRESENCE, showId: id }),
        outputs: () => typedOutputsFor({ published, presence: livePresence, showId: id }),
      },
      {
        send: async (graphic, typed) => {
          const follow = serverFollowMark(markFactsOf(graphic));
          return (await runVerb([[{ graphic, msg: { t: 'update', data: {}, typed, ...(follow ? { follow } : {}) } }]], 'Data')) !== null;
        },
        refused: (graphic, reason) => setNote(`${graphic}: ${reason}`),
      },
    );
  }, [typedFollow, typedFollowTurn, typedAired, liveData, treeRead, treeOptimistic, bindings, declaredOf, markFactsOf, hostedSlug, id, runVerb, livePresence, phone]);

  /** LIVE CANDIDATES ON AIR follow their captured selector (control/selectionAir.ts): a newer
   *  revision goes out as one update of every mapped field, anything else holds the picture. An
   *  instance is forgotten when its layer airs another cue, or is off air once the page knows. */
  // A production not loaded yet (a team production before its first fetch) knows nothing of air.
  const selectionSeeded = !!show && (!hostedSlug || bootLive !== null);
  // A collection nothing binds moves the tree without a row, so a published production with live
  // candidates reads its tree on the connector's own cadence too.
  // Asked at each tick, from the session's own part, so a capture never renders the page.
  useEffect(
    () => (hostedSlug && !phone ? dataSession.poll(CANDIDATE_READ_MS, () => followsCandidates(cuesRef.current, session.selections.get())) : undefined),
    [dataSession, hostedSlug, session, phone],
  );
  // What is live is read from the session's part, never the render's paced copy, which can trail a
  // marker a Take has just moved and would forget the card it took.
  followRef.current = () =>
    followAired(selectionIo, {
      liveCue: session.air.get().liveCue,
      seeded: selectionSeeded,
      facts: selectionFacts(),
      send: (graphic, values) => runSent([[{ graphic, msg: { t: 'update', data: values } }]], 'Live candidate'),
      markersOut: verbs.markersOut(),
    });
  useEffect(() => {
    if (!phone) followRef.current();
  }, [phone, selectionIo, liveData, treeRead, liveCue, selectionSeeded, show?.collections, bindings, selectionFacts, runSent]);

  // A hardware panel (docs/work-specs/hardware-panel-control/): fed below, once the page knows what it
  // shows. A server clip's clock moves in its store without re-rendering this page, so the answer
  // hears that part directly; it publishes only when a key would show a difference.
  const panel = usePanelAnswer({ slug: runsOnly ? null : hostedSlug, where: 'production', label: dock ? 'Live dock' : 'Production page', runs: PRODUCTION_PANEL_VERBS, auto: true });
  const [panelOpen, setPanelOpen] = useState(false);
  // An agent operates this production (home/AgentBar.tsx): fed below, as the panel is.
  const agentPass = useAgentPass({
    production: id,
    air: !!hostedSlug,
    // A page that practises answers no pass for air.
    enabled: !!show && !dock && !runsOnly && backendConfigured && authStatus === 'signed-in' && !(practised !== null && !!hostedSlug),
    looks: !sub,
  });
  /** This page has read what is on air and hears every change; true while unpublished. */
  const airKnown = useRef(true);
  const hearsAir = !hostedSlug || (!phoneBehind && liveRecovered && follow?.status === 'SUBSCRIBED' && !offline && !resolveWaiting);
  /** On the phone page and the dock, which stretch of not hearing air has gone on for `AIR_READ_WAIT_MS`: their buttons then ask first. */
  const airWait = useMemo(() => createAirWait(DOCK_PRESS_IO), []);
  const airLateFor = useStorePart(airWait.late);
  const waitsForAir = compact && !hearsAir && !offline;
  useEffect(() => {
    airWait.waiting(waitsForAir);
    return () => airWait.waiting(false);
  }, [airWait, waitsForAir]);
  /** The last folder's Take where every cue went, until none of them is on air (control/folderLine.ts). */
  const folderLine = useRef<FolderLine | null>(null);
  useEffect(() => {
    const line = folderLine.current;
    if (!line) return;
    const known = airKnown.current && (!line.cues.some(isServerCue) || (bridgeOk && !serverOwnership.unidentified.length));
    const up = (cue: ShowCue) =>
      cueOnAir(cue, { items: playoutItems, ownership: serverOwnership, liveCue, graphicName: cueGraphicName })
      || Object.values(serverOwnership.vmixUnsure ?? {}).some((unsure) => cue.id in unsure.cues);
    if (!folderLineOver(line, up, known)) return;
    folderLine.current = null;
    setNote((shown) => (shown === line.text ? null : shown));
    // `airKnown` is read as this render set it: the five after `note` are what moves it.
  }, [note, phoneBehind, liveRecovered, offline, resolveWaiting, follow, bridgeOk, serverOwnership, playoutItems, liveCue, cueGraphicName]);
  /** A press of this page, or a folder's, is still on its way. */
  const peopleSending = useRef(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const audienceInbox = useAudienceInbox(show, sub === 'audience');
  // While answering, the panel also hears the timing part, after the whole fold: a reading moves
  // timing and then ownership, and a state pairing the two halves must never go out. What moves
  // with time alone (a counted clip reaching its end, a count turning estimated) is caught by the
  // render the header clock causes every second.
  useEffect(() => {
    if (!panel.on) return;
    return serverPlayout.timing.subscribe(() => queueMicrotask(panel.changed));
  }, [panel.on, serverPlayout, panel.changed]);
  // And which cues' Take is still out: another cue's mark renders nothing here, yet its key must
  // say it is refused while it lasts, and go again once it lets go.
  useEffect(() => {
    if (!panel.on) return;
    return serverTakes.part.subscribe(() => queueMicrotask(panel.changed));
  }, [panel.on, serverTakes, panel.changed]);
  const panelRows = useMemo(() => rundownPanelRows(rundown.rows), [rundown]);

  // TIMED CUES. Unpublished, control/cueArmEngine.ts runs them on this page: one timer, to whatever
  // is next due, and a catch-up when the window comes back from hiding. Published,
  // control/cueArmWire.ts runs them with every other page. Where timed cues do not run (a
  // published production whose server keeps no arms), whatever this page held goes.
  const timedCues = !hostedSlug || armsServer === 'on';
  useEffect(() => {
    armEngine.current?.update({ published: !!hostedSlug, timedCues });
  }, [session, hostedSlug, timedCues]);

  // What is heard on air ends a phone press that was not confirmed. Read at every render: air can become
  // known again with nothing changed on it.
  useEffect(() => {
    if (compact && airKnown.current) phonePresses.reconcile(liveCue);
  });

  // The editor can move to another cue without a selection change: it follows the cue on air
  // (`editTarget === 'air'`). After a render that moved it, the save of the draft it left starts,
  // as `selectCue` starts it. The cue is set further down, past the early return.
  const editingCueIdRef = useRef<string | null>(null);
  useEffect(() => {
    cueDraft.showing(editingCueIdRef.current, () => { void flushDraft(); void historyRef.current?.closeGroup(); });
  });

  // THE PERMANENT DOCK (obs-scene-operations AC-9): a record that disappears while the dock is open
  // (deleted, or its team left) is told to the dock, which names it and shows the list, rather than
  // stranding the operator on "not found" with no way to switch. A record that never arrived is told
  // apart from one that was open here (#4774).
  const recordGone = !show && lookup.status === 'unknown' && teamShowsStatus() !== 'loading';
  const dockLost = dockSwitch?.lost;
  const recordWasHeld = useRef(false);
  if (show) recordWasHeld.current = true;
  useEffect(() => {
    if (recordGone && dockLost) dockLost(id, recordWasHeld.current);
  }, [recordGone, dockLost, id]);

  const companionLooks = useCompanionLook(cues, linkSettings);
  const obsLook = useObsScenes(session, cues, linkSettings, BRIDGE_IO);

  // A rundown with MIDI cues has the Bridge start its MIDI process now, so the first Take rarely
  // waits for it (control/playoutLink.ts `readMidiPorts`). A rundown without one asks nothing.
  const hasMidiCue = cues.some((c) => !!midiControlOf(c));
  useEffect(() => {
    if (hasMidiCue) void readMidiPorts(loadPlayoutSettings());
  }, [hasMidiCue, playoutSettingsRev]);

  if (!show) {
    // A TEAM production opened cold - a teammate's link, a reload - arrives with the first team
    // fetch, a moment after this page. Saying "no longer exists" for that moment, or while the
    // cloud is still being asked, tells somebody their work is gone.
    // A first "no" is asked again before it is said: another browser may still be saving it (#4840).
    // No session token while the auth state is still resolving is not yet an answer either.
    const opening =
      lookup.looking || teamShowsStatus() === 'loading' || (lookup.status === 'needs-sign-in' && authStatus === 'loading');
    const signIn = !opening && lookup.status === 'needs-sign-in';
    return (
      <div className="app home-page" data-testid="production-page">
        <header className="topbar">
          <a className="brand brand-home" href="/" title="NoaCG Studio front page">
            <BrandLogo size={24} />
          </a>
          <span className="tpl-name">{opening ? 'Opening production…' : signIn ? 'Production' : 'Production not found'}</span>
        </header>
        <main className="home-content" style={{ padding: 24 }}>
          {brought.bringing ? (
            <p className="hint" data-testid="production-bringing">Moving this production into your account…</p>
          ) : brought.error ? (
            <p className="hint" data-testid="production-bring-error">{brought.error}</p>
          ) : opening ? (
            <p className="hint" data-testid="production-loading">Looking for this production in your account…</p>
          ) : signIn ? (
            <SignInPrompt
              feature="Sign in to open this production"
              reason="This production is saved in an account. Sign in and it opens here."
            />
          ) : (
            <>
              <p className="hint" data-testid="production-missing">
                {teamsOn
                  ? 'This production no longer exists, or it belongs to a team you are not in.'
                  : backendConfigured
                    ? 'This production no longer exists, or it lives in another account.'
                    : 'This production no longer exists.'}
              </p>
              {/* Which account this is, never anything about the production. */}
              {backendConfigured && user?.email && (
                <p className="hint" data-testid="production-missing-account">You are signed in as {user.email}.</p>
              )}
            </>
          )}
          <div className="row">
            <button onClick={() => goBack({ view: 'home', section: 'productions' })} data-testid="production-back">
              ← Back
            </button>
            <button onClick={() => navigate({ view: 'home', section: null })} data-testid="production-home">
              Home
            </button>
          </div>
        </main>
      </div>
    );
  }

  const outputUrl = show.outputSlug ? outputPageUrl(show.outputSlug) : null;
  const chosenOutput = readOutputSetup(show.outputSetup);
  const browserDestination = chosenOutput?.destinations.find(d => d.profile !== 'casparcg');
  const browserOutputUrl = destinationUrl(outputUrl, browserDestination?.id);
  const casparDestination = chosenOutput?.destinations.find(d => d.profile === 'casparcg')?.id;
  const managedOutputUrl = destinationUrl(outputUrl, casparDestination);
  /** The PUBLIC audience URL. Only a production published against a server carrying migration
   *  0035 has one, so it stays absent rather than showing a link that would not resolve. */
  const joinUrl = show.joinSlug ? joinPageUrl(show.joinSlug) : null;
  /** The PRESENTER's own page — a third capability, minted at publish beside the join slug and
   *  absent for the same reason when the server predates 0035. */
  const presenterUrl = show.presenterSlug ? presenterPageUrl(show.presenterSlug) : null;
  const clashes = duplicateLayers(show.graphics);

  // CasparCG Out and Clear name a slot without checking what currently plays there.
  const casparAllowed = () => !currentProductionPlayout(show.id, legacyCasparActivity, accountCaspar ?? null, 'vmix');
  const canSendCaspar = () => pageCanDispatch() && casparAllowed();
  // The bring is offered while signed out over a production that holds work; it saves the page's
  // pending edits and writes the production down before the sign-in dialog opens (useSignInBring.ts).
  const bring = offersBring({ show, backendConfigured, authStatus, library: libraryInUse() })
    ? async (andPublish: boolean) => {
      // One preparation at a time: the chip and Publish write the same note.
      if (bringBusyRef.current) return;
      bringBusyRef.current = true;
      const error = await prepareBring(show, andPublish, async () => { await flushDraft(); await history.closeGroup(); });
      bringBusyRef.current = false;
      // A bring that could not be prepared still leaves the sign-in itself, as it was before.
      if (error) setNote(error);
      if (error) openSignIn();
      else openSignIn(andPublish ? BRING_TO_PUBLISH_REASON : BRING_REASON, 'bring');
    }
    : undefined;
  const { claimName, downloadEmbed, copy, loadOnSlot, reloadOnSlot, unloadFromSlot, clearThroughBridge, vmixVerb, publishNow, publish } = publishActions(
    publishState,
    {
      bring,
      show, setShows, setNote, backendConfigured, authStatus, needsSignIn, openSignIn, user, outputUrl, browserOutputUrl,
      hostedSlug, slotReadable, outputSlot, pageCanDispatch, canSendCaspar, casparAllowed, onAirChanged, flushDraft, history, legacyCasparActivity, accountCaspar, publishedReaders,
      setPublishedReaders, setPublishedStamp, fastEventGraphicsRef, liveCueRef, prepareFlow,
      // Each adjusted cue measured for the copy being published, from the designs Publish just
      // refreshed rather than this page's snapshot of the library, then resolved (capped: a cue the
      // measurer has not answered for publishes its last placement).
      // Every graphic cue carries its records (none, for a graphic nobody adjusted) and the box this
      // page measured (one cue of an unadjusted graphic is measured here for it), so the hosted page's Adjust block can start from any of them; only an
      // adjusted cue carries an appearance.
      appearanceFor: appearanceForRef.current = async (latest: Show, base?: PayloadVersion | null) => {
        const lib = loadGraphics();
        adoptKeptBoxes(latest, lib);
        // The stored boxes (a cue not measured yet keeps its published one, #2532) are waited for
        // beside the measurements, within the same cap.
        const capped = <T,>(p: Promise<T>) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), PUBLISH_MEASURE_CAP_MS))]);
        const [snapshot] = await Promise.all([
          // Only a publish that names the stored stamp it builds on carries from it (a press does not).
          boxesAhead === true && base !== undefined ? capped(storedBoxes(latest.id)) : null,
          Promise.all(measureJobs(latest, lib, true).map((job) => measurer.now(job, PUBLISH_MEASURE_CAP_MS))),
        ]);
        const templates = latest.graphics.map((g) => templateForSavedGraphic(g, lib));
        const ctx = styleCtxOf(latest, templates);
        // A stored box is the box the publication holds only while that publication is the one this
        // publish builds on (#2532): the snapshot's stamp is the base's.
        const stored = snapshot && snapshot.ver === stampKey(base) ? snapshot.boxes : null;
        // The design digest a stored box is checked against, for each graphic one of whose cues has
        // a stored box (the stamp's `ver.g`, memoized: the publish computes the same right after).
        const digests = new Map<string, string>();
        if (stored) {
          for (const [i, g] of latest.graphics.entries()) {
            if ((latest.cues ?? []).some((c) => c.sourceId === g.id && stored.has(c.id))) digests.set(g.id, await copyDigest(latest, i, g.template));
          }
        }
        // Marked with the stamp it carried from once it carries a box, so a publish that then finds
        // the stamp moved builds again (control/publishParts.ts `carriedFrom`).
        const of: CuePublished & { carriedFrom?: string } = (cue) => {
          const g = latest.graphics.find((x) => x.id === cue.sourceId);
          const state = adjustStateOf(cue, latest, lib, ctx);
          if (!g || !state) return undefined;
          // A cue the page has not measured keeps the box the stored publication carries (#2532).
          const frame = frameOf(g, lib);
          const look = ctx.lookFor?.(g.id);
          const rest = publishedAdjustOf(g, cue, look, null, frame, stage);
          const measured = measuredBox(state, airedValuesOf(cue), cue.values);
          const box = stored ? publishBox(measured, stored.get(cue.id), { values: cue.values, rest, digest: digests.get(g.id) ?? null }) : measured;
          if (box && box !== measured && snapshot) of.carriedFrom = snapshot.ver;
          const adjust = publishedAdjustOf(g, cue, look, box, frame, stage);
          return { ...(state.send ? { appearance: state.send } : {}), adjust };
        };
        return of;
      },
      // REHEARSAL ENDS AT THE FIRST PUBLISH: the live map and PROGRAM stay this page's.
      beforePublish: agentPass.beforePublish,
      onDataStarted: dataSession.startedWith,
      shownData: () => {
        const data = session.data.get();
        return hostedSlug && !data.treeRead ? undefined : data.liveData;
      },
      onFirstPublish: endRehearsal,
      onPublished: (published) => {
        if (published.scenes) setPublishedScenes(published.scenes.after);
        logoFiles.carried(published.lookFiles);
        if (published.version && published.scenes) sceneJoinRef.current?.({ version: published.version, scenes: published.scenes });
      },
    },
  );
  /** Copy one OBS scene's own link (the Playout panel's scene rows and the rundown's folders); null before the
   *  first publish. */
  const copySceneLink = outputUrl ? (sceneId: string) => copy(`scene:${sceneId}`, sceneLink(outputUrl, sceneId)) : null;
  // #2489: a graphic a publish put in an OBS scene goes on air there, as the operator's own Take,
  // once the scene's open links have read the publish (control/sceneJoin.ts). A press's publish and
  // an automatic one both run it.
  sceneJoinRef.current = (published) => {
    const showId = show.id;
    void takeJoined(
      {
        published: () => !!verbSender.current?.published,
        entries: () => livePresenceRef.current.peers,
        record: () => loadShows().find((s) => s.id === showId),
        // The Take a press sends, answering why it did not go, so one note names every join
        // that failed; its folder step moves as a press's does.
        take: async (cue) => {
          const taken = await verbs.joinGraphic(cue);
          if (!taken) return 'its graphic is gone';
          // One a later press of this page already replaced did not fail: that press stands.
          if (!taken.ok) return taken.replaced ? null : taken.note;
          noteStep(cue);
          return null;
        },
        airOf: (graphic) => airMark(session.air.get(), graphic),
        hold: (held) => {
          const markOf = (graphic: string) => airMark(session.air.get(), graphic);
          const layer = layerOfGraphic(held.graphic);
          const mates = layered.filter((g) => g.name !== held.graphic && g.layer === layer).map((g) => ({ graphic: g.name, mark: markOf(g.name) }));
          session.held.set((prev) => holdJoin(prev, { ...held, mates }, markOf));
        },
        failed: (failures) => {
          const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
          setNote(`Not on air in their OBS scenes: ${failures.map((f) => `${f.join.graphic} (${why(f.error)})`).join(', ')}`);
        },
        live: () => pageLiveRef.current,
      },
      joinedScenes(published.scenes.before, published.scenes.after),
      published.version.n,
    );
  };

  preparePublishRef.current = () => publishNow();
  reloadRef.current = async () => (outputUrl ? reloadOnSlot(outputUrl) : null);

  /** The layers that are up, each with the cue that put it there, front to back. */
  const liveLayers = show.graphics
    .map((g) => ({ layer: graphicLayer(g), graphic: g.name, cueId: liveCue[g.name] ?? null }))
    .filter((l): l is { layer: number; graphic: string; cueId: string } => !!l.cueId)
    .map((l) => ({ ...l, label: cues.find((c) => c.id === l.cueId)?.label ?? l.graphic }))
    .sort((a, b) => b.layer - a.layer);
  /** The graphics whose design on PROGRAM is not the one on air. */
  otherDesignRef.current = otherDesigns({
    edited: editedDesigns,
    published: publishedVer,
    outputs: livePresence.peers.flatMap((p) => (p.kind === 'output' && p.ready ? [p.ready] : [])),
    before: otherDesignRef.current,
  });
  const otherDesign = liveLayers.map((l) => l.graphic).filter((g) => otherDesignRef.current.includes(g));
  /** The studio's playout settings as they stand: read on render, like the door below, so the
   *  channel names follow Settings -> Playout the moment it closes. One localStorage read. */
  const playoutSettings = loadPlayoutSettings();
  /** The server cues this page has put up, by channel and then front to back. */
  const livePlayoutLayers = serverLayers(serverOnAir, playoutItems, cues);
  /** On a vMix player from this production, though its cue has left the rundown since. */
  const vmixUnnamed = vmixWithoutCue(serverOwnership, cues, playoutItems);
  /** Those that are on air: not a cue up in an OBS scene that is not on program. */
  const airingServerLayers = [...livePlayoutLayers.filter((l) => !l.offProgram), ...vmixUnnamed.map((u) => ({ slot: u.slot, label: u.file }))];
  /** Of those, not one only loaded or not confirmed on an OGraf server: that is said beside them. */
  const unsureLayers = livePlayoutLayers.filter((l) => l.unsure);
  const sureServerLayers = airingServerLayers.filter((l) => !('unsure' in l));
  /** What All out takes off the servers: also a cue hidden in OBS, which showing it there would bring
   *  back. An OGraf server's places are cleared beside these (control/ografVerbs.ts `clearOgraf`). */
  const allOutLayers = [...livePlayoutLayers.filter((l) => l.slot.adapter !== 'ograf'), ...hiddenObsCues(serverOwnership, cues).map((cue) => ({ cue }))];
  const ografUp = ografMayBeUp(serverOwnership);
  airHeldRef.current =
    ografUp ||
    liveLayers.length > 0 ||
    livePlayoutLayers.length > 0 ||
    vmixUnnamed.length > 0 ||
    sendingFolders.size > 0 ||
    sendingNow > 0 ||
    sendOwed ||
    pressesUnsent > 0 ||
    clearing ||
    Object.values(folderStates).some((f) => (f?.onAir.length ?? 0) > 0) ||
    folders.some((f) => folderPlayout.running(f.id));

  const selectedGraphic = selectedCue ? cueGraphicName(selectedCue) : null;
  /** A cue over the playout server's library, and whether THIS cue is what this page last put
   *  up on its item (docs/BRIDGE.md §5). */
  const selectedPlayoutItem = selectedCue ? playoutItemFor(selectedCue) : null;
  const selectedVmix = selectedPlayoutItem?.adapter === 'vmix';
  const selectedServerOn = selectedPlayoutItem?.adapter === 'obs' || isOgrafItem(selectedPlayoutItem) || (selectedVmix ? !!vmixBinding && serverPlayout.vmixBinding()?.key === vmixBinding : !vmixOn);
  const selectedPlayoutLive = selectedServerOn && serverCueLive(serverOnAir, selectedPlayoutItem, selectedCue);
  /** What the Bridge and its server can do, for a cue's settings: null while it is still being
   *  asked, and a studio with no Bridge set up says so rather than being asked forever. */
  const playbackAbility = vmixOn
    ? bridgeStatus ? { ...bridgeStatus, adapter: 'vmix' as const } : vmixBinding ? null : { state: 'config' as const, adapter: 'vmix' as const }
    : bridgeStatus ?? (playoutIsConfigured ? null : { state: 'config' as const });
  /** Where a server item plays on its own, `2-10`. */
  const addressOfItem = (i: PlayoutItem) => slotAddress(itemSlot(playoutSettings, i));
  /** A graphic cue's pool graphic, for an All-together folder's refusals. */
  const graphicOfCue = (c: ShowCue) => {
    const g = graphicByPoolId.get(c.sourceId);
    return g ? { name: g.name, layer: graphicLayer(g), foreignRefusal: foreignTakeRefusal(g.template, g.name) } : null;
  };
  const bridgeDown = bridgeStatus !== null && bridgeStatus.state !== 'ok';
  /** NoaCG Bridge itself answered, and what is down is its server: an OBS or OGraf cue is not held by it. */
  const bridgeAnswers = bridgeStatus?.state === 'server' || bridgeStatus?.state === 'scanner';
  /** OBS is set up: an OBS cue may go (control/obsCues.ts). */
  const obsOn = obsSetUp(playoutSettings);
  const ografOn = ografSetUp(playoutSettings);
  /** The folders, and each clip's place in one, as a Take of one cue reads them. */
  const cueFolders = foldersForCueTakes(cues, playoutItems, folders, playbackAbility);
  const cuePlaces = cueFolders === folders ? places : throughPlaces(cues, playoutItems, cueFolders);
  /** This render's facts for the Take refusals (control/takeBlockers.ts). */
  const takeContext: TakeContext = {
    cues,
    items: playoutItems,
    folders: cueFolders,
    members: rundown.members,
    places: cuePlaces,
    ownership: serverOwnership,
    settings: playoutSettings,
    ability: playbackAbility,
    casparOn,
    vmixOn,
    bridgeDown,
    bridgeAnswers,
    obsOn,
    ografOn,
    itemOf: playoutItemFor,
    graphicOf: graphicOfCue,
    slots: PLAYOUT_SLOTS,
    controlBlocker: (cue) => controlBlocker(cueToSend(cue), show?.oscDestinations, bridgePaired(playoutSettings)),
    selectionBlocker: (cue) => {
      const take = candidateTake(cue);
      if (take.status === 'refused') return take.reason;
      const graphic = cueGraphicName(cue);
      const typed = graphic && cue.typed !== undefined ? typedFor(cue, graphic) : null;
      if (typed?.status === 'refused') return typed.reason;
      return graphic ? unreadReasonOf(cue, graphic) : null;
    },
  };
  const cueServerOff = (cue: ShowCue): string | null => serverOff(cue, casparOn, vmixOn, playoutItemFor(cue), obsOn, ografOn);
  /** The held folder's cues that its Take takes. */
  const enabledHeldMembers = inOrder(heldMembers).filter(cue => !serverCueAdapterMismatch(cue, takeContext));
  const takeBlockerFor = (target: ShowCue | ShowFolder | null): string | null => takeBlockerOf(target, takeContext);
  const selectedTakeBlocked = takeBlockerFor(selectedCue);
  /** PREVIEW AS IT WILL AIR (issue #3381, control/previewScene.ts): the graphics that would be up with
   *  the previewed cue - an OBS scene's, or an All-together folder's - each drawn as playout paints
   *  it, by its layer and, on one layer, in pool order (output/stage.ts). One up already is drawn
   *  with what it aired and the state its machine reports; one the folder's Take puts up, with the
   *  values that Take carries. */
  // On one layer, pool order whatever was taken last: the output mounts every native graphic at
  // boot in pool order, and a Take of one moves nothing (output/stage.ts).
  const previewZ = (graphic: string) => {
    const at = show.graphics.findIndex((g) => g.name === graphic);
    return at < 0 ? 0 : graphicLayer(show.graphics[at]) * 1000 + at;
  };
  const previewGraphicName = (cue: ShowCue) => {
    const g = isGraphicCue(cue) ? graphicByPoolId.get(cue.sourceId) : undefined;
    return g && !isForeignGraphic(g.template) ? g.name : null;
  };
  const snapOf = (graphic: string): PreviewSnap | null => {
    const pose = reportedSnap({ state: { ...machineStates[graphic], count: programCounts[graphic] } });
    return pose && Object.keys(pose.snap).length ? pose : null;
  };
  // The previewed cue, when it is the one on air and its countdown is under way (#4414). Any other
  // cue, one of the same graphic included, is drawn as its own Take will start it.
  const previewedGraphic = previewCue ? previewGraphicName(previewCue) : null;
  const previewedSnap = previewedGraphic && liveCue[previewedGraphic] === previewCue?.id ? snapOf(previewedGraphic) : null;
  const previewUp = previewedSnap?.count ? previewedSnap : null;
  const layered = show.graphics.map((g) => ({ name: g.name, layer: graphicLayer(g), foreign: isForeignGraphic(g.template) }));
  const layerOfGraphic = (graphic: string) => layered.find((g) => g.name === graphic)?.layer ?? null;
  const scenesThatAgree = layerScenes(scenesOfGraphic, publishedScenesOfGraphic, !!hostedSlug);
  /** The graphics a Take of this one replaces on its layer (control/ografOutcome.ts `layerPeers`).
   *  `joined`: put up by a publish, which nobody pressed. */
  const layerPeersOf = (graphic: string, joined = false) => (joined ? packageLayerPeers(layered, graphic) : layerPeers(layered, graphic, scenesThatAgree));
  const previewCompanionList = previewCompanions({
    cue: previewCue,
    folder: previewFolder
      ? { mode: folderMode(previewFolder), members: inOrder(rundown.members.get(previewFolder.id) ?? []), blocked: !!takeBlockerFor(previewFolder), step: previewStep }
      : null,
    graphicOf: previewGraphicName,
    // A cue in several scenes (obs-overlay-default AC-4) previews in the scene it lives in.
    // Operate previews in the scene on show, whichever the cue lives in.
    sceneOf: (graphic) => operate && operateSceneId && scenesOfGraphic.get(graphic)?.includes(operateSceneId) ? operateSceneId : (previewCue?.folderId && scenesOfGraphic.get(graphic)?.includes(previewCue.folderId) ? previewCue.folderId : (scenesOfGraphic.get(graphic)?.[0] ?? null)),
    sceneGraphics: (scene) => obsSceneList.find((x) => x.id === scene)?.graphics ?? [],
    liveCue,
    cueById: (cueId) => cues.find((c) => c.id === cueId),
    replaces: layerPeersOf,
  }).map(({ graphic, cue, live }): PreviewCompanionFrame => {
    const g = graphicByPoolId.get(cue.sourceId)!;
    // Up already: the place, size and style air holds (the `air` part's looks), never adjustments
    // made since and not sent, which the previewed cue's Take does not send either.
    const applied = live ? appliedLooks[graphic] : undefined;
    const state = live ? null : adjustStateOf(cue);
    const aired = live ? airedData[graphic] : undefined;
    const settle = aired ? JSON.stringify(aired) : settleOf(cue, cue.values);
    // Its clocks as PROGRAM holds them, not the plain times its cue keeps (#4828).
    const held = aired && heldClockData(aired, graphic, { clocks: programClocks, speaking: programSpeaking }, clockSpecs);
    const clocked = clockSpecs.clocks.has(graphic) || clockSpecs.pairs.has(graphic) || !!clockSpecs.declared?.has(graphic);
    const style: PreviewStyle | null = live
      ? applied && hasStyle(applied)
        ? { id: JSON.stringify([applied.vars ?? null, applied.fonts ?? null, applied.logo ?? null, (applied.logo && outputLogos?.has(applied.logo.src)) ?? null]), ...documentStyle(applied, onAirFile) }
        : null
      : previewStyleOf(state);
    return {
      // A document that counted, or ran a clock, starts afresh once its graphic is not drawn as on air.
      key: `${g.id}:${g.savedAt}${live && (clocked || programCounts[graphic]) ? ':up' : ''}`,
      graphic,
      live,
      template: templateForSavedGraphic(g, library),
      // What air holds for a graphic up (only these are measured for the overlap line).
      job: overlapJob(cue, g, aired ?? (JSON.parse(settle) as Record<string, string>), style),
      settle: held ? JSON.stringify(held) : settle,
      snap: live ? snapOf(graphic) : null,
      z: previewZ(graphic),
      look: live ? (applied ?? null) : (state?.look ?? null),
      style,
    };
  });
  const directBlocker = (cue: ShowCue): string | null => directBlockerOf(cue, takeContext, loadPlayoutSettings());
  /** Up, for SPACE and the verbs: any of its order on air, or its Take still being sent. */
  const folderUp = (folderId: string) => folderOrderUp(folderStates[folderId]) || folderPlayout.running(folderId) || sendingFolders.has(folderId);
  /** Anything of it up, one that only a press takes included: what Out takes off, and an Undo waits for. */
  const folderAnyUp = (folderId: string) => folderUp(folderId) || !!folderStates[folderId]?.extra;
  /** A held One-by-one header's next cue, the one its press takes. */
  const heldStepCue = heldStep?.kind === 'take' ? (cues.find((c) => c.id === heldStep.cueId) ?? null) : null;
  const stepBlocker = (next: ShowCue): string | null => stepBlockerOf(next, takeContext);
  /** What plays on a slot this rundown uses now - an item's, or a Play-through folder's - with no cue
   *  of this page to take it off: an unidentified item, or what replaced a cue's clip. A slot the
   *  rundown no longer uses is left alone, whatever the page last heard about it. */
  const unnamedSlots = (own: typeof serverOwnership): Map<string, Slot> => {
    const used = new Set([
      ...playoutItems.map((i) => slotAddress(itemSlot(playoutSettings, i))),
      ...folders.filter((f) => folderMode(f) === 'through').map((f) => slotAddress(folderSlot(playoutSettings, f, { cues, items: playoutItems }))),
    ]);
    const taken = new Set(livePlayoutLayers.map((l) => slotAddress(l.slot)));
    const out = new Map<string, Slot>();
    for (const s of [...own.unidentified.map((u) => u.slot), ...Object.values(own.replaced).map((r) => r.slot)]) {
      const a = slotAddress(s);
      if (used.has(a) && !taken.has(a)) out.set(a, s);
    }
    return out;
  };
  const machineState = selectedGraphic ? machineStates[selectedGraphic] ?? null : null;
  /** Would » Next move the selected layer's graphic? False on its last step (a quiz on its Reveal),
   *  where the press used to do nothing on air while the log still wrote "Next step". */
  const advances = !!selectedGraphic && canAdvance(poolMachines.get(selectedGraphic)?.js ?? '', machineState);
  /** A Take of one of these cues may be on air though nothing marks its graphic (#5062, #5078). */
  const mayBeUp = (of: readonly ShowCue[]) => takesInDoubt(of, cueGraphicName, owedTakes, (graphic) => liveCue[graphic] ?? null, liveCue).off.length > 0;
  /** THE VERB BAR'S FACTS (control/verbView.ts): what each verb would do and whether it may go, from
   *  this render. The bar greys with it, the dispatcher decides with it, the panel lights from it,
   *  and the verbs take it as the selection they act on. */
  const view = verbView({
    spaceMode,
    published: !!hostedSlug,
    cues,
    selectedCue,
    selectedGraphic,
    liveCue,
    selectedPlayoutLive,
    selectedItemKind: selectedPlayoutItem?.kind ?? null,
    selectedVmix,
    serverCueOn: selectedCue ? !cueServerOff(selectedCue) : true,
    editTarget,
    // The cue SPACE put on PREVIEW on its own: a folder's first cue standing for its folder is not
    // that cue previewed, so selecting it still previews it first.
    previewCueId: spaceMode === 'take' ? (previewCue?.id ?? null) : staged?.kind === 'cue' ? (previewCue?.id ?? null) : null,
    casparOn,
    bridgeDown,
    answersItself: bridgeAnswers && allAnswerForThemselves(selectedFolder ? enabledHeldMembers : selectedCue ? [selectedCue] : [], playoutItemFor),
    takeBlocked: selectedTakeBlocked,
    selectedTaking,
    advances,
    ...(isOgrafItem(selectedPlayoutItem) ? { ografNext: ografNextMoves(serverOnAir[selectedPlayoutItem.id], selectedPlayoutItem) } : {}),
    folder: selectedFolder
      ? {
          name: folderName(selectedFolder),
          up: folderUp(selectedFolder.id),
          extraUp: folderAnyUp(selectedFolder.id),
          stepped: typeof folderSteps[selectedFolder.id] === 'string',
          owesOut: folderPlayout.owesOut(selectedFolder.id),
          mayBeUp: mayBeUp(rundown.members.get(selectedFolder.id) ?? []),
          step: heldStep,
          stepBlocked: heldStepCue ? stepBlocker(heldStepCue) : null,
          takeBlocked: heldStep ? null : takeBlockerFor(selectedFolder),
          serverMembers: enabledHeldMembers.some(isServerCue),
          staged: spaceMode === 'take' || (staged?.kind === 'folder' && staged.id === selectedFolder.id),
          labelOf: (id) => cues.find((c) => c.id === id)?.label ?? 'a cue',
        }
      : null,
    clearing,
    anyUp: anyTakeOut || ografAllOutOffered(serverOwnership, playoutItems) || liveLayers.length > 0 || allOutLayers.length > 0 || vmixUnnamed.length > 0 || sendingFolders.size > 0 || cues.some((c) => oscOwed.has(c.id)),
    selectedOwesOut: !!selectedCue && oscOwed.get(selectedCue.id) === true,
    selectedMayBeUp: !!selectedGraphic && selectedGraphic in owedTakes,
    unnamedUp: () => unnamedSlots(serverOwnership).size > 0,
  });
  const { selectedLayerLive, airCue, editingCue, editingIsLive, selectedCueStaged, nextMoves } = view;
  /** Its place in the rundown, 1-based - the only thing that tells two cues of the same graphic
   *  apart, since they share a name and a tally. 0 when there is no cue to name. */
  const editingCueNo = editingCue ? cues.findIndex((c) => c.id === editingCue.id) + 1 : 0;
  /** The cue as a device cue's editor shows it: a locked one with its message in the open, and the tests
   *  it needs (model/heldCue.ts). */
  const deviceCue = editingCue ? openedCue(editingCue) : null;
  const editingHeld = readLocked(editingCue?.control);
  const deviceCueLocked = editingHeld && testsNeeded(editingHeld.message);
  /**
   * UNSENT CHANGES on the cue that is on air (acceptance pass, 2026-08-06: "there needs to be
   * an alert when something changes and you need to send that update - I had problems with my
   * CasparCG output but only because I hadn't sent an update").
   *
   * It compares the edited values against what was last SENT, never against the stored cue: the
   * whole point of staged-vs-take is that those legitimately differ, and data still does NOT
   * air by itself - this only says so out loud. A cue that has never been taken is not
   * "unsent"; it is simply not on air, which the rundown already says. A BOUND field is never
   * unsent (control/cueDraft.ts `unsentFields`; the review's S4).
   *
   * The ON-AIR cues with unsent values are said on their rundown row, where the operator looks,
   * and not only in the editor that has to be showing the cue (the review's S1: edit the on-air
   * cue, click another row, and the only sign was gone). A graphic this page has sent nothing for
   * (a reload, another operator's take) is not judged: there is no record of what air shows to
   * compare with.
   *
   * With the countdown chip's cue label, this is ALL the page draws of the draft (D12), so a
   * keystroke renders the page only when one of them reads differently.
   */
  const chipGraphic = chipLane(cueArms);
  /** A cue's place and size differ from what its graphic holds applied (playout adjustments): a
   *  waiting change like an unsent value, counted by the fate line and the rundown row. */
  const placeUnsent = (cue: ShowCue, graphic: string) => placeWaiting(adjustStateOf(cue), appliedLooks[graphic]);
  // A live candidate's fields come from its source, like a bound field: never "unsent". Nor a
  // typed cue's (E1.2a): its native strings wait for Off, and its data is its envelope.
  const neverUnsent = (graphic: string, cue: CueRecord): Readonly<Record<string, string>> => {
    if (cue.typed !== undefined) return Object.fromEntries(Object.keys(cue.values).map((f) => [f, 'typed']));
    // A running vote's counts are sent by the vote, never "unsent" (#3423).
    const counts = followFigures[cue.id];
    if (counts) return { ...boundFields(graphic), ...Object.fromEntries(Object.keys(counts).map((f) => [f, 'vote'])) };
    const candidate = selectedFields(cue, show?.collections);
    return candidate.length ? { ...boundFields(graphic), ...Object.fromEntries(candidate.map((f) => [f, 'candidate'])) } : boundFields(graphic);
  };
  const { unsent, typed: typedWaiting, chipLabel, place, empty: pinsEmpty } = drawnDraft(() => ({
    unsent: unsentNow(
      cueDraft,
      editingIsLive && selectedGraphic && editingCue ? { cue: editingCue, graphic: selectedGraphic } : null,
      Object.entries(liveCue).flatMap(([graphic, cueId]) => {
        const cue = airedData[graphic] && cues.find((c) => c.id === cueId);
        return cue ? [{ cue, graphic }] : [];
      }),
      airedData,
      neverUnsent,
    ),
    // A typed cue's values against the envelope its layer aired (E2.1): an edit after a Take waits
    // for ✎ Update like a native one.
    typed: {
      editing: editingIsLive && selectedGraphic && editingCue ? typedUnsent(editingCue.typed, typedAired[selectedGraphic], boundFields(selectedGraphic)) : [],
      cues: Object.entries(liveCue).flatMap(([graphic, cueId]) => {
        const cue = cueId ? cues.find((c) => c.id === cueId) : undefined;
        return cue && typedUnsent(cue.typed, typedAired[graphic], boundFields(graphic)).length ? [cue.id] : [];
      }),
    },
    chipLabel: chipGraphic ? (cueLabel(cueArms[chipGraphic].cue) ?? chipGraphic) : null,
    place: {
      editing: !!(editingIsLive && selectedGraphic && editingCue && placeUnsent(editingCue, selectedGraphic)),
      cues: Object.entries(liveCue).flatMap(([graphic, cueId]) => {
        const cue = cueId ? cues.find((c) => c.id === cueId) : undefined;
        return cue && placeUnsent(cue, graphic) ? [cue.id] : [];
      }),
    },
    empty: Object.fromEntries(
      pinnedItemsOf(show?.profile).flatMap((p) => {
        const cue = p.kind === 'cue' ? cues.find((c) => c.id === p.id) : undefined;
        const said = cue && emptyOf(cue, cueDraft.view(cue).values);
        return said ? [[cue.id, said]] : [];
      }),
    ),
  }));
  const unsentFields = [...unsent.fields, ...typedWaiting.editing, ...(place.editing ? [PLACE_UNSENT] : [])];
  const hasUnsent = unsentFields.length > 0;
  const unsentOnAir = new Set([...unsent.cues, ...typedWaiting.cues, ...place.cues]);

  /** A removal drops the draft as the page state it replaced went: after this task, so the save
   *  the removal waits for first (`writeRundown` flushes in the same tick) still writes it. */
  const dropDraft = () => {
    setTimeout(cancelDraft);
  };

  /** Type into the edited cue (control/cueDraft.ts `edit`), fill it with a row, or take a Clear back. */
  const editDraft = (patch: CueEdit, by: 'typed' | 'filled' | 'undone' = 'typed') => {
    if (!editingCue) return;
    const cueId = editingCue.id;
    const values = patch.values && withLitName(descriptors, patch.values, {
      box: (key) => `${cueId}:${key}`,
      valueOf: (key) => String(cueDraft.view(editingCue).values[key] ?? descriptors.find((d) => d.key === key)?.defaultValue ?? ''),
      onAir: editingIsLive,
      fixed: (key) => !!(selectedGraphic && boundFields(selectedGraphic)[key]) || candidateFields(editingCue).includes(key),
    });
    if (values && by !== 'undone' && practised === null && canAuthorAccount()) {
      verbs.cueTyped(cueId, values, by === 'filled');
      if (by === 'filled') choseRow([[cueId, values]]);
      else choiceNotice.wrote(cueId, values);
    }
    cueDraft.edit(editingCue, values ? { ...patch, values } : patch);
    clearedCues.wrote(cueId, Object.keys(values ?? {}));
  };
  editingCueIdRef.current = editingCue?.id ?? null;
  /** A row chosen on this page for these cues, from a list, *Load row* or a spreadsheet (model/rowChoice.ts). */
  const choseRow = (values: readonly (readonly [cueId: string, values: Record<string, string>])[]) => {
    rowChosen(id, values, show?.cues);
    for (const [cueId, own] of values) choiceNotice.chose(cueId, own);
  };
  /** What a press on air writes into its cue: no edit of the rundown, so Undo never takes it back (#4592). */
  const pressIntoCue = (cueId: string, values: Record<string, string>) => {
    phoneWrote.current = phone;
    choiceNotice.wrote(cueId, values);
    history.cuePress([{ cueId, values }], () => {
      const { shows } = updateShowCuesChecked(id, new Map([[cueId, values]]), 'figure');
      setShows(shows);
      // Read at once by an Update that waited for this write (graphicVerbs.ts `update`), before the page is drawn.
      const wrote = shows.find((s) => s.id === id)?.cues?.find((c) => c.id === cueId);
      if (wrote) cuesRef.current = cuesRef.current.map((c) => (c.id === cueId ? wrote : c));
    });
  };
  /** The choice to order a list by hand, kept with its cue. What is typed is saved before it, so Undo takes
   *  back one at a time, and neither save waits for the other's answer. */
  const orderFor = (cue: ShowCue, key: string): SharedOrder => ({
    byHand: handOrdered(cue.handOrdered).includes(key),
    key: `${show.id}:${cue.id}:${key}`,
    save: !authoringAllowed ? null : async (byHand) => {
      void flushDraft();
      await history.write(() => setCueHandOrdered(show.id, cue.id, key, byHand), byHand ? 'Order by hand' : 'Order by itself');
      return handOrdered(storedCue(cue).handOrdered).includes(key) === byHand;
    },
  });

  /** What an OGraf cue's verbs and All out's clears send with (control/ografVerbs.ts). */
  const ografIo: OgrafVerbIo = {
    act: actOgraf,
    alive: pageCanDispatch,
    loadSettings: loadPlayoutSettings,
    now: pageClock,
    wake: () => { if (pageCanDispatch()) bridgeWatch.current?.wake(); },
    flush: async () => { if (pageCanDispatch()) { await flushDraft(); await history.closeGroup(); } },
    // The form saves each edit as it is made: what is stored goes out, and an edit that did not save
    // refuses the press.
    dataOf: (cue, item) => {
      const unsaved = cue.typed === undefined ? null : typedSaves.current.refusal(cue.id, [TYPED_VALUES_PART]);
      return unsaved ? { status: 'refused', reason: unsaved } : ografDataOf(storedCue(cue), item);
    },
  };

  /** Where an OGraf graphic plays, judged against what is up as the write lands. */
  const placeOgraf = (item: PlayoutItem, place: OgrafPlace) =>
    setOgrafPlace(show.id, item.id, place, ografMoveRefusal(serverPlayout.ownership.get(), item, cues, pageClock()));

  /**
   * ONE VERB ON THE PLAYOUT SERVER, reporting nothing: control/serverPlayout.ts decides what it sends
   * and how the on-air map moves, through NoaCG Bridge with the settings as they stand now. The
   * outcome carries the note line's sentence; `playoutVerb` below says it, and a folder's Take says
   * all of its cues' at once. Null when the cue has no item to play.
   *
   * A clip of a Play-through folder is taken by the folder's rules (docs/CLIP_PLAYBACK_PLAN.md §6.6):
   * from itself to the folder's end - round again with Loop the folder - on the folder's slot.
   */
  const sendServerVerb = async (
    cue: ShowCue,
    verb: ServerVerb,
    label: string,
    options: { cut?: boolean; takenAt?: number; direct?: boolean; at?: Slot; late?: boolean; vmixCut?: VmixAllOutCut } = {},
    acceptedAllOut = false,
  ): Promise<ServerVerbOutcome | null> => {
    const item = playoutItemFor(cue);
    if (!item) return null;
    if (isOgrafItem(item)) {
      if (!pageCanDispatch()) return null;
      const blocked = verb === 'take' ? (options.direct ? directBlocker(cue) : takeBlockerFor(cue)) : null;
      const sent = runOgrafVerb(serverPlayout, ografIo, { showId: show.id, cue, item, verb, label, blocked, at: options.at });
      if (verb === 'take' && !blocked) serverTakes.mark(cue.id, sent);
      return await sent;
    }
    // All out has cut this Take where it went (`stopTakes`), and a second Out could reach a later one.
    if (options.late && options.cut) return null;
    // An OBS cue (control/obsCues.ts): sent to the OBS target, on its own source, beside either
    // server, and refused for its own reasons only.
    const obs = item.adapter === 'obs';
    const now = obs ? loadPlayoutSettings() : null;
    const mismatch = now
      ? obsCueRefusal(verb, item, now.obs, show.outputSlug ? obsSourceName(now, show.outputSlug) : null, bridgePaired(now))
      : serverCueAdapterMismatch(cue, takeContext);
    if (mismatch) return { ok: false, note: `${label} was not sent: ${mismatch}`, accepted: [] };
    const vmix = item.adapter === 'vmix';
    const canSendObs = () => obsCueMaySend({
      pageAlive: pageCanDispatch(),
      acceptedAllOut,
      saved: loadShows().find(s => s.id === id)?.playoutItems?.find(i => i.id === item.id),
      pressed: item,
    });
    const { vmixCut } = options;
    const vmixSettings = vmix ? vmixCut?.settings ?? loadPlayoutSettings() : null;
    const pairing = vmixCut?.pairing ?? serverPlayout.vmixBinding();
    const currentVmix = () => {
      if (!vmixSettings || !pairing || (vmixCut && !vmixCut.current())) return false;
      return currentVmixCue(cue, item, vmixSettings, pairing, !!vmixCut);
    };
    const canSendVmix = () => currentVmix() && (!vmixCut || vmixCut.owns());
    if (obs ? !canSendObs() : vmix ? !canSendVmix() : !(acceptedAllOut ? casparAllowed() : canSendCaspar())) return null;
    const live = acceptedAllOut ? serverPlayout.ownership.get().onAir[item.id] : undefined;
    const blocked = verb === 'take' ? (options.direct ? directBlocker(cue) : takeBlockerFor(cue)) : null;
    const taking = verb === 'take' && !blocked ? outTakes.begin(cue, item) : null;
    const io: ServerVerbIo = {
      act: async (settings, action, current = () => true) => {
        const starts = action.verb === 'take' || action.verb === 'sequence';
        // Asked last, right before the send: once All out was pressed this Take sends nothing more, its
        // Out of an old place included.
        const mayLeave = () => !taking || (starts ? outTakes.mayLeave(taking, action.slot, settings) : !taking.stopped);
        const result = obs ? await actObsCue(settings, action, () => current() && canSendObs() && mayLeave())
          : vmix ? await actVmixMedia(settings, action, () => current() && canSendVmix() && mayLeave(), true)
          : acceptedAllOut ? await finishCasparAllOut(settings, action, casparAllowed, pageCanDispatch, current =>
              current.cueId === cue.id && (!live?.instance || live.instance === current.instance))
          : await act(settings, action, () => canSendCaspar() && mayLeave());
        if (taking && starts) outTakes.answered(taking, result);
        return result ?? { state: 'config', detail: `The ${obs ? 'OBS' : vmix ? 'vMix' : 'CasparCG'} action was cancelled.` };
      },
      loadSettings: vmixSettings ? () => vmixSettings : acceptedAllOut ? () => relevanceSettings : loadPlayoutSettings,
      now: () => performance.now(),
      wake: () => { if (pageCanDispatch()) bridgeWatch.current?.wake(); },
      flush: async () => { if (pageCanDispatch()) { await flushDraft(); await history.closeGroup(); } },
      cueView,
    };
    const intent = {
      cue, item, verb, label, options,
      blocked,
      // Reading an OBS source back says it is up (control/obsTally.ts), never a clip's time.
      readable: !obs && stateReadable(bridgeStatus),
      rundown: takeContext,
      mayBeOn: () => outTakes.mayBeOn(cue.id),
    };
    let passed = false;
    const run = vmix ? runVmixAndRecord(serverPlayout, io, intent, currentVmix, show.id) : runAndRecord(serverPlayout, io, intent, (accepted) => {
      // Taken again since, perhaps on another slot: the late answer must not move the row back.
      passed = !!taking?.again && accepted.length > 0;
      return passed ? 'All out was pressed after it.' : undefined;
    });
    // Marked before anything is awaited, so a second press of this cue finds its Take still out.
    // A Take refused at the press sends nothing, so it holds nothing.
    if (taking) serverTakes.mark(cue.id, run);
    let outcome: ServerVerbOutcome;
    try {
      outcome = await run;
    } catch (failure) {
      if (taking) outTakes.end(taking, null);
      throw failure;
    }
    for (const done of outcome.accepted) if (!done.late && (done.verb === 'take' || done.verb === 'out')) outTakes.replaced(done.slot, done.verb === 'out' && item.kind === 'template' ? cue.id : undefined);
    if (taking) outTakes.end(taking, outcome);
    const stopped = taking && stoppedOutcome(taking, outcome, label, passed);
    if (stopped) return stopped;
    // A Take the server refused may have found its file gone since the last check: list the files
    // again, so the row says MEDIA OFFLINE if that is why.
    if (verb === 'take' && !outcome.ok && !intent.blocked && pageCanDispatch()) bridgeWatch.current?.recheckFiles();
    return outcome;
  };
  /** The same press, with its refusal in a practice's list when nothing of it reached the pretend server. */
  const serverVerb: typeof sendServerVerb = (cue, ...press) =>
    practised === null ? sendServerVerb(cue, ...press) : practiceList.pressed(cue, playoutItemFor(cue)?.name ?? '', () => sendServerVerb(cue, ...press),
      // A folder's late Out that found its clip already let go is nobody's press (control/folderPlayout.ts).
      (done) => !!press[2]?.late && !!done.unheld);
  /** A clip's ending changed while it plays (issue #763, control/serverVerbs.ts `changeEnding`): sent
   *  to a Bridge that can change it: CasparCG through the page's one `act`, vMix on its own player. */
  const changeLiveEnding = async (cue: ShowCue, end: ClipEnd, fade: Pick<CuePlayback, 'fadeOut'> = {}) => {
    const item = playoutItemFor(cue);
    const vmix = item?.adapter === 'vmix';
    if (!item || !(vmix ? pageCanDispatch() : canSendCaspar())) return;
    const io = {
      loadSettings: loadPlayoutSettings,
      now: () => performance.now(),
      wake: () => { if (pageCanDispatch()) bridgeWatch.current?.wake(); },
    };
    const intent = { cue: { ...cue, playback: { ...(cue.playback ?? {}), ...fade, end } }, item, label: cueLabel(cue.id) ?? item.name, rundown: takeContext, ability: playbackAbility };
    const pairing = serverPlayout.vmixBinding();
    const vmixSettings = loadPlayoutSettings();
    const change = async () => vmix
      ? await changeVmixEnding(serverPlayout, {
          ...io,
          act: async (settings, action, current = () => true) => (await actVmixMedia(settings, action, current, true)) ?? { state: 'config', detail: 'The vMix action was cancelled.' },
        }, intent, () => currentVmixCue(cue, item, vmixSettings, pairing))
      : await changeEnding(serverPlayout, {
          ...io,
          act: async (settings, action) => (await act(settings, action, canSendCaspar)) ?? { state: 'config', detail: 'The CasparCG action was cancelled.' },
        }, intent);
    const outcome = practised === null ? await change() : await practiceList.pressed(cue, item.name, change);
    if (outcome && pageCanDispatch()) setNote(outcome.note);
  };
  /** One verb on the playout server, and the note line says how it went, whichever way that was. */
  /** ONE OSC CUE'S SEND (docs/work-specs/osc-control-cues/spec.md D1, D7, D9): the cue as saved
   *  now, through the paired Bridge, once. A press is one send id; nothing here resends. */
  const controlTake = async (cue: ShowCue, label: string, which: 'take' | 'out' = 'take'): Promise<{ ok: boolean; note: string; uncertain?: true }> => {
    // Read from the store at the press, not the render: an edit landed a moment ago (a field left
    // for Send test) is what goes out.
    const stored = loadShows().find((s) => s.id === id);
    // The OSC editor's boxes as they stand, typing not yet saved included, then saved: a hardware
    // Take blurs nothing, and must send what the operator sees.
    const onScreen = oscPending.current?.(cue.id) ?? null;
    onScreen?.flush();
    const record = cueToSend(stored?.cues?.find((c) => c.id === cue.id) ?? cue);
    // Judged on its record as stored: a locked cue's editor shows its message in the open for its test.
    const never = neverSent(record);
    if (never) return listed(record, which, undefined, oscMarks.send(cue.id, which, async () => ({ ok: false, note: `${label} was not sent: ${never}` })));
    const now = onScreen?.cue ?? record;
    if (which === 'take') takenAs.current.set(cue.id, now);
    return sendMessage(now, label, which, stored?.oscDestinations ?? show?.oscDestinations);
  };
  /** In a practice, one row of its list for what a device cue's press came to (control/practiceList.ts). */
  const listed = async <T extends { ok: boolean; note: string }>(cue: ShowCue, which: 'take' | 'out', destinations: Show['oscDestinations'], sent: Promise<T>): Promise<T> => {
    const done = await sent;
    if (practised !== null) practiceList.add(deviceRow(cue, which, destinations, !!readLocked(latestShow.current?.cues?.find((c) => c.id === cue.id)?.control), done));
    return done;
  };
  /** One message of a device cue, sent once, whatever its kind, and marked on its row. */
  const sendMessage = (now: ShowCue, label: string, which: 'take' | 'out', destinations: Show['oscDestinations']) =>
    listed(now, which, destinations, oscMarks.send(now.id, which, async (): Promise<{ ok: boolean; note: string; uncertain?: true }> => {
      // An HTTP cue (issue #3151): one request through the Bridge (control/httpSend.ts).
      if (httpControlOf(now)) return httpTake(now, label, which, { sendId: nextSendId, send: (request) => sendHttp(loadPlayoutSettings(), request) });
      if (midiControlOf(now)) return midiTake(now, label, which, { sendId: nextSendId, send: (request) => sendMidi(loadPlayoutSettings(), request) });
      if (companionControlOf(now)) return companionTake(now, label, which, { sendId: nextSendId, send: (request) => pressCompanion(loadPlayoutSettings(), request) });
      if (obsSceneControlOf(now)) return obsSceneTake(now, label, which, { sendId: nextSendId, send: (request) => changeObsScene(loadPlayoutSettings(), request) });
      const built = oscRequest(now, destinations, nextSendId(now.id), which);
      if (!built.ok) return { ok: false, note: `${label} was not sent: ${built.reason}` };
      const outcome = await sendOsc(loadPlayoutSettings(), built.request);
      return { ok: outcome.state === 'sent', note: oscNote(now.label, built.destination.name, outcome, which), ...(outcome.state === 'uncertain' ? { uncertain: true as const } : {}) };
    }));
  /** SEND TEST: a locked cue's is the one way its message leaves (control/heldTest.ts); an ordinary cue's
   *  is one more send. */
  const sendTest = async (cue: ShowCue, which: 'take' | 'out' = 'take'): Promise<void> => {
    if (which === 'take' && gateTake(cueTarget(cue, 'test')) === 'held') return;
    const locked = await lockedTests.run(cue.id, {
      locked: () => {
        const stored = loadShows().find((s) => s.id === id);
        const record = stored?.cues?.find((c) => c.id === cue.id);
        const held = readLocked(record?.control);
        if (!stored || !record || !held) return null;
        const { oscDestinations } = stored;
        const test = structuredClone({ message: held.message, to: testAddress(held.message, oscDestinations) });
        return {
          blocked: () => testBlocker(record, oscDestinations, bridgePaired(loadPlayoutSettings())),
          send: () => sendMessage(openedCue(record), 'Send test', which, oscDestinations),
          record: () => writeRundown(() => recordCueTest(stored.id, cue.id, which, test), 'Test cue', 'The test was not saved'),
        };
      },
      flush: () => oscPending.current?.(cue.id)?.flush(),
      settled: () => history.settle(),
      alive: pageCanDispatch,
      note: setNote,
    });
    if (!locked) await controlSend(cue, 'Send test', which);
  };
  /** What a sent OSC cue owes, judged on the cue as its Take sent it (`takenAs`), so an On Out
   *  typed a moment before the press counts though its save may not have landed yet. */
  const oweOscOut = (cue: ShowCue, since?: number) => folderPlayout.oweOut(takenAs.current.get(cue.id) ?? cue, since);
  const controlSend = async (cue: ShowCue, label: string, which: 'take' | 'out' = 'take'): Promise<boolean | 'uncertain'> => {
    const { ok, note, uncertain } = await controlTake(cue, label, which);
    setNote(note);
    return ok || (uncertain ? 'uncertain' : false);
  };
  const playoutVerb = async (cue: ShowCue, verb: ServerVerb, label: string, options: { cut?: boolean } = {}): Promise<boolean | 'uncertain'> => {
    // The graphic verb accepts All out before it gives its native cues the panic cut.
    const outcome = await serverVerb(cue, verb, label, options, verb === 'out' && options.cut === true);
    if (!outcome) return false;
    if (pageCanDispatch()) setNote(outcome.note);
    return outcome.ok || (outcome.uncertain ? 'uncertain' : false);
  };

  /** Forget why these cues' last folder Take missed them: they were taken since, or taken off. */
  const { clearMisses } = folderPlayout;

  /** A cue of a One-by-one folder went on air, by whatever route: the folder's step stands on it, so
   *  the next press continues after it (docs/CLIP_PLAYBACK_PLAN.md §20.1). */
  const { noteStep } = folderPlayout;

  // ── TIMED CUES, the unpublished engine (control/cueArmEngine.ts; docs/RUNDOWN_AUTOMATION_PLAN.md
  // §2.0, phase 1) reads this page through `armPage`: what it sends with, the rundown, the cue as the
  // operator sees it, and the lines it writes. ──────────────────────────────────────────────────
  const logAuto = (graphic: string, text: string) => logHere([(id) => autoEntry(id, graphic, text)]);
  armPage.current = {
    published: !!hostedSlug,
    timedOff: !!hostedSlug && armsServer === 'missing',
    cues,
    send: sendVerb,
    cueView,
    // The newest tree, as `notReady` judged it.
    withBoundValues: (graphic, values) => overlayBoundValues(values, boundNow(graphic)),
    notReady: unreadReasonOf,
    dataUnread: valuesOnTheWay(!!hostedSlug, { dataKey, treeRead }),
    takeAppearanceOf: (cue, graphic) => verbPage.current?.takeAppearanceOf?.(cue, graphic) ?? {},
    placeTaken: (...taken) => verbPage.current?.placeTaken?.(...taken),
    lookStands: verbs.lookStands,
    graphicOf: cueGraphicName,
    layerPeers: (graphic) => layerPeersOf(graphic),
    newRun: newRunOn,
    isUp: verbs.isUp,
    liveCueOf: () => liveCueRef.current,
    setLiveCue,
    took: (cue) => {
      clearMisses([cue.id]);
      noteStep(cue);
    },
    flush: () => {
      void flushDraft(); void history.closeGroup();
    },
    log: logAuto,
    note: setNote,
    wire: () => armWire.current,
    selectionAired,
    offOutputs: (graphic) => !!notYet.why(graphic),
    press: (cue, label, after) => verbs.takeGraphic(cue, label, false, after),
  };
  /** H, or a chip: hold a counting lane, or resume a held one. */
  const toggleHold = (graphic: string | null) => armEngine.current?.hold(graphic);
  /** Manual: the timed end is dropped for this airing, and the cue stays on air as a manual one. A
   *  missed lane is cleared the same way. */
  const manualLane = (graphic: string) => armEngine.current?.manual(graphic);
  /** PROGRAM said what a graphic holds: a countdown waiting for air starts now (§2.0's anchor). Any
   *  reply counts. A graphic still loading in the monitor is never asked (the stage drops a state
   *  ask for an unloaded document), so its first reply follows its queued Take; one already loaded
   *  applies the Take at once, so a poll answer crossing it is a few milliseconds early at most. */
  const noteProgramState = (graphic: string, state: { groups?: Record<string, string>; count?: CountState } | null, overflow?: string[]) => {
    noteMachineState(graphic, state, overflow);
    const count = state?.count;
    setProgramCounts((m) => (JSON.stringify(m[graphic]) === JSON.stringify(count) ? m : { ...m, [graphic]: count }));
    // With no output that could report, PROGRAM is what says a card took itself off. The multiview's
    // cards draw a graphic more than once and are not asked.
    if (programRef.current) session.apply((parts) => ({ ...parts, air: monitorSaid(parts.air, graphic, state, selfClearingRef.current) }));
    armEngine.current?.onProgramState(graphic);
  };

  /**
   * A GRAPHIC'S OWN SHEET READER, as Connect data… meets it (sheet-data-flow AC-10, data-sources
   * C6): whether its code still reads a Sheet where it plays, and the explicit migration that
   * removes it (control/liveData.ts says where the block goes and why).
   */
  const ownReaderOf = (graphic: SavedGraphic): OwnReader => {
    const { gate, url } = ownSheetReader(graphic, library, !!hostedSlug, outputObservations);
    const doc = gate === 'reader' ? resolveSavedGraphicDoc(graphic, library) : undefined;
    return {
      gate,
      url,
      // Read from every stored production, so only when the migration is on offer.
      elsewhere: doc ? productionsContaining(doc.id).filter((s) => s.id !== show?.id).length : 0,
      remove: async () => {
        if (!show) return 'This production is no longer open.';
        const fresh = resolveSavedGraphicDoc(graphic, loadGraphics());
        const plan = ownReaderRemoval({ library: !!fresh });
        let librarySave: Promise<string | null> | null = null;
        if (plan.library && fresh && hasLiveData(fresh.template.js)) {
          const saved = keptWrite(() => updateGraphic(fresh.id, { template: { ...fresh.template, js: stripLiveData(fresh.template.js) } }), ['spx-gfx-graphics']);
          if (saved.error) return saved.error;
          librarySave = saved.kept;
        }
        let refused: string | null = null;
        let copySave: Promise<string | null> | null = null;
        if (plan.copy && hasLiveData(graphic.template.js)) {
          const copied = keptWrite(() => setGraphicCopyScript(show.id, graphic.id, graphic.template.js, stripLiveData(graphic.template.js)));
          setShows(copied.shows);
          refused = copied.error;
          copySave = copied.kept;
        }
        // The library write above stands whether or not the copy's did: land it and show it, so
        // the gate and the monitors read the design as it now is.
        const [libraryFailure, copyFailure] = await Promise.all([librarySave, copySave]);
        setLibraryRev((n) => n + 1);
        const failure = libraryFailure ?? (refused ? null : copyFailure);
        return failure ? `Not saved: ${failure}` : refused;
      },
    };
  };
  // The operator's verbs on the selection this render drew (`view`); control/graphicVerbs.ts says
  // what each sends, waits on and reads after the wait. ✎ Update sends the cue's whole value set;
  // ± bumps one number field on air (a bound field moves the production tree instead).
  const takeCue = verbs.take;
  const updateLive = async () => { if (gateUpdate() !== 'held') await verbs.update(view); };
  const bumpLive = (fieldKey: string, delta: number) => verbs.bump(view, fieldKey, delta);
  /** An imported package's step row, from what the outputs last said of it. */
  const stepsOf = (graphic: string, sel: VerbSelection): OgrafStepsView | null => {
    const count = poolMachines.get(graphic)?.steps ?? null;
    if (count === null) return null;
    const said = outputOgraf[graphic];
    return {
      count,
      at: said?.i && said.on && typeof said.step === 'number' ? said.step : null,
      live: sel.selectedLayerLive && !!hostedSlug,
      skip: skipSteps,
      setSkip: setSkipSteps,
      go: (step) => void verbs.step(sel, { goto: step, ...(skipSteps ? { skipAnimation: true } : {}) }),
    };
  };
  const selectedSteps = selectedGraphic ? stepsOf(selectedGraphic, view) : null;
  /** Next, from the page or its keys; a panel's is not this operator's own (`notePressEnds`). */
  const nextLive = (panel = false) => {
    if (!panel && selectedGraphic) notePressEnds(selectedGraphic, null);
    return sendNext();
  };
  const sendNext = () => (skipSteps && selectedSteps?.live ? verbs.step(view, { delta: 1, skipAnimation: true }) : verbs.next(view));
  const outLive = () => (selectedGraphic && !view.selectedLayerLive && selectedGraphic in owedTakes ? verbs.outGraphic(selectedGraphic) : verbs.out(view));

  /** ALL OUT'S FIRST ACT (issue #4694): the server Takes still out are stopped, and those that left the
   *  page are cut where they went. A Take of the same cue pressed after this is a new one. */
  const stopTakes = (): { taken: ServerTakeOut[]; cut: TakesCut } => {
    const taken = outTakes.stop();
    for (const take of taken) serverTakes.release(take.cue.id);
    const cut = cutTakes(serverPlayout, taken, {
      // A layer is cleared whatever is on it, clip or template; OBS gets the source's Out.
      cut: async (slot, settings) => slot.adapter === 'obs'
        ? await actObsCue(settings, { verb: 'out', slot }, () => true) ?? { state: 'config', detail: 'The OBS action was cancelled.' }
        : await actAtOnce(settings, { verb: 'clear', slot }),
      cleared: outTakes.replaced,
      wake: () => { if (pageCanDispatch()) bridgeWatch.current?.wake(); },
    });
    return { taken, cut };
  };
  /** An All out ends every hold and every question of a press, whoever pressed it. */
  const endAsks = () => {
    setSampleAsk(null);
    setMixAsk(null);
    setFirstAsk(null);
    askHold.end();
  };
  /** Clear the screen — the one an operator reaches for under pressure, which is why it sits apart
   *  from the others, in the header, and a named verb a hardware panel can press (`all-out`). A layer
   *  this rundown does not use is never touched (control/graphicVerbs.ts `allOut`). */
  const outAll = () => {
    endAsks();
    if (!pageCanDispatch()) return verbs.allOut();
    const { taken, cut: takesCut } = stopTakes();
    const vmixIo = (settings: PlayoutSettings, pairing: ReturnType<ServerPlayoutStore['vmixBinding']>) => ({
      act: async (s: PlayoutSettings, action: PlayoutAction, live = () => true) => await actVmixMedia(s, action, () => live() && !!currentVmixShow(settings, pairing, true), true)
        ?? { state: 'config' as const, detail: 'The vMix action was cancelled.' },
      loadSettings: () => settings,
      wake: () => { if (pageCanDispatch()) bridgeWatch.current?.wake(); },
    });
    return vmixOn ? finishVmixAllOut(serverPlayout, loadPlayoutSettings(), watchPlayoutPairing,
      // An OBS cue is cut on its own source: the vMix cut speaks for vMix players only.
      (cut, report) => verbs.allOut({
        cut: cue => playoutItemFor(cue)?.adapter === 'obs' ? serverVerb(cue, 'out', 'All out', { cut: true }, true) : cut(cue),
        report,
      }, takesCut),
      (cue, vmixCut) => serverVerb(cue, 'out', 'All out', { cut: true, vmixCut }, true),
      { held: vmixWithoutCue(serverPlayout.ownership.get(), cues, playoutItems), cut: (held, { settings, pairing, current, before }) => 'cue' in held
        ? outVmixTake(serverPlayout, vmixIo(settings, pairing), held, current, before)
        : outVmixUnnamed(serverPlayout, vmixIo(settings, pairing), held, current) },
      note => { if (pageCanDispatch()) setNote(note); }, taken)
      : verbs.allOut(undefined, takesCut);
  };
  /**
   * All out's second half (docs/CLIP_PLAYBACK_PLAN.md §20.1): what plays on a slot this rundown uses
   * with no cue of this page to take it off - an unidentified item, or what replaced a cue's clip.
   * After a NoaCG Bridge restart this page's own clip reads as unidentified, and the panic control
   * must stop it. Each is cut, as All out cuts, and the server is read again at once.
   */
  const outUnnamed = async (cut?: ReadonlySet<string>) => {
    if (!casparAllowed()) return;
    const ownership = serverPlayout.ownership.get();
    const slots = new Map([...unnamedSlots(ownership)].filter(([address]) => !cut?.has(address)));
    if (!slots.size) return;
    const occupants = [...ownership.unidentified, ...Object.values(ownership.replaced)];
    const failed: string[] = [];
    for (const [address, slot] of slots) {
      if (!casparAllowed()) break;
      const expected = occupants.find(occupant => slotAddress(occupant.slot) === address);
      const r = await finishCasparAllOut(relevanceSettings, { verb: 'out', slot }, casparAllowed, pageCanDispatch, current =>
        !!expected?.file && current.file === expected.file && ('producer' in expected ? current.producer === expected.producer : true));
      if (!r) continue;
      if (r.state !== 'ok') failed.push(`${address} did not clear: ${playoutTrouble(r, slot)}`);
    }
    if (!pageCanDispatch()) return;
    bridgeWatch.current?.wake();
    if (failed.length) setNote(`All out: ${failed.join(' ')}`);
  };
  /** A cue as a record holds it, else as the newest render does, else as pressed. */
  const cueInRecord = (taken: ShowCue, record: Show | null) =>
    record?.cues?.find((c) => c.id === taken.id) ?? cuesRef.current.find((c) => c.id === taken.id) ?? taken;
  /** The fields of a graphic that a press on air moves (a goal, a plus). */
  const figuresOf = (m: PoolMachine) => new Set([...liveNumbersOf(m.descriptors, m.buttons).map((d) => d.key), ...eventMoves(m.buttons, m)]);
  /** One cue as a list of the dashboard reads it (control/listButton.ts). */
  const listCue = (cue: ShowCue): ListCue | null => {
    const graphic = isGraphicCue(cue) ? cueGraphicName(cue) : null;
    const m = graphic === null ? undefined : poolMachines.get(graphic);
    if (graphic === null || !m) return null;
    const air = session.air.get();
    const live = air.liveCue[graphic] === cue.id;
    const candidate = live ? (verbPage.current?.airedCandidateFields(graphic) ?? []) : [];
    return {
      id: cue.id,
      label: cue.label,
      graphic,
      fields: m.descriptors,
      others: { ...neverUnsent(graphic, cue), ...Object.fromEntries(candidate.map((f) => [f, 'candidate'])) },
      figures: figuresOf(m),
      typed: cue.typed !== undefined || (live && !!air.typedAired?.[graphic]),
      values: cueDraft.view(cue).values,
      live,
      aired: live ? (air.aired[graphic] ?? null) : null,
      ...(live ? { newer: verbs.newerOnAir(graphic, cue.id), counted: verbs.countedOnAir(cue.id) } : {}),
    };
  };
  const listCuesOf = (b: Pick<DashboardButton, 'cues'>) => cuesRef.current.flatMap((c) => (b.cues?.includes(c.id) ? (listCue(c) ?? []) : []));
  const listFacts = (b: Pick<DashboardButton, 'id' | 'target' | 'option' | 'cues'>) =>
    [show.datasets?.find((t) => t.id === b.target), listCuesOf(b), b.option] as const;
  const listStaged = (cue: ShowCue, aired: Readonly<Record<string, string>> | undefined): string[] =>
    (show.dashboardPages ?? []).flatMap((p) => p.groups).flatMap((g) => g.buttons).filter((b) => b.kind === 'list' && b.cues?.includes(cue.id)).flatMap((b) =>
      stagedFields(show.datasets?.find((t) => t.id === b.target), listCuesOf(b).map((c) => (c.id === cue.id ? { ...c, aired: aired ?? null } : c)), b.option, cue.id, listChoices.get(b.id), sameRow, !verbs.sendOut(cueGraphicName(cue) ?? '')));
  const rowPressed: GraphicPage['rowPress'] = (cue, own, sends, airs) =>
    (show.dashboardPages ?? []).flatMap((p) => p.groups).flatMap((g) => g.buttons).filter((b) => b.kind === 'list' && b.cues?.includes(cue.id)).flatMap((b) => {
      const row = rowPress(show.datasets?.find((t) => t.id === b.target), listCuesOf(b), b.option, cue.id, own, sends, airs);
      return row ? [{ ...row, list: b.id }] : [];
    });
  verbPage.current = {
    rowPress: rowPressed,
    takeOut: takesOut.follow,
    tookOff: takesOut.off,
    graphics: show.graphics,
    liveCue,
    layerPeers: layerPeersOf,
    newRun: newRunOn,
    // OBS scenes OS1b C9: All out leaves the scene graphics of the record this page holds as they are.
    sceneGraphics: () => sceneGraphicNames(show),
    sceneOf: (graphic) => scenesOfGraphic.get(graphic) ?? null,
    layerOf: layerOfGraphic,
    answersOnOutput: (graphic) => isForeignGraphic(show.graphics.find((g) => g.name === graphic)?.template),
    liveLayers,
    livePlayoutLayers: allOutLayers,
    graphicOf: cueGraphicName,
    cueView,
    // The newest tree, as `unreadFor` judged it: a render behind, a value just read would be missing.
    resolvedOf: boundNow,
    cueById: (cueId) => cuesRef.current.find((c) => c.id === cueId),
    // A send to on-air graphics: the style as the stored record gives it once the page's writes
    // landed, beside the place and size the graphic holds (control/adjustGeometry.ts `lookAppearance`).
    lookAppearanceOf: async (taken, graphic) => {
      await history.settle();
      const record = loadShows().find((s) => s.id === id) ?? latestShow.current ?? null;
      const cue = record?.cues?.find((c) => c.id === taken.id) ?? taken;
      // One context per stored record: a press over several graphics on air builds it once.
      const key = `${record?.id}:${record?.updatedAt}`;
      if (lookCtx.current?.key !== key) lookCtx.current = { key, ctx: styleCtxOf(record, (record?.graphics ?? []).map((g) => templateForSavedGraphic(g, library))) };
      return lookAppearance(adjustStateOf(cue, record, library, lookCtx.current.ctx), session.air.get().looks?.[graphic]);
    },
    // The place and size a Take carries, from memory at the press (W1: the newest rendered record
    // and the last box measured), and an Update's, read after its wait (this object is the
    // render's), decided in control/adjustGeometry.ts `takeAppearance` and `updateAppearance`.
    takeAppearanceOf: (taken) =>
      takeAppearance<Show>({
        rendered: () => latestShow.current ?? null,
        stateOf: (record) => adjustStateOf(cueInRecord(taken, record), record),
        sizes: (record) => {
          const g = record.graphics.find((x) => x.id === cueInRecord(taken, record).sourceId);
          return g ? { frame: frameOf(g), stage } : null;
        },
      }),
    placeTaken: (taken, graphic, sent, values, place, latest) => {
      // The values the Take sent, measured as an output measures them, never the record: the save
      // comes after the send (W1), and an edit made since never aired.
      const record = latestShow.current ?? null;
      const cue = cueInRecord(taken, record);
      const g = record?.graphics.find((x) => x.id === cue.sourceId);
      if (!g) return;
      // In the look the Take sent, as an output measures it (output/stage.ts), with the logo it draws.
      const holds = session.air.get().looks?.[graphic];
      const worn = holds && appearanceEquals(holds, sent) ? holds : sent;
      const style = hasStyle(worn) ? { id: '', ...documentStyle(worn, onAirFile) } : null;
      void measureCue(templateForSavedGraphic(g, library), values, style, MEASURE_QUALIFY)
        .catch(() => null)
        .then((m) => {
          const resolved = placedAppearance(sent, place, m);
          if (!resolved || !latest() || !session.alive()) return;
          const placed = (air: AirPart) => placedLook(air, graphic, sent, resolved);
          session.apply((parts) => ({ ...parts, air: placed(parts.air) }));
          ownPicture.corrected(graphic, placed);
        });
    },
    appearanceOf: (taken) => {
      const cueIn = (record: Show | null) => cueInRecord(taken, record);
      return updateAppearance<Show>({
        pendingWrites: adjustWrites.pending,
        settleWrites: () => history.settle(),
        rendered: () => latestShow.current ?? null,
        stored: () => loadShows().find((s) => s.id === id) ?? null,
        stateOf: (record) => adjustStateOf(cueIn(record), record),
        jobOf: (record) => measureJobs(record).find((j) => j.cueId === taken.id),
        now: measurer.now,
        setTimeout: (run, ms) => setTimeout(run, ms),
      });
    },
    flush: async () => {
      await flushDraft(); await history.closeGroup();
    },
    boundFields,
    pressMin: (graphic, field) => poolMachines.get(graphic)?.descriptors.find((d) => d.key === field)?.pressMin,
    voteFigures: (graphic) => resultFigureFields(latestShow.current?.graphics.find((g) => g.name === graphic)?.template.fields ?? []),
    waitsFor: (graphic) => (show.dashboardPages ?? []).flatMap((p) => p.groups).flatMap((g) => g.buttons)
      .flatMap((b) => (b.kind === 'control' && b.counts === 'preview' && b.control?.startsWith('step:') && graphicByPoolId.get(b.target)?.name === graphic ? [b.control.slice('step:'.length)] : [])),
    eventMoves: (graphic, event) => {
      const machine = poolMachines.get(graphic);
      return machine ? eventMoves(machine.buttons.filter((b) => b.event === event), machine) : [];
    },
    selectionFor: (cue, graphic) => selectionTake(cue, graphic, selectionFacts()),
    fieldLabel: (graphic, key) => poolMachines.get(graphic)?.descriptors.find((d) => d.key === key)?.label,
    unreadFor: (cue, graphic) => {
      const unread = unreadOf(cue, graphic, cueDraft.view(cue).values);
      const reason = unreadWords(unread, graphic);
      return reason ? { reason, fields: unread.map((f) => f.key) } : null;
    },
    // After the wait: a typed form's edit it landed is in the record, newer than this render's cue.
    typedFor: (cue, graphic) => {
      // A cue with no typed data in this render or the newest one sends none, read from memory: the
      // stored record is parsed whole, which a Take never waits on (live-publishing W1).
      if (cue.typed === undefined && cuesRef.current.find((c) => c.id === cue.id)?.typed === undefined) return typedFor(cue, graphic);
      const unsaved = cue.typed === undefined ? null : typedSaves.current.refusal(cue.id, [TYPED_VALUES_PART]);
      return unsaved ? { status: 'refused', reason: unsaved } : typedFor(storedCue(cue), graphic);
    },
    typedActionFor: (cue, graphic, action, args) => {
      // A panel key's own arguments (E6.2) do not read the cue's, so only the cue's values part counts.
      const unsaved = typedSaves.current.refusal(cue.id, args ? [TYPED_VALUES_PART] : [TYPED_VALUES_PART, typedActionPart(action)]);
      return unsaved ? { status: 'refused', reason: unsaved } : typedActionSendFor(storedCue(cue), action, { declared: declaredOf(graphic), published: publishedRef.current, presence: livePresenceRef.current, showId: id }, args as JsonValue | undefined);
    },
    stepOutputs: () => typedOutputsFor({ published: publishedRef.current, presence: livePresenceRef.current, showId: id }, OGRAF_STEPS_READER),
    typedAiring: (graphic) => graphic in (session.air.get().typedAired ?? NO_TYPED_AIR),
    selectionAired,
    candidateFields,
    airedCandidateFields: (graphic) => {
      const live = session.air.get().liveCue[graphic];
      return [
        ...new Set([
          ...protectedSelections(session.selections.get(), graphic, live).flatMap((selection) => selectedFields({ selection }, show.collections)),
          ...protectedFields(session.selections.get(), graphic, live),
        ]),
      ];
    },
    airedCandidate: (graphic, cueId) => airedValues(session.selections.get(), graphic, cueId),
    selectionStale: (graphics) => staleSelection(selectionIo, graphics),
    boundNow,
    boundReady: boundPressReady,
    shared: cueShare.settled,
    pressBound,
    writeCue: (cueId, values) => {
      clearedCues.wrote(cueId, Object.keys(values));
      if (practised === null) pressIntoCue(cueId, values);
      else practice.pressed(cueId, values);
    },
    savedValues: (cueId) => cuesRef.current.find((c) => c.id === cueId)?.values,
    stagedFields: listStaged,
    showCues: () => cuesRef.current,
    airKnown: () => airKnown.current,
    saveTyped: async (cueId) => {
      if (!(await flushDraft()) && session.draft.get()?.cueId === cueId) return false;
      await cueDraft.stored(cueId);
      return true;
    },
    countInto: (cueId, field, delta, min, counted) => {
      const from = (practised === null ? loadShows().find((s) => s.id === id)?.cues : cuesRef.current)?.find((c) => c.id === cueId);
      if (!from) return { note: 'The cue is no longer in this production.' };
      const values = { [field]: adjustedValue(counted ?? from.values[field] ?? '0', delta, min) };
      clearedCues.wrote(cueId, [field]);
      let kept: Promise<string | null> = Promise.resolve(null);
      if (practised !== null) flushSync(() => practice.pressed(cueId, values));
      else {
        if (!canAuthorAccount()) return { note: 'Editing is paused on this page, so nothing was counted.' };
        let error: string | null = null;
        // Drawn at once: the next press and a Take read the cue as this page draws it.
        flushSync(() => {
          phoneWrote.current = phone;
          history.cuePress([{ cueId, values }], () => {
            const written = keptWrite(() => updateShowCuesChecked(id, new Map([[cueId, values]]), 'figure'));
            ({ kept, error } = written);
            if (!error) setShows(written.shows);
          });
        });
        if (error) return { note: `Nothing was counted: ${error}` };
        choiceNotice.wrote(cueId, values);
      }
      return { kept };
    },
    unsavedValues: (cueId) => {
      const draft = session.draft.get();
      return draft?.cueId === cueId ? draft.values : undefined;
    },
    writeLive: (cueId, values) => {
      clearedCues.wrote(cueId, Object.keys(values));
      if (practised !== null) practice.pressed(cueId, values);
      else if (canAuthorAccount()) pressIntoCue(cueId, values);
    },
    pressOut: history.pressOut,
    restores: { count: history.restores, since: history.restoredSince },
    playoutVerb,
    controlSend,
    oweOut: oweOscOut,
    allOuts: folderPlayout.allOuts,
    outControl: async (cue) => {
      const said = await folderPlayout.outCue(cue);
      if (said) setNote(said);
    },
    clearMisses,
    noteStep,
    stopFolders: () => folderPlayout.stopAll('all-out', sceneFolderIds(show)),
    endFolders: (clears) => folderPlayout.endAll(clears),
    outUnnamed,
    clearOgraf: () => clearOgraf(serverPlayout, ografIo, playoutItems),
    clearThroughBridge,
    clearing: setClearing,
  };
  const clearSlot = async (slot: Slot) => {
    if (!canSendCaspar()) return;
    const result = await act(loadPlayoutSettings(), { verb: 'clear', slot }, canSendCaspar);
    if (!result) return;
    if (result.state === 'ok') {
      const { generation, session, sent } = result;
      const late = answeredSince(serverPlayout.ownership.get(), slot, result);
      serverPlayout.apply(parts => applyClearedSlot(parts, { slot, generation, session, sent }));
      if (!late) outTakes.replaced(slot);
    }
    setNote(result.state === 'ok' ? `✓ Stop/Clear ${slotAddress(slot)} accepted. Check program to confirm it is clear.` : `Stop/Clear ${slotAddress(slot)} failed: ${playoutTrouble(result, slot)}`);
    bridgeWatch.current?.wake();
  };

  const descriptors = editorTemplate ? withListShapes(withTypedFigures(withPressMins(fieldDescriptors(editorTemplate.fields), events), editorTemplate.js), editorTemplate) : [];
  /** The edited graphic's layer, and who else is on it when two graphics share it. */
  const editedLayer = poolGraphic ? graphicLayer(poolGraphic) : 0;
  // NEWER DESIGN IN LIBRARY, AND UPDATE (live-publishing O4, designs/G1.md section 2): the copy is
  // what plays; a newer library design comes in only here, through the rundown's history (one undo
  // step), the production gate first, and naming a field it drops before it takes the design.
  const newerDesign = poolGraphic ? newerLibraryDesign(poolGraphic, designLibrary) : undefined;
  const designUpdate = show && poolGraphic && newerDesign ? (() => {
    return {
      dropped: dropsSentence(show, poolGraphic, newerDesign.template),
      run: async () => {
        const refused = productionGateFailures([{ ...poolGraphic, template: newerDesign.template }], designLibrary);
        if (refused.length) { setRundownNote(describeProductionGate(refused)); return; }
        await history.write(() => updateCopyFromLibrary(show.id, poolGraphic.id, newerDesign, poolGraphic.savedAt), `Update ${poolGraphic.name}`);
      },
    };
  })() : null;
  const sharingLayer = poolGraphic ? clashes.get(editedLayer) : undefined;
  const layerClash = !!sharingLayer;
  const advancedOpen = !!poolGraphic && advancedFor === poolGraphic.id;
  // The graphic's own picture assets, so an IMAGE field is actually pickable here. Without
  // them the control renders a select whose only option is "None" — which is how a match
  // board's two crest slots came to be unreachable from the cockpit while the hosted page
  // could set them, exactly the divergence docs/PLAYOUT_DASHBOARD.md forbids. Derived the same
  // way the published panel derives its own list (control/hostedControl.ts), so the two
  // surfaces offer the same pictures.
  // Uploading is deliberately NOT offered: an upload has to land in the saved graphic's
  // assets, which is the editor's job, and adding it here would be a second write path into a
  // document the production only references.
  const cueImages = editorTemplate
    ? editorTemplate.assets.filter((a) => isImageAsset(a.path)).map((a) => ({ value: a.path }))
    : [];
  /** Where Play next goes from a server clip, by the rundown as it stands (plan §6.6). */
  const playNextFor = (cue: ShowCue | null) => {
    const item = cue ? playoutItemFor(cue) : null;
    return cue && item?.kind === 'media' ? playNextTarget(cues, playoutItems, cue.id, addressOfItem, cueFolders) : null;
  };
  /** Where a Play-through folder plays: its vMix clips' player, or its own slot, else layer 10 on the clip channel. */
  const folderSlotOf = (folder: ShowFolder) => slotAddress(folderSlot(playoutSettings, folder, { cues, items: playoutItems }));
  const throughRoleOf = (cue: ShowCue): { folder: ShowFolder; role: ThroughRole } | null => cuePlaces.get(cue.id) ?? null;

  // ── A FOLDER'S TAKE AND OUT (docs/CLIP_PLAYBACK_PLAN.md §6.6, phase 4): the `take` and `out` verbs
  // with a folder row held. ──
  /** Whether a Take of this cue is on its way or was never confirmed, and is its graphic's newest. */
  const takingCue = (cueId: string) => {
    const cue = cuesRef.current.find((c) => c.id === cueId);
    const graphic = cue ? cueGraphicName(cue) : null;
    return (!!graphic && takesOut.newest(graphic) === cueId) || serverTakes.waits(cueId) || outTakes.mayBeOn(cueId) || vmixCueUnsure(serverPlayout.ownership.get(), cueId);
  };
  historySafety.current = (expected, replacement) => {
    const ownership = serverPlayout.ownership.get();
    const liveIds = new Set([...Object.values(liveCueRef.current).filter((cue): cue is string => !!cue), ...Object.values(ownership.onAir).flatMap(item => [item.cueId, ...(item.ograf?.also ?? [])])]);
    const sources = new Set(expected.cues.filter(c => liveIds.has(c.id)).map(c => c.sourceId));
    // One still being taken may be on air when the edit lands (#5007). Its source is free, as before.
    const taken = expected.cues.filter(c => takingCue(c.id)).map(c => c.id);
    for (const itemId of Object.keys(ownership.onAir)) sources.add(itemId);
    return liveRundownRefusal(expected, replacement, { cues: new Set([...liveIds, ...taken]), sources, folders: new Set(folders.filter(f => folderAnyUp(f.id)).map(f => f.id)), owesOut: new Set([...folderPlayout.owedOuts.get().keys(), ...takesUnderWay(oscMarks.part.get())]), unidentifiedServer: ownership.unidentified.length > 0 });
  };
  /** The TAKE button, which IS the key: with a folder held its face, state and title are the
   *  folder's, from the same decision SPACE runs. */
  /** REHEARSAL (playout-workflow-simplification D12): before the first publish a graphic's Take
   *  plays on this page only, so TAKE is not the red of air and the editor never says on air. A
   *  server cue airs through NoaCG Bridge either way and keeps its on-air looks, and so does a
   *  control cue, which reaches its device for real (osc-control-cues D9). */
  const rehearsing =
    !hostedSlug &&
    (selectedFolder
      ? !enabledHeldMembers.some(isServerCue) && enabledHeldMembers.some(isGraphicCue)
      : !selectedPlayoutItem && !isControlCue(selectedCue));
  takeDrawn.current = { target: selectedFolder?.id ?? selectedCue?.id ?? null, meaning: takeMeaning(selectedFolder ? view.folderUp : view.selectedCueIsLive, heldStep), list: selectedFolder ? folderListOf(show, selectedFolder.id) : null };
  const takeButton = {
    ...view.take,
    face: view.take.step ? { ...view.take.step, className: takeFace(view.take.space).className } : takeFace(view.take.space),
  };

  /** What a Take of the selected cue meets on its layer now, in words (control/layerMeeting.ts). */
  const meeting = !selectedFolder && selectedGraphic && !takeButton.disabled && takeButton.space !== 'take-off' ? layerMeeting(layered, selectedGraphic, layerPeersOf(selectedGraphic), (g) => !!liveCue[g], (g) => scenesOfGraphic.get(g) ?? []) : null;
  const meetingSays = meeting && layerMeetingSays(meeting);

  /** WHERE TAKE SENDS THE SELECTION (C6): a server cue to its slot, a graphic to the outputs and
   *  the CasparCG slot this production's output is set to, or this page only before Publish. */
  const takeTarget = (() => {
    const held = enabledHeldMembers;
    const serverOnly = selectedFolder ? held.length > 0 && held.every(isServerCue) : !!selectedPlayoutItem;
    return takeTargets({
      published: !!hostedSlug,
      outputs: readiness.outputs.filter((line) => line.present && !line.retired).length,
      caspar: casparOn ? `${playoutSettings.channel}-${playoutSettings.layer}` : null,
      casparLoaded: outputSlot?.holds === 'ours',
      serverAdapter: selectedFolder
        ? (held.length && held.every(c => playoutItemFor(c)?.adapter === 'obs') ? 'obs' : held.length && held.every(c => isOgrafItem(playoutItemFor(c))) ? 'ograf' : vmixOn ? 'vmix' : 'casparcg')
        : selectedPlayoutItem?.adapter,
      server: serverOnly
        ? selectedFolder && folderMode(selectedFolder) === 'through'
          ? folderSlotOf(selectedFolder)
          : [...new Set((selectedFolder ? held : selectedCue ? [selectedCue] : []).map((c) => playoutItemFor(c)).filter((i): i is PlayoutItem => !!i).map((i) => ografPlaceName(i) || addressOfItem(i)))].join(', ') || null
        : null,
      serverToo: !!selectedFolder && !serverOnly && held.some(isServerCue),
    });
  })();

  /** A folder's or a dispatcher's note. In a practice a Take refused whole is a row of its list too. */
  const noteTake = (text: string, of?: string) => {
    setNote(text);
    const refused = practised !== null && /^Take was not sent: (.*)$/.exec(text);
    if (!refused) return;
    const cue = cues.find((c) => c.id === of);
    const folder = folders.find((f) => f.id === of);
    practiceList.add({ cueIds: cue ? [cue.id] : [], cue: cue?.label ?? (folder ? folderName(folder) : ''), to: '', what: '', refused: refused[1], notes: [] });
  };
  /** What must come off before a practice may start (Q8), as this page knows it. A graphic of a published
   *  show is not in it: its outputs carry on without this page. */
  upBeforePractice.current = () => {
    const ownership = serverPlayout.ownership.get();
    const marks = oscMarks.part.get();
    const outs = folderPlayout.outsUnderWay();
    const named = [
      ...livePlayoutLayers.map((l) => l.label), ...vmixUnnamed.map((u) => u.file),
      ...Object.entries(cueArms).filter(([graphic, arm]) => armStands(arm, liveCue[graphic] === arm.cue)).map(([, arm]) => cueLabel(arm.cue) ?? 'a timed cue'),
      ...folders.filter((f) => sendingFolders.has(f.id)).map(folderName),
      ...cues.filter((c) => oscOwed.has(c.id) || outs.has(c.id) || marks[c.id]?.state === 'sending' || serverTakes.has(c.id)).map((c) => c.label),
      // What All out clears: with CasparCG off it clears none, and none holds the start for good.
      ...(casparAllowed() ? [...unnamedSlots(ownership).values()].map((slot) => `what plays on ${'layer' in slot ? `${slot.channel}-${slot.layer}` : slotAddress(slot)}`) : []),
    ];
    return [...new Set(named.length || !ografMayBeUp(ownership) ? named : ['the OGraf server'])];
  };
  /** Everything typed on the page is saved, before another page replaces it: the sentence when it was not. */
  const saveBeforeLeaving = async (): Promise<string | null> => {
    const refused = history.refusals();
    window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
    const typed = await flushDraft();
    await history.closeGroup();
    await history.settle();
    const stored = await commitDurableWrites();
    return stored ?? (typed && history.refusals() === refused ? null : 'what you typed was not saved.');
  };
  /** End practice, and with it an agent's pass (Q17): told to the server while this page still can, or by
   *  the next page when it does not answer. A Stop still on its way is waited for too. */
  const endThisPractice = async () => {
    const failed = await saveBeforeLeaving();
    if (failed) return setNote(`Practice did not end: ${failed}`);
    if (agentPass.view.at === 'on' ? agentPass.view.here : agentPass.view.at !== 'asked') await Promise.race([agentPass.stop(), new Promise((r) => setTimeout(r, 3_000))]);
    endPractice();
  };
  /** Practise this production, or a copy of a published one, in a page load of its own (Q8, Q9, Q12). */
  const practise = () => practiceStart({
    up: () => upBeforePractice.current(),
    save: saveBeforeLeaving,
    copy: hostedSlug ? {
      of: () => loadShows().find((s) => s.id === show.id)?.updatedAt ?? '',
      make: async () => {
        const copy = keptWrite(() => duplicateShowChecked(show.id, 'practice'));
        return { id: copy.show?.id ?? '', error: await copy.kept };
      },
    } : undefined,
    note: setNote,
    open: (copy) => startPractice(copy ?? show.id, copy !== null),
  });

  folderPage.current = {
    selectionAired,
    cues,
    folders: rundown.folders,
    members: rundown.members,
    items: playoutItems,
    itemOf: playoutItemFor,
    graphicOf: cueGraphicName,
    folderSteps,
    stepMembers: stepMembersOf,
    folderName,
    takeBlocker: takeBlockerFor,
    stepBlocker,
    offOutputs: (cue) => {
      const graphic = isGraphicCue(cue) ? cueGraphicName(cue) : null;
      return graphic ? notYet.ask(graphic) : null;
    },
    together: {
      items: playoutItems, addressOf: addressOfItem, graphicOf: graphicOfCue, ability: playbackAbility,
      blockerOf: c => cueServerOff(c) ? null : takeBlockerFor(c),
      serverOff: c => serverCueAdapterMismatch(c, takeContext),
      controlBlockerOf: c => controlBlocker(cueToSend(c), show?.oscDestinations, bridgePaired(playoutSettings)),
    },
    ownership: serverPlayout.ownership.get,
    liveCueOf: () => liveCueRef.current,
    setLiveCue,
    serverVerb,
    openTakes: outTakes.open,
    unmarked: () => unmarkedFiles(serverPlayout.ownership.get(), (slot) => {
      const read = slot.adapter === 'casparcg' ? serverPlayout.readAt(slot.channel) : undefined;
      return read !== undefined && performance.now() - read <= READ_LATELY_MS;
    }),
    airsAt: (cue) => {
      const item = playoutItemFor(cue);
      const through = places.get(cue.id)?.folder;
      return through ? folderSlotOf(through) : item && addressOfItem(item);
    },
    takeGraphic: (cue, label, press) => verbs.pressGraphic(cue, label, false, press),
    stepOuts: verbs.stepOuts,
    isUp: verbs.isUp,
    onLayer: verbs.onLayer,
    owedTakes: () => sendDebts.current.owedTakes(),
    judgeOut: verbs.judgeOut,
    pressed: verbs.pressed,
    takenAfter: verbs.takenAfter,
    liveCueNow: () => session.air.get().liveCue,
    outOver: verbs.outOver,
    answered: verbs.answered,
    inOrder: verbs.inOrder,
    outOf: verbs.outOf,
    ...(hostedSlug ? { others: { graphics: show.graphics.map((g) => g.name).filter((g) => !sceneGraphicNames(show).has(g)), readLog: () => readLogNow(hostedSlug), sendsOf: verbs.sendsOf } } : {}),
    controlTake: (cue) => controlTake(cue, `Take of ${cue.label}`),
    asSent: cueToSend,
    controlOut: (cue) => controlTake(cue, `On Out of ${cue.label}`, 'out'),
    takeCue,
    send: sendVerb,
    flush: async () => {
      await flushDraft(); await history.closeGroup();
    },
    note: noteTake,
    noteOver: (shown, text) => setNote((now) => (now === shown ? text : now)),
    noteUp: (text, up) => {
      // Read now: a second Take can write the same line, and then nothing redraws before it all goes off.
      const now = { items: playoutItems, ownership: serverPlayout.ownership.get(), liveCue: session.air.get().liveCue, graphicName: cueGraphicName };
      folderLine.current = { text, cues: up, seen: up.some((c) => cueOnAir(c, now)) };
      noteTake(text);
    },
  };
  const { take: takeFolder, out: outFolder, step: stepFolder, off: stepOff } = folderPlayout;
  /** Whether a cue is on air now, from the store as it stands and liveCue as last set. */
  const cueOnAirNow = (cue: ShowCue) =>
    cueOnAir(cue, { items: playoutItems, ownership: serverPlayout.ownership.get(), liveCue: liveCueRef.current, graphicName: cueGraphicName });

  // ── AUTHORING THE RUNDOWN (home/useRundownAuthoring.ts): its edits, the clipboard, the pictures and
  // the refresh. Nothing there airs; a removal takes its graphic or server cue off through these verbs. ──
  const {
    refreshRundown, uploadPictures, removeCue, removeGraphic, removalAsks, confirmRemoval, writeRundown, writeNow, savedShow, editIds, removeCues, cutIds,
    newFolder, newEmptyFolder, duplicateCues, importSheet, takeOutOfFolders, removeFolderOf, moveRundown, toggleFolder, editVerb,
  } = rundownActions(authoring, {
    id, show, setShows, setOwnShows, typingOwed: () => !!cueDraft.part.get() || [...typedFlushers.current.values()].some((typing) => typing()), setNote, setDraft: dropDraft, library, graphicByPoolId, rundown, range,
    cursorRow, selectedCue, selectedFolder, heldMembers, inRundownOrder, selectCue, history, flush: flushDraft, draftOwner,
    backendConfigured, user, openSignIn,
    removalAir: () => ({
      cues: cuesRef.current,
      items: playoutItems,
      graphicNames: new Map([...graphicByPoolId].map(([poolId, g]) => [poolId, g.name])),
      liveCue: session.air.get().liveCue,
      onAir: serverPlayout.ownership.get().onAir,
      takingGraphic: (graphic) => takesOut.get().get(graphic),
      takingCue,
      known: airKnown.current,
      published: !!hostedSlug,
      practice: practised !== null,
    }),
    // Not told to `turned` as an own press, on purpose: SPACE pressed as the button turns must not take
    // again what is about to be deleted.
    offAir: async (graphic, part) => {
      if (part) {
        verbs.outOf(part.leaving);
        const goes = await partOut(part, { judge: (row) => verbs.judgeOut(graphic, row), newest: () => takesOut.newest(graphic) });
        if (goes !== 'out') return goes === 'leave';
      }
      const older = takesOut.before(graphic);
      const { ok } = await verbs.outGraphic(graphic);
      if (ok) older();
      return ok;
    },
    // Before its row goes, a vMix clip is cut: the answer is then the player read empty, while a fade
    // could still be given up with no row left to stop the clip from.
    serverOut: async (cue) => {
      const outcome = await serverVerb(cue, 'out', 'Out', playoutItemFor(cue)?.adapter === 'vmix' ? { cut: true } : {});
      if (outcome && pageCanDispatch()) setNote(outcome.note);
      // `gone`: something else plays there by now. `unheld` alone says nothing of what is on air.
      return !!outcome && (outcome.ok || !!outcome.gone);
    },
    toggleCollapse: folderCollapse.toggle,
    onCopies: (ids) => setOwnScope((was) => new Set([...was, ...ids.flatMap((id) => ADJUST_ROWS.map((row) => scopeKey(id, row)))])),
  });
  // The delete that waits for its answer (control/removalAir.ts), for as long as this production has one of
  // its cues: another page may have removed them, and an Undo that brings them back is not asked.
  const removal = authoring.removalAsk?.showId === show.id && removalCues(authoring.removalAsk, cues).length > 0 ? authoring.removalAsk : null;
  if (authoring.removalAsk && !removal) authoring.setRemovalAsk(null);
  /** The cues of these that viewers would see with our sample name. */
  const samplesIn = (cueIds: readonly string[]): SampleAsk['named'] =>
    !hostedSlug || practised !== null ? [] : cueIds.flatMap((cueId) => {
      const cue = cues.find((c) => c.id === cueId);
      const name = cue && isGraphicCue(cue) && !cueOnAirNow(cue) ? sampleOf(cue, cueDraft.view(cue).values) : null;
      return name ? [{ cueId, name }] : [];
    });
  /** Those that nobody said yes to yet. */
  const sampleNamed = (cueIds: readonly string[]) => samplesIn(cueIds).filter((n) => sampleAsks.unanswered(n.cueId, n.name));
  // It goes by itself once it asks about nothing: the name was typed, the cue is up or gone, or a question
  // before a delete is the newer one.
  const askStands = sampleAsk && sampleAsk.show === show.id && !removal && !(phone && phoneState.locked)
    && (sampleAsk.kind === 'take' || sampleAsk.kind === 'play' || folders.some((f) => f.id === sampleAsk.id))
    ? sampleStands(sampleAsk, sampleNamed(sampleAsk.named.map((n) => n.cueId))) : [];
  const asksSample = askStands.length > 0 ? sampleAsk : null;
  if (sampleAsk && !asksSample) setSampleAsk(null);
  const listButtons = () => (practised !== null ? [] : (show.dashboardPages ?? []).flatMap((p) => p.groups).flatMap((g) => g.buttons).filter((b) => b.kind === 'list'));
  /** The lists that would show two rows once these are sent, and nobody said yes to. */
  const mixesIn = (cueIds: readonly string[]) => {
    const sent = cues.flatMap((c) => (cueIds.includes(c.id) ? cueGraphicName(c) ?? [] : []));
    const replaced = new Set(sent.flatMap((graphic) => [graphic, ...layerPeersOf(graphic)]));
    return mixesOf(listButtons(), listFacts, (listId) => listChoices.get(listId), cueIds, replaced).filter((m) => mixGate.unanswered(m.list, m.held));
  };
  const mixNamed = (cueIds: readonly string[]) => mixesIn(cueIds).map((m) => ({ cueId: m.list, name: m.held }));
  const mixFacts: MixFacts = {
    show: show.id, named: mixNamed, folder: (folderId) => folders.some((f) => f.id === folderId),
    up: (cueId) => { const cue = cues.find((c) => c.id === cueId); return cue ? cueOnAirNow(cue) : null; },
    edited: editingCue && editingIsLive ? editingCue.id : null, quiet: !!removal || (phone && phoneState.locked),
  };
  const asksMix = mixGate.stands(mixAsk, mixFacts);
  if (mixAsk && !asksMix) setMixAsk(null);
  /** Why somebody's own hiding of this cue stands back (new-button-rules.md S3), as far as only the page knows: its Take is
   *  under way, an Out is owed, a clip on air goes on to it, or a question here is about it. */
  const mustShowCue = (cueId: string): boolean =>
    takingCue(cueId) || folderPlayout.owedOuts.get().has(cueId) || !!asksSample?.cueIds.includes(cueId) || !!asksMix?.cueIds.includes(cueId) || !!asksFirstNow?.cueIds.includes(cueId)
    || (!!removal && removalCues(removal, cues).some((c) => c.id === cueId))
    || Object.values(serverPlayout.ownership.get().onAir).some((up) => {
      const next = up.cueId ? playNextFor(cues.find((c) => c.id === up.cueId) ?? null) : null;
      return !!next?.ok && next.next.cue.id === cueId;
    });
  const sampleIo: SampleGateIo = { show: show.id, standing: asksSample, named: sampleNamed, set: setSampleAsk, alone: () => { authoring.setRemovalAsk(null); setFirstAsk(null); setMixAsk(null); } };
  const mixIo: MixGateIo = { ...mixFacts, standing: asksMix, set: setMixAsk, passed: firstAsks.passed, alone: () => { authoring.setRemovalAsk(null); setFirstAsk(null); setSampleAsk(null); } };
  const cueTarget = <K extends FirstTarget['kind']>(cue: ShowCue, kind: K) => ({ kind, id: cue.id, cueIds: [cue.id] });
  /** The cues a folder's Take would take, or the one of its next step. */
  const folderTakes = (folder: ShowFolder, kind: 'folder' | 'step'): string[] => {
    if (kind === 'folder') return inOrder(rundown.members.get(folder.id) ?? []).map((c) => c.id);
    const next = stepOf(folder.id);
    return next.kind === 'take' ? [next.cueId] : [];
  };
  /** The same as a press asks about it; null for one that is refused, which says why itself. */
  const folderTarget = (folder: ShowFolder, kind: 'folder' | 'step'): (FirstTarget & SampleTarget) | null => {
    const cueIds = folderTakes(folder, kind);
    const cue = kind === 'step' ? cues.find((c) => c.id === cueIds[0]) : undefined;
    return (kind === 'folder' ? takeBlockerFor(folder) : !cue || stepBlocker(cue)) ? null : { kind, id: folder.id, cueIds };
  };
  const cueById = (cueId: string) => cues.find((c) => c.id === cueId);
  /** Names, a note, a shortcut and a colour are not sent, so writing one is no change. Nor is a vote's newest count. */
  const seenCue = (cue: ShowCue) => {
    const { label: _label, ownLabel: _own, note: _note, hotkey: _key, accentColor: _color, handOrdered: _order, ...sent } = oscPending.current?.(cue.id)?.cue ?? cue;
    const live = followPart.get()[cue.id] ?? {};
    return { ...sent, values: Object.fromEntries(Object.entries(cueDraft.view(cue).values).filter(([field]) => !(field in live))), item: playoutItemFor(cue), to: isControlCue(sent) ? show.oscDestinations : undefined };
  };
  const firstFacts = { cue: cueById, up: cueOnAirNow, seen: seenCue };
  const firstFolder = firstAsk && (firstAsk.kind === 'folder' || firstAsk.kind === 'step') ? folders.find((f) => f.id === firstAsk.id) : undefined;
  /** What the press that the line is about would take now. */
  const firstNow = (ask: FirstAsk): FirstTarget | null =>
    ask.kind === 'folder' || ask.kind === 'step' ? (firstFolder ? { kind: ask.kind, id: ask.id, cueIds: folderTakes(firstFolder, ask.kind) } : null) : ask;
  // It ends as the sample name's question does: what it asks about changed, went on air or is gone.
  const firstTarget = firstAsk && firstNow(firstAsk);
  const asksFirstNow = firstAsk && firstTarget && firstAsk.show === show.id && !removal && !asksSample && !(phone && phoneState.locked) && firstKey(firstTarget, firstFacts) === firstAsk.key ? firstAsk : null;
  if (firstAsk && !asksFirstNow) setFirstAsk(null);
  asking.current = {
    ids: cues.filter(asksFirst).map((c) => c.id),
    key: (cueId) => (asking.current.ids.includes(cueId) ? firstKey({ id: cueId, cueIds: [cueId] }, firstFacts) ?? undefined : undefined),
  };
  const firstIo: FirstIo = { show: show.id, ...firstFacts, hold: askHold.key, set: setFirstAsk, note: setNote, alone: () => { authoring.setRemovalAsk(null); setSampleAsk(null); setMixAsk(null); } };
  /** A yes to *Topic has South on air, Score has North* is a yes to North, so the press does not ask about it again. */
  const rowMeant = ({ kind, id: cueId }: { kind: SampleTarget['kind'] | FirstTarget['kind']; id: string }) => {
    const cue = kind === 'folder' || kind === 'step' ? undefined : cueById(cueId);
    if (cue && isGraphicCue(cue)) verbs.rowMeant(cue);
  };
  /** The page's own Update, past its question. */
  const gateUpdate = (at?: number): 'go' | 'held' => {
    const asked = mixGate.update(mixIo, at);
    if (asked === 'yes' && editingCue) rowMeant({ kind: 'update', id: editingCue.id });
    return asked === 'held' ? 'held' : 'go';
  };
  /** THE GATE of every Take and Re-take that a person starts: a cue that asks first, then two rows of one table, then
   *  our own sample name. */
  const gateTake = (target: FirstTarget | null, at?: number, by?: FirstPress): 'go' | 'held' | 'yes' => {
    if (firstAsks.press(firstIo, target, by) === 'held') return 'held';
    if (!target || target.kind === 'test') return 'go';
    const mixed = mixGate.press(mixIo, target as SampleTarget, at);
    if (mixed === 'yes') rowMeant(target);
    if (mixed === 'held' || target.kind === 'retake' || by?.panel) return mixed;
    const asked = sampleAsks.press(sampleIo, target as SampleTarget, at);
    if (asked === 'held') sampleFirst.current = firstAsks.passed();
    return asked === 'go' ? mixed : asked;
  };
  /** A device cue's edit: its Send test waits for it, and is not sent when it was not saved. */
  const writeDeviceCue: typeof writeRundown = (...edit) => {
    const save = writeRundown(...edit);
    return editingCue ? lockedTests.saving(editingCue.id, save) : save;
  };

  // The number fields the live card's − and + bump: operator-visible `number` fields that no
  // ⚡ event carries as payload. A payload field (the spotlight index, a focused row) is set by
  // its own action — a second road to it would air a value without the state that gives it
  // meaning. Derived from the template alone, like everything else here: any graphic with a
  // number field gets the pair, and no category is ever consulted.
  // A live candidate's fields come from its source, so they get no ± (E7.1).
  const liveNumberFields = liveNumbersOf(descriptors, events, editingCue ? candidateFields(editingCue) : []);

  /** Rows the edited cue can load (D3's binding) — the SHARED matcher, `control/cueData.ts`,
   *  so the hosted control page offers exactly the rows this page does. Live here (a dataset
   *  edited a second ago is loadable); published for the hosted page. */
  const dataRows = cueDataRows(descriptors, show.datasets ?? []);
  const hasSides = hasSideFields(descriptors);
  /** The editor's BANDS (control/cueFieldGroups.ts): one per side on a two-sided board, one for
   *  everything both sides share, and a single unlabelled band - today's flat flow - on every
   *  graphic the rule is not confident about. */
  /** A one-press pick's field leaves the boxes for ▸ Advanced, where it stays editable for the
   *  hidden-choice flow (pinned live controls D8); its pick group is in LIVE. */
  // A field bound to production data or shown by a live candidate keeps its read-out in the bands.
  const pickKeys = new Set(
    [...pickFields(events, descriptors, poolMachines.get(selectedGraphic ?? '')?.path ?? new Set<string>())].filter(
      (key) => !(selectedGraphic && boundFields(selectedGraphic)[key]) && !(editingCue && candidateFields(editingCue).includes(key)),
    ),
  );
  const fieldGroups = groupCueFields(descriptors)
    .map((group) => ({ ...group, keys: group.keys.filter((key) => !pickKeys.has(key)) }))
    .filter((group) => group.keys.length > 0);
  const pickedFields = descriptors.filter((d) => pickKeys.has(d.key));
  const descriptorByKey = new Map(descriptors.map((d) => [d.key, d]));
  const clockSetting = operate && poolGraphic ? clockSettingFields(poolGraphic.template.html, poolGraphic.template.js) : [];
  /** Which of the edited cue's values the monitors say do not fit — see CueOverflowNote. */
  const overflowKeys = cueOverflowKeys({
    editingIsLive,
    selectedGraphic,
    programOverflow,
    // The PREVIEW monitor measures the cue ON it. In 'preview-then-take' mode that is not
    // always the cue being edited, and a warning about another cue's words would be a lie
    // beside this one's fields.
    previewOverflow: selectedCueStaged ? previewOverflow : [],
    known: descriptorByKey,
  });
  const overflowSet = new Set(overflowKeys);
  const loadableRows = rowsForSide(dataRows, loadSide);
  /** Load one row into the edited cue's DRAFT (never air), remembering it per cue so Load next row
   *  walks the bank in order. */
  const loadRow = (id: string) => {
    const row = dataRows.find((r) => r.id === id);
    if (!row || !editingCue) return;
    editDraft({ values: row.values }, 'filled');
    setLastLoaded((m) => ({ ...m, [editingCue.id]: id }));
  };

  // ── Graphic-specific ACTIONS (the ⚡ buttons — docs/PLAYOUT_DASHBOARD.md §8). They act ON
  // AIR the moment they are pressed, like ✎ Update, so they follow Update's legality: live
  // only while the selected cue's graphic is up on its layer. ──
  const stateLabel = formatMachineState(stateNames, machineState);
  /** The states ✎ Update will KEEP on the live layer, in the author's words ("Reveal", "Final").
   *  Update is data only by design, so after a reveal it airs new words under the old verdict;
   *  the surface names what stays and points at ⟳ Re-take (controlModel `movedStateNames`).
   *  `stateNames` is the edited cue's graphic, which is the selected layer whenever Update is
   *  live. */
  const keptStates = editingIsLive
    ? movedStateNames(poolMachines.get(selectedGraphic ?? '')?.js ?? '', stateNames, machineState).join(' and ')
    : '';
  /** What the stored profile turned out to be. READ-ONLY is a profile a newer build wrote: every
   *  write door refuses it, so the authoring panel has to say so rather than offer controls that
   *  would quietly do nothing. */
  const profileRead = readShowProfile(show.profile);
  /** The profile this build may RENDER from — null both for "none" and for one it cannot read,
   *  because a panel arranged by rules this build does not understand is worse than the generated
   *  one. The ⚡ block does not need this: `arrangeFor` applies the same gate itself. The Controls
   *  panel does, because whether there is a profile to DELETE is a different question from what
   *  it says. */
  const renderProfile = readPublishedProfile(show.profile);
  /** Write ONE graphic's arrangement. `withGraphicArrange` owns the key guard and the canonical
   *  form; `setShowProfile` owns the read-only refusal, and reports it rather than swallowing it
   *  (the surface that showed "Saved" over a write that never happened is the worse bug). */
  const profileWritten = ({ shows: next, refused }: { shows: Show[]; refused: boolean }) => {
    if (refused) setNote('This production’s control profile was written by a newer build, so it cannot be changed here.');
    else setShows(next);
  };
  const poolNames = show.graphics.map((g) => g.name);
  /** The LAST arrangement or pin cleared removes the key rather than storing an empty profile, so
   *  "no profile" stays one state: a production that never had one and one whose every
   *  arrangement was cleared are byte-identical, and every surface downstream recognises a single
   *  "none". Both writes drop a pin whose graphic left the pool (pinned live controls D7). */
  const storeProfile = (profile: ShowProfile) => (profileIsEmpty(profile) ? deleteShowProfile(id) : setShowProfile(id, profile));
  const writeProfile = (profile: ShowProfile) => profileWritten(storeProfile(profile));
  const writeArrange = (graphic: string, entries: Record<string, ArrangeEntry>) => writeProfile(withGraphicArrange(show.profile, graphic, entries, poolNames));
  /** Pin or unpin one graphic's live controls, from its block head or its rundown row. */
  const writePin = (graphic: string, pinned: boolean) => {
    if (readOnlyProfile) {
      setNote('This production’s control profile was written by a newer build, so it cannot be changed here.');
      return;
    }
    writeProfile(withPinnedGraphic(show.profile, graphic, pinned, poolNames));
  };
  /** Pin or unpin one cue or folder on the pin strip (show-control-surfaces AC-1, AC-2). */
  const writePinItem = (item: PinnedItem, pinned: boolean) => {
    if (readOnlyProfile) {
      setNote('This production’s control profile was written by a newer build, so it cannot be changed here.');
      return;
    }
    writeProfile(withPinnedItem(show.profile, item, pinned));
  };
  /** The one Pin (#4685): a cue and its graphic's live controls together. Unpinning a cue keeps
   *  its graphic's pin while another cue of it is pinned; unpinning a card takes its cues' pins too. */
  const cuesOf = (graphic: string | null) => (graphic ? cues.filter((c) => isGraphicCue(c) && cueGraphicName(c) === graphic) : []);
  const writePins = async (pins: { cues: string[]; graphic: string | null }, pinned: boolean, names: string[]) => {
    if (readOnlyProfile) {
      setNote('This production’s control profile was written by a newer build, so it cannot be changed here.');
      return;
    }
    const { kept, ...written } = keptWrite(() => storeProfile(withPins(show.profile, pins, pinned, poolNames)));
    profileWritten(written);
    if (written.refused) return;
    const failure = await kept;
    if (failure) setNote(`The pin was not saved: ${failure}`);
    else if (!pinned) setNote(`✓ Unpinned ${names.join(', ')}`);
  };
  const isCuePinned = (cueId: string) => pinnedItemsOf(show.profile).some((p) => p.kind === 'cue' && p.id === cueId);
  const onePin = (cue: ShowCue, pinned: boolean) => {
    const graphic = isGraphicCue(cue) ? cueGraphicName(cue) : null;
    if (pinned) return void writePins({ cues: [cue.id], graphic: graphic && liveGraphics.has(graphic) ? graphic : null }, true, []);
    const others = cuesOf(graphic).some((c) => c.id !== cue.id && isCuePinned(c.id));
    const card = !others && graphic && pinnedGraphicsOf(show.profile).includes(graphic) ? graphic : null;
    void writePins({ cues: [cue.id], graphic: card }, false, [...new Set([...(isCuePinned(cue.id) ? [cue.label] : []), ...(card ? [card] : [])])]);
  };
  const pinCard = (graphic: string, pinned: boolean) => {
    if (pinned) return writePin(graphic, true);
    const own = cuesOf(graphic).filter((c) => isCuePinned(c.id));
    void writePins({ cues: own.map((c) => c.id), graphic }, false, [...new Set([graphic, ...own.map((c) => c.label)])]);
  };
  /** Every graphic's arrangement at once, including one for a graphic no longer in the pool,
   *  which no block can reach any more. Pins are not arrangements and stay; with none, the profile
   *  key goes, as it does for the last reset. */
  const clearAllArrangements = () => {
    writeProfile(serializeShowProfile({ v: PROFILE_VERSION, arrange: {}, pinnedGraphics: pinnedGraphicsOf(show.profile), pinnedItems: pinnedItemsOf(show.profile) }, poolNames));
  };

  // Grouped and ordered by the SHARED helper (controlModel `arrangeControls`), so the hosted
  // page's ⚡ block, the exported controller's and this one can never sort the author's sections
  // or this production's arrangement differently. With no profile it is the generated panel,
  // byte for byte as it was before ARRANGE existed.
  // A label naming a field ("+1 {f0|P1}") reads it from what the layer was last SENT, never from
  // the editor: the press acts on air, so the button names the player the audience sees.
  const selectedPath = poolMachines.get(selectedGraphic ?? '')?.path ?? new Set<string>();
  const arranged = arrangeControls(
    withLiveLabels(events, selectedGraphic && selectedLayerLive ? (airedData[selectedGraphic] ?? null) : null),
    arrangeFor(show.profile, selectedGraphic),
    (b) => pickOptions(b, descriptors, selectedPath, events),
  );
  /** What » Next will do, in words, on the button itself: the declared control it is ("Reveal
   *  correct") or the state it enters, and "last step" when it would do nothing. Only while the
   *  layer is live and the graphic has reported where it is - a guess would be worse than none. */
  const nextLabel =
    selectedLayerLive && selectedGraphic && !selectedPlayoutLive
      ? nextMoves
        ? advanceLabel(poolMachines.get(selectedGraphic)?.js ?? '', machineState, arranged, stateNames)
        : hasSteps(poolMachines.get(selectedGraphic)?.js ?? '')
          ? 'last step'
          : null
      : null;

  /** A ⚡ press, marked on its button while out and with what it came to, for the cue on air at the
   *  press (control/pressFeedback.ts, E2.2): from the selected block and a pinned one alike. */
  const pressMarked = (sel: VerbSelection, button: ControlButton, named?: string, args?: Record<string, unknown>, limit?: AbortSignal) => {
    const graphic = sel.selectedGraphic;
    if (!graphic) return verbs.event(sel, button, named, args, limit);
    // The instance is the session's, as the press's own check reads it. Unpublished, the press
    // moves this page's PROGRAM and nothing else; published, a press taken with no output
    // reporting reads so, never as sent.
    return pressMarks.press(graphic, button.event, session.air.get().liveCue[graphic] ?? null, () => verbs.event(sel, button, named, args, limit), () => !hostedSlugRef.current || usableOutputRef.current);
  };
  const marksOf = (graphic: string | null) => (graphic ? { part: pressMarks.part, graphic } : undefined);

  /** `pressMarked` from a button on this page, under its operator's own hand. */
  const pressHere = (sel: VerbSelection, button: ControlButton, limit?: AbortSignal) => {
    if (sel.selectedGraphic) notePressEnds(sel.selectedGraphic, button.event);
    return pressMarked(sel, button, undefined, undefined, limit);
  };
  /** Fire a machine event on the live graphic, or snap it straight to a state (control/graphicVerbs.ts
   *  `event`, `snap`): payload values ride from the ON-AIR cue, and a press moving a bound field
   *  waits for the one before it on its graphic. */
  const fireEvent = (button: ControlButton) => pressHere(view, button);
  const snap = (assignments: Record<string, string> | null) => verbs.snap(view, assignments);
  /** Where « Back would take the selected layer (controlModel `backTarget`): the state before the
   *  one it reports, on the route a snap replays. Null when the press would do nothing. */
  const backTo =
    selectedLayerLive && selectedGraphic && !selectedPlayoutLive ? backTarget(poolMachines.get(selectedGraphic)?.js ?? '', machineState) : null;

  /** The same button on an imported package: the step before the one the outputs say it is on. Sent
   *  by its number, so a restart can repeat it and a second press never goes further than was seen. */
  const stepBefore = selectedSteps?.live && selectedSteps.at ? selectedSteps.at - 1 : null;

  /** The word on the button a greyed one waits for, as this page draws it. */
  const waitsFor = (graphic: string | null, event: string, drawn: ArrangedControls) => {
    const opener = graphic ? openerOf(poolMachines.get(graphic)?.openers ?? {}, event, machineStates[graphic]) : undefined;
    return opener ? allControls(drawn).find((c) => c.button.event === opener)?.label : undefined;
  };

  /** The selected graphic's ⚡ button (home/CueActions.tsx `actionButtonFor`), greyed against
   *  the machine state PROGRAM reports for it and pressed with the page's own selection. */
  const actionButton = actionButtonFor({
    live: selectedLayerLive,
    // A declared OGraf action is not the machine's: its legality is unknown, never greyed by it (E2.1).
    legal: (event) => !!events.find((b) => b.event === event)?.typed || isEventLegal(legality, event, machineState),
    first: (event) => waitsFor(selectedGraphic, event, arranged),
    showing: (event) => !!selectedGraphic && !waitingMarks.has(selectedGraphic) && isShowing(machineState, event),
    labelOf: (key) => descriptors.find((d) => d.key === key)?.label,
    aired: selectedGraphic ? (airedData[selectedGraphic] ?? null) : null,
    fire: (b) => void fireEvent(b),
    marks: marksOf(selectedGraphic),
    airLabel: view.airCue?.label,
  });

  /** This operator's own press on a cue, a graphic or a folder, noted when the Take button answers to it. */
  const askedPress = (action: 'take' | 'out', pressed: TakeParty) => {
    const leads = leadsButton({ folderId: selectedFolder?.id, cueId: selectedCue?.id, graphic: selectedGraphic }, action, pressed);
    if (leads) turned.asked(leads);
    askedPreview(action, pressed);
    if (action === 'out') outEndsSample(pressed);
  };
  /** An Out of what the question is about ends it. */
  const outEndsSample = (of: TakeParty) => {
    const graphicOf = (cueId: string) => { const cue = cues.find((c) => c.id === cueId); return cue && isGraphicCue(cue) ? cueGraphicName(cue) : null; };
    if (asksSample && outEndsAsk(asksSample, of, graphicOf)) setSampleAsk(null);
    if (asksMix && outEndsAsk({ ...asksMix, named: asksMix.cueIds.map((cueId) => ({ cueId })) }, of, graphicOf)) setMixAsk(null);
    if (asksFirstNow && outEndsAsk({ ...asksFirstNow, named: asksFirstNow.cueIds.map((cueId) => ({ cueId })) }, of, graphicOf)) setFirstAsk(null);
    askHold.end();
  };
  const partyOf = (cue: ShowCue): TakeParty => ({ cueId: cue.id, graphic: isGraphicCue(cue) ? cueGraphicName(cue) : null, folderId: cue.folderId });
  /** A graphic, as the cue it has on air. */
  const partyOnAir = (graphic: string): TakeParty => {
    const up = cues.find((c) => c.id === session.air.get().liveCue[graphic]);
    return up ? partyOf(up) : { graphic };
  };

  /** A graphic cue played by its own press, not the selection's, and what it came to said. `again`: what a press
   *  dropped as late asks for. */
  const playGraphic = async (cue: ShowCue, label: string, again?: string) => {
    const r = await verbs.pressGraphic(cue, label, true, undefined, again);
    if (!r || r.replaced) return r;
    // A note naming what is still up beside it stays: that is not over with this cue.
    const graphic = r.unconfirmed || r.note.startsWith('✓') ? cueGraphicName(cue) : null;
    // Its Out may have gone before the Take's answer came.
    if (graphic && session.air.get().liveCue[graphic] !== cue.id) return r;
    setNote(r.note);
    playSaid.current = graphic ? { graphic, cueId: cue.id, note: r.note } : null;
    return r;
  };

  /** A device cue sent by its own press: its Out message is owed from here (D8). */
  const playDevice = async (cue: ShowCue, label: string) => {
    const since = folderPlayout.allOuts();
    const sent = await controlTake(cue, label);
    setNote(sent.note);
    if (sent.ok || sent.uncertain) oweOscOut(cue, since);
    return sent;
  };
  /** A cue on a playout server played by its own press: only that file, never the next one. */
  const playServer = async (cue: ShowCue, label: string) => {
    const r = await serverVerb(cue, 'take', label, { direct: true });
    if (r) setNote(r.note);
    if (r?.ok) clearMisses([cue.id]);
    return r;
  };

  /** This operator's Clear or Next (`event` null) on a card, noted when it ends the one the Take button
   *  stands for: seeing it go and pressing Take for the next is no late press. */
  const notePressEnds = (graphic: string, event: string | null) => {
    if (!pressEnds(poolMachines.get(graphic)?.js ?? '', machineStates[graphic], event)) return;
    if (leadsButton({ folderId: selectedFolder?.id, cueId: selectedCue?.id, graphic: selectedGraphic }, 'out', partyOnAir(graphic))) turned.ended();
    if (previewDrawn.current && leadsButton(previewDrawn.current.party, 'out', partyOnAir(graphic))) previewTurned.ended();
  };

  /** What to press where a figure of this cue waits for an Update (waiting-rules.md S7), or null. */
  const waitsForUpdate = (cue: ShowCue | null | undefined): string | null => {
    const figures = cue && cueOnAirNow(cue) ? verbs.waiting.figures(cue.id).map((figure) => figure || 'empty') : [];
    return figures.length ? `Press Update to send ${nameList(figures)}, or Out to take it off.` : null;
  };
  /**
   * ONE dispatcher for the verbs, from a key or from the button that wears the key.
   *
   * SPACE IS THE TOGGLE, and so is the button under it (acceptance pass 2026-08-06: "it
   * should go in and out with space"; operator feedback 2026-08-07: the key and the button
   * disagreed - SPACE took a live cue OFF while the button beside it re-took). One control,
   * one gesture, the SPX way: the selected cue goes on, and the same control takes it off.
   * RE-TAKE is a SECONDARY action with its own key, never the primary control wearing a
   * different meaning while a cue happens to be live - that is the state an operator is least
   * able to check before pressing. `0` still means Out, from either state.
   *
   * TWO SPACE MODES (owner, 2026-09-10; docs/PLAYOUT_DASHBOARD.md §2). The decision is the
   * shared table in components/playoutKeys.ts; this only carries it out. In
   * 'preview-then-take' mode a cue taken off air LANDS ON PREVIEW - the mixer cut - and a cue
   * not yet on PREVIEW goes there first, airing nothing.
   */
  const onVerb = (key: PlayoutVerb, press?: VerbPress, answered = false): typeof PANEL_ASKS | Promise<unknown> | undefined => {
    // `/` or Ctrl+K: the rundown's find box (CueRundown), which airs nothing.
    if (key === 'find') {
      const box = document.getElementById('rundown-find');
      if (box instanceof HTMLInputElement) { box.focus(); box.select(); }
      return;
    }
    // Editing the rundown (docs/CLIP_PLAYBACK_PLAN.md §20.2): its keys are the editor's, and air nothing.
    if (rundownHidden && ['copy', 'cut', 'paste', 'folder-new'].includes(key)) return;
    if (editVerb(key)) return;
    if (key === 'take' && press?.at !== undefined && boardHandle.current?.picking()) {
      setNote(STILL_DOWN);
      return;
    }
    // A score that waits is on PREVIEW, and its cue is on air: TAKE there would take the score off.
    const waits = key === 'take' && !selectedFolder ? waitsForUpdate(selectedCue) : null;
    if (waits) {
      setNote(waits);
      return;
    }
    const decision = decideVerb(key, press, {
      ...view,
      cues,
      items: playoutItems,
      rows: rundown.rows,
      rowOf: rundown.rowOf,
      folderId: selectedFolder?.id ?? null,
      folderName: selectedFolder ? folderName(selectedFolder) : undefined,
      step: heldStep,
      onAirNow: cueOnAirNow,
      stepBlocked: stepBlocker,
      directBlocked: directBlocker,
      answersItself: (cue: ShowCue) => bridgeAnswers && answersForItself(cue, playoutItemFor),
      ownership: serverPlayout.ownership.get,
      timing: serverPlayout.timing.get,
      justTook: bounce.justTook,
      turned: (target, at) => turned.held(target, at) ?? (onBoard.held(target, at, takeDrawn.current?.meaning === 'on') ? 'pressed' : onBoard.afterMiss(at) ? 'missed' : null),
      taking: serverTakes.has,
    });
    const target = decision.do === 'take' ? cueTarget(decision.cue, key === 'retake' ? 'retake' : 'take')
      : decision.do === 'trigger' && !decision.refused ? cueTarget(decision.cue, 'play')
      : decision.do === 'folder-take' || decision.do === 'folder-step' ? folderTarget(rundown.folders.get(decision.folderId)!, decision.do === 'folder-take' ? 'folder' : 'step')
      : null;
    const asked = gateTake(target, press?.at, { panel: press?.panel, again: () => verbNow.current?.(key, press) });
    if (asked === 'held') return press?.panel ? PANEL_ASKS : undefined;
    if (asked === 'yes') answered = true;
    if (decision.do === 'out' || decision.do === 'out-and-stage') outEndsSample({ graphic: selectedGraphic });
    if (decision.do === 'folder-out' || decision.do === 'folder-out-and-stage') outEndsSample({ folderId: decision.folderId });
    /** A panel has no page to ask on: its Take goes, and the page says what aired. */
    const byPanel = press?.panel && target ? samplesIn(target.cueIds) : [];
    const sayAired = () => {
      // As heard by now: the page may not have been drawn since.
      const heard = Object.values(session.air.get().liveCue);
      const up = byPanel.find((n) => heard.includes(n.cueId));
      if (up) setNote((now) => (!now || now.startsWith('✓') ? sampleAired(up.name) : now));
    };
    // What this page's operator asked for does not surprise them when it is drawn; a panel's key does. Nor
    // does a yes count: a third SPACE, pressed as the button turns to TAKE OFF, is held and says why.
    if (!press?.panel && !answered) {
      const leadsTo = LEADS_TO.get(decision.do);
      if (leadsTo) {
        turned.asked(leadsTo);
        if (decision.do === 'all-out') previewTurned.asked('off');
        else askedPreview(leadsTo === 'on' ? 'take' : 'out', 'folderId' in decision ? { folderId: decision.folderId } : { cueId: selectedCue?.id, graphic: selectedGraphic });
      } else if (decision.do === 'take' || (decision.do === 'trigger' && !decision.refused)) askedPress('take', partyOf(decision.cue));
    }
    if (decision.do === 'take') bounce.took(decision.cue.id);
    if (decision.do === 'folder-take') bounce.took(decision.folderId);
    switch (decision.do) {
      case 'trigger': {
        window.dispatchEvent(new CustomEvent('noacg-direct-cue'));
        const { cue, label, refused } = decision;
        if (refused) {
          setNote(refused);
          if (practised !== null) void practiceList.pressed(cue, '', async () => ({ ok: false, note: refused }));
        } else if (isControlCue(cue)) {
          void playDevice(cue, label);
        }
        else if (isServerCue(cue)) void playServer(cue, label);
        else void playGraphic(cue, label).then((r) => r && !r.replaced && sayAired());
        return;
      }
      case 'hold':
        toggleHold(chipGraphic);
        return;
      case 'all-out':
        void outAll();
        return;
      case 'select-folder':
        selectFolder(decision.folderId, decision.rowId);
        revealCue(decision.reveal);
        return;
      case 'select-cue':
        selectCue(decision.cueId);
        revealCue(decision.reveal);
        return;
      case 'take-off':
        void stepOff([decision.cue]);
        return;
      case 'take':
        if (press?.panel && isGraphicCue(decision.cue) && verbs.rowAsks(decision.cue)) {
          void takeCue(decision.cue);
          return PANEL_ASKS;
        }
        // Answered so a panel knows when its Take settles (control/panelRelay.ts `taking`).
        return byPanel.length ? takeCue(decision.cue).then((took) => { sayAired(); return took; }) : takeCue(decision.cue);
      case 'folder-step':
        void stepFolder(rundown.folders.get(decision.folderId)!).then(sayAired);
        return;
      case 'folder-out':
        void outFolder(rundown.folders.get(decision.folderId)!);
        return;
      case 'folder-take':
        void takeFolder(rundown.folders.get(decision.folderId)!).then(sayAired);
        return;
      case 'note':
        noteTake(decision.text, decision.of);
        return;
      case 'out-and-stage':
        void outLive();
        onBoard.put();
        setStaged({ kind: 'cue', id: decision.cueId });
        return;
      case 'stage':
        onBoard.put();
        setStaged({ kind: 'cue', id: decision.cueId });
        return;
      case 'folder-out-and-stage':
        void outFolder(rundown.folders.get(decision.folderId)!);
        onBoard.put();
        setStaged({ kind: 'folder', id: decision.folderId });
        return;
      case 'stage-folder':
        onBoard.put();
        setStaged({ kind: 'folder', id: decision.folderId });
        return;
      case 'update': {
        if (gateUpdate(press?.at) === 'held') return press?.panel ? PANEL_ASKS : undefined;
        const asks = !!press?.panel && !!editingCue && verbs.rowAsks(editingCue);
        void verbs.update(view);
        return asks ? PANEL_ASKS : undefined;
      }
      case 'next':
        void nextLive(!!press?.panel);
        return;
      case 'out':
        void outLive();
        return;
      case 'server':
        void playoutVerb(decision.cue, decision.verb, decision.label);
        return;
      case 'walk': {
        const next = stepSelection(walkRows(rundown.rows, cursorRow, (row) => (row.kind === 'cue' ? [row.cue] : rundown.members.get(row.folder.id) ?? [])), cursorRow, decision.step);
        if (!next) return;
        if (next.kind === 'cue') selectCue(next.cue.id);
        else selectFolder(next.folder.id, next.id);
        revealCue(rowTestId(next));
        return;
      }
    }
  };
  verbNow.current = onVerb;
  /** A Re-take by a button. */
  const pressRetake = (cue: ShowCue) => { if (gateTake(cueTarget(cue, 'retake')) !== 'held') void takeCue(cue); };

  /** WHAT A PANEL MAY PRESS ON EACH POOL GRAPHIC (control/panelActions.ts, E6.1): the controls each
   *  graphic's live block draws, greyed as the block greys them, a press resolved to the cue live on
   *  that graphic's layer (`liveSelection`, never the selection) and run through the block's own
   *  verbs. A pin is presentation only: every pool graphic is offered, pinned or not. */
  /** The offer is read at every publish, and a publish between renders (a timing reading) sees the
   *  same render: worked out once per render, on the first read. */
  const panelOffer = (): PanelOffer => {
    let listed: { graphics: PanelGraphic[] } | null = null;
    return {
      list: () => {
        if (listed) return listed;
        const pins = new Set(pinnedGraphicsOf(show.profile));
        const graphics: PanelGraphic[] = [];
        for (const graphic of poolMachines.keys()) {
          const g = panelGraphic(liveControlsOf(graphic, liveSelection(graphic, cues, liveCue)), pins.has(graphic));
          if (g) graphics.push(g);
        }
        return (listed = { graphics });
      },
      // A panel key's press marks the same button a click does.
      act: (run) => runCapability(run, poolMachines.get(run.graphic), liveSelection(run.graphic, cues, liveCue), { ...verbs, event: pressMarked }),
    };
  };
  /** One pool graphic's live controls for the selection a press on it uses (control/panelActions.ts
   *  `graphicControls`): what its pinned block draws, and what a panel is offered; once per render. */
  const controlsThisRender = new Map<string, GraphicControls>();
  const liveControlsOf = (graphic: string, sel: VerbSelection): GraphicControls => {
    const known = controlsThisRender.get(graphic);
    if (known) return known;
    const live = sel.selectedLayerLive ? (liveCue[graphic] ?? null) : null;
    const g = graphicControls({
      graphic,
      machine: poolMachines.get(graphic)!,
      sel,
      live,
      state: machineStates[graphic] ?? null,
      aired: live ? (airedData[graphic] ?? null) : null,
      arrange: arrangeFor(show.profile, graphic),
      candidate: sel.editingCue ? candidateFields(sel.editingCue) : [],
      unanswered: waitingMarks.has(graphic),
    });
    controlsThisRender.set(graphic, g);
    return g;
  };

  // What a panel's keys show (protocol.md §8), from the same values the verb bar greys with. Read
  // only while the page answers a panel, at each publish and each press.
  /** Which cues' own Take would be refused, worked out once per render: a timing reading publishes
   *  between renders, and only the clock can have moved then. */
  let takeRefused: Set<string> | null = null;
  /** Why one cue's own Take would be refused: an OSC cue by its own send check, as a direct press
   *  judges it; any other cue as a step would take it. */
  const ownTakeRefusal = (c: ShowCue): string | null => (isControlCue(c) ? directBlocker(c) : stepBlocker(c));
  panel.feed(
    () => {
      const live = new Set(cues.filter(cueOnAirNow).map((c) => c.id));
      takeRefused ??= new Set(cues.filter((c) => !!ownTakeRefusal(c)).map((c) => c.id));
      return panelSnapshot(view, {
        title: show.name,
        cursorRow,
        cues,
        live,
        refused: takeRefused,
        taking: serverTakes.part.get(),
        folderRows: rundown.rows.filter((r) => r.kind === 'folder').map((r) => r.id),
        // The clip the clock follows: what the panel counts down, and what its pause-toggle key names.
        clip: panelClipNow(serverPlayout, playoutItems, cues),
        configured: playoutIsConfigured,
        rowCount: rundown.rows.length,
        rows: panelRows,
      });
    },
    // A key that names a row or a clip carries it as `cue`; the verbs that act on the selection never read it.
    (verb, target) => onVerb(verb, { repeat: false, cue: target || undefined, panel: true }),
    // A refused press is a note in the activity feed, not a command row: nothing was sent.
    (text) => logHere([(id) => noteEntry(id, text)]),
    panelOffer(),
  );
  /** Every cue and folder, for an agent on a page that practises and on no other
   *  (docs/work-specs/practice-run/spec.md Q16): a cue as its shortcut plays it, a folder as its row does. */
  const practiceWays = (): PracticeWays => ({
    folders,
    membersOf: (folder) => rundown.members.get(folder.id) ?? [],
    itemOf: playoutItemFor,
    up: cueOnAirNow,
    stepOf: (folder) => stepOf(folder.id),
    busy: (folder) => folderPlayout.running(folder.id),
    owes: (folder) => folderPlayout.owesOut(folder.id),
    take: async (cue) => {
      const judged = judgeTrigger(cue, { directBlocked: directBlocker, bridgeDown, answersItself: (x) => bridgeAnswers && answersForItself(x, playoutItemFor), taking: serverTakes.has });
      if (judged.held) return { ok: false, note: TAKE_STILL_OUT };
      const label = `Take of ${cue.label}`;
      if (judged.blocked) return practiceList.pressed(cue, '', async () => ({ ok: false, note: `${label} was not sent: ${judged.blocked}` }));
      if (!isControlCue(cue)) return serverVerb(judged.cue, 'take', label, { direct: true });
      const since = folderPlayout.allOuts();
      const done = await controlTake(judged.cue, label);
      if (done.ok || done.uncertain) oweOscOut(judged.cue, since);
      return done;
    },
    out: async (cue) => {
      if (!isControlCue(cue)) return serverVerb(cue, 'out', `Out of ${cue.label}`);
      const note = await folderPlayout.outCue(cue);
      return note === null ? null : { ok: true, note };
    },
    server: (cue, verb) => serverVerb(cue, verb, `${verb === 'next' ? 'Next' : 'Update'} of ${cue.label}`),
    takeFolder, stepFolder, outFolder,
    stepAt: (folder) => session.folders.get().folderSteps[folder.id],
    missed: (cue) => session.folders.get().takeMisses[cue.id],
    fixed: (cue) => [...Object.keys(boundFields(cueGraphicName(cue) ?? '')), ...candidateFields(cue), ...Object.keys(followPart.get()[cue.id] ?? {})],
    give: (cueId, values) => verbPage.current?.writeLive(cueId, values),
    said: () => noteNow.current ?? '',
    allOut: async () => { await outAll(); },
    keeps: (cue) => isGraphicCue(cue) && sceneGraphicNames(show).has(cueGraphicName(cue) ?? ''),
    list: practiceList,
    open: () => showOpen(show.cues, show.oscDestinations),
  });
  // What an agent's press may touch: graphics, by the verbs themselves, and never a dispatch that also
  // reaches the Bridge or a device (control/agentOperate.ts). Air is the session's, read at the press.
  airKnown.current = hearsAir;
  bookAirRef.current = () => {
    const own = session.air.get().liveCue;
    const up = new Set(Object.values(own).filter((cueId) => !!cueId));
    // Another page of this browser says only which graphic it has on air, so any cue of it may be the one.
    const theirs = cuesRef.current.filter((c) => { const g = cueGraphicName(c); return !!g && graphicsOnAir.has(g) && !own[g]; });
    return {
      cues: airKnown.current && !peopleSending.current ? new Set([...up, ...theirs.map((c) => c.id)].filter((cueId): cueId is string => !!cueId)) : null,
      folders: new Set(folders.filter((f) => folderUp(f.id)).map((f) => f.id)),
    };
  };
  peopleSending.current = sendingNow > 0 || pressesUnsent > 0 || sendingFolders.size > 0 || clearing;
  agentPass.feed(() => ({
    published: !!verbSender.current?.published,
    cues: cuesRef.current,
    liveCue: session.air.get().liveCue,
    graphicOf: cueGraphicName,
    aired: session.air.get().aired,
    typedAired: (graphic) => graphic in (session.air.get().typedAired ?? NO_TYPED_AIR),
    boundNow,
    unread: (cue, graphic) => unreadOf(cue, graphic, cue.values).map((f) => f.key),
    fieldsOf,
    typing: (cueId) => {
      // A typed form's settling edit would be saved by any Take, so it holds them all for that moment.
      if ([...typedFlushers.current.values()].some((typing) => typing())) return true;
      const draft = session.draft.get();
      return draft?.cueId === cueId && Object.keys(draft.values).length > 0;
    },
    sampleOf: (cue) => samplesIn([cue.id])[0]?.name ?? null,
    mixes: (cue) => mixesIn([cue.id]).length > 0,
    offer: panelOffer(),
    allOutKeeps: sceneGraphicNames(show),
    endAsks,
    movedBy: verbs.movedBy,
    verbs,
    ...(hostedSlug
      ? {
          air: {
            known: () => airKnown.current,
            output: () => usableOutputRef.current,
            sending: () => stillSendingCount() > 0 || peopleSending.current,
            stops: sendStopGeneration,
            allOut: () =>
              allOutTargets({
                local: Object.entries(session.air.get().liveCue).flatMap(([g, cue]) => (cue ? [g] : [])),
                doubt: verbs.takesUnanswered(),
                heads: headsSay(hostedSlug),
                all: show.graphics.map((g) => g.name),
                published: true,
                keep: sceneGraphicNames(show),
              }),
            endFolders: (up) => {
              folderPlayout.endWaiting('the agent pressed All out');
              return folderPlayout.endAll(up);
            },
          },
        }
      : {}),
    ...practiceDoor(practiceProof(), practiceWays),
  }));

  /** LIVE ACTIONS FIRST (docs/research/control-surfaces-review-2026-10-02 slice 4; owner,
   *  2026-10-02: "live actions before setup"). A graphic that declares ⚡ actions is OPERATED
   *  through them - a scorebug's clock and goals, a quiz's beats - so they sit straight under the
   *  monitors, and the setup fields come after them and can fold away. A graphic with no actions
   *  keeps the order it always had, because its fields are the whole panel. */
  const readOnlyProfile = profileRead.status === 'read-only';
  /** PINNED LIVE CONTROLS (docs/work-specs/pinned-live-controls/spec.md): one block per pinned pool
   *  graphic, then the selected cue's graphic. A pinned block presses with a selection built for
   *  its own graphic's on-air cue (control/liveControls.ts `liveSelection`), never the page's. */
  const pinned = pinnedGraphicsOf(show.profile);
  const { blocks: liveOrder } = liveBlocks(pinned, poolNames, selectedGraphic);
  const stacked = liveOrder.some((b) => b.pinned);
  // By what its card is drawn for (`cardFacts` below): a figure its live candidate supplies counts too.
  const selectedMachine = selectedGraphic ? poolMachines.get(selectedGraphic) : undefined;
  const liveFirst = (!!selectedMachine && (events.length > 0 || !!selectedSteps || liveNumbersOf(selectedMachine.descriptors, selectedMachine.buttons).length > 0)) || stacked;
  const fieldsFolded = liveFirst && !!poolGraphic && foldedFields.has(poolGraphic.id);
  const arranging = !!selectedGraphic && arrangingFor === selectedGraphic;
  const shared = { readOnlyProfile, setArrangingFor, renderProfile, writeArrange, clearAllArrangements };
  /** Why the phone page can send nothing at all, or null. */
  const phoneAway = offline ? 'No connection. Nothing can be sent.' : backendConfigured && authStatus !== 'signed-in' ? (authStatus === 'loading' ? 'Checking who is signed in.' : 'Sign in to run this show.') : publication.refusal;
  /** What the cards of the phone page and the dock grey: everything while it is locked or can send nothing, and what starts something for the first moment that air is not heard (`AIR_READ_WAIT_MS`). */
  const airUnheard = compact && !phoneAway && !airKnown.current;
  const airChecking = airUnheard && airLateFor === null ? 'Checking what is on air.' : null;
  const airUnseen = airUnheard && !airChecking ? 'Can’t see what is on air. Buttons ask first.' : null;
  if (airAsk && (phoneAway || phoneState.locked)) setAirAsk(null);
  const compactCard: CompactCard = { startOff: phoneState.locked || !!phoneAway || !!airChecking, outOff: phoneState.locked || !!phoneAway, heard: liveRecovered };
  const pinnedBlock = (graphic: string): LiveBlockView['actions'] | null => {
    const m = poolMachines.get(graphic);
    if (!m) return null;
    const sel = liveSelection(graphic, cues, liveCue);
    const live = sel.selectedLayerLive;
    const state = machineStates[graphic] ?? null;
    // The arrangement, numbers and greying a panel is offered too (`liveControlsOf`).
    const g = liveControlsOf(graphic, sel);
    return {
      ...shared,
      events: m.buttons,
      arranging: arrangingFor === graphic,
      stateLabel: formatMachineState(m.stateNames, state),
      selectedLayerLive: live,
      resetTo: m.resetTo,
      snap: (assignments) => verbs.snap(sel, assignments),
      selectedGraphic: graphic,
      arranged: g.arranged,
      actionButton: actionButtonFor({
        live,
        legal: g.legal,
        first: (event) => waitsFor(graphic, event, g.arranged),
        showing: g.showing,
        labelOf: (key) => m.descriptors.find((d) => d.key === key)?.label,
        aired: g.aired,
        fire: (b) => void (compact ? phoneVerbs.bump(graphic, () => pressMarked(sel, b), b.label, JSON.stringify([b.event, b.set])) : pressHere(sel, b)),
        ...(compact ? { compact: { off: compactCard.startOff } } : {}),
        marks: marksOf(graphic),
        airLabel: sel.airCue?.label,
      }),
      liveNumberFields: [...g.numbers],
      editingIsLive: sel.editingIsLive,
      bumpLive: compact
        ? async (key, delta) => phoneVerbs.bump(graphic, () => verbs.bump(sel, key, delta), `${m.descriptors.find((d) => d.key === key)?.label ?? key} ${delta > 0 ? '+1' : '−1'}`, `${key}:${delta}`)
        : (key, delta) => verbs.bump(sel, key, delta),
      steps: stepsOf(graphic, sel),
    };
  };
  const judgePlay = (c: ShowCue) => judgeTrigger(c, { directBlocked: directBlocker, bridgeDown, answersItself: (x) => bridgeAnswers && answersForItself(x, playoutItemFor), taking: serverTakes.has });
  /** Why a chip's Play would not go now, judged as the press itself judges it (D3: greyed with why):
   *  a cue's by the shortcut's own rule (control/verbDispatch.ts `judgeTrigger`), a folder's by its
   *  Take's (control/pinChips.ts `folderPlayRefusal`). */
  const cuePlayRefusal = (c: ShowCue): string | null => {
    const judged = judgePlay(c);
    return judged.held ? TAKE_STILL_OUT : judged.blocked;
  };
  const sameLayer = (graphic: string): string[] => {
    const own = show.graphics.find((g) => g.name === graphic);
    return own ? show.graphics.filter((g) => graphicLayer(g) === graphicLayer(own)).map((g) => g.name) : [graphic];
  };
  phonePage.current = { away: !!phoneAway, airKnown: airKnown.current, airLate: airLateFor, cues, graphicOf: cueGraphicName, sameLayer, judge: judgePlay, takes: takesNow, allOut: async () => { await outAll(); } };
  /** A Play on the phone page, which asks first where it would go. */
  const phonePlay = (cueId: string) => {
    const cue = cues.find((c) => c.id === cueId);
    if (cue && !compactCard.startOff && !cuePlayRefusal(cue) && !phoneHeldFor(cueGraphicName(cue) ?? '') && gateTake(cueTarget(cue, 'play')) === 'held') return;
    const passed = firstAsks.passed();
    phoneVerbs.play(cueId, () => (asking.current.key(cueId) ?? null) === passed);
  };
  /** An Out on it. */
  const phoneOut = (graphic: string) => {
    outEndsSample({ graphic });
    phoneVerbs.out(graphic);
  };
  /** What this phone's presses hold back or have out (control/phoneVerbs.ts). */
  const phoneHeldFor = (graphic: string) => phoneHeld(phoneState.marks, takesNow, graphic, sameLayer(graphic));
  /** The compact card's facts (home/LiveCard.tsx). Off air its names and figures are what a
   *  Take would send of the one cue that is meant: the selected one, or for a pinned graphic its only
   *  pinned cue, else its only cue. With several cues none is meant, and nothing is shown. */
  const cardFacts = (b: { graphic: string; pinned: boolean }): LiveBlockView['card'] | null => {
    const m = poolMachines.get(b.graphic);
    if (!m) return null;
    const own = cuesOf(b.graphic);
    const played = playedCues(own, pinnedItemsOf(show.profile));
    const meant = !b.pinned ? selectedCue : played.length === 1 ? played[0] : null;
    const liveId = liveCue[b.graphic];
    const shown = liveId ? cues.find((c) => c.id === liveId) : meant;
    return {
      fields: m.descriptors,
      cue: own.some((c) => c.label !== b.graphic) ? (shown?.label ?? '') : null,
      figures: liveNumbersOf(m.descriptors, m.buttons),
      // While the page cannot tell what is on air it shows none: a prepared figure would read as the one
      // there, and a Take's answer moves the cue before the log says what it carried.
      // Typed data airs beside the fields and leaves them as they were (graphicVerbs.ts `sendData`): unknown.
      values: !airKnown.current || dockShut.current ? null : liveId ? (typedAired[b.graphic] ? null : (airedData[b.graphic] ?? null)) : meant && !meant.typed ? takeValuesOf(meant, meant.values) : null,
      airKnown: airKnown.current && !dockShut.current,
      taking: phone ? (phoneOuting(phoneState.marks, b.graphic) ?? phoneTaking(phoneState.marks, takesNow, b.graphic)) : takesNow.get(b.graphic),
      published: !!hostedSlug,
      ...(compact ? { compact: compactCard } : {}),
    };
  };
  /** The card's *Put on the dashboard* (quick-rules.md Q7): a group of its controls, on the page that was open last. */
  const onBoards = new Set((show.dashboardPages ?? []).flatMap((p) => p.groups.flatMap((g) => g.buttons.filter((b) => b.kind === 'control').map((b) => b.target))));
  const boardable = (graphic: string): (() => void) | undefined => {
    const id = show.graphics.find((g) => g.name === graphic)?.id;
    if (!dashboard || !show.dashboard || compact || !id || onBoards.has(id)) return undefined;
    return () => {
      const offer = quickOffers().find((o) => o.id === id);
      if (!offer) return setNote(`${graphic} has no control that can be a button.`);
      const { step, error } = editDashboard(putGroup(readDashboardView(show.id).page, groupOfOffer(offer), uuid));
      const page = step?.now.find((p) => p.groups.some((g) => g.buttons.some((b) => b.target === id && b.kind === 'control')));
      if (error || page) setNote(error ?? `✓ ${graphic} is on the dashboard, ${page!.name || 'Untitled page'}.`);
    };
  };
  const blockViews: LiveBlockView[] = liveOrder.flatMap((b) => {
    // The phone and the dock show what was pinned.
    if (compact && !b.pinned) return [];
    const taking = phone ? phoneTaking(phoneState.marks, takesNow, b.graphic) : takesNow.get(b.graphic);
    const actions =
      // A pinned block always presses its graphic's on-air cue, even while another cue of it is
      // selected for preparing; only an unpinned selected block uses the page's selection.
      b.selected && !b.pinned
        ? {
            ...shared,
            events,
            arranging,
            stateLabel,
            selectedLayerLive,
            resetTo,
            snap,
            selectedGraphic: b.graphic,
            arranged,
            actionButton,
            liveNumberFields,
            editingIsLive,
            bumpLive,
            steps: selectedSteps,
          }
        : pinnedBlock(b.graphic);
    const card = cardFacts(b);
    // A graphic with no live controls draws no block, pinned or not. A card stays for the figures its live
    // candidate supplies, greyed, so its Out does not go as the graphic comes on air.
    if (!actions || !card || (actions.events.length === 0 && card.figures.length === 0 && !actions.steps)) return [];
    const cueId = liveCue[b.graphic];
    // A pinned block's own Out (show-control-surfaces AC-3): that graphic off, the selection untouched.
    // After a Take that was never answered it may be up though nothing marks it, so its Out is offered too (#4685).
    const unanswered = () => takesOut.get().get(b.graphic) === 'unanswered';
    // The dock's cue rows have its Take and Out, so its cards draw neither.
    const out = !b.pinned || dock
      ? undefined
      : phone
        // From the moment Play is pressed: an Out then replaces it.
        ? { live: !!cueId || !!taking || phoneOuting(phoneState.marks, b.graphic) === 'unanswered', press: () => phoneOut(b.graphic) }
        : { live: !!cueId || taking === 'unanswered', press: () => { askedPress('out', partyOnAir(b.graphic)); void (unanswered() ? verbs.outGraphic(b.graphic) : verbs.takeOff(b.graphic)); } };
    // A pinned card's own Play, the pinned cue's own way. What it is refused for is read again at the press.
    const plays = b.pinned && !dock && poolMachines.has(b.graphic)
      ? {
          list: cardPlays(playedCues(cuesOf(b.graphic), pinnedItemsOf(show.profile)), { several: cuesOf(b.graphic).length > 1, up: cueId || null, out: phone ? phoneHeldFor(b.graphic) : taking, refusal: cuePlayRefusal }).map((p) => (phone && !cues.some((c) => c.id === p.cueId && preparedCue(c)) ? { ...p, elsewhere: ON_COMPUTER } : p)),
          press: (playId: string) => {
            if (phone) return phonePlay(playId);
            if (takesOut.get().has(b.graphic) || session.air.get().liveCue[b.graphic] === playId) return;
            onVerb('trigger-cue', { repeat: false, cue: playId, at: pressMade() });
          },
        }
      : undefined;
    return [{ plays, graphic: b.graphic, pinned: b.pinned, selected: b.selected && !compact, out, actions, card, onBoard: boardable(b.graphic) }];
  });
  const liveBlock = blockViews.length > 0 && <LiveControls blocks={blockViews} onPin={pinCard} readOnly={readOnlyProfile} />;
  /** The pool graphics with live controls, judged as a pinned card judges whether to draw: pinning
   *  a cue of one pins its card too (AC-1). */
  const liveGraphics = new Set([...poolMachines].filter(([name, m]) => m.buttons.length > 0 || m.steps !== null || liveControlsOf(name, liveSelection(name, cues, liveCue)).numbers.length > 0).map(([name]) => name));


  /** THE ONE PLAYOUT STATUS (control/playoutStatus.ts): whether this production can air, worst
   *  first, from what this page already knows - published or not, changed since, the Bridge and the
   *  server, what the output's slot holds, and READY's reading of the outputs. */
  const started = !!hostedSlug;
  /** What is on air, and what is up on this page only: not started, a graphic's Take reaches no
   *  output, while a server cue airs through NoaCG Bridge either way (studio-day-playout D16). */
  const airingLayers = started ? [...liveLayers, ...sureServerLayers] : sureServerLayers;
  const upHereLayers = started ? [] : liveLayers;
  const airWords = airUnread({ asks: asksAir, read: liveRecovered, offline, waiting: resolveWaiting, missing: airMissing, late: airLate });
  const readySummary = readiness.summary.show ? readiness.summary : null;
  const unsupportedCue = bridgeOk ? cues.filter(c => isServerCue(c) && !cueServerOff(c)).map(c => ({ cue: c, reason: takeBlocker(c, cues, playoutItems, addressOfItem, playbackAbility, cueFolders, graphicOfCue) })).find(c => c.reason) : null;
  const bridgeFact: StatusFacts['bridge'] = playoutRelevance.bridge
    ? playoutIsConfigured
      ? (bridgeStatus ?? { state: 'pending', detail: '' })
      : { state: 'config', detail: '' }
    : null;
  const slotWhere = slotAddress(slotOf(playoutSettings));
  // The renderer on the CasparCG slot, which tags itself with the CasparCG destination it was loaded
  // with: OBS reporting is not CasparCG drawing (D3). A production whose CasparCG output was never
  // tagged (from before destinations) has nothing to tell them apart by.
  const casparReporting = casparDestination
    ? livePresence.peers.some((p) => p.kind === 'output' && p.destinationId === casparDestination && !!p.ready)
    : undefined;
  /** Lost, not merely empty: this session saw it there (`slotSeenOurs`). */
  const slotLost = slotSeenOurs && !!outputSlot && (outputSlot.holds === 'empty' || outputSlot.holds === 'other');
  // WHAT EVERY EXPECTED OUTPUT HAS CONFIRMED RUNNING (live-publishing G2 section 6, E1): its newest
  // run report from a report row or its Presence entry, judged against every position owed.
  const confirmOutputs: ConfirmOutput[] = expectedOutputs.map((e): ConfirmOutput => {
    const entries = livePresence.peers.filter((p) => p.kind === 'output' && p.id === e.id);
    // G2 section 4a (#2608): absent, nothing it reported counts; with a boot mark, one settled fact.
    if (entries.length === 0) {
      return { id: e.id, name: e.name, run: null, present: false, speaks: false, goneSince: Math.max(e.seen, link.since) };
    }
    const kept = keptReport(runTracks[e.id], entries.map((p) => ({ b: p.ready?.b, run: p.ready?.run ?? null })), runEpochRef.current, retiredEpochsRef.current);
    if (kept.kind !== 'legacy') {
      const track = runTracks[e.id];
      const seen = track?.seen[kept.b] ?? now;
      return {
        id: e.id,
        name: e.name,
        run: kept.kind === 'kept' ? kept.run : null,
        present: true,
        speaks: true,
        oldLog: entries[0].proto !== 2,
        mark: {
          since: Math.max(seen, epochSinceRef.current),
          ...(kept.kind === 'none' ? { none: kept.why } : {}),
          ...(kept.kind === 'kept' && track?.waits[kept.b]?.w === kept.run.w ? { wait: track.waits[kept.b].since } : {}),
          ...(track?.settled[kept.b] !== undefined ? { settled: track.settled[kept.b] } : {}),
        },
      };
    }
    const entry = entries[0];
    const said =
      entry?.ready?.run && !retiredEpochsRef.current.has(entry.ready.run.e) && entry.ready.run.e === (runEpochRef.current ?? entry.ready.run.e)
        ? entry.ready.run
        : null;
    const heard = heardRuns[e.id] ?? null;
    const run = said && heard ? newerRun(heard, said) : (said ?? heard);
    return { id: e.id, name: e.name, run, present: !!entry, speaks: !!entry?.ready?.run || !!heard, oldLog: !!entry && entry.proto !== 2 };
  });
  confirmOutputsRef.current = confirmOutputs;
  /** Graphics an output holds for a Take while it loads them (O7's Loading mark). */
  const loadingGraphics = new Set<string>();
  for (const out of confirmOutputs) {
    if (!out.run) continue;
    for (const graphic of Object.keys(out.run.h)) if (out.run.h[graphic][1] !== 'failed') loadingGraphics.add(graphic);
  }
  const confirm = hostedSlug && !offline ? confirmLines({ now, owed, outputs: confirmOutputs, presenceJoined: livePresence.status === 'joined', link }) : [];
  const ranLast = confirm.length === 0 && loggedAt !== null && newestOwedRef.current >= lastSendRef.current && confirmOutputs.length > 0;
  const playoutStatus = describePlayoutStatus({
    confirm,
    started,
    publishing,
    casparOn,
    bridge: bridgeFact,
    slot: playoutRelevance.slot && outputSlot ? { where: slotWhere, channel: playoutSettings.channel, ...outputSlot, reporting: casparReporting } : undefined,
    slotLost,
    slotReload,
    ready: readySummary,
    noOutputTake,
    fileCheck: serverFilesCheck(serverFileKey, serverFiles, bridgeStatus, vmixOn),
    autoPublish: autoPublish.view && autoPublish.view.tone !== 'idle' ? { tone: autoPublish.view.tone, line: autoPublish.view.line } : null,
    oldOutputs: autoPublish.active ? oldOutputNames(livePresence.peers, expectedOutputs) : null,
    // Graphics added since the publish: the outputs cannot play them yet (studio session, 2026-11-23).
    unpublished: notOnOutputs,
    addsNew: newGraphicsAdds,
    playbackCheck: unsupportedCue ? { key: 'playback', tone: 'bad', short: 'Cue settings unavailable', label: `${unsupportedCue.cue.label}: cannot Take`, advice: unsupportedCue.reason! } : null,
  });
  const flowBusy = prepareFlow.phase === 'publishing' || prepareFlow.phase === 'preparing';
  const { headerAction, casparFacts } = publishFacts(publishState, {
    started, casparOn, playoutIsConfigured, bridgeOk, outputSlot, cues, backendConfigured, needsSignIn,
    outputUrl, requiresPreparation: requiresPreparation && !autoPublish.active, authoringAllowed, playoutStatus, playoutSettings, casparOutputMemory, casparTarget,
    flowBusy, publish, loadOnSlot,
  });
  /** The panel's own lines for what went wrong where no row of its own says it. */
  const problemChecks = [
    ...playoutStatus.checks.filter((c) => (c.key === 'take' || c.key === 'files' || c.key === 'playback') && (c.tone === 'bad' || c.tone === 'warn')),
    // A failed publish or an incomplete vMix media check has no dedicated status row.
    ...(prepareFlow.phase === 'done' ? (prepareFlow.shown ?? []).filter((l) => l.tone === 'bad' && (l.key === 'publish' || l.key === 'bridge-vmix-files')).map((l) => ({ key: l.key, tone: 'bad' as const, label: l.label, advice: l.advice })) : []),
  ];
  /** What a practice's words leave as they are: a cue called "Sent off" keeps its name. */
  const namesInNotes = practised === null ? [] : [...cues.map((c) => c.label), ...folders.map(folderName), ...playoutItems.map((i) => i.name), ...show.graphics.map((g) => g.name)];
  const productionNote = note && <p className={note.startsWith('✓') ? 'status-ok' : 'status-bad'} title={said(note, namesInNotes)} data-testid="production-note">{said(note, namesInNotes)}</p>;
  /** The CasparCG switch (AC-4): display metadata only, nothing airs or stops. */
  const setCaspar = async (on: boolean) => {
    const result = keptWrite(() => setShowOutputSetup(show.id, withCasparSwitch(show.outputSetup, on)));
    setShows(result.shows);
    const failure = await result.kept;
    if (failure) setNote(`The CasparCG switch was not saved: ${failure}`);
    if (!on) setReplaceAsk(false);
    if (on) setVmixReplace(undefined);
  };
  /** This browser's setting, like the scene it hides: nothing is sent, and OBS keeps showing what it shows. */
  const setObsOutput = (on: boolean) => {
    savePlayoutSettings({ obsOutputOff: on ? undefined : true });
    setObsOutputRev((n) => n + 1);
  };
  /** THE OBS SCENE ROWS (obs-scenes OS3 M2 to M6), while the switch is on: one per scene, and the
   *  outputs they speak for, which leave the generic Outputs list. */
  const scenePresence = sceneWatchJoined ? 'joined' : livePresence.status === 'joined' ? 'joining' : livePresence.status;
  const scenePanel = show.obsScenes
    ? sceneRows({ scenes: obsSceneList, peers: livePresence.peers, presence: scenePresence, watch: sceneWatch, expected: expectedOutputs, published: readiness.knownVersion, publishedScenes: publishedScenesAt, updating: prepareFlow.phase === 'preparing', now })
    : null;
  const panelOutputs = scenePanel ? readiness.outputs.filter((line) => !scenePanel.claimed.has(line.id)) : readiness.outputs;
  /** A dock press of a cue (AC-2): judged against the air the page holds now, then the verb itself.
   *  The dock's Take and Out buttons and each step of a scene's Ready press through it. */
  const pressDockCue = async (cue: ShowCue, action: DockAction, by: 'button' | 'ready', retake = false, made?: number) => {
    let outcome: DockOutcome | null = null;
    if (dockShut.current && isGraphicCue(cue)) return { judged: { refused: dockShut.current }, outcome };
    // A Ready's re-Take of a held join is meant: its graphic is on air, but not in its scene's link.
    const view = { onAir: !retake && cueOnAirNow(cue), takeRefusal: ownTakeRefusal(cue) };
    const judged = await dockPresses.press(cue.id, action, view, async () => {
      askedPress(action, partyOf(cue));
      return (outcome = await verbs.press(cue, action, by, made));
    });
    return { judged, outcome: outcome as DockOutcome | null };
  };
  /** A cue row's Take or Out, on the dock and Operate. */
  const pressBoundCue = (cueId: string, action: DockAction) => {
    const cue = cues.find((c) => c.id === cueId);
    if (!cue) return;
    // Refused, or still out: the press says so itself.
    const goes = action === 'take' && !dockShut.current && !cueOnAirNow(cue) && !ownTakeRefusal(cue) && !['sending', 'unconfirmed'].includes(dockPresses.get().get(cue.id)?.phase ?? '');
    if (goes && gateTake(cueTarget(cue, 'take')) === 'held') return;
    // A refusal before sending says why in the note line, as a refused send already does.
    void pressDockCue(cue, action, 'button').then(({ judged }) => 'refused' in judged && setNote(`${cue.label}: ${judged.refused}`));
  };
  const cueLabelOf = (cueId: string) => cues.find((c) => c.id === cueId)?.label ?? null;
  /** What the saved list of what went to air names its rows by: the production as it is now. */
  const asRunNames: AsRunNames = {
    cue: cueLabelOf,
    layer: (graphic) => {
      const g = show.graphics.find((x) => x.name === graphic);
      return g ? graphicLayer(g) : null;
    },
    field: (graphic, field) => fieldsOf(graphic)?.find((f) => f.key === field)?.label ?? null,
    event: (graphic, event) => poolButtonsRef.current.get(graphic)?.find((b) => b.event === event)?.label ?? null,
    selfClearing: (graphic) => selfClearingSpecs.has(graphic),
  };
  /** A card's Out (control/multiview.ts `outRows`), judged on what is on air as it is pressed. */
  const pressCardOut = (graphic: string, seen: string | null) => {
    const onNow = session.air.get().liveCue[graphic] || null;
    const moved = outMoved(seen, onNow, cueLabelOf);
    if (moved) return setNote(moved);
    void cardOutPresses.press(graphic, 'out', { onAir: !!onNow, takeRefusal: null }, () => { askedPress('out', partyOnAir(graphic)); return verbs.outGraphic(graphic); }).then((judged) => 'refused' in judged && setNote(`${graphic}: ${judged.refused}`));
  };
  /** THE PIN STRIP (docs/work-specs/show-control-surfaces/spec.md AC-1, AC-2, D2): each pinned cue or
   *  folder as a chip whose presses are the rundown's own paths, never the selection: a cue's Play is
   *  its shortcut's `trigger-cue`, a graphic cue's Out the Live dock's bound Out, a folder's Play and
   *  Out its own take and out. A gone target's chip sends nothing (D3). */
  const folderRefusal = (folder: ShowFolder): string | null => {
    const members = (rundown.members.get(folder.id) ?? []).filter((c) => !serverCueAdapterMismatch(c, takeContext));
    return folderPlayRefusal({
      up: folderUp(folder.id),
      members: members.length,
      takeBlocked: members.length ? takeBlockerFor(folder) : null,
      serverMembers: inOrder(members).some(isServerCue),
      serverDown: bridgeDown && !(bridgeAnswers && allAnswerForThemselves(inOrder(members), playoutItemFor)),
    });
  };
  /** A pinned cue played from its graphic's card is not a chip as well (#4685). */
  const onCard = new Set(blockViews.flatMap((b) => b.plays?.list.map((p) => p.cueId) ?? []));
  const chips = pinChips(pinnedItemsOf(show.profile).filter((p) => p.kind !== 'cue' || !onCard.has(p.id)), {
    cues,
    folders,
    isGraphic: (c) => isGraphicCue(c),
    cueOnAir: cueOnAirNow,
    mayBeUp,
    // A Take still being sent counts: its Out is the press that stops it.
    folderOnAir: (f) => folderAnyUp(f.id),
    // What the folder owes is sent by its Out, the verb bar's too (control/folderPlayout.ts `owesOut`).
    folderOwesOut: (f) => folderPlayout.owesOut(f.id),
    playRefusal: cuePlayRefusal,
    folderRefusal,
  });
  /** What this page knows of a server cue (control/serverMember.ts), for its pin and its button; null with its item gone. */
  const serverMemberOf = (c: ShowCue): ServerMember | null => {
    const item = playoutItemFor(c);
    if (!item) return null;
    const folder = cuePlaces.get(c.id)?.folder;
    const asks = { casparcg: slotReadable, vmix: vmixMediaReady, obs: obsOn, ograf: ografOn };
    return serverMember(c, item, {
      ownership: serverPlayout.ownership.get(),
      slots: [itemSlot(playoutSettings, item), folder && folderSlot(playoutSettings, folder, { cues, items: playoutItems })],
      sources: serverPlayout.sources.get(),
      answers: bridgeOk || (bridgeAnswers && answersForItself(c, playoutItemFor)) || (bridgeStatus || !playoutIsConfigured ? false : null),
      asks: asks[item.adapter ?? 'casparcg'],
      marks: outTakes.marks.get(),
    });
  };
  /** The Play through folder that is running this cue's clip: the folder is one playback, so its Out is the folder's. */
  const throughFolderOn = (c: ShowCue): string | undefined => {
    const folder = c.folderId ? rundown.folders.get(c.folderId) : undefined;
    const on = folder && folderMode(folder) === 'through' && cueOnAirNow(c) ? serverPlayout.ownership.get().onAir[c.sourceId] : undefined;
    const at = on && slotAddress(on.slot);
    return at && at === folderSlotOf(folder!) && serverPlayout.ownership.get().sequences[at] ? folder!.name : undefined;
  };
  const folderMissed = (members: readonly ShowCue[]) => { const { takeMisses: missed } = session.folders.get(); return members.some((c) => missed[c.id]); };
  /** PAGES OF BUTTONS (docs/work-specs/dashboard-pages/board-rules.md). What one shows is control/buttonPress.ts, on
   *  these facts; what it sends is a shortcut's own Play and the Live dock's own Out. */
  const boardCues = dashboard?.view === 'dashboard' ? new Map(cues.map((c) => [c.id, c])) : null;
  const cueFacts = (cueId: string, judged: boolean): CueFacts => {
    const cue = boardCues?.get(cueId);
    const common = { cueId, name: cue?.label ?? 'This cue', practice: practised !== null, refused: judged && cue ? cuePlayRefusal(cue) : null };
    if (cue && isServerCue(cue)) {
      const member = serverMemberOf(cue);
      return { ...common, kind: 'server', target: member ? cue.sourceId : null, ...(member ?? { up: false, known: false, read: true }), folder: throughFolderOn(cue) };
    }
    if (cue && isControlCue(cue)) return { ...common, kind: 'device', target: cue.id, owed: folderPlayout.owedOuts.get().has(cue.id), mark: oscMarks.part.get()[cue.id] };
    const graphic = cue ? cueGraphicName(cue) : null;
    return {
      ...common,
      kind: 'graphic',
      target: graphic,
      read: !hostedSlug || liveRecovered,
      known: airKnown.current,
      live: graphic ? (session.air.get().liveCue[graphic] ?? null) : null,
      heardUp: graphic ? verbs.heardUp(graphic) : null,
      next: graphic ? verbs.onLayer(graphic) : null,
      mayBeUp: !!graphic && practised === null && verbs.mayBeUp(graphic, cueId),
      taking: takesOut.of(cueId),
      held: started ? undefined : 'local',
      refused: graphic ? common.refused : null,
    };
  };
  const boardFacts = (of: Pick<DashboardButton, 'kind' | 'target'>, judged: boolean): ButtonFacts => {
    if (of.kind === 'cue') return cueFacts(of.target, judged);
    if (of.kind !== 'folder') return { kind: 'newer', cueId: of.target, name: 'This button', target: null, refused: null };
    const folder = folders.find((f) => f.id === of.target);
    const members = folder ? (rundown.members.get(folder.id) ?? []) : [];
    const order = inOrder(members);
    const outs = folderPlayout.outsUnderWay();
    return {
      kind: 'folder',
      cueId: of.target,
      name: folder ? folderName(folder) : 'This folder',
      target: folder ? [folderMode(folder), ...members.map((c) => c.id)].join(' ') : null,
      practice: practised !== null,
      refused: !judged || !folder ? null : isBoardFolder(folder) ? folderRefusal(folder) : 'the folder plays one by one now. Take its cues instead.',
      air: folderStates[of.target],
      members: order.map((c) => cueFacts(c.id, false)),
      running: folderPlayout.running(of.target),
      owed: folderPlayout.owesOut(of.target),
      outs: order.some((c) => outs.has(c.id)),
      missed: folderMissed(order),
    };
  };
  /** A graphic's own controls as buttons of a page (control/quickButton.ts), by its pool id: worked out once a render. */
  const quickThisRender = new Map<string, QuickGraphic | undefined>();
  const quickGraphic = (poolId: string): QuickGraphic | undefined => {
    if (quickThisRender.has(poolId)) return quickThisRender.get(poolId);
    const name = graphicByPoolId.get(poolId)?.name;
    const m = name === undefined ? undefined : poolMachines.get(name);
    const read = (graphic: string, machine: PoolMachine): QuickGraphic => {
      const live = session.air.get().liveCue[graphic] ?? null;
      const sel = liveSelection(graphic, cues, session.air.get().liveCue);
      const own = cuesOf(graphic);
      const cue = live ? sel.airCue : own.length === 1 ? own[0] : null;
      const state = machineStates[graphic] ?? null;
      const typed = !!cue?.typed || (!!live && graphic in typedAired);
      const values = typed ? null : live ? (airedData[graphic] ?? null) : cue && takeValuesOf(cue, cue.values);
      const numbers = liveNumbersOf(machine.descriptors, machine.buttons);
      const g = controlsOffAir(liveControlsOf(graphic, sel), machine, values, arrangeFor(show.profile, graphic));
      const next = !!machine.resetTo && canAdvance(machine.js, { groups: machine.resetTo });
      const candidate = [...(cue ? candidateFields(cue) : []), ...(verbPage.current?.airedCandidateFields(graphic) ?? [])];
      return {
        name: graphic,
        list: quickControls({ ...g, numbers }, { fields: machine.descriptors, buttons: machine.buttons, values, next }),
        buttons: machine.buttons,
        live,
        known: airKnown.current,
        held: !!sel.airCue,
        typed,
        cue: cue?.id ?? live,
        cues: own.length,
        values,
        waits: live && !typed ? (sel.airCue?.values ?? null) : null,
        unsure: (field) => figuresWait[waitingAt(live ?? '', field)]?.unsure !== undefined,
        bound: boundFields(graphic),
        shared: !hostedSlug || treeRead ? boundNow(graphic) : null,
        fixed: (field) => candidate.includes(field),
        legal: g.legal,
        showing: g.showing,
        first: (event) => waitsFor(graphic, event, g.arranged),
        settled: !!state && !markWaits.part.get().has(graphic),
        advances: canAdvance(machine.js, state),
      };
    };
    const quick = name !== undefined && m ? read(name, m) : undefined;
    quickThisRender.set(poolId, quick);
    return quick;
  };
  quickNow.current = quickGraphic;
  const runQuick = (poolId: string, what: QuickRun): Promise<PressDone> => {
    const graphic = graphicByPoolId.get(poolId)?.name;
    if (graphic === undefined) return Promise.resolve({ outcome: 'refused', note: GRAPHIC_GONE });
    const limit = AbortSignal.timeout(POINT_LIMIT_MS);
    if (what.is === 'count' && what.to === 'preview') {
      // Selected and drawn at once: the next press may be the Update of it.
      const cue = quickNow.current(poolId)?.cue;
      if (cue) boardPreview.put({ kind: 'cue', target: cue });
      return verbs.countToPreview(graphic, what.field, what.delta, { cue }).then((done) => {
        if (done.outcome !== 'accepted') onBoard.missed();
        return done;
      });
    }
    if (what.is === 'count') return verbs.count(graphic, what.field, what.delta, { own: () => ownAction(quickNow.current(poolId), what.field, what.delta), limit, cue: quickNow.current(poolId)?.cue });
    const sel = liveSelection(graphic, cuesRef.current, session.air.get().liveCue);
    return what.is === 'next' ? verbs.next(sel) : pressHere(sel, what.button, limit);
  };
  /** LISTS (docs/work-specs/dashboard-pages/list-rules.md): what one shows is control/listButton.ts, on these facts. */
  const stateOfList = (b: DashboardButton) => listState(...listFacts(b), airKnown.current, listChoices.get(b.id));
  /** The same values into every cue of a list, in one write, drawn before anything else can be pressed. */
  const fillCues = (values: ReadonlyMap<string, Record<string, string>>, undone = false): boolean => {
    let error: string | null = null;
    flushSync(() => {
      if (practised !== null) return values.forEach((own, cueId) => practice.pressed(cueId, own));
      history.cuePress([...values].map(([cueId, own]) => ({ cueId, values: own })), () => {
        const written = keptWrite(() => updateShowCuesChecked(show.id, values));
        ({ error } = written);
        if (error) return;
        // Before the page is drawn with it: the line about another computer's choice reads what is drawn.
        choseRow([...values]);
        setShows(written.shows);
        void written.kept.then((failure) => failure && setNote(`Chosen on this page, but not saved: ${failure}`));
      }, true);
    });
    if (error) { setNote(`Nothing was chosen: ${error}`); return false; }
    for (const [cueId, own] of values) { clearedCues.wrote(cueId, Object.keys(own)); verbs.cueChosen(cueId, own, undone || practised !== null); }
    return true;
  };
  /** Why nothing can be chosen here now, said once. */
  const listPaused = () => {
    if (practised !== null || canAuthorAccount()) return false;
    setNote('Editing is paused on this page, so nothing was chosen.');
    return true;
  };
  const chooseRow = async (b: DashboardButton, rowId: string) => {
    if (listPaused()) return;
    // A practice keeps what is typed apart from what is pressed: the typing is saved first.
    const typedIn = session.draft.get()?.cueId;
    if (practised !== null && typedIn !== undefined && b.cues?.includes(typedIn)) await flushDraft();
    const [table, own, side] = listNow.current(b);
    const values = rowValues(table, own, side, rowId);
    if (!values) return setNote(table ? 'This row was removed.' : TABLE_GONE);
    const chosen: Choice = {
      was: new Map(own.map((c) => [c.id, c.values])),
      wrote: values,
      aired: new Map(own.map((c) => [c.id, c.aired])),
    };
    const before = listChoices.get(b.id);
    // The row that was chosen already, pressed twice: Undo goes on taking back what the first press did.
    const again = !!before && own.every((c) => !values.has(c.id) || (JSON.stringify(before.wrote.get(c.id)) === JSON.stringify(values.get(c.id)) && Object.entries(values.get(c.id)!).every(([key, value]) => (c.values[key] ?? '') === value)));
    listChoices.set(b.id, again ? before : chosen);
    if (fillCues(values)) return;
    if (before) listChoices.set(b.id, before);
    else listChoices.delete(b.id);
  };
  const undoRow = (b: DashboardButton) => {
    if (listPaused()) return;
    const choice = listChoices.get(b.id), back = choiceBack(choice, listNow.current(b)[1]);
    if (!choice || !back) return;
    listChoices.delete(b.id);
    if (!fillCues(back, true)) listChoices.set(b.id, choice);
  };
  /** A press of a list's Update. Where the page cannot be sure, the first one only asks (L4). */
  const updateList = async (b: DashboardButton): Promise<PressDone> => {
    const now = listState(...listNow.current(b), airKnown.current, listChoices.get(b.id));
    const question = listAsk.press(b.id, now);
    return question ? { outcome: 'refused', note: question, asks: true } : verbs.updateTexts(now.waits, now.beside);
  };
  listNow.current = listFacts;
  const lists: BoardLists = {
    state: stateOfList,
    update: updateList,
    rows: (b, find) => { const [table, own, side] = listFacts(b); return table ? listRows(table, own, side, find) : { rows: [], more: 0 }; },
    choose: (b, rowId) => void chooseRow(b, rowId),
    undo: (b) => (choiceBack(listChoices.get(b.id), listFacts(b)[1]) ? () => undoRow(b) : null),
    offers: () => listOffers(show.datasets ?? [], cues.flatMap((c) => listCue(c) ?? [])),
  };
  /** Every graphic of the show that has a control to offer, for Arrange. */
  const quickOffers = () => show.graphics.flatMap((g) => {
    const quick = quickGraphic(g.id);
    return quick?.list.length ? [{ id: g.id, name: g.name, list: quick.list, played: quick.cues > 0 }] : [];
  });
  /** A Take of our sample name asks first, as a pin's does. */
  const askBoard = (cueId: string, at: number) => {
    const folder = folders.find((f) => f.id === cueId);
    if (folder) return gateTake(folderTarget(folder, 'folder'), at);
    const cue = boardCues?.get(cueId);
    return cue ? gateTake(cueTarget(cue, 'play'), at) : 'go';
  };
  /** For the board: a press with no answer says so once, and its button goes on saying it from its own facts. */
  const heardAs = (done: { ok: boolean; note: string } | null): DockOutcome =>
    done ? { ok: done.ok, note: done.note } : { ok: false, note: 'Take was not sent: this page cannot send now.' };
  const outServer = (cue: ShowCue, went?: (note: string) => void): Promise<DockOutcome> => {
    const done = outServerCue(cue.id, {
      takes: outTakes,
      heldAt: () => (cueOnAirNow(cue) ? slotAddress(serverPlayout.ownership.get().onAir[cue.sourceId].slot) : null),
      loose: () => serverMemberOf(cue)?.loose,
      out: async (at) => {
        const off = await serverVerb(cue, 'out', `Out of ${cue.label}`, at ? { at } : {});
        if (off?.ok) went?.(off.note);
        return off;
      },
    });
    // A Take pressed after this Out is a new one: it does not wait for the one this ends.
    serverTakes.release(cue.id);
    return done;
  };
  const outGraphicCue = (cue: ShowCue) => verbs.press(cue, 'out', takesOut.of(cue.id) === 'unanswered' ? 'lost' : 'button');
  const pressBoardFolder = (folder: ShowFolder, action: ButtonOffer, answered: boolean): Promise<DockOutcome> => {
    window.dispatchEvent(new CustomEvent('noacg-direct-cue'));
    if (!answered) askedPress(action, { folderId: folder.id });
    if (action === 'take') return takeFolder(folder);
    return outFolder(folder, ownOuts(rundown.members.get(folder.id) ?? [], { facts: (id) => cueFacts(id, false), server: outServer, graphic: outGraphicCue }));
  };
  const pressBoard = async (cueId: string, action: ButtonOffer, answered: boolean): Promise<DockOutcome> => {
    onBoard.pressed(cueId, true);
    const folder = folders.find((f) => f.id === cueId);
    if (folder) return pressBoardFolder(folder, action, answered);
    const cue = boardCues?.get(cueId);
    const gone = { ok: false, note: `${cue?.label ?? 'This cue'}: its graphic is no longer in this production.` };
    if (!cue) return gone;
    // The rundown stays where the operator left it, as with a cue shortcut.
    window.dispatchEvent(new CustomEvent('noacg-direct-cue'));
    if (!answered) askedPress(action, partyOf(cue));
    const label = `Play now ${cue.label}`;
    if (isControlCue(cue)) {
      if (action === 'take') return heardAs(await playDevice(cue, label));
      const done = await folderPlayout.outOwed(cue);
      if (done) setNote(done.note);
      return done ?? { ok: false, note: '' };
    }
    if (isServerCue(cue)) {
      if (action === 'take') return heardAs(await playServer(directCue(cue), label));
      return outServer(cue, setNote);
    }
    return action === 'out' ? outGraphicCue(cue) : ((await playGraphic(cue, label, 'press the button again')) ?? gone);
  };
  const switchDashboard = (on: boolean) => {
    const { kept, shows: next, error } = keptWrite(() => setDashboard(show.id, on));
    if (error) return setNote(`The dashboard was not ${on ? 'added' : 'turned off'}: ${error}`);
    if (!on) dashboard?.change({ view: 'rundown' });
    setShows(next);
    void kept.then((failure) => setNote(failure ? `The dashboard was not saved: ${failure}` : on ? '✓ Dashboard added. Open it at the top of the page.' : '✓ Dashboard turned off. Its pages are kept.'));
  };
  const editDashboard = (change: PagesEdit) => {
    const { kept, shows: next, step, error } = keptWrite(() => editDashboardPages(show.id, change));
    if (error) return { step: null, error };
    setShows(next);
    void kept.then((failure) => failure && setNote(`The dashboard was not saved: ${failure}`));
    return { step, error: null };
  };
  /** A Play through folder refused the cue of a button. */
  const outsideButtons = (next: Show[]) => {
    const folder = next.find((s) => s.id === show.id)?.folders?.find((f) => f.id === BUTTONS_FOLDER);
    return folder ? `${folderName(folder)} plays through and cannot hold this cue, so it stands outside it.` : null;
  };
  /** A new button and its cue (new-button-rules.md N3). It is a step of Arrange, so the rundown's own earlier steps end here,
   *  and nobody else changed anything: that is not said. */
  const makeBoardCue = async (make: NewCue, place: (cueIds: readonly string[]) => PagesEdit) => {
    if (!(await flushDraft())) return { step: null, error: 'The cue being typed was not saved.' };
    const { kept, shows: next, step, error, loose } = keptWrite(() => makeCueButtons(show.id, make, place));
    if (error) return { step: null, error };
    setShows(next);
    setRundownNote(null);
    const failure = await kept;
    // Refused by the browser's storage, it is taken off this page again: nothing was made.
    if (failure) return { step: null, error: `The button was not saved: ${failure}` };
    setNote(loose ? outsideButtons(next) : null);
    return { step, error: null };
  };
  /** Why Undo leaves this cue in the rundown: what viewers see of it, or may. */
  const boardCueHeld = (cueId: string): string | null => {
    const cue = cuesRef.current.find((c) => c.id === cueId);
    if (!cue) return null;
    return cueHeldOnAir(cue, {
      taking: takingCue(cueId) || takesUnderWay(oscMarks.part.get()).includes(cueId),
      up: cueOnAirNow(cue),
      heard: !hostedSlug || airKnown.current,
      owesOut: folderPlayout.owedOuts.get().has(cueId),
      server: serverPlayout.ownership.get(),
    });
  };
  const takeBoardCueBack = async (last: MadeStep) => {
    const none = { step: null, lost: false, stays: [] };
    if (!(await flushDraft())) return { ...none, error: 'The cue being typed was not saved.' };
    const { kept, shows: next, step, error, lost, stays, loose } = keptWrite(() => takeBackDashboard(show.id, last, boardCueHeld));
    if (error) return { ...none, error };
    dropDraft();
    setShows(next);
    setRundownNote(null);
    // Refused by the browser's storage, it is as it was: the step stays, with the only copy of what was typed.
    const failure = await kept;
    if (failure) return { ...none, error: `The dashboard was not saved: ${failure}` };
    setNote(loose ? outsideButtons(next) : null);
    return { step, error: null, lost, stays };
  };
  /** The colour somebody gave the cue or its graphic, never the one every cue has by its channel. */
  const boardColor = (cue: ShowCue) => {
    const color = accentColor(cue.accentColor) ?? accentColor(show.graphicColors?.[cue.sourceId]);
    return color ? ownColor(color) : null;
  };
  previewDrawn.current = previewFolder
    ? { target: previewFolder.id, meaning: takeMeaning(folderUp(previewFolder.id), previewStep), list: folderListOf(show, previewFolder.id), party: { folderId: previewFolder.id } }
    : { target: previewCue?.id ?? null, meaning: takeMeaning(!!previewCue && cueOnAirNow(previewCue), null), list: null, party: { cueId: previewCue?.id, graphic: previewCue && partyOf(previewCue).graphic } };
  /** PREVIEW and the verbs for the board (docs/work-specs/dashboard-pages/preview-rules.md). */
  const boardPreview: BoardPreview = {
    on: previewFolder ? { kind: 'folder', target: previewFolder.id } : previewCue ? { kind: 'cue', target: previewCue.id } : null,
    put: ({ kind, target }) => {
      // Drawn at once: the next press may be the Take of it.
      flushSync(() => {
        if (kind === 'folder') selectFolder(target, folderRowId(target));
        // Its own text, typed and still being saved, is what the Take after this airs.
        else selectCue(target, cueDraft.part.get()?.cueId === target ? 'keep typed' : undefined);
        setStaged({ kind, id: target });
      });
      onBoard.pressed(target, false);
      const row = rundown.rows.find((r) => r.id === (kind === 'folder' ? folderRowId(target) : (rundown.rowOf.get(target) ?? target)));
      if (row) revealCue(rowTestId(row));
    },
    turned: (target, at) => {
      const now = (spaceMode === 'take' ? turned : previewTurned).held(target, at) ?? (onBoard.afterMiss(at) ? 'missed' : null);
      return now && turnedNote(previewFolder ? folderName(previewFolder) : (previewCue?.label ?? ''), now);
    },
    missed: onBoard.missed,
    facts: { view, folder: selectedFolder ? { id: selectedFolder.id, label: folderName(selectedFolder) } : null, waits: waitsForUpdate(previewCue) },
    run: (verb, at) => void (verb === 'all-out' ? pressAllOut() : onVerb(verb, { repeat: false, pointer: true, at })),
  };
  const board = dashboard?.view === 'dashboard' && (
    <PanelBoundary name="dashboard">
      <Dashboard
        key={show.id}
        show={show}
        state={dashboard}
        facts={boardFacts}
        ask={askBoard}
        send={pressBoard}
        preview={boardPreview}
        quick={quickGraphic}
        runQuick={runQuick}
        lists={lists}
        quickOffers={quickOffers}
        note={setNote}
        edit={editDashboard}
        makeCue={makeBoardCue}
        takeBackMade={takeBoardCueBack}
        servers={{ library: designLibrary, settings: playoutSettings, casparOn, vmixOn, vmixMediaReady, vmixMediaRev }}
        onRemoveCue={(cueId) => { const cue = cues.find((c) => c.id === cueId); if (cue) void removeCue(cue); }}
        colorOf={boardColor}
        readOnly={!authoringAllowed}
        live={started && practised === null}
        olderPage={livePresence.olderBoard}
        shown={!sub}
        onEditCue={(cueId) => { selectCue(cueId); dashboard.setSide('arrange-cue'); }}
        handle={boardHandle}
      />
    </PanelBoundary>
  );
  const pressAllOut = () => { turned.asked('off'); previewTurned.asked('off'); void outAll(); };
  const pressChip = (chip: PinChip, action: 'play' | 'out') => {
    if (chip.gone) return;
    // A chip press holds the rundown where the operator left it, as a cue shortcut does.
    window.dispatchEvent(new CustomEvent('noacg-direct-cue'));
    if (chip.kind === 'folder') {
      const folder = folders.find((f) => f.id === chip.id);
      const asked = folder && action === 'play' ? gateTake(folderTarget(folder, 'folder')) : 'go';
      if (asked === 'held') return;
      if (folder && asked !== 'yes') askedPress(action === 'play' ? 'take' : 'out', { folderId: folder.id });
      if (folder) void (action === 'play' ? takeFolder(folder) : outFolder(folder));
      return;
    }
    const cue = cues.find((c) => c.id === chip.id);
    if (!cue) return;
    if (action === 'play') onVerb('trigger-cue', { repeat: false, cue: cue.id, at: pressMade() });
    // The graphic's own Out, the Live dock's bound press (D2), and its failure said.
    else if (isGraphicCue(cue)) {
      askedPress('out', partyOf(cue));
      void verbs.press(cue, 'out', 'button').then((r) => !r.ok && r.note && setNote(r.note));
    }
  };
  /** A chip's cues as their rows judge them: a server cue plays through NoaCG Bridge whether or not the
   *  production is published, so publishing and the show's log say nothing of it. */
  const pinMember = (c: ShowCue): PinMember => {
    if (isControlCue(c)) return { up: false, known: true };
    if (isGraphicCue(c)) return { up: cueOnAirNow(c), known: airKnown.current, held: started ? undefined : 'local', taking: takesOut.of(c.id) };
    return serverMemberOf(c) ?? { up: false, known: false, unheard: true };
  };
  const chipState = (chip: PinChip) => {
    if (chip.kind === 'cue') return pinState(chip, cues.filter((c) => c.id === chip.id).map(pinMember));
    const members = rundown.members.get(chip.id) ?? [];
    const air = folderStates[chip.id];
    return pinState(chip, members.map(pinMember), { part: air ? partOnAir(air) : null, owed: folderPlayout.owesOut(chip.id), missed: folderMissed(members) });
  };
  const pinStrip = chips.length > 0 && (
    <PinStrip chips={chips} onPlay={(c) => pressChip(c, 'play')} onOut={(c) => pressChip(c, 'out')} onUnpin={(c) => writePinItem({ kind: c.kind, id: c.id }, false)} stateOf={chipState} warnings={pinsEmpty} />
  );
  /** Each scene's Ready (obs-scene-operations AC-8, control/sceneReady.ts), read where it shows: the
   *  dock and the multiview. */
  const readyOf = (air: MarkedAir, held: readonly HeldJoin[]) =>
    sceneReadyViews({
      scenes: obsSceneList,
      published: hostedSlug ? publishedScenes : null,
      productionPublished: !!hostedSlug,
      positions: new Map((scenePanel?.rows ?? []).map((r) => [r.id, r.obs] as const)),
      air,
      held,
      layerOf: layerOfGraphic,
      sampleOf: (scene, graphic) => sampleNamed(sceneCuesOf(show, [{ scene, graphic }]).slice(0, 1).flatMap((c) => c?.id ?? []))[0] ?? null,
      asksOf: (scene, graphic) => { const cue = sceneCuesOf(show, [{ scene, graphic }])[0]; return cue && asksFirst(cue) ? cue.label : null; },
    });
  const readyViews = show.obsScenes && (dock || gridShown) ? readyOf({ liveCue, tookAt, ...(selfCleared ? { selfClear: { cleared: selfCleared } } : {}) }, heldJoins) : null;
  /** Send a scene's Ready as the dock drew it: judged again against the air part as it is now. */
  const sendSceneReadyNow = async (sceneId: string, key: string) => {
    const scene = obsSceneList.find((sc) => sc.id === sceneId);
    if (!scene) return;
    // One press, whenever its commands leave: a Take or an Out pressed meanwhile is the later one (#4878).
    const made = verbs.pressed();
    const confirmed = readyViews?.get(sceneId);
    const note = await sendSceneReady(
      {
        view: () => readyOf(session.air.get(), session.held.get()).get(sceneId),
        record: () => loadShows().find((x) => x.id === show.id),
        cueOnAir: (graphic) => cues.find((c) => c.id === session.air.get().liveCue[graphic]) ?? null,
        press: async (cue, action, retake) => {
          const { judged, outcome } = await pressDockCue(cue, action, 'ready', retake, made);
          if ('refused' in judged) return { ok: false, note: judged.refused };
          if ('ignored' in judged) return { ok: false, note: 'an earlier press of it has no answer yet' };
          return outcome ?? { ok: false, uncertain: true, note: 'the page could not tell what became of it' };
        },
        live: () => pageLiveRef.current,
        stops: sendStopGeneration,
      },
      scene,
      key,
    );
    // Its confirm named our sample names, so that press was the yes to them. Kept after the send, because
    // the key it is judged on holds them.
    if (confirmed?.key === key && confirmed.samples) sampleAsks.said({ named: confirmed.samples });
    if (note) setNote(note);
  };
  /** Yes to the question: the Take it asked about, judged as it stands now (control/sampleName.ts). */
  const answerSample = () => answerHeld(heldPress(asksSample), (now) => sampleAsks.answer(sampleIo, now), firstAsks, firstIo, sampleFirst.current);
  const answerMix = () => {
    if (asksMix) rowMeant(asksMix);
    answerHeld(heldPress(asksMix), (now) => mixGate.answer(mixIo, now), firstAsks, firstIo, asksMix?.first ?? null);
  };
  const heldPress = (ask: SampleAsk | MixAsk | null): HeldPress | null => {
    if (!ask) return null;
    const { kind, id: of } = ask;
    if (kind === 'folder' || kind === 'step') {
      const folder = folders.find((f) => f.id === of);
      if (!folder) return null;
      const takes = folderTakes(folder, kind);
      const next = cues.find((c) => c.id === takes[0]);
      return {
        kind, takes, what: folderName(folder), target: { kind, id: folder.id, cueIds: takes },
        refused: () => (kind === 'folder' ? takeBlockerFor(folder) : next ? stepBlocker(next) : null),
        run: () => {
          if (gateTake(folderTarget(folder, kind)) !== 'held') void (kind === 'step' ? stepFolder(folder) : takeFolder(folder));
        },
      };
    }
    const cue = cues.find((c) => c.id === of);
    return cue ? {
      kind, takes: [cue.id], what: cue.label, target: cueTarget(cue, kind === 'retake' ? 'retake' : 'take'),
      refused: () => (phone || kind === 'play' ? cuePlayRefusal(cue) : ownTakeRefusal(cue)) || (phone && phoneHeldFor(cueGraphicName(cue) ?? '') ? 'its graphic still waits for the last press.' : null),
      run: () => {
        if (kind === 'update') ('again' in ask && ask.again ? ask.again : updateLive)();
        else if (kind === 'retake') pressRetake(cue);
        else if (phone) phonePlay(cue.id);
        else if (dock || operate) pressBoundCue(cue.id, 'take');
        else void onVerb(kind === 'play' ? 'trigger-cue' : 'take-cue', { repeat: false, cue: cue.id }, true);
      },
    } : null;
  };
  /** *Take* in the line of a cue that asks first: the press it stands for, the way that press goes here. */
  const answerFirst = (ask: FirstAsk) => firstAsks.answer(firstIo, ask, firstNow(ask), () => {
    if (ask.kind === 'folder' || ask.kind === 'step') {
      const folder = firstFolder!;
      // One that is refused says why itself.
      const target = folderTarget(folder, ask.kind);
      if (target && gateTake(target) === 'held') return;
      askedPress('take', { folderId: folder.id });
      void (ask.kind === 'step' ? stepFolder(folder) : takeFolder(folder));
      return;
    }
    const cue = cueById(ask.id)!;
    if (ask.kind === 'test') void sendTest(cue);
    else if (phone) phonePlay(cue.id);
    else if (dock || operate) pressBoundCue(cue.id, 'take');
    else if (ask.kind === 'retake') pressRetake(cue);
    else void onVerb(ask.kind === 'play' ? 'trigger-cue' : 'take-cue', { repeat: false, cue: cue.id });
  });
  const firstLine = asksFirstNow && <PressQuestion text={firstQuestion(asksFirstNow, firstNames(asksFirstNow, cueById), firstFolder ? folderName(firstFolder) : null)} yes={asksFirstNow.kind === 'test' ? 'Send' : 'Take'} onYes={() => answerFirst(asksFirstNow)} onNo={() => setFirstAsk(null)} testId="first" />;
  const sampleQuestion = asksSample && <SampleNameQuestion name={askStands[0].name} onDrawn={sampleAsks.drew} onYes={answerSample} onNo={() => setSampleAsk(null)} />;
  // A yes is for every list it was asked about, so each is named.
  const mixNow = asksMix && [...new Set(mixesIn(asksMix.cueIds).map((m) => m.text))].join(' ');
  const mixVerb = asksMix?.kind === 'update' ? 'Update anyway' : 'Take anyway';
  const mixQuestion = mixNow && <DrawnQuestion text={`${mixNow} ${mixVerb}?`} yes={mixVerb} onDrawn={mixGate.drew} onYes={answerMix} onNo={() => setMixAsk(null)} testId="mix" />;
  const pressAsks = mixQuestion || sampleQuestion || firstLine;
  const airAsks = airAsk
    ? <PressQuestion text={airQuestion(airAsk, airKnown.current)} yes="Send" onYes={airAsk.yes} onNo={() => setAirAsk(null)} testId="air" />
    : null;
  /** The multiview's cards (obs-scene-operations AC-5): each scene as published, and Program. */
  const cards = gridShown
    ? multiviewCards({
        scenes: obsSceneList,
        published: hostedSlug ? publishedScenes : null,
        productionPublished: !!hostedSlug,
        pool: show.graphics.map((g) => g.name),
        carried: operate && publishedStamp?.g ? new Set(Object.keys(publishedStamp.g)) : undefined,
        onAir: liveCue,
        rows: scenePanel?.rows ?? [],
        server: livePlayoutLayers.length > 0 || cues.some((c) => !!playoutItemFor(c)),
        notReady: readyViews ? notReadyWords(readyViews) : undefined,
      })
    : null;
  /** Operate's scene beside the pictures: the one picked, else PREVIEW's; without one, every graphic cue. */
  const operateScene = operate ? sceneBeside(show, cards, operateSceneId, previewCue?.id) : null;
  const multiview = cards
    ? {
        handle: multiviewRef,
        cards,
        payload: gridPayload.payload,
        error: gridPayload.error,
        faceAsset: gridPayload.faceAsset,
        onCardReady: restoreCard,
        // Operate only: the production page's pictures are too small to stand Outs under.
        outs: operate ? {
          rows: new Map(cards.map((card) => [card.id, outRows(card, { published: publishedScenes, onAir: liveCue, labelOf: cueLabelOf })] as const)),
          presses: cardOutPresses,
          now,
          onOut: pressCardOut,
        } : undefined,
        selected: operateScene?.id ?? null,
        selectsProgram: operate,
        onSelect: (sceneId: string) => {
          if (operate) {
            setOperateSceneId(sceneId);
            setOperateJump((n) => n + 1);
            const first = sceneBeside(show, cards, sceneId)?.cues[0];
            if (first) selectCue(first.id);
            return;
          }
          // A click on a card selects its scene in the rundown, as a click on the folder's row does.
          const row = rundown.rows.find((r) => r.kind === 'folder' && r.folder.id === sceneId);
          if (row) selectFolder(sceneId, row.id);
        },
        onCopy: operate ? null : copySceneLink,
        operateHref: operate ? null : operateLink(show.id),
      }
    : null;
  /** The OBS scenes switch (obs-scenes OS1a R2): folders may be OBS scenes, each with its own link. */
  const setObsScenes = async (on: boolean) => {
    const result = keptWrite(() => setShowObsScenes(show.id, on));
    setShows(result.shows);
    const failure = await result.kept;
    if (failure) setNote(`The OBS scenes switch was not saved: ${failure}`);
  };
  const setVmix = async (on: boolean) => {
    const result = keptWrite(() => setShowOutputSetup(show.id, withPlayoutSystem(show.outputSetup, on ? 'vmix' : null)));
    setShows(result.shows);
    setReplaceAsk(false);
    setVmixReplace(undefined);
    const failure = await result.kept;
    if (failure) setNote('The vMix switch was not saved: ' + failure);
  };

  // WHICH VIEWS THE SWITCHER SHOWS (docs/PLAYOUT_DASHBOARD.md §2, owner 2026-10-03): Data and
  // Messages are views used live, so they stay views, but only on a production that uses them. A
  // plain production shows Playout alone and reaches both through Setup. Data is in use once
  // there is a table, a seed, a binding or a live value; Messages once the pool holds a graphic
  // made for it (a message card or a vote board) or anything is in its inbox.
  const views = {
    data:
      (show.datasets?.length ?? 0) > 0 ||
      Object.keys(show.data ?? {}).length > 0 ||
      Object.keys(show.bindings ?? {}).length > 0 ||
      Object.keys(liveData).length > 0,
    audience:
      audienceInbox.any ||
      show.pollLiveFigures === true ||
      hasAudienceGraphic(show),
    // The Host tab, once it has been opened on this production (Show.hostPage).
    host: show.hostPage === true,
    waiting: audienceInbox.waiting,
  };

  /** What is typed on this page is saved where the production lives (TeamProductionEdits). */
  const withTeamEdits = (page: ReactNode) => <TeamProductionEdits.Provider value={!!show.teamId}>{page}</TeamProductionEdits.Provider>;

  if (dock) {
    // THE PERMANENT LINK'S SWITCH (obs-scene-operations AC-9, R2): the links as Presence reports them
    // now, and what a switch is judged on, read again at the confirm (the live stores directly).
    const dockLinks = hostedSlug ? reportingLinks(livePresence.peers, (sceneId) => obsSceneList.find((sc) => sc.id === sceneId)?.name) : [];
    const switchFacts = (): SwitchFacts => ({
      sending:
        stillSendingCount() > 0 ||
        sendingNow > 0 ||
        sendOwed ||
        pressesUnsent > 0 ||
        sendingFolders.size > 0 ||
        clearing ||
        pressesUnsettled(dockPresses.get().values()) ||
        phonePresses.get().marks.some((m) => m.state === 'sending'),
      airRead: airKnown.current,
      linksRead: !hostedSlug || livePresence.status === 'joined',
      links: dockLinks,
      unlisted: !!dockSwitch?.choices && !dockSwitch.choices.some((c) => c.id === id),
    });
    const switcher: DockSwitcher | undefined = dockSwitch && {
      choices: dockSwitch.choices,
      refresh: dockSwitch.refresh,
      refusal: () => switchRefusal(switchFacts()),
      question: (to) => switchQuestion(show.name, to.name, Object.values(liveCueOf(session.air.get())).filter(Boolean).length),
      confirm: (to) => {
        const why = switchRefusal(switchFacts());
        if (!why) dockSwitch.go(to);
        return why;
      },
    };
    /** The on-air cues whose saved text differs from what air was last sent. A graphic this page has no
     *  record of is not judged, as on the production page. */
    const waiting: WaitingCue[] | null = airChecking || dockShut.current ? null : Object.entries(liveCue).flatMap(([graphic, cueId]) => {
      const cue = cues.find((c) => c.id === cueId);
      const m = poolMachines.get(graphic);
      const aired = airedData[graphic];
      if (!cue || !m || !aired || typedAired[graphic]) return [];
      const keys = new Set(fieldsUnsent(cue.values, aired, neverUnsent(graphic, cue)));
      const fields = m.descriptors.filter((d) => keys.has(d.key)).map((d) => ({ key: d.key, label: d.label, value: cue.values[d.key] }));
      const figures = figuresOf(m);
      const staged = listStaged(cue, aired);
      const place = pressAsksOtherwise(adjustStateOf(cue), appliedLooks[graphic]);
      return fields.length === 0 && !place ? [] : [{ graphic, cueId: cue.id, label: cue.label, fields, figures, place, row: staged.some((key) => figures.has(key) && keys.has(key)) }];
    });
    const offered = dockUpdates(waiting ?? [], airKnown.current);
    /** Nothing lost yet: the live channel has not joined for the first time, or the dock still asks if the show is published. */
    const opening = !offline && (dockShut.current ? !publication.note : !follow);
    return withTeamEdits(
      <LiveDock
        show={show}
        setShows={setShows}
        store={sourceStatus}
        currentMatch={currentMatch}
        ownReaders={ownReaders}
        panel={panel}
        published={!!hostedSlug}
        // Its team's name once the teams are read ("Team" until then), else "Personal".
        owner={show.teamId ? (teamList.find((t) => t.id === show.teamId)?.name ?? 'Team') : 'Personal'}
        // What the selection keys act on: the page's own selection, its first cue until one is picked.
        selected={selectedFolder ? folderName(selectedFolder) : (selectedCue?.label ?? null)}
        note={note ?? publication.note}
        question={pressAsks}
        stillSending={stillSending}
        onStopSending={stopEverySend}
        now={now}
        rows={scenePanel?.rows ?? null}
        scenes={obsSceneList}
        update={offered && { ...offered, can: offered.can && !compactCard.startOff }}
        noUpdate={noOfferWords(airKnown.current ? waiting : null, airWords ?? (opening ? 'checking what is on air' : null))}
        onUpdate={(offer) => {
          const press = () => phoneVerbs.bump(
            offer.graphic,
            async () => {
              // Only the cue and the texts the button named; the verb judges both again as they leave.
              const sel = liveSelection(offer.graphic, cuesRef.current, session.air.get().liveCue);
              return sel.airCue?.id === offer.cueId ? verbs.updateText(sel, offer.texts) : { outcome: 'refused', note: `${offer.label} is no longer on air.` };
            },
            `Update, ${offer.label}`,
            'update',
          );
          if (mixGate.press(mixIo, { kind: 'update', id: offer.cueId, cueIds: [offer.cueId] }, undefined, press) !== 'held') press();
        }}
        cards={blockViews}
        pinnable={!readOnlyProfile && [...liveGraphics].some((g) => !!liveCue[g])}
        cardLine={(blockViews.length > 0 || offered) && ((!publication.refusal && phoneAway) || airChecking) || (phonePressLine(phoneState.marks) ?? cardNote ?? airUnseen)}
        cardQuestion={airAsks}
        cueOnAir={cueOnAirNow}
        takeRefusal={(cue) => (publication.refusal && isGraphicCue(cue) ? publication.refusal : ownTakeRefusal(cue))}
        checking={publication.line}
        presses={dockPresses}
        ready={readyViews ?? undefined}
        onReady={sendSceneReadyNow}
        // AC-2: a bound press, the Take or the Out its button showed, never a toggle; judged against
        // the air the page holds at the press, and refused in words when it no longer matches.
        onPress={pressBoundCue}
        // K7: read from the tree, written through the current match's road.
        deadlineValue={(path) => getPath(liveData, path)}
        writeDeadline={(path, value) => writeTree(path, value, 'The break deadline was not set')}
        noLinks={!!hostedSlug && livePresence.status === 'joined' && dockLinks.length === 0}
        late={readiness.late}
        switcher={switcher}
      />,
    );
  }

  if (phone) {
    const airing = airKnown.current;
    const row = (id: string, name: string, graphic: string, live: boolean, play: PhoneRow['play']): PhoneRow => {
      const stop = phoneStopOf(phoneState.marks, [graphic]);
      const mark = stop && (id === graphic || stop.up![graphic] === id) ? stop : phoneState.marks.find((m) => m.kind === 'play' && m.cueId === id);
      return { id, name, live, play, outOff: compactCard.outOff || !(live || mark?.kind === 'play' || mark?.state === 'unconfirmed'), says: mark ? (mark.state === 'sending' ? 'Sending' : 'Not confirmed') : null };
    };
    const own = chips.flatMap((c) => {
      const cue = c.kind === 'cue' && !c.gone ? cues.find((x) => x.id === c.id) : undefined;
      const graphic = cue && isGraphicCue(cue) ? cueGraphicName(cue) : null;
      if (!cue || !graphic) return [];
      const [play] = cardPlays([cue], { several: false, up: liveCue[graphic] || null, out: phoneHeldFor(graphic), refusal: cuePlayRefusal });
      return [{ graphic, row: row(cue.id, cue.label, graphic, c.live, { off: compactCard.startOff || !!play.refused, ...(preparedCue(cue) ? {} : { elsewhere: ON_COMPUTER }) }) }];
    });
    /** What an Out from here is taking off, still drawn until that is answered. */
    const stopping: Record<string, string> = Object.assign({}, ...phoneState.marks.map((m) => m.up));
    const shown = new Set([...blockViews.map((b) => b.graphic), ...own.filter((r) => r.row.live || stopping[r.graphic] === r.row.id).map((r) => r.graphic)]);
    const others = [...new Set([...liveLayers.map((l) => l.graphic), ...Object.keys(stopping)])].filter((g) => !shown.has(g));
    const unsure = phonePressLine(phoneState.marks, (g) => takesNow.has(g));
    // What went wrong last comes before an older press that was not confirmed: each press clears the note.
    const wrong = note && !note.startsWith('✓') ? note : null;
    /** Said before a press that went well, never before one that did not (AC-9). */
    const late = !phoneAway && airing && !wrong && !unsure ? readiness.late : null;
    const text = phoneAway ?? airChecking ?? wrong ?? unsure ?? (airing ? (late?.words ?? note) : airAsks ? null : airUnseen);
    return (
      <Phone
        name={show.name}
        instead={!hostedSlug ? 'Publish the show on the computer first.' : null}
        locked={phoneState.locked}
        onUnlock={phonePresses.unlock}
        onLock={phonePresses.lock}
        unlockOff={!!phoneAway}
        cards={blockViews}
        rows={own.map((r) => r.row)}
        more={chips.some((c) => !c.gone && (c.kind === 'folder' || !own.some((r) => r.row.id === c.id)))}
        also={others.map((g) => row(g, g, g, !!liveCue[g], null))}
        airWords={airing ? { on: 'On air', off: 'Off air' } : liveRecovered ? { on: 'Last heard on air', off: 'Last heard off air' } : { on: 'Checking', off: 'Checking' }}
        onPlay={phonePlay}
        onOut={(rowId) => {
          // A row is a cue's, or the graphic's itself under "Also on air".
          const cue = cues.find((c) => c.id === rowId);
          const graphic = cue ? cueGraphicName(cue) : rowId;
          if (graphic) phoneOut(graphic);
        }}
        onAllOut={phoneVerbs.allOut}
        allOutOff={compactCard.outOff || !view.allOutEnabled}
        clearing={clearing}
        question={pressAsks || airAsks}
        waiting={hostedSlug && (show.sources ?? []).some((s) => (s.kind === 'sheet' || s.kind === 'file') && fillsByName(s) && sourcePaths(show.bindings, s.id).length > 0) && (
          <PhoneWaiting
            slug={hostedSlug}
            live={airing ? liveCue : {}}
            off={compactCard.startOff}
            sending={(sourceId) => phoneState.marks.some((m) => m.graphic === valuesOf(sourceId) && m.state === 'sending')}
            verbs={phoneVerbs}
            onTree={dataSession.holdServerTree}
            onHeard={(sure, none) => {
              if (sure) phonePresses.valuesHeard();
              if (none) setNote((said) => (said === WAIT_CHANGED ? null : said));
            }}
          />
        )}
        line={text ? { text, tone: late ? 'warn' : text.startsWith('✓') ? 'ok' : 'bad' } : null}
      />
    );
  }

  const monitors = (
    <PlayoutMonitors
      logos={outputLogos}
      // Server media goes through NoaCG Bridge whether or not the production is started, so
      // with a clip up the monitor is showing air even offline (studio-day-playout D16).
      live={started || sureServerLayers.length > 0}
      graphicsAir={started}
      stage={stage}
      previewDoc={previewDoc}
      previewTemplate={previewTemplate}
      previewCue={previewCue}
      previewZ={previewCue ? previewZ(previewGraphicName(previewCue) ?? '') : 0}
      previewUp={previewUp}
      previewCompanions={previewCompanionList}
      overlap={{
        part: overlapBoxes,
        measurer: overlapMeasurer,
        // The previewed cue as its saved values draw it, not the draft: typing re-measures nothing.
        cue: (() => {
          const g = previewCompanionList.some((f) => f.live) && previewCue && isGraphicCue(previewCue) ? graphicByPoolId.get(previewCue.sourceId) : undefined;
          if (!previewCue || !g || isForeignGraphic(g.template)) return null;
          return overlapJob(previewCue, g, JSON.parse(settleOf(previewCue, previewCue.values)) as Record<string, string>, previewStyleOf(adjustStateOf(previewCue)));
        })(),
      }}
      draft={cueDraft}
      previewLabel={(label) =>
        label !== null
          ? previewFolder
            ? `${label} · ${previewStep ? 'next' : 'first'} in ${folderName(previewFolder)}`
            : label
          : previewFolder
            ? folderName(previewFolder)
            : spaceMode === 'preview-then-take'
              ? PREVIEW_EMPTY_LABEL
              : 'nothing selected'
      }
      settleOf={settleOf}
      previewLook={{ part: session.geometry as StorePart<unknown>, of: () => (previewCue ? (adjustStateOf(previewCue)?.look ?? null) : null) }}
      previewStyle={previewStyleOf(previewCue ? adjustStateOf(previewCue) : null)}
      guides={adjustOpen && !!previewCue && previewCue.id === editingCue?.id}
      measure={(() => {
        const g = previewCue && isGraphicCue(previewCue) ? graphicByPoolId.get(previewCue.sourceId) : undefined;
        if (!previewCue || !g || (!adjustOpen && g.adjust === undefined && previewCue.adjust === undefined)) return null;
        const cueId = previewCue.id;
        const state = adjustStateOf(previewCue);
        const styleId = state?.measureStyleId ?? '';
        const keyOf = (data: string) => measureId(g.id, designEditedAt(g, library), cueId, JSON.parse(data) as Record<string, string>, stage, styleId);
        return {
          keyOf,
          apart: (data: string) => {
            const input: MeasureInput = { template: templateForSavedGraphic(g, library), values: JSON.parse(data) as Record<string, string>, style: previewStyleOf(state) };
            void measurer.now({ cueId, graphicId: g.id, id: keyOf(data), input }, PUBLISH_MEASURE_CAP_MS);
          },
          onMeasured: (key: string, m: Measurement) => session.geometry.set((part) => measured(part, cueId, g.id, key, m)),
        };
      })()}
      hasCues={cues.length > 0}
      emptyHint={
        previewFolder && !previewCue && previewStep
          ? previewStep.kind === 'top'
            ? `${folderName(previewFolder)} has no cue left to take: ${caps.take ?? 'Take'} goes back to its first cue.`
            : said(`Everything in ${folderName(previewFolder)} is on air.`)
          : undefined
      }
      liveLayers={liveLayers}
      confirmed={hostedSlug ? confirmedLines(show.graphics.filter((g) => isForeignGraphic(g.template)).map((g) => g.name), outputOgraf).map((line) => ({ ...line, recue: liveCue[line.name] || null })) : []}
      onRecue={(name) => {
        const cue = cues.find((c) => c.id === liveCue[name]);
        if (cue) pressRetake(cue);
      }}
      serverLayers={airingServerLayers}
      previewServer={previewCue ? playoutItemFor(previewCue) : null}
      previewSeconds={(() => {
        const item = previewCue ? playoutItemFor(previewCue) : null;
        return previewCue && item ? segmentSeconds(previewCue, item) : undefined;
      })()}
      programClip={followedClip(serverOwnership, playoutItems)?.item ?? null}
      show={show}
      library={library}
      programRef={programRef}
      onState={noteProgramState}
      onWaits={noteProgramWaits}
      onReady={programReady}
      onOverflow={notePreviewOverflow}
      air={programAir({ published: !!hostedSlug, sending: sendingNow, owed: sendOwed, unsent: pressesUnsent, stillSending, loggedAt, lost: !!hostedSlug && (offline || resolveWaiting), ran: ranLast })}
      unread={airWords}
      onStopSending={stopEverySend}
      serverLost={casparOn && (bridgeStatus?.state === 'bridge' || bridgeStatus?.state === 'server') ? bridgeStatus.state : null}
      multiview={multiview}
      noSceneLine={monitorMode === 'monitors-no-scene'}
      otherDesign={otherDesign}
      programChip={
        chipGraphic ? (
          <ProgramAutoChip
            arm={cueArms[chipGraphic]}
            label={chipLabel ?? chipGraphic}
            onToggle={() => toggleHold(chipGraphic)}
            onManual={() => manualLane(chipGraphic)}
          />
        ) : null
      }
    />
  );

  /** The graphics that keep their old values whole, and the press that lets the new ones go. */
  const wholeNote = (
    <OldValuesNote
      show={show}
      live={liveCue}
      store={sourceStatus}
      tree={liveData}
      onShow={(sourceId, writes) => void dataSession.applySourcePatch(patchOf(writes)).then(() => sourceStatus.poke(sourceId))}
    />
  );

  if (operate) {
    return withTeamEdits(
      <Operate
        name={show.name}
        published={!!hostedSlug}
        connection={
          !hostedSlug ? null : offline ? 'Offline' : resolveWaiting ? 'The server is not answering' : follow?.status !== 'SUBSCRIBED' ? 'Connecting' : null
        }
        monitors={<PanelBoundary name="monitors">{monitors}{wholeNote}</PanelBoundary>}
        text={
          <PanelBoundary name="editor" resetKey={editingCue?.id ?? null}>
            <OperateText
              cue={editingCue}
              draft={cueDraft}
              fields={
                editingCue && poolGraphic
                  ? fieldGroups.flatMap((g) => g.keys).map((key) => ({
                      descriptor: descriptorByKey.get(key)!,
                      source: candidateOf(editingCue)?.fields.has(key) ? (candidateOf(editingCue)!.values[key] ?? '') : boundFields(poolGraphic.name)[key] ? String(resolved[poolGraphic.name]?.[key] ?? '') : null,
                      setsClock: clockSetting.includes(key),
                      order: (columns) => orderRuleOf(poolGraphic.template.html, key, columns),
                    }))
                  : []
              }
              images={cueImages}
              locked={
                !authoringAllowed ? 'You cannot change this production.' : editingCue?.typed !== undefined ? 'Change this text on the production page.' : (candidateOf(editingCue)?.readOnly ?? null)
              }
              onEdit={(values) => editDraft({ values })}
              orderFor={orderFor}
              onBlur={() => cueDraft.blurred(() => { void flushDraft(); void history.closeGroup(); })}
              live={editingIsLive && !view.disabled.update}
              unsent={hasUnsent}
              onUpdate={() => void updateLive()}
              next={editingIsLive && !view.disabled.next && nextMoves ? (nextLabel ?? 'Next step') : null}
              onNext={() => void nextLive()}
            />
          </PanelBoundary>
        }
        scene={operateScene}
        rundown={rundownRuns(show)}
        jump={operateJump}
        cues={cues}
        cueOnAir={cueOnAirNow}
        takeRefusal={ownTakeRefusal}
        presses={dockPresses}
        onPress={pressBoundCue}
        selected={selectedCue?.id ?? null}
        onSelect={(cueId) => {
          // A cue of another scene brings its own scene along, so the marked picture and PREVIEW agree.
          if (!operateScene?.cues.some((c) => c.id === cueId)) setOperateSceneId(null);
          selectCue(cueId);
        }}
        ready={readyViews ?? undefined}
        onReady={sendSceneReadyNow}
        now={now}
        note={[rundownNote, note].filter(Boolean).join(' · ') || null}
        question={pressAsks}
        stillSending={stillSending}
        onStopSending={stopEverySend}
        onAllOut={pressAllOut}
        allOutEnabled={view.allOutEnabled}
        allOutKeeps={sceneGraphicNames(show).size > 0}
        clearing={clearing}
        productionHref={routeHash({ view: 'production', id: show.id })}
      />,
    );
  }

  // A panel that fails clears when it is given something else to show (components/PanelBoundary).
  const faultKey = editingCue?.id ?? selectedFolder?.id ?? null;
  // Publish, Links, Playout settings and panels act on the studio, so a practice page has none of them (Q10).
  const inStudio = practised === null;
  return withTeamEdits(
    <ProductionShell
      show={show}
      data={<PanelBoundary name="data-indicator"><DataIndicator show={show} setShows={setShows} store={sourceStatus} ownReaders={ownReaders} currentMatch={currentMatch} /></PanelBoundary>}
      status={inStudio &&
        <>
          <PlayoutStatusControl
            status={playoutStatus}
            started={started}
            open={statusOpen}
            onToggle={() => setStatusOpen((o) => !o)}
            onClose={() => setStatusOpen(false)}
            ready={readySummary}
            diagnostics={vmixOn ? 0 : serverOwnership.unidentified.length}
          >
            <PanelBoundary name="status">
            <PanelProblems checks={problemChecks} />
            {sub && productionNote}
            {started && (
              <RendererRows
                outputs={panelOutputs}
                emptyText={panelOutputs.length < readiness.outputs.length ? 'Only OBS scene links, below' : undefined}
                unwatched={unwatchedOutputs(expectedOutputs, livePresence.peers)}
                onDismiss={forgetOutput}
                onCheck={() => void prepareFlow.run({ publish: false })}
                checking={flowBusy}
                // Check now waits while new graphics are being added: a check started under the add
                // would wait for a version the add then moves the outputs off. A press's publish
                // needs no wait: it writes over the add's version and prepares its own.
                waiting={newGraphics.running}
                checked={readiness.newestStamp ? `Checked ${clockWords(readiness.newestStamp.at)}` : undefined}
                paths={commandPathsOf(prepareFlow.shown ?? [])}
              />
            )}
            {/* With a scene, each scene's own link is the browser source; the whole production's
                link and template file are in Playout settings (obs-scene-operations D8, AC-10). */}
            {obsSceneList.length === 0 && (
              <BrowserSourceRow
                url={browserOutputUrl}
                copied={copied === 'output'}
                onCopy={() => browserOutputUrl && copy('output', browserOutputUrl)}
                onTemplate={downloadEmbed}
                dockCopied={copied === 'dock'}
                onCopyDock={() => copy('dock', dockLink())}
                stepsOpen={toObs}
              />
            )}
            <ObsScenesSection
              on={!!show.obsScenes}
              loaded={show.obsScenes ? loadedScenes(livePresence.peers, scenePresence) : 0}
              locked={casparFacts.locked}
              alone={obsSceneList.length > 0}
              onToggle={on => void setObsScenes(on)}
            >
              {scenePanel && (
                <ObsSceneRows
                  rows={scenePanel.rows}
                  copied={copied}
                  onCopy={copySceneLink && ((row) => copySceneLink(row.id))}
                  onCopyDock={() => copy('dock', dockLink())}
                  multiview={multiviewLink(show.id)}
                  operate={operateLink(show.id)}
                  onCopyMultiview={() => copy('multiview', multiviewLink(show.id))}
                  onDismiss={(row) => {
                    for (const id of row.gone) forgetOutput(id);
                    setSceneWatch((w) => forgetScene(w, row.id));
                  }}
                />
              )}
            </ObsScenesSection>
            <BridgeSection
              vmixOn={vmixOn}
              casparOn={casparFacts.on}
              obsOutput={obsSetUp(playoutSettings) ? { on: !playoutSettings.obsOutputOff, busy: obsOutputBusy, onToggle: setObsOutput } : undefined}
              locked={casparFacts.locked}
              onVmix={on => void setVmix(on)}
              onCaspar={on => void setCaspar(on)}
              onSettings={playoutSystemOn ? () => {
                setStatusOpen(false);
                setPlayoutSettingsOpen(true);
              } : undefined}
            >
              <VmixRows
                key={String(vmixOn && !slotBusy)}
                on={vmixOn}
                settings={playoutSettings}
                url={outputUrl}
                busy={slotBusy}
                replace={vmixReplace}
                onPair={() => setPlayoutSettingsOpen(true)}
                onAction={command => void vmixVerb(command, command.observed.url)}
                onCancelReplace={() => setVmixReplace(undefined)}
              />
              <CasparRows
                facts={casparFacts}
                onLoad={() => outputUrl && void loadOnSlot(outputUrl)}
                onUnload={() => void unloadFromSlot()}
                onReplace={() => outputUrl && void loadOnSlot(outputUrl, true)}
                onCancelReplace={() => setReplaceAsk(false)}
                onPair={() => setPlayoutSettingsOpen(true)}
              />
              <ObsRows
                settings={playoutSettings}
                onBusy={setObsOutputBusy}
                url={browserOutputUrl}
                outputSlug={show.outputSlug ?? null}
                outputs={{ joined: sceneWatchJoined, peers: livePresence.peers, destination: browserDestination?.id, seenAt: outputSeenAt, leftAt: livePresence.outputLeftAt }}
              />
            </BridgeSection>
            {!vmixOn && serverOwnership.unidentified.length > 0 && <ServerDiagnostics ownership={serverOwnership} timing={serverPlayout.timing} cues={cues} folders={folders} clear={slot => void clearSlot(slot)} />}
            <DueActions>
              {!started && (
                <button className="primary" onClick={() => void publish()} disabled={busy || flowBusy || !backendConfigured} data-testid="panel-publish">
                  Publish
                </button>
              )}
              {started && unpublishedChanges && (
                <button onClick={() => void publish()} disabled={busy || flowBusy} data-testid="panel-publish-changes">
                  Publish changes
                </button>
              )}
            </DueActions>
            </PanelBoundary>
          </PlayoutStatusControl>
          {/* Before the action slot: an empty slot keeps its width, which left the ⋯ alone in mid-header. */}
          {started && inStudio && backendConfigured && authStatus === 'signed-in' && (
            <StopPublishing
              show={show}
              account={user?.id ?? null}
              busy={busy || flowBusy || !!autoPublish.view?.running}
              before={() => {
                stopSending({ keepAllOuts: true });
                folderPlayout.endWaiting('publishing was stopped');
              }}
              playing={sureServerLayers.map((l) => l.label)}
              onNote={setNote}
              onStopped={(note) => {
                const { shows, kept } = keptWrite(() => ({ shows: clearShowPublication(show.id), error: null }));
                stopSaid.current = note ?? null;
                setShows(shows);
                void kept.then((failure) => failure && setNote(failure));
              }}
            />
          )}
          <span className="pd-action-slot" data-testid="playout-action-slot">
            {headerAction && (
              <button
                className={headerAction.primary ? 'primary' : 'pd-action-due'}
                onClick={headerAction.run}
                disabled={busy || flowBusy || slotBusy || headerAction.unavailable}
                title={headerAction.title}
                data-testid={headerAction.testId}
              >
                {headerAction.label}
              </button>
            )}
          </span>
        </>
      }
      liveLayers={liveLayers}
      follow={follow}
      resolveWaiting={resolveWaiting}
      onHome={() => navigate({ view: 'home', section: null })}
      // BACK is where you came from - the dashboard, the list, the graphic being made - and the
      // productions list only when this page was opened cold (a bookmark, a new tab), where there
      // is nowhere to go back to. Home, beside it, always goes to the dashboard.
      onBack={() => goBack({ view: 'home', section: 'productions' })}
      onAllOut={pressAllOut}
      allOutEnabled={view.allOutEnabled}
      allOutClearing={clearing}
      panel={panel}
      onPanel={inStudio ? () => setPanelOpen(true) : undefined}
      practice={inStudio && !dock ? { label: hostedSlug ? 'Practise a copy' : 'Practice', start: () => void practise() } : undefined}
      agentBar={<>{practised !== null && <PracticeBand onEnd={() => void endThisPractice()} />}<AgentBar pass={agentPass} /></>}
      tour={inStudio && !compact && !runsOnly ? {
        up: airHeldRef.current || graphicsOnAir.size > 0 || unnamedSlots(serverOwnership).size > 0,
        unknown: !airKnown.current || cues.some((c) => isServerCue(c) && !bridgeOk && !(bridgeAnswers && answersForItself(c, playoutItemFor))),
        reaches: started || playoutSystemOn || cues.some((c) => !isGraphicCue(c)),
      } : undefined}
      onAgents={backendConfigured && authStatus === 'signed-in' ? () => setAgentsOpen(true) : undefined}
      panelDialog={agentsOpen ? <PanelBoundary name="agents"><AgentRecordDialog production={show.id} name={show.name} onClose={() => setAgentsOpen(false)} /></PanelBoundary> : panelOpen && <PanelBoundary name="panel-dialog"><PanelDialog slug={hostedSlug} answer={panel} onClose={() => setPanelOpen(false)} /></PanelBoundary>}
      onView={() => setViewOpen(true)}
      onKeys={() => setKeysOpen(true)}
      onPlayoutSettings={playoutSystemOn && inStudio ? () => setPlayoutSettingsOpen(true) : undefined}
      onNormalize={casparOn && inStudio ? () => setNormalizeOpen(true) : undefined}
      // A build that cannot publish has no links to show, unless the record already holds some.
      onLinks={(backendConfigured || hostedSlug) && inStudio ? () => setLinksOpen(true) : undefined}
      onLook={() => { setLookOpen(true); if (boardOpen) dashboard.setSide(dashboard.side?.startsWith('arrange') ? 'arrange-cue' : 'cue'); }}
      onDashboard={inStudio && authoringAllowed ? switchDashboard : undefined}
      views={views}
      onExport={() => setExportOpen(true)}
      onRename={(name, closing) => {
        if (closing) {
          // As a folder's rename: teardown cannot await the history queue.
          const result = renameShowChecked(show.id, name);
          setShows(result.shows);
          if (result.error) setRundownNote(`The name was not saved: ${result.error}`);
        } else void writeRundown(() => renameShowChecked(show.id, name), 'Rename production', 'The name was not saved');
      }}
      onKey={onVerb}
      dashboard={dashboard}
      onEditKey={key => {
        if (dashboard?.view === 'dashboard' && dashboard.editKeyRef.current) {
          dashboard.editKeyRef.current(key);
          return true;
        }
        if (!canAuthorAccount()) return false;
        if (key === 'delete') {
          if (rundownHidden) return false;
          const ids = editIds();
          if (!ids.length) return false;
          void removeCues(ids); return true;
        }
        // Undo takes the newest of the two back: a rundown edit, or a New game on air (#4201).
        const undoReset = () => {
          const reset = key === 'undo' ? verbs.resetAt() : null;
          if (reset === null || history.newerThan(reset)) return false;
          void verbs.undoReset();
          return true;
        };
        if (undoReset()) return true;
        return history.press(key, () => {
          window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
          return flushDraft();
        }, verbs.resetAt() === null ? undefined : undoReset);
      }}
      renders={renders.current}
      bring={bring && (() => bring(false))}
      sub={sub ?? null}
      onTab={() => navigate({ view: 'production', id: show.id })}
    >
      {sub === 'data' && (
        <PanelBoundary name="data">
        <AccountAuthoringGate>
        <ProductionDataWorkspace
          replaced={tableSwap}
          setReplaced={setTableSwap}
          show={show}
          setShows={setShows}
          liveData={liveData}
          setLiveData={setLiveData}
          resolved={resolved}
          dataKey={dataKey ?? null}
          sourceStatus={sourceStatus}
          onAir={airKnown.current ? graphicsOnAir : null}
          publish={started || !inStudio ? null : { run: () => void publish(), unavailable: backendConfigured ? null : 'Publishing needs the cloud backend, and this build runs offline' }}
        />
        </AccountAuthoringGate>
        </PanelBoundary>
      )}
      {sub === 'audience' && (
        <PanelBoundary name="audience">
        <AccountAuthoringGate>
          <ProductionAudienceWorkspace
            show={show}
            setShows={setShows}
            library={designLibrary}
            publish={started || !inStudio ? null : { run: () => void publish(), unavailable: backendConfigured ? null : 'Publishing needs the cloud backend, and this build runs offline' }}
            joinName={{
              draft: nameDraft,
              note: nameNote,
              busy,
              onDraft: (v) => { setNameDraft(v); setNameNote(null); },
              onClaim: () => void claimName(),
              renamedFrom: renamedFrom?.showId === show.id ? renamedFrom.slugs : [],
              onRelinked: () => setRenamedFrom(null),
            }}
          />
        </AccountAuthoringGate>
        </PanelBoundary>
      )}
      {sub === 'host' && (
        <PanelBoundary name="host">
        <AccountAuthoringGate>
          <ProductionHostWorkspace
            show={show}
            setShows={setShows}
            publish={started || !inStudio ? null : { run: () => void publish(), unavailable: backendConfigured ? null : 'Publishing needs the cloud backend, and this build runs offline' }}
          />
        </AccountAuthoringGate>
        </PanelBoundary>
      )}
      {/* THE PLAYOUT SURFACE STAYS MOUNTED behind a sub-page, hidden rather than unmounted.
          Unmounting it destroyed the PROGRAM monitor's iframes, so a trip to Data or Audience
          RELOADED every live graphic: a running match clock came back at its seed, and anything
          else with runtime state came back from the top. Nothing on this page is a reason to
          restart a graphic that is on air. `display: none` costs the monitors their measured
          width while they are away, which the ResizeObserver hands straight back. */}
      {keepPlayout && (<>
      <section className={`pd-main${sub ? ' pd-offstage' : ''}`}>
        {/* `--pd-ar` is the PREVIEW graphic's aspect ratio as a bare number. The monitor cap is
            a height and CSS cannot derive a width from `aspect-ratio`, so the grid turns the cap
            into a track width with this (docs/PLAYOUT_DASHBOARD.md §2). A portrait graphic
            therefore caps at the same HEIGHT as a 16:9 one rather than the same width. */}
        {/* THE STAGE HEAD: the monitors and the verbs that act on them, as ONE fixed block
            that sits outside the control area's scroller, so nothing moves it.
            Two things came out of the 2026-08-21 owner read (docs/PLAYOUT_DASHBOARD.md §2). The
            verb bar used to scroll away under the monitors - "a bit scary that you scroll the
            monitors on top of the take buttons" - and TAKE and Out must never leave the screen
            any more than the pictures may. And above 1366px the bar moves
            into the empty column beside PROGRAM, which spends that width and gives the monitors
            back the height the bar was using. Below it, the bar returns underneath. */}
        <SelectionHolds
          part={session.selections}
          labelOf={(cueId) => cues.find((c) => c.id === cueId)?.label ?? null}
          nextOf={(cueId, graphic) => {
            const cue = cues.find((c) => c.id === cueId);
            const take = cue ? selectionTake(cue, graphic, selectionFacts()) : null;
            return take?.status === 'ok' ? take.selection.key : null;
          }}
        />
        <div className="pd-stagehead">
        <PanelBoundary name="monitors">
        {monitors}
        </PanelBoundary>

        {/* THE VERB COLUMN: the verbs, and under them the clip clock while a server clip is on
            air (docs/CLIP_PLAYBACK_PLAN.md §6.4). The clock takes only the height the column has
            left beside PROGRAM; on a phone this wrapper stands down so the verbs stay pinned to
            the bottom and the clock sits in the stacked column. */}
        <div className="pd-verbcol">
        {/* The verbs, with the keys that fire them. All out lives in the header — it is the
            panic control and must not sit beside the ones used every minute. */}
        <div className="pd-verbs-room" />
        <div className="pd-verbs" ref={takeBar} data-testid="production-verbs">
          {/* There is no → Preview button (2026-08-22). PREVIEW here is a local stage that
              already follows the selection, so the verb re-selected the cue that was on it and
              nothing else — while sitting second-loudest on a bar where every other control
              changes air. Selecting a cue in the rundown IS previewing it. */}
          {/* THE TOGGLE. The button IS the key: on when the cue is off, off when it is on.
              It used to re-take here while SPACE took the cue off air — one surface, two
              behaviours, and the button's own label ("RE-TAKE") was what an operator read
              while their finger was on the key that did the opposite. */}
          {/* Its three faces come from the SAME decision the key runs (`spaceNext`), which is
              the only way "the button IS the key" survives a second mode: → PREVIEW (amber,
              airs nothing) exists only in 'preview-then-take' mode, on a cue not yet on PREVIEW. */}
          {/* A held folder row wears the folder's face: TAKE starts it by how it plays, TAKE OFF takes
              all of it off. One by one's steps: each press names the cue it takes. */}
          <button
            className={`${takeButton.face.className}${rehearsing && takeButton.space !== 'preview' ? ' pd-verb-rehearsal' : ''}`}
            disabled={takeButton.disabled}
            onClick={(e) => onVerb('take', { repeat: false, pointer: true, at: e.timeStamp })}
            title={takeButton.title && inKeys(said(takeButton.title, namesInNotes), caps.take)}
            data-takes={takeButton.space === 'take' && !selectedFolder ? selectedCue?.id : undefined}
            data-testid="verb-take"
            data-sends-first
          >
            {takeButton.face.text} {caps.take && <kbd>{caps.take}</kbd>}
          </button>
          {/* RE-TAKE is secondary: replaying the entrance of a cue that is already on air. It
              never becomes the primary button. It is always PRESENT and greys out when it does
              not apply, like every other verb on this bar — a control that appears and
              disappears would move Update, Next and Out sideways at the exact moment a cue
              goes live, which is when an operator is least looking at the bar. */}
          <button
            className="pd-verb pd-verb-secondary"
            disabled={view.disabled.retake}
            onClick={() => selectedCue && pressRetake(selectedCue)}
            data-takes={selectedCue?.id}
            title="Re-take: play this cue’s entrance again from the start"
            data-testid="verb-retake"
            data-sends-first
          >
            ⟳ Re-take {caps.retake && <kbd>{caps.retake}</kbd>}
          </button>
          <button
            className={`pd-verb pd-verb-update${hasUnsent ? ' pd-unsent' : ''}`}
            disabled={view.disabled.update}
            onClick={() => void updateLive()}
            title={
              keptStates
                ? `Sends the values. Stays on ${keptStates}.`
                : hasUnsent
                  ? `${unsentFields.length} edited value${unsentFields.length === 1 ? '' : 's'} has not been sent yet - air still shows the previous one`
                  : 'Send the edited values to the live layer, without replaying it'
            }
            data-testid="verb-update"
          >
            ✎ Update {caps.update && <kbd>{caps.update}</kbd>}
            {/* The DOT is the whole point of §3c: nothing here airs by itself, so the only way
                an operator learns that air is behind their screen is if the surface says so. */}
            {hasUnsent && <span className="pd-unsent-dot" aria-hidden="true" />}
          </button>
          {/* « BACK AND » NEXT, one cell of the block (#2181): Back moves one step back, instantly,
              re-sending the on-air cue's values - the step before on the route a snap replays
              (controlModel backTarget). Sharing Next's cell keeps the block its ratified three rows. */}
          {/* A graphic on an OGraf server with no step to go to keeps the cell and hides both. */}
          <span className={`pd-verb-step${isOgrafItem(selectedPlayoutItem) && [0, 1].includes(ografStepCount(selectedPlayoutItem)) ? ' pd-verb-step--none' : ''}`}>
          <button
            className="pd-verb pd-verb-back"
            disabled={!backTo && stepBefore === null}
            onClick={() => (stepBefore !== null ? selectedSteps?.go(stepBefore) : backTo && void snap(backTo))}
            title="Back one step"
            aria-label="Back one step"
            data-testid="verb-back"
          >
            «
          </button>
          <button
            className={`pd-verb${nextLabel ? ' pd-verb-named' : ''}`}
            disabled={view.disabled.next}
            onClick={() => void nextLive()}
            title={
              selectedGraphic && selectedLayerLive && !nextMoves
                ? `${selectedGraphic} is on its last step - Out takes it off, Re-take starts it again`
                : undefined
            }
            data-testid="verb-next"
            data-sends-first
          >
            {/* Unnamed, the button is drawn exactly as it always was. */}
            {nextLabel ? (
              <>
                <span className="pd-verb-main">» Next {caps.next && <kbd>{caps.next}</kbd>}</span>
                <span className="pd-verb-target" data-testid="verb-next-target">
                  {nextLabel}
                </span>
              </>
            ) : (
              <>
                » Next {caps.next && <kbd>{caps.next}</kbd>}
              </>
            )}
          </button>
          </span>
          <button
            className="pd-verb"
            disabled={view.disabled.out}
            onClick={() => onVerb('out')}
            data-testid="verb-out"
          >
            {/* SPACE belongs to the toggle above, and only there. This button is about the
                selected LAYER, which is not always the selected cue's. */}
            ■ Out {caps.out && <kbd>{caps.out}</kbd>}
          </button>
          {selectedPlayoutItem && !selectedVmix && !isOgrafItem(selectedPlayoutItem) && <button className="pd-verb pd-verb-secondary" data-testid="verb-clear-slot" disabled={vmixOn} onClick={() => void clearSlot(serverOnAir[selectedPlayoutItem.id]?.slot ?? itemSlot(playoutSettings, selectedPlayoutItem))} title={vmixOn ? 'This production uses vMix.' : 'Immediately clear this CasparCG slot, including queued media. Other slots keep playing.'}>Stop/Clear slot</button>}
          {/* The bar's small print, as ONE block: the on-air chip and, under it, THE OPERATOR'S
              CHOICE of what SPACE does (owner, 2026-09-10: "a checkbox for this so the operator
              can choose for themselves") - here beside the key, not on a settings screen. One
              container so the two stack at the bar's end below 1366px instead of the checkbox
              wrapping alone to the far left. */}
          <span className="pd-verb-aside">
            {/* What is up, graphics and server cues alike: a clip on the playout server is on air
                too, and "nothing on air" beside its running clock would be the one untrue line.
                Not started, a graphic plays on this page only, so it is "up, not live" in the
                monitor's grey while a server cue beside it still airs (studio-day-playout D16). */}
            <span className="pd-onair-line" data-testid="live-cue-chip">
              {airingLayers.length === 0 && upHereLayers.length === 0 && unsureLayers.length === 0 ? (
                <span className="muted">○ {airWords ?? said('nothing on air')}</span>
              ) : (
                <>
                  {airingLayers.length > 0 && (
                    <>
                      {practised === null ? 'on air' : 'playing'}: <span className="pd-onair">● {airingLayers.map((l) => l.label).join(' · ')}</span>
                    </>
                  )}
                  {unsureLayers.length > 0 && (
                    <span className="pd-maybe-air" data-testid="live-cue-unsure">
                      {said('may be on air')}: ○ {unsureLayers.map((l) => l.label).join(' · ')}
                    </span>
                  )}
                  {upHereLayers.length > 0 && (
                    <span className="pd-up-here-part" data-testid="live-cue-up-here">
                      up, not live: <span className="pd-up-here">○ {upHereLayers.map((l) => l.label).join(' · ')}</span>
                    </span>
                  )}
                </>
              )}
            </span>
            {unordered && <UnorderedSends testId="unordered-sends" />}
            {/* Where TAKE sends the selection (C6, AC-16): the outputs, or this page only. */}
            <span className="pd-onair-line pd-target-line" data-testid="verb-target">
              {takeTarget}
            </span>
            <SpaceModeToggle mode={spaceMode} onChange={changeSpaceMode} testId="space-mode" />
            {/* Where graphics share a layer its room is always there, so nothing moves when it comes
                and goes (#4552). */}
            {clashes.size > 0 && (
              <span className="pd-onair-line pd-layer-meets" title={meetingSays?.title} data-testid="layer-meets">
                {meetingSays?.text}
              </span>
            )}
          </span>
        </div>
        <ClipClock store={serverPlayout} items={playoutItems} cues={cues} />
        </div>
        </div>

        {/* THE STATUS SLOT: the page's one-line answers (what a verb did, why a send failed, what
            a rundown edit did) in a box of FIXED height between the stage head and the control
            area, there whether or not anything is said. At the top of the control area these
            lines pushed the cue editor down when they came, back up when they went, and again
            when one wrapped - "the buttons and layout jump up and down because there's an error
            message" (owner, after three live streams). Two lines show; hover or focus opens the
            rest OVER the control area, so reading a long one moves nothing either. */}
        <div className="pd-status-slot" tabIndex={(note && !sub) || rundownNote ? 0 : undefined} data-testid="status-slot">
          <div className="pd-status-msgs">
            {!sub && wholeNote}
            {!sub && productionNote}
            <div ref={rundownFeedback} className="pd-rundown-feedback" />
            {!sub && removal && <RemovalQuestion ask={removal} cues={cues} graphicByPoolId={graphicByPoolId} items={playoutItems} onYes={() => void confirmRemoval()} onNo={() => authoring.setRemovalAsk(null)} />}
            {!sub && pressAsks}
          </div>
        </div>

        {/* THE CONTROL AREA, the ONE scroll container on this page (docs/PLAYOUT_DASHBOARD.md
            §2). Everything an operator edits lives in here - the cue editor, the
            actions, the controls panel and the activity log - and only this box scrolls, so
            the stage head above it and the rundown beside it never move. */}
        {board}
        <div className="pd-control-area" data-testid="control-area">
        {/* THE PIN STRIP first, under the monitors, whatever the panel below holds (AC-1). */}
        {pinStrip && <div className="pd-card-stack"><PanelBoundary name="pins">{pinStrip}</PanelBoundary></div>}
        <PanelBoundary name="control" resetKey={faultKey}>
        {lookOpen && (
          <ProductionLook
            look={panelLook}
            canActivate={!!panelLook || savedBrands.some((b) => b.id === show.brandId)}
            on={!!show.lookApplied}
            setOn={(on) => lookWrite(setShowLookApplied(show.id, on, on ? (lookToActivate(show, savedBrands) ?? panelLook ?? undefined) : undefined))}
            brands={savedBrands.map((b) => ({ id: b.id, name: b.name }))}
            brandId={show.brandId ?? null}
            pickBrand={(brandId) => {
              const saved = savedBrands.find((b) => b.id === brandId);
              if (saved) lookWrite(editShowLook(show.id, structuredClone(saved.brand), brandId));
            }}
            newerBrand={newerBrand}
            logoOn={!!show.lookLogo}
            setLogoOn={(on) => lookWrite(setShowLookLogo(show.id, on))}
            edit={(next) => lookWrite(editShowLook(show.id, next, null))}
            bundled={FONTS}
            weights={panelLook ? weightsFor(lookFontRef(panelLook), {}, lookPanelImported(panelLook, styleCtx.imported)) : []}
            reach={lookCounts?.reach ?? null}
            exceptions={lookCounts?.exceptions ?? lookExceptions(show)}
            clearExceptions={() => void history.write(() => clearStyleExceptions(show.id), 'Clear look exceptions')}
            onAir={Object.values(liveCue).filter((cueId) => cues.some((c) => c.id === cueId && isGraphicCue(c))).length}
            replacedOnAir={replacedFacesOnAir(show, poolTemplates, appliedLooks, Object.keys(liveCue).filter((g) => liveCue[g]))}
            replacedLogo={replacedLogoOnAir(show, appliedLooks, Object.keys(liveCue).filter((g) => liveCue[g]))}
            send={() => void sendLookToAir()}
            sending={lookSending}
            sent={lookSent}
            joinBundledOnly={!!panelLook?.customFont}
            lightPanel={!!panelLook && lightPanel(panelLook)}
            readOnly={!authoringAllowed}
            onClose={() => setLookOpen(false)}
          />
        )}
        {/* Sources' health and Pause live in the header's Data indicator (#2244); here only a held
            list with newer data waiting for the next Take, while it waits (home/SourcesLine). */}
        <DataWaitingNote show={show} onAir={{ live: liveCue, waits: programWaits }} />

        {/* A held folder row: its panel (home/FolderEditor), where a cue's editor would be. */}
        {selectedFolder &&
          (() => {
            const slot = folderSlot(playoutSettings, selectedFolder, { cues, items: playoutItems });
            const id = selectedFolder.id;
            return (
              <AccountAuthoringGate><FolderEditor
                key={`${show.id}:${id}`}
                folder={selectedFolder}
                members={heldMembers}
                items={playoutItems}
                air={folderStates[id]}
                misses={takeMisses}
                graphicsAir={!!hostedSlug}
                ability={playbackAbility}
                playoutSettings={playoutSettings}
                slot={'player' in slot ? slot : { channel: slot.channel, layer: slot.layer, set: selectedFolder.slot?.channel !== undefined || selectedFolder.slot?.layer !== undefined }}
                hasServerCue={cues.some(isServerCue)}
                takeBlocked={view.folderBlocked}
                addressOf={(c) => {
                  const item = playoutItemFor(c);
                  const g = graphicByPoolId.get(c.sourceId);
                  return isOgrafItem(item) ? ografPlaceName(item) || 'No place' : item ? addressOfItem(item) : g ? `L${graphicLayer(g)}` : '';
                }}
                onRename={(name, closing) => {
                  if (closing) {
                    // Account pause and teardown cannot await the history queue. Its history
                    // is discarded at this boundary; preserve the captured production's text.
                    const result = renameFolderChecked(show.id, id, name);
                    setShows(result.shows);
                    if (result.error) setRundownNote(`The folder was not saved: ${result.error}`);
                  } else void writeRundown(() => renameFolderChecked(show.id, id, name), 'Rename folder', 'The folder was not saved');
                }}
                onMode={(mode) => {
                  const r = setFolderMode(show.id, id, mode);
                  if (r.error) return r.error;
                  setOwnShows(r.shows);
                  return null;
                }}
                onEnd={(end) => setShows(setFolderPlayback(show.id, id, { end }))}
                onSlot={(patch) => setShows(setFolderPlayback(show.id, id, patch))}
                onDelay={(cueId, ms) => void writeRundown(() => setCueDelay(show.id, cueId, ms), 'Set delay', 'The delay was not saved')}
              /></AccountAuthoringGate>
            );
          })()}
        </PanelBoundary>

        {liveFirst && <PanelBoundary name="live">{liveBlock}</PanelBoundary>}

        <PanelBoundary name="editor" resetKey={faultKey}>
        {/* The editor. It edits the PREVIEW cue by default and says so; the switch points it at
            the cue already on air on that layer, where ✎ Update pushes edits live. */}
        {editingCue && poolGraphic && (
          <CueEditor
            show={show}
            setShows={setShows}
            poolGraphic={poolGraphic}
            designUpdate={designUpdate}
            editingCue={editingCue}
            draft={cueDraft}
            editingCueNo={editingCueNo}
            editingIsLive={editingIsLive}
            rehearsing={rehearsing}
            selectedCue={selectedCue}
            selectedCueStaged={selectedCueStaged}
            selectedGraphic={selectedGraphic}
            airCue={airCue}
            editTarget={editTarget}
            setEditTarget={setEditTarget}
            authoringAllowed={authoringAllowed}
            editDraft={editDraft}
            orderFor={orderFor}
            clearedCues={clearedCues}
            flushDraft={flushDraft}
            // The picture chosen a moment ago goes along, so it is saved first.
            setStaysOn={(on) => void flushDraft().then((ok) => { if (ok) void writeNow(() => setCueStaysOn(show.id, editingCue.id, on), 'Stays on', 'The change was not saved'); })}
            rundownHistory={history}
            saveOnBlur={cueDraft.blurred}
            updateLive={updateLive}
            hasUnsent={hasUnsent}
            unsentFields={unsentFields}
            keptStates={keptStates}
            listWaits={!!(editingIsLive && !view.disabled.retake && selectedGraphic && liveCue[selectedGraphic] && programWaits[selectedGraphic])}
            overflowKeys={overflowKeys}
            overflowSet={overflowSet}
            descriptors={descriptors}
            fieldGroups={fieldGroups}
            pickedFields={pickedFields}
            boundFields={boundFields}
            resolved={resolved}
            cueImages={cueImages}
            liveFirst={liveFirst}
            fieldsFolded={fieldsFolded}
            setFoldedFields={setFoldedFields}
            dataRows={dataRows}
            loadableRows={loadableRows}
            hasSides={hasSides}
            loadSide={loadSide}
            setLoadSide={setLoadSide}
            lastLoaded={lastLoaded}
            loadRow={loadRow}
            layerClash={layerClash}
            sharingLayer={sharingLayer}
            editedLayer={editedLayer}
            advancedOpen={advancedOpen}
            setAdvancedFor={setAdvancedFor}
            clashFix={clashFix}
            meeting={meetingSays?.title}
            layerPeers={layerPeersOf}
            sourceStatus={sourceStatus}
            fieldsOf={fieldsOf}
            onConnectPreview={(values) => setConnectPreview(values ? { graphic: poolGraphic.name, values } : null)}
            ownReader={ownReaderOf(poolGraphic)}
            candidate={candidateOf(editingCue)}
            unread={unreadReasonOf(editingCue, poolGraphic.name)}
            emptyOf={emptyOf}
            picker={candidatePicker(editingCue)}
            typed={typedSwitch(editingCue)}
            typedForm={typedFormOf(editingCue)}
            adjust={(() => {
              const g = graphicByPoolId.get(editingCue.sourceId);
              const state = adjustStateOf(editingCue);
              if (!g || !state) return null;
              const mine = (show.cues ?? []).filter((c) => c.sourceId === g.id);
              // Each row decides its scope (issue #3442). "Only this cue" means something only beside
              // another cue: a copy whose original is gone edits the graphic.
              const only = (row: AdjustRow) => mine.length > 1 && ownScope.has(scopeKey(editingCue.id, row));
              const scopes = adjustScopes(editingCue.adjust, { place: only('place'), style: only('style') });
              // The anchor is taken from the measurement as it stands at the press, not at this render,
              // and only for place and size, against the record the press writes: the graphic's own
              // anchor for its default, the fold for the cue's exception.
              const anchorFor = <P extends AdjustPatch>(patch: P) => {
                const now = adjustStateOf(editingCue) ?? state;
                const anchorOf = scopes.place === 'cue' ? now.eff : effectiveAdjust(latestShow.current?.graphics.find((x) => x.id === g.id)?.adjust, undefined);
                return withAnchor(anchorOf, now.m, frameOf(g), patch);
              };
              const nudges = () => {
                const now = adjustStateOf(editingCue) ?? state;
                return nudgeRange(now.eff, now.m, frameOf(g), stage);
              };
              const write = (patch: AdjustPatch, row: AdjustRow) => {
                const scope = scopes[row];
                const sent = row === 'place' ? patchWithin(anchorFor(patch), nudges()) : patch;
                writeAdjust(
                  () => (scope === 'cue' ? setCueAdjust(show.id, editingCue.id, sent) : setGraphicAdjust(show.id, g.id, sent)),
                  `Adjust ${g.name}`,
                );
              };
              const styleWrite = (patch: AdjustPatch) => write(patch, 'style');
              const others = mine.filter((c) => c.id !== editingCue.id).map((c) => c.adjust);
              return (
                <CueAdjust
                  cueId={editingCue.id}
                  graphicName={g.name}
                  cueCount={mine.length}
                  kept={keptWords(others)}
                  keptStyle={keptStyleWords(others)}
                  graphicAdjusted={g.adjust !== undefined}
                  scopes={scopes}
                  setOnlyThisCue={(row, on) => scopeOwn(editingCue.id, [row], on)}
                  measured={session.geometry as StorePart<unknown>}
                  stateOf={() => adjustStateOf(editingCue) ?? state}
                  measures={!isForeignGraphic(g.template)}
                  category={g.type}
                  open={adjustOpen}
                  setOpen={setAdjustOpen}
                  write={write}
                  step={(by) => {
                    const anchored = anchorFor({});
                    writeAdjust(() => stepAdjust(show.id, editingCue.id, scopes.place, by, anchored, nudges()), `Adjust ${g.name}`);
                  }}
                  reset={() => writeAdjust(() => setGraphicAdjust(show.id, g.id, null), `Reset ${g.name}`)}
                  stop={(row) => {
                    scopeOwn(editingCue.id, row ? [row] : ADJUST_ROWS, false);
                    writeAdjust(() => (row ? clearCueAdjustRow(show.id, editingCue.id, row) : setCueAdjust(show.id, editingCue.id, null)), `Reset ${g.name}`);
                  }}
                  promote={(row) => {
                    scopeOwn(editingCue.id, [row], false);
                    writeAdjust(() => promoteCueAdjust(show.id, editingCue.id, row), `Adjust ${g.name}`);
                  }}
                  style={(() => {
                    const template = templateForSavedGraphic(g, library);
                    const { css } = template;
                    const reach = styleReach(template);
                    const design: Record<string, string> = {};
                    for (const k of ['font-heading', 'font-numeric', ...COLOUR_VARS]) {
                      const v = getCssVariable(css, k);
                      if (v !== null) design[k] = v;
                    }
                    return {
                      reach,
                      artwork: g.type === 'imported-design',
                      package: isForeignGraphic(g.template),
                      imported: styleCtx.imported,
                      bundled: FONTS,
                      design,
                      asDesigned: (row: 'type' | 'colour') => styleWrite(asDesignedPatch(row, scopes.style, g.adjust, reach)),
                      designedFace: () => styleWrite({ font: asDesignedPatch('type', scopes.style, g.adjust, reach).font }),
                      pickFace: (next: FontRef, weight: string) => styleWrite(facePickPatch(next, weight, scopes.style, g.adjust, design, styleCtx.imported)),
                    };
                  })()}
                />
              );
            })()}
            endsRow={() => {
              const auto = readAuto(editingCue);
              const nextId = nextGraphicCue(cues, editingCue.id);
              const nextCue = nextId ? cues.find((c) => c.id === nextId) : undefined;
              const counting = !!selectedGraphic && cueArms[selectedGraphic]?.cue === editingCue.id;
              const nextHint = counting
                ? 'It is counting now: a new length or end applies from its next Take.'
                : !auto || !takesNext(auto.then)
                ? null
                : !nextCue
                  ? 'Nothing comes after this cue in the rundown, so Next cue has nothing to take.'
                  : auto.then === 'out-next' && cueGraphicName(nextCue) === selectedGraphic
                    ? `Next cue takes “${cueView(nextCue).label}”, on this same layer: its entrance cuts the Out short, and Next cue alone already replaces this one.`
                    : `Next cue takes “${cueView(nextCue).label}”.`;
              return (
                <CueEndsRow
                  key={editingCue.id}
                  auto={auto}
                  refused={
                    hostedSlug && armsServer === 'missing'
                      ? 'This production’s server does not keep timed cues yet, so here they air as manual cues.'
                      : null
                  }
                  nextHint={nextHint}
                  onChange={(next) => {
                    setShows(setCueAuto(show.id, editingCue.id, next));
                    // Made manual while it counts: the countdown goes too, as Manual's does. A new
                    // length or end applies from the next Take, which is when a cue is armed.
                    if (!next && selectedGraphic && cueArms[selectedGraphic]?.cue === editingCue.id) manualLane(selectedGraphic);
                  }}
                />
              );
            }}
            sounds={(editingView) => (
              <ProductionSounds
                key={`${show.id}:${poolGraphic.id}:${poolGraphic.type === 'picture' ? String(editingView.values.f0 ?? '') : 'graphic'}`}
                template={poolGraphic.template}
                config={poolGraphic.soundConfig}
                assets={show.graphics.flatMap(g=>g.soundConfig?.assets ?? [])}
                visual={poolGraphic.type === 'picture' ? `picture:${String(editingView.values.f0 ?? '')}` : 'graphic'}
                onSave={async (config,expected,source)=>{
                  // Through the rundown's history, so it is a step of Undo and never "changed elsewhere" (#5257).
                  let refused: string | null = null;
                  const saved = await history.write(() => {
                    const template = loadShows().find(s=>s.id === show.id)?.graphics.find(g=>g.id === poolGraphic.id)?.template;
                    const result = !template || template.js !== source.js || soundTopology(template) !== source.topology
                      ? { shows: loadShows(), error: 'The visual changed while the sound was preparing. Choose the trigger again.' }
                      : setGraphicSounds(show.id,poolGraphic.id,config,expected);
                    refused = result.error;
                    return result;
                  }, 'Edit sounds');
                  if (!saved) throw new Error(refused ?? 'The sound was not saved. Try again.');
                }}
              />
            )}
          />
        )}

        {/* A cue over the PLAYOUT SERVER'S OWN LIBRARY: its editor (home/ServerCueEditor). */}
        {editingCue && isOgrafItem(selectedPlayoutItem) && (
          <DraftView key={editingCue.id} draft={cueDraft} cue={editingCue}>{(editingView) => (
          <OgrafCueEditor
            item={selectedPlayoutItem}
            cue={editingCue}
            view={editingView}
            live={editingIsLive ? serverOnAir[selectedPlayoutItem.id] : undefined}
            cueNo={editingCueNo}
            settings={playoutSettings}
            items={playoutItems}
            sharing={cues.filter((c) => c.sourceId === selectedPlayoutItem.id)}
            held={ografMoveRefusal(serverOwnership, selectedPlayoutItem, cues)}
            takeBlocked={editingCue.id === selectedCue?.id ? selectedTakeBlocked : takeBlockerFor(editingCue)}
            form={typedFormOf(editingCue)}
            onUpdate={() => void updateLive()}
            onEdit={editDraft}
            onPlace={(place) => void writeRundown(() => placeOgraf(selectedPlayoutItem, place), 'Change where it plays')}
            onUpdateFields={(manifest) => void writeRundown(() => setOgrafManifest(show.id, selectedPlayoutItem.id, manifest), 'Update fields')}
          />
          )}</DraftView>
        )}
        {editingCue && selectedPlayoutItem && !isOgrafItem(selectedPlayoutItem) && (
          <DraftView key={editingCue.id} draft={cueDraft} cue={editingCue}>{(editingView) => (
          <ServerCueEditor
            showId={show.id}
            item={selectedPlayoutItem}
            cue={editingCue}
            view={editingView}
            live={editingIsLive}
            offProgram={!!serverOnAir[selectedPlayoutItem.id]?.offProgram}
            cueNo={editingCueNo}
            bridgeStatus={bridgeStatus}
            adapterActive={!cueServerOff(editingCue)}
            ability={cueServerOff(editingCue) ? null : playbackAbility}
            playoutSettings={playoutSettings}
            takeBlocked={editingCue.id === selectedCue?.id ? selectedTakeBlocked : takeBlockerFor(editingCue)}
            playNext={playNextFor(editingCue)}
            through={(() => {
              const place = throughRoleOf(editingCue);
              return place ? { folderName: folderName(place.folder), slot: folderSlotOf(place.folder), role: place.role } : null;
            })()}
            onEdit={editDraft}
            onTransport={onVerb}
            onEnding={
              // A Play-through folder sets its clips' endings, the last one's too: it applies at the next Take.
              editingIsLive && !throughRoleOf(editingCue) && changesEndingOnAir(playbackAbility, selectedPlayoutItem)
                ? (end, fade) => void changeLiveEnding(editingCue, end, fade)
                : undefined
            }
            setShows={setShows}
            trimBreaks={(trim) => trimBreaks(takeContext, editingCue.id, trim)}
            loudnessTarget={show.loudnessTarget}
          />
          )}</DraftView>
        )}

        {/* A device cue nobody has tested (docs/work-specs/agent-whole-show/spec.md L2): its editor holds the
            message in the open, and only its Send test sends it. */}
        {deviceCueLocked && practised === null && (
          <p className="pd-unsent-note" data-testid="cue-locked">
            Locked until you test it or allow it. Send test sends it to the real device once{deviceCueLocked.length > 1 ? ', and Send On Out test its On Out' : ''}.
          </p>
        )}

        {/* An HTTP cue: one request to a device, never on air (home/HttpCueEditor). */}
        {deviceCue && httpControlOf(deviceCue) && (
          <HttpCueEditor
            key={deviceCue.id}
            show={show}
            cue={deviceCue}
            cueNo={editingCueNo}
            takeBlocked={deviceCueLocked ? testBlocker(deviceCue, show.oscDestinations, bridgePaired(playoutSettings)) : takeBlockerFor(deviceCue)}
            rehearsing={!hostedSlug}
            playoutSettings={playoutSettings}
            timers={BRIDGE_IO}
            onSendTest={practised === null ? (cue) => void sendTest(cue) : undefined}
            writeRundown={writeDeviceCue}
            pendingRef={oscPending}
          />
        )}

        {/* A MIDI cue: one message to a device, never on air (home/MidiCueEditor). */}
        {deviceCue && midiControlOf(deviceCue) && (
          <MidiCueEditor
            key={deviceCue.id}
            show={show}
            cue={deviceCue}
            cueNo={editingCueNo}
            takeBlocked={deviceCueLocked ? testBlocker(deviceCue, show.oscDestinations, bridgePaired(playoutSettings)) : takeBlockerFor(deviceCue)}
            rehearsing={!hostedSlug}
            playoutSettings={playoutSettings}
            timers={BRIDGE_IO}
            onSendTest={practised === null ? (cue) => void sendTest(cue) : undefined}
            writeRundown={writeDeviceCue}
            pendingRef={oscPending}
          />
        )}

        {/* A Companion cue: one button of Bitfocus Companion, never on air (home/CompanionCueEditor). */}
        {deviceCue && companionControlOf(deviceCue) && (
          <CompanionCueEditor
            key={deviceCue.id}
            show={show}
            cue={deviceCue}
            cueNo={editingCueNo}
            takeBlocked={deviceCueLocked ? testBlocker(deviceCue, show.oscDestinations, bridgePaired(playoutSettings)) : takeBlockerFor(deviceCue)}
            warning={companionWarning(deviceCue, companionLooks)?.text ?? null}
            rehearsing={!hostedSlug}
            playoutSettings={playoutSettings}
            onSendTest={practised === null ? (cue) => void sendTest(cue) : undefined}
            writeRundown={writeDeviceCue}
            pendingRef={oscPending}
          />
        )}

        {/* An OBS scene cue: one scene change in OBS, never on air (home/ObsSceneCueEditor). */}
        {deviceCue && obsSceneControlOf(deviceCue) && (
          <ObsSceneCueEditor
            key={deviceCue.id}
            show={show}
            cue={deviceCue}
            cueNo={editingCueNo}
            takeBlocked={deviceCueLocked ? testBlocker(deviceCue, show.oscDestinations, bridgePaired(playoutSettings)) : takeBlockerFor(deviceCue)}
            rehearsing={!hostedSlug}
            look={obsLook.look}
            paired={bridgePaired(playoutSettings)}
            onRefresh={obsLook.again}
            onSendTest={practised === null ? (cue) => void sendTest(cue) : undefined}
            writeRundown={writeDeviceCue}
            pendingRef={oscPending}
          />
        )}

        {/* A cue that waits for its clip or sound file (home/WantedFileEditor). */}
        {editingCue && readWanted(editingCue.control) && (
          <WantedFileEditor
            key={editingCue.id}
            show={show}
            cue={editingCue}
            cueNo={editingCueNo}
            canChoose={vmixOn ? vmixMediaReady : casparOn && playoutConfigured(playoutSettings)}
            onChoose={practised === null ? () => fillingRef.current?.(editingCue) : undefined}
            writeRundown={writeRundown}
          />
        )}
        {/* An OSC cue: one message to a device, never on air (home/OscCueEditor). A cue this build
            cannot read shows there read-only. */}
        {deviceCue && isControlCue(deviceCue) && !readWanted(deviceCue.control) && !httpControlOf(deviceCue) && !midiControlOf(deviceCue) && !companionControlOf(deviceCue) && !obsSceneControlOf(deviceCue) && (
          <OscCueEditor
            key={deviceCue.id}
            show={show}
            cue={deviceCue}
            cueNo={editingCueNo}
            setShows={setShows}
            takeBlocked={deviceCueLocked ? testBlocker(deviceCue, show.oscDestinations, bridgePaired(playoutSettings)) : takeBlockerFor(deviceCue)}
            rehearsing={!hostedSlug}
            playoutSettings={playoutSettings}
            timers={BRIDGE_IO}
            onSendTest={practised === null ? (cue, which) => void sendTest(cue, which) : undefined}
            setNote={setNote}
            writeRundown={writeDeviceCue}
            pendingRef={oscPending}
          />
        )}

        {editingCue && <CueAccentControl key={`${show.id}:${editingCue.id}`} show={show} cue={editingCue} setShows={setShows} writeNow={writeNow} onPreview={color => setAccentPreview(color ? { productionId: show.id, cueId: editingCue.id, color } : null)} fallback={cueColor(undefined, show.graphicColors?.[editingCue.sourceId], selectedPlayoutItem && !selectedVmix && !isOgrafItem(selectedPlayoutItem) ? routeColor(show.rundownColors, throughRoleOf(editingCue) ? Number(folderSlotOf(throughRoleOf(editingCue)!.folder).split('-')[0]) : channelOf(playoutSettings, selectedPlayoutItem)) : graphicsRouteColor(show.rundownColors, playoutConfigured(playoutSettings) ? playoutSettings.channel : undefined))} />}
        </PanelBoundary>
        {!liveFirst && <PanelBoundary name="live">{liveBlock}</PanelBoundary>}

        {!inStudio && <PanelBoundary name="practice"><PracticeList show={show} /></PanelBoundary>}
        <PanelBoundary name="log"><ActionLog entries={wireLog} published={!!hostedSlug && backendConfigured} onSave={user && hostedSlug && backendConfigured ? () => saveAsRun(show, asRunNames) : undefined} /></PanelBoundary>
        </div>
      </section>

      <PanelBoundary name="rundown">
      <CueRundown
        loadingGraphics={loadingGraphics}
        offOutputs={offOutputs}
        offlineItems={offlineItems}
        pinnedGraphics={pinned}
        onPin={onePin}
        pinnedItems={pinnedItemsOf(show.profile)}
        onPinItem={writePinItem}
        takeValues={takeValuesOf}
        emptyOf={emptyOf}
        typedSummaryOf={(cue) => typedSummaries.get(cue.id) ?? null}
        accentPreview={accentPreview?.productionId === show.id ? accentPreview : null}
        onAccentPreview={(cueId, color) => setAccentPreview(color ? { productionId: show.id, cueId, color } : null)}
        show={show}
        sourceStatus={sourceStatus}
        cues={cues}
        rundown={rundown}
        graphicByPoolId={graphicByPoolId}
        library={designLibrary}
        playoutSettings={playoutSettings}
        liveCue={liveCue}
        started={started}
        takenAt={graphicTakenAt}
        casparOn={casparOn}
        vmixOn={vmixOn}
        vmixMediaReady={vmixMediaReady}
        vmixMediaRev={vmixMediaRev}
        unsentOnAir={unsentOnAir}
        serverOwnership={serverOwnership}
        serverTiming={serverPlayout.timing}
        selectedCueId={selectedCue?.id ?? null}
        previewCueId={previewCue?.id ?? null}
        selectedGraphicId={poolGraphic?.id ?? null}
        heldFolderRowId={selectedFolder ? (selectedFolderRow?.rowId ?? null) : null}
        heldFolderId={selectedFolder?.id ?? null}
        cursorRowId={cursorRow}
        range={range}
        cutIds={cutIds}
        folderAir={folderStates}
        takeMisses={takeMisses}
        oscMarks={oscMarkMap}
        companionLooks={companionLooks}
        obsLook={obsLook.look}
        oscOwed={oscOwed}
        cueArms={timedCues ? cueArms : null}
        toggleHold={toggleHold}
        manualLane={manualLane}
        stepNext={stepNext}
        rundownNote={rundownNote}
        feedbackTarget={rundownFeedback}
        clashes={clashes}
        meeting={meetingSays}
        layerPeers={layerPeersOf}
        sceneClash={scenesOfGraphic.size > 0 ? (graphic) => (scenesOfGraphic.has(graphic) ? crossSceneLayerMates(graphic, layerPeersOf(graphic), (g) => scenesOfGraphic.get(g) ?? null) : []) : undefined}
        offstage={!!sub}
        draft={cueDraft}
        cueGraphicName={cueGraphicName}
        playoutItemFor={playoutItemFor}
        folderSlotOf={folderSlotOf}
        throughRoleOf={throughRoleOf}
        selectCue={selectCue}
        clickRow={clickRow}
        mustShow={mustShowCue}
        clearRange={() => setRangeIds([])}
        onLayerRepair={openLayerRepair}
        removeCue={removeCue}
        removeCues={removeCues}
        removeGraphic={removeGraphic}
        removalAsks={removalAsks}
        newFolder={newFolder}
        newEmptyFolder={newEmptyFolder}
        onOnlyPressed={(cueIds, on) => void writeRundown(() => setOnlyPressed(show.id, cueIds, on), 'Only when pressed')}
        writeRundown={writeRundown}
        writeNow={writeNow}
        duplicateCues={duplicateCues}
        importSheet={importSheet}
        fillingRef={fillingRef}
        fillFile={(cueId, item, output) => writeRundown(() => fillWantedFile(show.id, cueId, item, { output }), 'Choose file', 'The file was not chosen')}
        takeOutOfFolders={takeOutOfFolders}
        removeFolder={removeFolderOf}
        obsScenes={
          show.obsScenes
            ? {
                setScene: (folderId, on) => void writeRundown(() => setFolderObsScene(show.id, folderId, on), on ? 'Make OBS scene' : 'Not an OBS scene', 'The folder was not saved'),
                setShared: (folderId, on) => void writeRundown(() => setFolderObsShared(show.id, folderId, on), on ? 'Make shared collection' : 'Not a shared collection', 'The folder was not saved'),
                setRole: (graphicId, role) => void writeRundown(() => setGraphicSceneRole(show.id, graphicId, role), role === 'on-demand' ? 'On demand' : 'Base graphic', 'The role was not saved'),
                setAlsoIn: (cueId, sceneId, on) => void writeRundown(() => setCueAlsoInScene(show.id, cueId, sceneId, on), on ? 'Also in scene' : 'Out of scene', 'The scene was not saved'),
                copyLink: copySceneLink,
                copied: copied?.startsWith('scene:') ? copied.slice(6) : null,
              }
            : null
        }
        reviewLocked={() => setLockedOpen(true)}
        moveRundown={moveRundown}
        toggleFolder={toggleFolder}
        setRundownNote={setRundownNote}
        uploadPictures={uploadPictures}
        openCueBook={practised === null ? () => setCueBookOpen(true) : undefined}
        refreshRundown={refreshRundown}
        refreshing={refreshingRundown}
        setShows={setOwnShows}
      />
      </PanelBoundary>
      </>)}
      {exportOpen && <PanelBoundary name="dialog" note={DIALOG_FAULT}><ProductionExportDialog show={show} onClose={() => setExportOpen(false)} /></PanelBoundary>}
      {linksOpen && (
        <PanelBoundary name="dialog" note={DIALOG_FAULT}>
        <ProductionLinksDialog
          joinUrl={joinUrl}
          interactionHref={routeHash({ view: 'production', id: show.id, sub: 'audience' })}
          presenterUrl={presenterUrl}
          copied={copied === 'output' || copied === 'join' || copied === 'presenter' ? copied : null}
          onCopy={copy}
          onClose={() => setLinksOpen(false)}
        />
        </PanelBoundary>
      )}
      {lockedOpen && (
        <PanelBoundary name="dialog" note={DIALOG_FAULT}>
          <LockedCuesDialog
            show={show}
            allow={(seen) => writeRundown(() => allowLockedCues(show.id, seen), seen.length === 1 ? 'Allow cue' : 'Allow cues', 'Allowing the cues was not saved')}
            onClose={() => setLockedOpen(false)}
          />
        </PanelBoundary>
      )}
      {normalizeOpen && (
        <PanelBoundary name="dialog" note={DIALOG_FAULT}>
        <NormalizeAllDialog
          show={show}
          settings={playoutSettings}
          onAir={Object.keys(serverOnAir).length}
          write={(mutation, label) => history.write(mutation, label)}
          setShows={setShows}
          onClose={() => setNormalizeOpen(false)}
        />
        </PanelBoundary>
      )}
      {cueBookOpen && (
        <PanelBoundary name="dialog" note={DIALOG_FAULT}>
          <CueBookDialog
            show={show}
            air={bookAir}
            fresh={savedShow}
            write={(mutation) => writeRundown(mutation, 'Cues from a spreadsheet', 'The cues were not changed')}
            wrote={(changes) => choseRow(changes.map((c) => [c.id, c.values]))}
            note={setRundownNote}
            hosted={!!hostedSlug && !autoPublish.active}
            onClose={() => setCueBookOpen(false)}
          />
        </PanelBoundary>
      )}
      {viewOpen && (
        <ViewSettingsDialog picture={picture} onClose={() => setViewOpen(false)} onPicture={(offer) => {
          offerPicture(offer);
          setPicture(offer);
        }} />
      )}
      {keysOpen && (
        <PanelBoundary name="dialog" note={DIALOG_FAULT}>
          <KeysDialog show={show} pages={!!dashboard} onClose={() => setKeysOpen(false)}
            write={authoringAllowed ? (mutation) => writeRundown(mutation, 'Keyboard shortcut', 'The shortcut was not saved') : undefined} />
        </PanelBoundary>
      )}
      {playoutSettingsOpen && inStudio && (
        <PanelBoundary name="dialog" note={DIALOG_FAULT}>
        <PlayoutSettingsDialog
          show={show}
          casparOn={casparOn}
          vmixOn={vmixOn}
          ografShown={ografShown}
          ografHeld={() => ografServerRefusal(serverPlayout.ownership.get(), loadShows().find((s) => s.id === show.id)?.cues ?? cues, pageClock())}
          canPutOutputOnAir={() => pageCanDispatch() && !!currentProductionPlayout(show.id, legacyCasparActivity, accountCaspar ?? null, 'casparcg')}
          outputUrl={managedOutputUrl}
          onOutputOnAir={(result, target) => onAirChanged('air', result, target)}
          obsScenes={show.obsScenes ? { outputUrl, wholeUrl: browserOutputUrl, copied, onCopy: copy, onTemplate: downloadEmbed } : null}
          onClose={() => {
            setPlayoutSettingsOpen(false);
            setPlayoutSettingsRev((n) => n + 1);
            setPlayoutIsConfigured(playoutConfigured(loadPlayoutSettings()));
          }}
        />
        </PanelBoundary>
      )}
    </ProductionShell>,
  );
}
