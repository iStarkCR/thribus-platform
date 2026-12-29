import { useEffect, useRef } from 'react';
import { HashRouter, Routes, Route, useNavigate } from 'react-router-dom';
import { onDeepLink, onMainRoute, onNotificationClick, checkForUpdates, installExternalLinkHandler, isMacApp, isMainWindow } from '@/lib/native';
import { AppLayout } from '@/components/layout/AppLayout';
import { DashboardPage } from '@/pages/DashboardPage';
import { AgentsPage } from '@/pages/AgentsPage';
import { ToolsPage } from '@/pages/ToolsPage';
import { LogsPage } from '@/pages/LogsPage';
import { WorkspacesPage } from '@/pages/WorkspacesPage';
import { SkillsPage } from '@/pages/SkillsPage';
import { TemplatesPage } from '@/pages/TemplatesPage';
import { MetricsPage } from '@/pages/MetricsPage';
import { SitesPage } from '@/pages/SitesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { CortexPage } from '@/pages/CortexPage';
import { CortexBrainPage } from '@/pages/CortexBrainPage';
import { CortexEnterprisePage } from '@/pages/CortexEnterprisePage';
import { CortexStackPage } from '@/pages/CortexStackPage';
import { KnowledgePage } from '@/pages/KnowledgePage';
import { IntegrationsPage } from '@/pages/IntegrationsPage';
import { OrchestrationPage } from '@/pages/OrchestrationPage';
import { GovernancePage } from '@/pages/GovernancePage';
import { LabPage } from '@/pages/LabPage';
import { SimulatorPage } from '@/pages/SimulatorPage';
import { Customer360Page } from '@/pages/Customer360Page';
import { InboxPage } from '@/pages/InboxPage';
import { StudioPage } from '@/pages/StudioPage';
import { VoicePage } from '@/pages/VoicePage';
import { VoiceTestPage } from '@/pages/VoiceTestPage';
import { MarketplacePage } from '@/pages/MarketplacePage';
import { ReportsPage } from '@/pages/ReportsPage';
import { ExperimentsPage } from '@/pages/ExperimentsPage';
import { LgpdPage } from '@/pages/LgpdPage';
import { InsightsPage } from '@/pages/InsightsPage';
import { PartnerPage } from '@/pages/PartnerPage';
import { StatusPage } from '@/pages/StatusPage';
import { ApiDocsPage } from '@/pages/ApiDocsPage';
import { HelpPage } from '@/pages/HelpPage';
import { MobilePage } from '@/pages/MobilePage';
import { BillingPage } from '@/pages/BillingPage';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { WebhooksPage } from '@/pages/WebhooksPage';
import { SandboxPage } from '@/pages/SandboxPage';
import { ActivityPage } from '@/pages/ActivityPage';
import { OptimizerPage } from '@/pages/OptimizerPage';
import { CompliancePage } from '@/pages/CompliancePage';
import { VaultPage } from '@/pages/VaultPage';
import { LoginPage } from '@/pages/LoginPage';
import { PayPage } from '@/pages/PayPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { AccessPage } from '@/pages/AccessPage';
import { TalkPage } from '@/pages/TalkPage';
import { DemandsPage } from '@/pages/DemandsPage';
import { RoutinesPage } from '@/pages/RoutinesPage';
import { CaptacaoPage } from '@/pages/CaptacaoPage';
import { FloatingOrb } from '@/components/voice/FloatingOrb';
import { CommandPalette } from '@/components/shared/CommandPalette';
import { ToastContainer } from '@/components/shared/ToastContainer';
import { ConfirmDialog, PromptDialog } from '@/components/shared/Dialogs';
import { ImageLightbox } from '@/components/shared/ImageLightbox';
import { useAppStore } from '@/hooks/useAppStore';
import { ConnectReturnPage } from '@/pages/ConnectReturnPage';
import { CONNECT_PATH } from '@/lib/authReturn';
import { finishLogin } from '@/services/socialLogin';
import { useSession } from '@/hooks/useSession';
import { useArtifactPanel } from '@/hooks/useArtifactPanel';
import { useTraySync } from '@/hooks/useTraySync';
import { ArtifactPanel } from '@/components/chat/ArtifactPanel';
import { QuickPage } from '@/pages/QuickPage';
import { WindowPage } from '@/pages/WindowPage';
import { useAccess } from '@/hooks/useRole';
import { NAV_ITEMS } from '@/lib/nav';
import { Navigate, useLocation, useParams } from 'react-router-dom';

// Permite forçar o id da cobrança (testes / futuro Worker). Opcional.
declare global {
  interface Window { __PAY_ID__?: string }
}

// No subdomínio pagamento.thribustech.com, o id da cobrança vem do path
// (URL limpa, sem hash): pagamento.thribustech.com/<chargeId>.
// Só aceita IDs reais (pay_xxx / sub_xxx) — evita tratar rotas como "/billing"
// como se fossem IDs, o que causava erro 400 na Edge Function.
function resolvePayId(): string {
  if (typeof window === 'undefined') return '';
  if (window.__PAY_ID__) return window.__PAY_ID__;
  if (window.location.hostname.startsWith('pagamento.')) {
    const seg = window.location.pathname.split('/').filter(Boolean).pop() ?? '';
    const id = decodeURIComponent(seg);
    return /^(pay|sub|cha|pi)_/.test(id) ? id : '';
  }
  return '';
}

// Volta da autorização de um app (scripts/connections.mjs): sem shell nem login.
const isConnectReturn = () => typeof window !== 'undefined' && window.location.pathname === CONNECT_PATH;

export function App() {
  const initialize = useAppStore((s) => s.initialize);

  useEffect(() => {
    initialize();
  }, [initialize]);

  // Subdomínio de pagamento — renderiza o checkout direto, sem shell nem
  // login, e sem inicializar o painel.
  if (isConnectReturn()) return <ConnectReturnPage />;
  const payId = resolvePayId();
  if (payId) {
    return <PayPage chargeId={payId} />;
  }

  return (
    <HashRouter>
      <NativeBridge />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Página de pagamento pública (sem login) — checkout Thribus sobre Asaas */}
        <Route path="/pay/:id" element={<PayRoute />} />
        {/* Janelas próprias, sem menu nem orbe */}
        <Route path="/rapido" element={<QuickPage />} />
        <Route path="/janela/:kind/:id" element={<WindowPage />} />
        <Route path="/*" element={
          <ProtectedShell />
        } />
      </Routes>
      <ToastContainer />
      <MainOnly />
      <GlobalConfirm />
      <GlobalPrompt />
      <ImageLightbox />
    </HashRouter>
  );
}

const UPDATE_CHECK_MS = 6 * 60 * 60_000;

// Ponte nativa (app Mac): deep link `thribus://…` e clique em notificação nativa
// → navegam pra rota interna. Fica dentro do HashRouter pra ter `useNavigate`.
// No site web os handlers são no-op (isTauri() === false), então é inerte.
function NativeBridge() {
  const navigate = useNavigate();
  // `navigate` muda a cada rota: como dependência, religaria tudo e buscaria atualização a cada navegação.
  const go = useRef(navigate);
  go.current = navigate;
  useEffect(() => {
    // Links <a target="_blank"> do chat/markdown não abrem o navegador sozinhos
    // dentro do WKWebView nativo — este handler intercepta e abre via plugin-opener.
    const offLinks = installExternalLinkHandler();
    if (!isMainWindow()) return offLinks;
    void onDeepLink((route) => go.current(route), (url) => {
      finishLogin(url).catch((err: Error) => useAppStore.getState().addToast(err.message, 'red'));
    });
    void onNotificationClick((route) => go.current(route));
    // Auto-updater: avisa via toast se baixar nova versão. O app do Mac passa dias aberto,
    // então repete até instalar uma.
    let updates = 0;
    const update = async () => {
      if (await checkForUpdates((msg) => useAppStore.getState().addToast(msg, 'green'))) window.clearInterval(updates);
    };
    void update();
    if (isMacApp()) updates = window.setInterval(update, UPDATE_CHECK_MS);
    const offRoute = onMainRoute((route) => go.current(route));
    return () => { offLinks(); offRoute(); window.clearInterval(updates); };
  }, []);
  return null;
}

/** Só na janela completa: paleta de comandos e artifact aberto fora do chat (demandas, escritório). */
function MainOnly() {
  const { pathname } = useLocation();
  const { artifact, close } = useArtifactPanel();
  useTraySync();
  if (pathname === '/rapido' || pathname.startsWith('/janela/')) return null;
  return (
    <>
      <CommandPalette />
      {pathname !== '/talk' && <ArtifactPanel artifact={artifact} onClose={close} />}
    </>
  );
}

// Lê o :id da rota hash (#/pay/:id) e injeta no PayPage.
function PayRoute() {
  const { id = '' } = useParams();
  return <PayPage chargeId={id} />;
}

function ProtectedShell() {
  const { session, loading, configured } = useSession();

  // Loading: spinner mínimo
  if (loading) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-surface-1">
        <div className="text-creme-faint text-[12.5px] font-mono">Carregando…</div>
      </div>
    );
  }

  // Se Supabase configurado E sem sessão → redirect login
  // Sem Supabase configurado = modo demo, deixa entrar
  if (configured && !session) {
    return <Navigate to="/login" replace />;
  }

  return (
    <>
      <AppLayout>
        <RoleGuard>
          <InnerRoutes />
        </RoleGuard>
      </AppLayout>
      {/* Fora do layout, que remonta o conteúdo a cada rota: a chamada de voz não pode cair junto. */}
      <FloatingOrb />
    </>
  );
}

// Confirmação global no padrão do sistema (substitui window.confirm).
function GlobalConfirm() {
  const req = useAppStore((s) => s.confirmRequest);
  const resolveConfirm = useAppStore((s) => s.resolveConfirm);
  if (!req) return null;
  return (
    <ConfirmDialog
      title={req.title}
      message={req.message}
      confirmLabel={req.confirmLabel ?? 'Confirmar'}
      danger={req.danger ?? true}
      onConfirm={() => resolveConfirm(true)}
      onClose={() => resolveConfirm(false)}
    />
  );
}

// Prompt global no padrão do sistema (substitui window.prompt).
function GlobalPrompt() {
  const req = useAppStore((s) => s.promptRequest);
  const resolvePrompt = useAppStore((s) => s.resolvePrompt);
  if (!req) return null;
  return (
    <PromptDialog
      title={req.title}
      label={req.label}
      placeholder={req.placeholder}
      initial={req.initial}
      confirmLabel={req.confirmLabel}
      onConfirm={(v) => resolvePrompt(v)}
      onClose={() => resolvePrompt(null)}
    />
  );
}

// Usuário sem acesso à rota → primeira rota liberada (Dashboard se permitido).
function RoleGuard({ children }: { children: React.ReactNode }) {
  const { allowedPaths, loading } = useAccess();
  const { pathname } = useLocation();
  if (!loading && allowedPaths && !allowedPaths.has(pathname)) {
    const fallback = allowedPaths.has('/')
      ? '/'
      : NAV_ITEMS.flatMap((g) => g.items).find((i) => allowedPaths.has(i.path))?.path ?? '/profile';
    return <Navigate to={fallback} replace />;
  }
  return <>{children}</>;
}

function InnerRoutes() {
  return (
    <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/analytics" element={<MetricsPage />} />
          <Route path="/sites" element={<SitesPage />} />
          <Route path="/logs" element={<LogsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/clients" element={<WorkspacesPage />} />
          <Route path="/cortex-brain" element={<CortexBrainPage />} />
          <Route path="/cortex-skills" element={<Navigate to="/skills?tab=bukowiski" replace />} />
          <Route path="/cortex" element={<CortexPage />} />
          <Route path="/enterprise" element={<CortexEnterprisePage />} />
          <Route path="/stack" element={<CortexStackPage />} />
          <Route path="/knowledge" element={<KnowledgePage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/orchestration" element={<OrchestrationPage />} />
          <Route path="/governance" element={<GovernancePage />} />
          <Route path="/lab" element={<LabPage />} />
          <Route path="/captacao" element={<CaptacaoPage />} />
          <Route path="/simulator" element={<SimulatorPage />} />
          <Route path="/customers" element={<Customer360Page />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/studio" element={<StudioPage />} />
          <Route path="/voice" element={<VoicePage />} />
          <Route path="/voice-test" element={<VoiceTestPage />} />
          <Route path="/marketplace" element={<MarketplacePage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/experiments" element={<ExperimentsPage />} />
          <Route path="/lgpd" element={<LgpdPage />} />
          <Route path="/insights" element={<InsightsPage />} />
          <Route path="/partners" element={<PartnerPage />} />
          <Route path="/status" element={<StatusPage />} />
          <Route path="/api-docs" element={<ApiDocsPage />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/mobile" element={<MobilePage />} />
          <Route path="/billing" element={<BillingPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/webhooks" element={<WebhooksPage />} />
          <Route path="/sandbox" element={<SandboxPage />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/optimizer" element={<OptimizerPage />} />
          <Route path="/compliance" element={<CompliancePage />} />
          <Route path="/vault" element={<VaultPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/access" element={<AccessPage />} />
          <Route path="/talk" element={<TalkPage />} />
          <Route path="/demands" element={<DemandsPage />} />
          <Route path="/routines" element={<RoutinesPage />} />
    </Routes>
  );
}
