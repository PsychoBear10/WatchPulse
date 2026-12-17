import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RotateCcw, X } from 'lucide-react';
import { DeleteConfirmModal } from './components/modals/DeleteConfirmModal';
import { ExportModal } from './components/modals/ExportModal';
import { ImportModal } from './components/modals/ImportModal';
import { ModelEditorModal } from './components/modals/ModelEditorModal';
import { RecyclingBinModal } from './components/modals/RecyclingBinModal';
import { ReleaseNotesModal } from './components/modals/ReleaseNotesModal';
import { ScheduleMatrixModal } from './components/modals/ScheduleMatrixModal';
import { SettingsModal, SettingsTab } from './components/modals/SettingsModal';
import { TierManagerModal } from './components/modals/TierManagerModal';
import { FloatingAuraBackground } from './components/common/FloatingAuraBackground';
import { TopNav } from './components/TopNav';
import { DataGridView } from './components/views/DataGridView';
import { KanbanView } from './components/views/KanbanView';
import { HomeView } from './components/views/HomeView';
import { LiveMonitorView } from './components/views/LiveMonitorView';
import { LocalVaultView } from './components/views/LocalVaultView';
import { PipWindowView } from './components/views/PipWindowView';
import { RapidSorterView } from './components/views/RapidSorterView';
import { AppProvider, useAppStore } from './store/useAppStore';
import { ActiveView, ModelRecord } from './types/models';
import { desktopBridge } from './services/bridge';

const ACTIVE_VIEW_TELEMETRY_FEATURE: Record<ActiveView, string> = {
  home: 'home',
  live: 'liveMonitor',
  sorter: 'rapidSorter',
  kanban: 'kanban',
  grid: 'dataGrid',
  vault: 'vault',
};

const StudioShell: React.FC = () => {
  const {
    data,
    isLoaded,
    toasts,
    dismissToast,
    updateSettings,
    deleteModels,
    bulkUpdateModels,
    updateInfo,
    appInfo,
    isCheckingUpdates,
    checkForUpdates,
  } = useAppStore();

  const [activeView, setActiveView] = useState<ActiveView>('home');
  const [importOpen, setImportOpen] = useState(false);
  const [tierManagerOpen, setTierManagerOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [scheduleMatrixOpen, setScheduleMatrixOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [activeLiveModelId, setActiveLiveModelId] = useState<string | null>(null);
  const [backgroundStageEnabled, setBackgroundStageEnabled] = useState(false);
  const [returnStageNonce, setReturnStageNonce] = useState(0);
  const [vaultModelFilter, setVaultModelFilter] = useState<string | null>(null);
  const [returnViewFromLive, setReturnViewFromLive] = useState<ActiveView | null>(
    null
  );
  const [pendingDeleteModels, setPendingDeleteModels] = useState<ModelRecord[]>([]);

  useEffect(() => {
    if (activeView !== 'live' && returnViewFromLive) {
      setReturnViewFromLive(null);
    }
  }, [activeView, returnViewFromLive]);

  useEffect(() => {
    if (isLoaded) {
      desktopBridge.markTelemetryFeature(ACTIVE_VIEW_TELEMETRY_FEATURE[activeView]);
    }
  }, [activeView, isLoaded]);

  useEffect(() => {
    const applyGpuDegraded = (degraded: boolean) => {
      if (degraded) {
        document.documentElement.setAttribute('data-gpu-degraded', 'true');
      } else {
        document.documentElement.removeAttribute('data-gpu-degraded');
      }
    };
    void desktopBridge.getGpuDegradedStatus().then(applyGpuDegraded).catch(() => {});
    return desktopBridge.onGpuDegradedChanged(applyGpuDegraded);
  }, []);

  const backgroundStageModel: ModelRecord | null =
    backgroundStageEnabled && activeLiveModelId
      ? data.models.find((m) => m.id === activeLiveModelId) ?? null
      : null;

  useEffect(() => {
    if (backgroundStageEnabled && !backgroundStageModel) {
      setBackgroundStageEnabled(false);
    }
  }, [backgroundStageEnabled, backgroundStageModel]);

  const editingModel: ModelRecord | null = editingModelId
    ? data.models.find((m) => m.id === editingModelId) ?? null
    : null;

  const hasOpenModal =
    importOpen ||
    tierManagerOpen ||
    exportOpen ||
    trashOpen ||
    scheduleMatrixOpen ||
    settingsOpen ||
    releaseNotesOpen ||
    Boolean(editingModel) ||
    pendingDeleteModels.length > 0;

  const openSettings = (tab: SettingsTab = 'general') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  const openBlendedLiveView = (model: ModelRecord, fromView: ActiveView) => {
    setActiveLiveModelId(model.id);
    setReturnViewFromLive(fromView);
    setActiveView('live');
  };

  const openTriageDefault = () => {
    setReturnViewFromLive(null);
    updateSettings({ deckSourceFilter: '__due__' });
    setActiveView('sorter');
  };

  const initialDeckResetDoneRef = useRef(false);
  useEffect(() => {
    if (!isLoaded || initialDeckResetDoneRef.current) return;
    initialDeckResetDoneRef.current = true;
    if (data.settings.deckSourceFilter !== '__due__') {
      updateSettings({ deckSourceFilter: '__due__' });
    }
  }, [data.settings.deckSourceFilter, isLoaded, updateSettings]);

  const requestDeleteModels = (targets: ModelRecord[]) => {
    if (targets.length === 0) return;
    if (!data.settings.confirmDelete) {
      deleteModels(targets.map((m) => m.id));
      return;
    }
    setPendingDeleteModels(targets);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'h' || key === '0') {
        e.preventDefault();
        setReturnViewFromLive(null);
        setActiveView('home');
      } else if (key === '1') {
        e.preventDefault();
        setReturnViewFromLive(null);
        setActiveView('live');
      } else if (key === '2') {
        e.preventDefault();
        openTriageDefault();
      } else if (key === '3') {
        e.preventDefault();
        setReturnViewFromLive(null);
        setActiveView('kanban');
      } else if (key === '4') {
        e.preventDefault();
        setReturnViewFromLive(null);
        setActiveView('grid');
      } else if (key === '5') {
        e.preventDefault();
        setReturnViewFromLive(null);
        setVaultModelFilter(null);
        setActiveView('vault');
      } else if (!hasOpenModal && key === 'i') {
        e.preventDefault();
        setImportOpen(true);
      } else if (!hasOpenModal && key === 'e') {
        e.preventDefault();
        setExportOpen(true);
      } else if (!hasOpenModal && key === 't') {
        e.preventDefault();
        setTierManagerOpen(true);
      } else if (!hasOpenModal && key === 'm') {
        e.preventDefault();
        setScheduleMatrixOpen((prev) => !prev);
      } else if (hasOpenModal && key === 'm' && scheduleMatrixOpen) {
        e.preventDefault();
        setScheduleMatrixOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasOpenModal, scheduleMatrixOpen]);

  if (!isLoaded) {
    return (
      <div className="h-full flex items-center justify-center bg-canvas text-slate-400 text-xs">
        Loading WatchPulse workspace...
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-canvas text-slate-100 overflow-hidden relative">
      {/* Live Floating Aura Background (Atmospheric Cyber Cyan, Azure & Violet Glow) */}
      <FloatingAuraBackground />

      <TopNav
        activeView={activeView}
        onChangeView={(view) => {
          if (view !== 'live') {
            setReturnViewFromLive(null);
            setReturnStageNonce(0);
          }
          if (view === 'vault') {
            setVaultModelFilter(null);
          }
          if (view === 'sorter') {
            openTriageDefault();
            return;
          }
          setActiveView(view);
        }}
        backgroundStageModel={
          backgroundStageModel
            ? {
                id: backgroundStageModel.id,
                username: backgroundStageModel.username,
                displayName:
                  backgroundStageModel.displayName || backgroundStageModel.username,
              }
            : null
        }
        onReturnToBackgroundStage={() => {
          setReturnStageNonce((n) => n + 1);
          setActiveView('live');
        }}
        onStopBackgroundStage={() => setBackgroundStageEnabled(false)}
        onOpenReleaseNotes={() => setReleaseNotesOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        onOpenTrash={() => setTrashOpen(true)}
        onOpenSettings={() => openSettings('general')}
      />

      <main className="flex-1 flex flex-col min-h-0 overflow-hidden relative z-[1] isolate">
        {activeView === 'sorter' && (
          <RapidSorterView
            hasOpenModal={hasOpenModal}
            onOpenImport={() => setImportOpen(true)}
            onOpenTierManager={() => setTierManagerOpen(true)}
            onOpenDataGrid={() => setActiveView('grid')}
            onOpenVisualBoard={() => setActiveView('kanban')}
            onSilentPreview={(model) => openBlendedLiveView(model, 'sorter')}
            onEditModel={(model) => setEditingModelId(model.id)}
            onRequestDelete={requestDeleteModels}
          />
        )}
        {activeView === 'kanban' && (
          <KanbanView
            onEditModel={(model) => setEditingModelId(model.id)}
            onSilentPreview={(model) => openBlendedLiveView(model, 'kanban')}
            onOpenImport={() => setImportOpen(true)}
            onOpenTriageDeck={openTriageDefault}
            onOpenDataGrid={() => setActiveView('grid')}
            onRequestDelete={requestDeleteModels}
            onJumpToDeckForTier={(tierId) => {
              updateSettings({ deckSourceFilter: tierId });
              setActiveView('sorter');
            }}
          />
        )}
        {activeView === 'grid' && (
          <DataGridView
            onEditModel={(model) => setEditingModelId(model.id)}
            onSilentPreview={(model) => openBlendedLiveView(model, 'grid')}
            onOpenImport={() => setImportOpen(true)}
            onOpenRapidSorter={openTriageDefault}
            onOpenVisualBoard={() => setActiveView('kanban')}
            onRequestDelete={requestDeleteModels}
          />
        )}
        {(activeView === 'live' || Boolean(backgroundStageModel)) && (
          <div
            aria-hidden={activeView !== 'live'}
            className={
              activeView === 'live'
                ? 'flex-1 flex flex-col min-h-0 overflow-hidden'
                : 'fixed inset-0 opacity-0 pointer-events-none -z-10 flex flex-col overflow-hidden'
            }
          >
            <LiveMonitorView
              selectedModelId={activeLiveModelId}
              onSelectModel={setActiveLiveModelId}
              backgroundStageEnabled={backgroundStageEnabled}
              onSetBackgroundStage={setBackgroundStageEnabled}
              forceStageNonce={returnStageNonce}
              onConsumeForceStage={() => setReturnStageNonce(0)}
              onEditModel={(model) => setEditingModelId(model.id)}
              onOpenTierManager={() => setTierManagerOpen(true)}
              onOpenImport={() => setImportOpen(true)}
              onOpenScheduleMatrix={() => setScheduleMatrixOpen(true)}
              onJumpToResortDue={() => {
                updateSettings({ deckSourceFilter: '__due__' });
                setActiveView('sorter');
              }}
              returnLabel={
                returnViewFromLive === 'home'
                  ? 'Back to Home'
                  : returnViewFromLive === 'sorter'
                    ? 'Back to Triage'
                    : returnViewFromLive === 'kanban'
                      ? 'Back to Board'
                      : returnViewFromLive === 'grid'
                        ? 'Back to Grid'
                        : null
              }
              onReturnBack={
                returnViewFromLive
                  ? () => {
                      const dest = returnViewFromLive;
                      setReturnViewFromLive(null);
                      setActiveView(dest);
                    }
                  : undefined
              }
            />
          </div>
        )}
        {activeView === 'home' && (
          <HomeView
            onOpenCaseFile={(modelId) => setEditingModelId(modelId)}
            onOpenStage={(model) => openBlendedLiveView(model, 'home')}
            onOpenVault={(username) => {
              setVaultModelFilter(username);
              setActiveView('vault');
            }}
            onAddModel={() => setImportOpen(true)}
          />
        )}

        {activeView === 'vault' && (
          <LocalVaultView
            initialModelUsername={vaultModelFilter}
            onClearInitialModel={() => setVaultModelFilter(null)}
            onOpenDvrSettings={() => openSettings('live')}
            onOpenModelCaseFile={(username) => {
              const target = data.models.find(
                (m) => m.username.toLowerCase() === username.toLowerCase()
              );
              if (target) setEditingModelId(target.id);
            }}
          />
        )}
      </main>

      {/* Modals */}
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <TierManagerModal
        open={tierManagerOpen}
        onClose={() => setTierManagerOpen(false)}
      />
      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />
      <RecyclingBinModal open={trashOpen} onClose={() => setTrashOpen(false)} />
      <ScheduleMatrixModal
        open={scheduleMatrixOpen}
        onClose={() => setScheduleMatrixOpen(false)}
        onSelectModel={(id) => {
          setReturnViewFromLive(activeView !== 'live' ? activeView : null);
          setActiveLiveModelId(id);
          setReturnStageNonce((n) => n + 1);
          setActiveView('live');
        }}
      />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initialTab={settingsTab}
        onOpenReleaseNotes={() => {
          setSettingsOpen(false);
          setReleaseNotesOpen(true);
        }}
      />
      <ReleaseNotesModal
        open={releaseNotesOpen}
        onClose={() => setReleaseNotesOpen(false)}
        updateInfo={updateInfo}
        currentVersion={appInfo?.version || ''}
        isCheckingUpdates={isCheckingUpdates}
        onCheckAgain={() => void checkForUpdates(true)}
      />
      <ModelEditorModal
        model={editingModel}
        onClose={() => setEditingModelId(null)}
        onRequestDelete={requestDeleteModels}
        onOpenVaultForModel={(username) => {
          setEditingModelId(null);
          setVaultModelFilter(username.toLowerCase());
          setActiveView('vault');
        }}
        onOpenStageForModel={(targetModel) => {
          setEditingModelId(null);
          openBlendedLiveView(targetModel, activeView);
        }}
        stepperPosition={
          editingModel && data.models.length > 1
            ? {
                index: Math.max(
                  0,
                  data.models.findIndex((m) => m.id === editingModel.id)
                ),
                total: data.models.length,
              }
            : null
        }
        onStepModel={(dir) => {
          if (!editingModel || data.models.length <= 1) return;
          const idx = data.models.findIndex((m) => m.id === editingModel.id);
          if (idx < 0) return;
          const nextIdx = (idx + dir + data.models.length) % data.models.length;
          setEditingModelId(data.models[nextIdx].id);
        }}
      />
      <DeleteConfirmModal
        models={pendingDeleteModels}
        onClose={() => setPendingDeleteModels([])}
        onConfirmRecycle={(ids) => deleteModels(ids)}
        onConfirmArchiveToTier={(ids, tierId) =>
          bulkUpdateModels(ids, { tierId })
        }
      />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm">
          {toasts.map((toast) => {
            const toneClass =
              toast.tone === 'success'
                ? 'border-emerald-500/40 bg-[#101C18]'
                : toast.tone === 'warning'
                  ? 'border-amber-500/40 bg-[#1B160F]'
                  : toast.tone === 'error'
                    ? 'border-rose-500/40 bg-[#1D1014]'
                    : 'border-indigo-500/35 bg-[#121622]';

            return (
              <div
                key={toast.id}
                className={`animate-toast-in flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border shadow-xl text-xs text-slate-100 ${toneClass}`}
              >
                <span>{toast.message}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {toast.undoAction && (
                    <button
                      type="button"
                      onClick={() => {
                        toast.undoAction?.();
                        dismissToast(toast.id);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] font-medium"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Undo
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface AppErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-full flex items-center justify-center bg-[#090B10] text-slate-100 p-6">
          <div className="max-w-md w-full p-6 rounded-2xl bg-[#11141D] border border-rose-500/35 space-y-4 text-center">
            <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto" />
            <h2 className="text-base font-semibold text-white">
              WatchPulse encountered a rendering error
            </h2>
            <p className="text-xs text-slate-400 break-words">
              {this.state.error.message}
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                Recover Workspace
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const urlParams =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : null;
  const isPip =
    urlParams?.get('pip') === '1' || urlParams?.get('pip') === 'true';
  const pipUsername = urlParams?.get('username') || '';
  const pipMuted = urlParams?.get('muted') === '1';
  const pipVideoOnly = urlParams?.get('videoOnly') !== '0';
  const pipEmbedTemplate = urlParams?.get('embedTemplate') || undefined;

  if (isPip && pipUsername) {
    return (
      <AppErrorBoundary>
        <PipWindowView
          username={pipUsername}
          initialMuted={pipMuted}
          initialVideoOnly={pipVideoOnly}
          embedTemplate={pipEmbedTemplate}
        />
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary>
      <AppProvider>
        <StudioShell />
      </AppProvider>
    </AppErrorBoundary>
  );
}

export default App;
