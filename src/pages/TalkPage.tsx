import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Send, Crown, Loader2, Plus, FolderPlus, Folder, ChevronDown, ChevronRight, Trash2, MessageSquare,
  Users, Check, Settings2, Mic, MicOff, Volume2, VolumeX, Pencil, Palette, FolderPlus as SubfolderIcon, Headphones, AudioLines, X, Cog, Paperclip, Square, Copy, RefreshCw, ArrowRight,
  ListChecks, Lightbulb, Clock, BarChart3, MoreVertical, Archive, Pin, History, Sparkles, Search,
  PanelLeftClose, PanelLeft, GitBranch, AlertTriangle, FileText, ChevronUp, Monitor, MessageCircle, Menu,
  Maximize2, Minimize2, Reply, Columns2, Code2, GitPullRequest, AppWindow, BellPlus, CalendarPlus, NotebookPen, PanelRight, Workflow, FileDown, UserPlus } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useSession } from '@/hooks/useSession';
import { useVoice } from '@/hooks/useVoice';
import { useComposerMenu, type PanelCommand } from '@/hooks/useComposerMenu';
import { usePendingQuestion } from '@/hooks/usePendingQuestion';
import { answerQuestion } from '@/services/chatInteraction';
import { isStopPhrase, isNoise, mapVoiceState, ORB_FOLDER_NAME, ORB_SESSION_KEY, type VoiceState } from '@/hooks/useOrbConversation';
import { VoiceController, type VoiceTurn } from '@/lib/voiceMode';
import { RealtimeVoice, buildRealtimeInstructions } from '@/lib/realtimeVoice';
import { isMacApp, onMainHidden, onQuickPinned, openAppWindow, voiceIsland } from '@/lib/native';
import { AudioRecorderBar } from '@/components/voice/AudioRecorderBar';
import { NeuralSphere } from '@/components/visual/NeuralSphere';
import { CortexBrainBar, type BrainDraft } from '@/components/cortex/CortexBrainBar';
import { CortexUsageBadge } from '@/components/cortex/CortexUsageBadge';
import { ReasoningViewBadge } from '@/components/cortex/ReasoningViewBadge';
import { RoutingBadge } from '@/components/cortex/RoutingBadge';
import { WorkFolderBar } from '@/components/cortex/WorkFolderBar';
import { ThinkingActivity, MessageSteps, type StepAction } from '@/components/shared/ThinkingActivity';
import { type RunEvent } from '@/services/runEvents';
import { listMessages, sendMessage, cancelMessage, waitForReply, deleteMessagesFrom, subscribeChat, chatConfigured, improvePrompt, buildReplyContent, parseReply, summarizeForQuote, recordSentToDemands, retryTurn, type ChatMessage, type ChatMessageMeta, type ReplyRef } from '@/services/collaboratorChat';
import { demandDescription, demandTitle } from '@/lib/demandContext';
import { DemandCard, TeamAsk } from '@/components/chat/TeamHandoff';
import { AttachmentChips } from '@/components/chat/AttachmentChips';
import { CommandArea, LostRuns } from '@/components/chat/CommandBlock';
import { MessageAttachments } from '@/components/chat/MessageAttachments';
import { ReplyQuote } from '@/components/chat/ReplyQuote';
import { InviteButton, RoomBar, RoomTurnLine } from '@/components/chat/RoomBar';
import { createDemand, DELEGATED_TAG } from '@/services/demands';
import { listStatusComponents, platformConfigured } from '@/services/platform';
import { RoutineModal } from '@/components/routines/RoutineModal';
import { SessionUsageModal } from '@/components/chat/SessionUsageModal';
import { SessionContextMenu } from '@/components/chat/SessionContextMenu';
import { AskCard } from '@/components/chat/AskCard';
import { SideChat } from '@/components/chat/SideChat';
import { CodePanel } from '@/components/code/CodePanel';
import { ChangesChip, RestoredNote, restoreFiles } from '@/components/code/MessageFiles';
import { useCodePanel } from '@/hooks/useCodePanel';
import { dropRuns } from '@/hooks/useCommandRuns';
import { useArtifactPanel, type ArtifactRef } from '@/hooks/useArtifactPanel';
import { type ArtifactVersion } from '@/services/artifacts';
import { useAttachments } from '@/hooks/useAttachments';
import { useFileDrop } from '@/hooks/useFileDrop';
import { useRoom } from '@/hooks/useRoom';
import { useOpenPath } from '@/hooks/useOpenPath';
import { LocalPathContext } from '@/components/shared/LocalPathContext';
import { ConversationPane } from '@/components/chat/ConversationPane';
import { CreateOnMacDialog } from '@/components/mac/CreateOnMacDialog';
import { ShortcutPickerDialog } from '@/components/mac/ShortcutPickerDialog';
import { finalAnswer, saveToNotes } from '@/components/mac/saveNote';
import { publishRequest, restoreRequest } from '@/lib/artifactRequests';
import { asksUltracode } from '@/lib/ultracode';
import { HEADER_TITLE_CLASS, LIST_TITLE_CLASS, titleColorStyle, type TitleSize } from '@/lib/sessionTitle';
import { ArtifactPanel } from '@/components/chat/ArtifactPanel';
import { StreamingMarkdown } from '@/components/chat/StreamingMarkdown';
import { TranscriptModal } from '@/components/chat/TranscriptModal';
import {
  listFolders, createFolder, updateFolder, deleteFolder, listSessions, getSession, ensureWorkFolder, createSession, renameSession, deleteSession, findSideSession, touchSession, moveSession, setSessionArchived, setSessionColor, setSessionTitleSize, setSessionPinned, setSessionWorkingDir, setSessionIsolate, isolatePreference, forkSession, requestCompaction,
  type ChatFolder, type ChatSession,
} from '@/services/chatSessions';

const FOLDER_COLORS = ['#6B8F5E', '#3b82f6', '#8b5cf6', '#ef4444', '#f59e0b', '#14b8a6', '#ec4899', '#64748b'];
import { AgentInfoModal } from '@/components/agents/AgentInfoModal';
import { AgentDetailModal } from '@/components/agents/AgentDetailModal';
import { getVoiceConfig, ttsBlob, transcribeBlob, quickAck, greetLine, type VoiceConfig } from '@/services/voiceSkill';
import { plainImages } from '@/lib/generatedImage';
import { isTurnMessage, runningRequest, waitingRequest } from '@/lib/chatTurn';
import { addressed, lastSpeaker, ROOM_TURN } from '@/lib/room';
import { getCortexConfig, getSessionContextLimit, saveSessionContextLimit, getRoutingForRefs, CONTEXT_LIMIT_MIN, CONTEXT_LIMIT_MAX, CONTEXT_LIMIT_STEP, type RoutingInfo } from '@/services/cortexBrain';

const BUKOWISKI_ID = 'bukowiski-thribus';

// Motor do modo voz do painel: 'realtime' (OpenAI Realtime + Claude via tool) ou
// 'classic' (VoiceController: VAD local → Whisper → Claude → TTS). Preferência local.
type VoiceEngine = 'realtime' | 'classic';
type PanelVoiceEngine = Pick<VoiceController, 'stop' | 'setMuted' | 'editTurn' | 'removeTurn'>;
const BRIEFING_MARK = '[[briefing]]';
const VOICE_ENGINE_KEY = 'thribus.voiceEngine';
type VoiceLayout = 'full' | 'split';
const VOICE_LAYOUT_KEY = 'thribus.voiceLayout';
function loadVoiceLayout(): VoiceLayout {
  try { return localStorage.getItem(VOICE_LAYOUT_KEY) === 'split' ? 'split' : 'full'; } catch { return 'full'; }
}
function loadVoiceEngine(): VoiceEngine {
  try { return localStorage.getItem(VOICE_ENGINE_KEY) === 'classic' ? 'classic' : 'realtime'; } catch { return 'realtime'; }
}

/**
 * Chat com colaborador (estilo Claude): agente único no topo, lateral com
 * pastas + sessões, botão "Nova sessão". Mensagem entra 'pending'; o daemon
 * do Claude Code responde via realtime.
 */
export function TalkPage() {
  const agents = useAppStore((s) => s.agents);
  const agentsLoading = useAppStore((s) => s.loading);
  const escalations = useAppStore((s) => s.escalations);
  const setVoiceModeActive = useAppStore((s) => s.setVoiceModeActive);
  const setSttBusy = useAppStore((s) => s.setSttBusy);
  const { user } = useSession();
  const userId = user?.id ?? null;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const agentParam = searchParams.get('agent');
  const sessionParam = searchParams.get('session'); // conversa pedida pela barra de menu, pela janela rápida ou por outra janela

  // Agente único — da URL (?agent=) ou Bukowiski por padrão.
  const agent = useMemo(() => {
    if (agentParam) return agents.find((a) => a.id === agentParam) ?? null;
    return agents.find((a) => a.id === BUKOWISKI_ID) ?? agents[0] ?? null;
  }, [agents, agentParam]);
  const agentId = agent?.id ?? null;

  const [folders, setFolders] = useState<ChatFolder[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  // Espelho de `sessions` p/ efeitos que só precisam LER a lista sem re-disparar a
  // cada refetch (que troca a referência do array a cada evento de streaming).
  const sessionsRef = useRef<ChatSession[]>([]);
  sessionsRef.current = sessions;
  const [treeLoaded, setTreeLoaded] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Tela atual: 'orb' (boas-vindas) é SEMPRE a inicial; só vai pra 'chat' por ação
  // explícita (abrir uma conversa, retomar, enviar). Entrar nunca cai direto no chat.
  const [view, setView] = useState<'orb' | 'chat'>('orb');
  const [histOpen, setHistOpen] = useState(false);
  const [sidebarQuery, setSidebarQuery] = useState(''); // busca de conversas na lateral
  // Uma vez que o usuário ENTRA num chat, navegar entre chats fica direto (não volta
  // pro orbe). Só recarregar/trocar de colaborador volta pro orbe. Default: false.
  const [chatMode, setChatMode] = useState(false);
  // Pastas fechadas — lembradas entre visitas ao chat (a página remonta a cada
  // volta; sem persistir, reabria tudo). Chave global: ids de pasta não colidem
  // entre agentes, então cada pasta guarda seu estado independente.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('thribus.chatFolders') || '[]') as string[]); } catch { return new Set(); }
  });
  useEffect(() => {
    try { localStorage.setItem('thribus.chatFolders', JSON.stringify([...collapsed])); } catch { /* quota/privado/SSR */ }
  }, [collapsed]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // id da pergunta (user) imediatamente anterior a cada mensagem — pré-calculado
  // 1x por mudança de `messages`. Antes: O(n²) (slice+reverse+find por msg, a cada
  // render/tecla), o que travava a tela em conversas longas.
  const msgById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const precedingUserId = useMemo(() => {
    const map = new Map<string, string | null>();
    let lastUser: string | null = null;
    for (const m of messages) {
      if (m.role === 'user') lastUser = m.id;
      else map.set(m.id, m.meta?.reply_to ?? lastUser);
    }
    return map;
  }, [messages]);
  const [input, setInput] = useState('');
  const [composerExpanded, setComposerExpanded] = useState(false); // barra de texto expandida (mais linhas visíveis)
  const [routingMap, setRoutingMap] = useState<Record<string, RoutingInfo>>({});
  // "Editar & reenviar": a partir desta msg (inclusive) tudo é apagado ao reenviar.
  const [editingFrom, setEditingFrom] = useState<{ id: string; sessionId: string; createdAt: string } | null>(null);
  // "Responder" (reply/quote estilo WhatsApp): mensagem citada no próximo envio.
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  // Tarefa longa em andamento: "mando pro time?" (TeamAsk). Aqui, o que já foi dispensado.
  const [teamAskOff, setTeamAskOff] = useState<Set<string>>(new Set()); // ids de mensagem ou de conversa
  const [toTeamBusy, setToTeamBusy] = useState(false);
  // Pasta de trabalho escolhida na landing → vira o working_dir da 1ª conversa criada.
  const [pendingWorkingDir, setPendingWorkingDir] = useState<string | null>(null);
  const pendingWorkingDirRef = useRef<string | null>(null);
  // Modelo escolhido na landing (chat novo) → vira o override da conversa criada.
  const [pendingBrain, setPendingBrain] = useState<BrainDraft | null>(null);
  const pendingBrainRef = useRef<BrainDraft | null>(null);
  pendingBrainRef.current = pendingBrain;
  const [sending, setSending] = useState(false);
  const { attachments, uploading, add: addFiles, drop: dropFiles, remove: removeAttachment, set: setAttachments, kept: keptFiles } = useAttachments(userId, activeId, (path) => { void takeFolder(path); });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const heroFileRef = useRef<HTMLInputElement>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const [sideFor, setSideFor] = useState<string | null>(null); // conversa com a lateral aberta
  const codeOpen = useCodePanel((s) => s.open);
  const [pendingIsolate, setPendingIsolate] = useState(isolatePreference.get);
  const [besideId, setBesideId] = useState<string | null>(null); // conversa aberta ao lado
  const { artifact, close: closeArtifact } = useArtifactPanel();
  const openArtifact = useCallback((a: ArtifactRef) => useArtifactPanel.getState().open({ ...a, sessionId: activeId ?? undefined }), [activeId]);
  // Um painel de cada vez. O artifact aberto com outro painel na tela vai por cima, sem fechar nada.
  useEffect(() => { if (codeOpen) { setSideFor(null); setBesideId(null); closeArtifact(); } }, [codeOpen, closeArtifact]);
  useEffect(() => closeArtifact, [activeId, closeArtifact]);
  useEffect(() => { if (besideId && besideId === activeId) setBesideId(null); }, [besideId, activeId]);
  const [macDialog, setMacDialog] = useState<{ kind: 'reminder' | 'event'; title: string; notes: string } | { kind: 'shortcut'; input: string } | null>(null);
  const [routineOpen, setRoutineOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false); // celular: menu ⋯ do cabeçalho
  const [switcherQuery, setSwitcherQuery] = useState('');
  // Recolher a sidebar de conversas (persistido).
  const [navCollapsed, setNavCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem('thribus.chatNav') === '0'; } catch { return false; }
  });
  const toggleNav = () => setNavCollapsed((v) => {
    const next = !v;
    try { localStorage.setItem('thribus.chatNav', next ? '0' : '1'); } catch { /* noop */ }
    return next;
  });
  // Mobile: lista de conversas vira drawer (a sidebar de 300px não cabe em 380px).
  const isMobile = useIsMobile();
  const [convDrawer, setConvDrawer] = useState(false);
  const setMobileNavOpen = useAppStore((s) => s.setMobileNavOpen);
  // Mensagens longas do usuário colapsadas (id → expandida).
  const [expandedMsgs, setExpandedMsgs] = useState<Set<string>>(new Set());
  // Celular: ações da mensagem aparecem ao tocar nela (não ficam sempre à mostra).
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  // Celular: com o campo focado (teclado aberto) os chips somem — sobra espaço pras mensagens.
  const [composerFocused, setComposerFocused] = useState(false);
  const toggleActions = (id: string) => (e: React.MouseEvent) => {
    if (!isMobile || (e.target as HTMLElement).closest('button,a,input,textarea,select,summary')) return;
    setActionsFor((x) => (x === id ? null : id));
  };
  const toggleExpanded = (id: string) => setExpandedMsgs((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const [improvingId, setImprovingId] = useState<string | null>(null);
  const [colorPickerFor, setColorPickerFor] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null); // pasta com menu (engrenagem) aberto
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [sessMenu, setSessMenu] = useState<{ id: string; x: number; y: number } | null>(null); // menu (…) de uma conversa
  const [convSearch, setConvSearch] = useState<string | null>(null); // busca na conversa (null = fechada)
  const [searchIdx, setSearchIdx] = useState(0);
  const [flashId, setFlashId] = useState<string | null>(null); // mensagem destacada ao pular
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [bridgeStale, setBridgeStale] = useState(false); // msg parada em 'pending' → ponte provavelmente offline
  const composerRef = useRef<HTMLTextAreaElement>(null); // textarea do chat (auto-cresce até 3 linhas)
  const landingComposerRef = useRef<HTMLTextAreaElement>(null); // textarea do orbe (mesmo auto-cresce)
  const [showArchived, setShowArchived] = useState(false);
  const [transcriptFor, setTranscriptFor] = useState<ChatSession | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null); // folder id ou 'root'
  const dragItemRef = useRef<{ type: 'session' | 'folder'; id: string } | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Auto-scroll só quando o usuário está "grudado" no fundo. Se ele subiu pra
  // ler durante o streaming, respeitamos e não o arrastamos de volta.
  const stickToBottomRef = useRef(true);
  // Qual sessão já teve o "aterrissar no fim" aplicado — pra só forçar o fundo
  // ao ABRIR/TROCAR de conversa, não a cada token do streaming.
  const scrolledSessionRef = useRef<string | null>(null);

  // Colaboradores pra trocar (Bukowiski no topo).
  const collaborators = useMemo(
    () => [...agents].sort((a, b) => (a.id === BUKOWISKI_ID ? -1 : b.id === BUKOWISKI_ID ? 1 : a.name.localeCompare(b.name))),
    [agents],
  );
  const agentNames = useMemo(() => Object.fromEntries(collaborators.map((c) => [c.id, c.name])), [collaborators]);
  // Sala: quem pode ser chamado é do mesmo time do dono (a ponte só atende o time interno).
  const roomPeople = useMemo(() => collaborators.filter((c) => c.client === agent?.client), [collaborators, agent?.client]);
  const { guestIds, join: joinRoom, invite, dismiss } = useRoom(activeId);
  const nameOf = useCallback((id: string) => agentNames[id] ?? agent?.name ?? 'Colaborador', [agentNames, agent?.name]);
  const speakingTo = useMemo(() => lastSpeaker(messages, guestIds, agentId ?? ''), [messages, guestIds, agentId]);

  // Voz (STT/TTS no navegador) + saudação tipo CORTEX.
  const voice = useVoice();
  const [ttsOn, setTtsOn] = useState(false);
  const rawName = ((user?.user_metadata?.name as string | undefined) ?? user?.email?.split('@')[0] ?? 'Charles').split(' ')[0];
  const firstName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
  // Hora de BRASÍLIA (America/Sao_Paulo), não a do navegador.
  const brasiliaHour = useMemo(() => {
    const s = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }).format(new Date());
    return parseInt(s, 10) % 24; // % 24: alguns engines retornam "24" à meia-noite (hourCycle h24) → vira 0
  }, []);
  const greeting = brasiliaHour < 12 ? 'Bom dia' : brasiliaHour < 18 ? 'Boa tarde' : 'Boa noite';
  const period = brasiliaHour < 12 ? 'manhã' : brasiliaHour < 18 ? 'tarde' : 'noite';
  // Linha de saudação gerada por modelo leve (gpt-4o-mini) — natural + relembra
  // a última coisa feita se houver conversa anterior. null até decidir o texto.
  const [dynGreet, setDynGreet] = useState<string | null>(null);
  // Saudação por CONTEXTO: cache keyed por conversa primada (activeId) ou '__landing__'.
  const greetCacheRef = useRef<Record<string, string>>({});
  const spokenRef = useRef<string | null>(null);

  // ─── Skill de Voz ───────────────────────────────────────────────────────────
  const [voiceCfg, setVoiceCfg] = useState<VoiceConfig | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const [recording, setRecording] = useState(false); // gravador de áudio (transcrição)
  const [speakingProvider, setSpeakingProvider] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceModeRef = useRef(false);
  const wasListeningRef = useRef(false);
  const waitingRef = useRef(false); // já há mensagem do usuário aguardando resposta
  const voiceCfgRef = useRef<VoiceConfig | null>(null);
  // Motor de voz do PAINEL — preso à conversa em que começou (voiceSessionId): a
  // fala vira mensagem (is_voice) NELA, mesmo se você navegar pra outro chat no
  // modo dividido. Separado do orbe.
  const [panelVoiceState, setPanelVoiceState] = useState<VoiceState>('idle');
  const [panelMuted, setPanelMuted] = useState(false); // mic pausado no modo voz
  // Dynamic Island (app iOS): a Live Activity acompanha o modo voz — o iOS só a
  // mostra na ilha quando você sai/minimiza o app.
  const islandOnRef = useRef(false);
  useEffect(() => {
    if (!voiceMode || !agent) {
      if (islandOnRef.current) { islandOnRef.current = false; voiceIsland('end'); }
      return;
    }
    const phase = panelMuted ? 'muted' : panelVoiceState === 'thinking' ? 'thinking' : panelVoiceState === 'speaking' ? 'speaking' : panelVoiceState === 'talking' ? 'talking' : 'listening';
    const label = panelMuted ? 'Mic pausado' : phase === 'thinking' ? 'Pensando' : phase === 'speaking' ? 'Respondendo' : phase === 'talking' ? 'Você falando' : 'Ouvindo';
    voiceIsland(islandOnRef.current ? 'update' : 'start', phase, label, agent.name);
    islandOnRef.current = true;
  }, [voiceMode, panelVoiceState, panelMuted, agent]);
  useEffect(() => () => { if (islandOnRef.current) voiceIsland('end'); }, []);
  const [panelLevel, setPanelLevel] = useState(0); // energia do mic (esfera reativa)
  const [panelPlayLevel, setPanelPlayLevel] = useState(0); // energia do TTS tocando
  const playLevelRef = useRef(0);
  const lastPlayAtRef = useRef(0);
  const [panelTurns, setPanelTurns] = useState<VoiceTurn[]>([]); // fila de falas
  const [expandedTurn, setExpandedTurn] = useState<string | null>(null); // item aberto na fila
  const [editingTurn, setEditingTurn] = useState<string | null>(null); // item em edição
  const [editTurnText, setEditTurnText] = useState('');
  const panelVoiceRef = useRef<PanelVoiceEngine | null>(null);
  const [voiceEngine, setVoiceEngine] = useState<VoiceEngine>(loadVoiceEngine);
  const [voiceConnecting, setVoiceConnecting] = useState(false);
  const [runningEngine, setRunningEngine] = useState<VoiceEngine>('realtime'); // pode cair pro clássico
  // Layout: tela cheia (imersivo) ou dividido (voz numa coluna, chat navegável ao lado).
  const [voiceLayout, setVoiceLayout] = useState<VoiceLayout>(loadVoiceLayout);
  const voiceSplit = voiceLayout === 'split' && !isMobile;
  // Celular: em vez de dividir, a voz "entra no notch" — pílula no topo, chat livre embaixo.
  const voiceMini = voiceMode && voiceLayout === 'split' && isMobile;
  const [voiceCaption, setVoiceCaption] = useState<{ user: string; assistant: string }>({ user: '', assistant: '' });
  const [voiceSessionId, setVoiceSessionId] = useState<string | null>(null);
  const voiceSessionIdRef = useRef<string | null>(null);
  const panelAbortRef = useRef<AbortController | null>(null);
  const levelRef = useRef(0);
  const lastLevelAtRef = useRef(0);
  // id da msg do usuário em processamento no modo voz — pra matar o claude na
  // ponte quando pedir parada (senão a voz fecha mas o processo segue rodando).
  const panelInflightRef = useRef<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  useEffect(() => { voiceModeRef.current = voiceMode; }, [voiceMode]);
  // Quando a transcrição (push-to-talk) termina e não está no modo voz, libera o
  // wake word (sttBusy=false). Só dispara na transição ouvindo→parou, não no início.
  useEffect(() => {
    if (voice.listening) wasListeningRef.current = true;
    else if (wasListeningRef.current && !voiceMode) { wasListeningRef.current = false; setSttBusy(false); }
  }, [voice.listening, voiceMode, setSttBusy]);
  useEffect(() => { voiceCfgRef.current = voiceCfg; }, [voiceCfg]);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  // Rascunho por conversa: ao trocar de sessão, guarda o que estava sendo digitado
  // na sessão anterior (por id) e recupera o rascunho da sessão nova — sem isso o
  // texto em edição "vaza" de um chat pro outro.
  const draftsRef = useRef<Map<string, string>>(new Map());
  const prevActiveIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prevId = prevActiveIdRef.current;
    if (prevId !== activeId) {
      if (prevId) draftsRef.current.set(prevId, input);
      setInput(activeId ? (draftsRef.current.get(activeId) ?? '') : '');
      prevActiveIdRef.current = activeId;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);
  useEffect(() => { pendingWorkingDirRef.current = pendingWorkingDir; }, [pendingWorkingDir]);
  // Handler estável pras sugestões do markdown (botões "Detalha isso" etc.): aponta
  // sempre pro `send` mais recente via ref, então o <Markdown> memoizado não re-renderiza
  // só por causa de uma referência nova de callback, sem risco de closure velha.
  const sendRef = useRef<(t?: string) => void>(() => {});
  sendRef.current = (t?: string) => { void send(t); };
  const handleSuggestion = useCallback((t: string) => sendRef.current(t), []);
  // troca de conversa cancela edição pendente (evita truncar a sessão errada)
  useEffect(() => { setEditingFrom((e) => (e && e.sessionId !== activeId ? null : e)); }, [activeId]);
  // troca de conversa limpa a citação pendente (não faz sentido citar entre conversas)
  useEffect(() => { setReplyTo(null); }, [activeId]);
  // O card "isso parece um processo longo" é da conversa onde nasceu: trocou de
  // conversa, some (senão mandava o texto/pedido pra conversa errada).

  // Carrega routing info (tier/reason) das msgs done pra exibir no RoutingBadge
  useEffect(() => {
    const userIds = messages.filter((m) => m.role === 'user').map((m) => m.id);
    if (!userIds.length) { setRoutingMap({}); return; }
    getRoutingForRefs(userIds).then(setRoutingMap).catch(() => {});
  }, [messages]);

  // ─── Modo voz do painel ───────────────────────────────────────────────────────
  const bindVoiceSession = (sid: string | null) => { voiceSessionIdRef.current = sid; setVoiceSessionId(sid); };
  // Conversa do modo voz: a que estava aberta quando a voz começou; sem nenhuma,
  // cria (promise compartilhada: falas simultâneas no realtime não criam duas).
  const ensuringSessionRef = useRef<Promise<string | null> | null>(null);
  const ensureVoiceSession = useCallback(async (): Promise<string | null> => {
    if (voiceSessionIdRef.current) return voiceSessionIdRef.current;
    if (!agent || !userId) return null;
    if (!ensuringSessionRef.current) {
      ensuringSessionRef.current = createSession(agent.id, userId, { workingDir: pendingWorkingDirRef.current, isolate: isolatePreference.get(), modelOverride: pendingBrainRef.current?.model, effortOverride: pendingBrainRef.current?.effort })
        .then((s) => {
          bindVoiceSession(s.id);
          setSessions((prev) => [s, ...prev]);
          // Só abre a conversa nova se você não está olhando outra no momento.
          if (!activeIdRef.current) {
            activeIdRef.current = s.id;
            setActiveId(s.id);
            setView('chat'); setChatMode(true);
          }
          return s.id;
        })
        .catch(() => null)
        .finally(() => { ensuringSessionRef.current = null; });
    }
    return ensuringSessionRef.current;
  }, [agent, userId]);

  const panelSendAndAwait = useCallback(async (text: string): Promise<string> => {
    if (!agent || !userId) return '';
    const sid = await ensureVoiceSession();
    if (!sid) return '';
    let sent: ChatMessage;
    try {
      sent = await sendMessage(sid, agent.id, userId, text, undefined, true);
      panelInflightRef.current = sent.id; // pra cancelar na ponte se pedir parada
      await touchSession(sid);
    } catch (e) {
      useAppStore.getState().addToast('Falha ao enviar: ' + (e as Error).message, 'red');
      return '';
    }
    // Espera a resposta DESTA mensagem (amarrada pelo id) — independe do chat que
    // está na tela, então dá pra navegar entre conversas com a voz ligada.
    const res = await waitForReply(sent, { timeoutMs: 240000, intervalMs: 800, signal: panelAbortRef.current?.signal });
    if (panelInflightRef.current === sent.id) panelInflightRef.current = null;
    return res.kind === 'done' ? res.content : '';
  }, [agent, userId, ensureVoiceSession]);

  function togglePanelMute() {
    const next = !panelMuted;
    setPanelMuted(next);
    panelVoiceRef.current?.setMuted(next);
  }
  // Botão de mic da Dynamic Island (nativo) chama isto com o app em segundo plano.
  const togglePanelMuteRef = useRef(togglePanelMute);
  togglePanelMuteRef.current = togglePanelMute;
  useEffect(() => {
    if (!voiceMode) return;
    const w = window as unknown as { __thribusVoice?: { toggleMute: () => void } };
    w.__thribusVoice = { toggleMute: () => togglePanelMuteRef.current() };
    return () => { delete w.__thribusVoice; };
  }, [voiceMode]);

  // Callbacks de nível/estado comuns aos dois motores (esfera reativa).
  const onPanelLevel = (rms: number) => {
    // Esfera reativa à voz (estilo CORTEX): suaviza e atualiza throttled (~12fps).
    const norm = Math.min(1, rms / 0.25);
    levelRef.current = levelRef.current * 0.7 + norm * 0.3;
    const now = performance.now();
    if (now - lastLevelAtRef.current > 80) { lastLevelAtRef.current = now; setPanelLevel(levelRef.current); }
  };
  const onPanelPlaybackLevel = (rms: number) => {
    const norm = Math.min(1, rms / 0.18);
    playLevelRef.current = playLevelRef.current * 0.6 + norm * 0.4;
    const now = performance.now();
    if (now - lastPlayAtRef.current > 70) { lastPlayAtRef.current = now; setPanelPlayLevel(playLevelRef.current); }
  };

  function startPanelVoice(engine: VoiceEngine = voiceEngine) {
    if (panelVoiceRef.current || !agent) return;
    bindVoiceSession(activeIdRef.current);
    panelAbortRef.current = new AbortController();
    setVoiceCaption({ user: '', assistant: '' });
    if (engine === 'realtime') { void startRealtimeVoice(); return; }
    startClassicVoice();
  }

  async function startRealtimeVoice(): Promise<RealtimeVoice | null> {
    if (panelVoiceRef.current || !agent || !userId) return null;
    setVoiceMode(true); voiceModeRef.current = true; setVoiceModeActive(true); setPanelMuted(false);
    setRunningEngine('realtime');
    const ctrl = new RealtimeVoice({
      agentId: agent.id,
      userId,
      instructions: buildRealtimeInstructions({ userName: rawName, context: messages }),
      ensureSessionId: ensureVoiceSession,
      onState: (s) => setPanelVoiceState(mapVoiceState(s)),
      onLevel: onPanelLevel,
      onPlaybackLevel: onPanelPlaybackLevel,
      onTurns: (turns) => setPanelTurns(turns),
      onCaption: (c) => setVoiceCaption((prev) => (c.role === 'user' ? { user: c.text, assistant: '' } : { ...prev, assistant: c.text })),
      onError: (e) => useAppStore.getState().addToast(e.message, 'red'),
      onEnd: () => { if (panelVoiceRef.current === ctrl) stopPanelVoice(); },
    });
    panelVoiceRef.current = ctrl;
    setVoiceConnecting(true);
    try {
      await ctrl.start();
      return panelVoiceRef.current === ctrl ? ctrl : null;
    } catch (e) {
      if (panelVoiceRef.current !== ctrl) return null; // usuário fechou durante a conexão
      panelVoiceRef.current = null;
      useAppStore.getState().addToast(`Voz em tempo real indisponível (${(e as Error).message}) — usando o modo clássico.`, 'amber');
      startClassicVoice();
      return null;
    } finally {
      setVoiceConnecting(false);
    }
  }

  function switchVoiceEngine() {
    const next: VoiceEngine = runningEngine === 'realtime' ? 'classic' : 'realtime';
    const sid = voiceSessionIdRef.current;
    setVoiceEngine(next);
    try { localStorage.setItem(VOICE_ENGINE_KEY, next); } catch { /* noop */ }
    stopPanelVoice();
    startPanelVoice(next);
    if (sid) bindVoiceSession(sid); // troca de motor mantém a mesma conversa
  }

  function toggleVoiceLayout() {
    const next: VoiceLayout = voiceLayout === 'split' ? 'full' : 'split';
    setVoiceLayout(next);
    try { localStorage.setItem(VOICE_LAYOUT_KEY, next); } catch { /* noop */ }
  }

  function openVoiceConversation() {
    const sid = voiceSessionIdRef.current;
    if (!sid) return;
    activeIdRef.current = sid;
    setActiveId(sid);
    setView('chat'); setChatMode(true);
  }

  function startClassicVoice() {
    if (panelVoiceRef.current || !agent) return;
    setVoiceMode(true); voiceModeRef.current = true; setVoiceModeActive(true); setPanelMuted(false);
    setRunningEngine('classic');
    const aid = agent.id;
    const ctrl = new VoiceController({
      transcribe: async (b) => (await transcribeBlob(aid, b)) ?? '',
      tts: (t) => ttsBlob(aid, t),
      sendAndAwait: panelSendAndAwait,
      quickAck: (t) => quickAck(aid, t),
      isNoise,
      isStopPhrase, // barge-in: "parar"/"Bukowiski parar" corta a resposta no meio
      // Interrompeu com um pedido novo (não "parar") → enfileira e confirma:
      bargeAck: 'Beleza, anotei. Termino isso e já já vejo seu pedido.',
      onState: (s) => setPanelVoiceState(mapVoiceState(s)),
      onLevel: onPanelLevel,
      onPlaybackLevel: onPanelPlaybackLevel,
      onTurns: (turns) => setPanelTurns(turns),
      onTranscript: (t) => { setVoiceCaption({ user: t, assistant: '' }); if (isStopPhrase(t)) stopPanelVoice(); },
      onReply: (t) => setVoiceCaption((prev) => ({ ...prev, assistant: t })),
      onError: (e) => useAppStore.getState().addToast(e.message, 'red'),
    });
    panelVoiceRef.current = ctrl;
    ctrl.start();
  }
  function stopPanelVoice() {
    // "Parar" também MATA o processo na ponte (senão o claude segue rodando).
    const inflight = panelInflightRef.current;
    panelInflightRef.current = null;
    if (inflight) cancelMessage(inflight).catch(() => { /* best-effort */ });
    panelVoiceRef.current?.stop();
    panelVoiceRef.current = null;
    panelAbortRef.current?.abort();
    panelAbortRef.current = null;
    bindVoiceSession(null);
    setVoiceCaption({ user: '', assistant: '' });
    levelRef.current = 0; setPanelLevel(0); playLevelRef.current = 0; setPanelPlayLevel(0); setPanelTurns([]); setEditingTurn(null); setExpandedTurn(null);
    setPanelVoiceState('idle');
    setVoiceMode(false); voiceModeRef.current = false; setVoiceModeActive(false);
  }

  // A janela fechada só some, e a voz da janela rápida usa o mesmo microfone: esta para, a tarefa segue.
  useEffect(() => {
    const stopListening = () => {
      if (!panelVoiceRef.current) return;
      panelInflightRef.current = null;
      stopPanelVoice();
    };
    const offs = [onMainHidden(() => { setRecording(false); stopListening(); }), onQuickPinned((pinned) => { if (pinned) stopListening(); })];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Limpa o flag global de modo voz + para o motor ao sair da página.
  useEffect(() => () => { panelVoiceRef.current?.stop(); panelVoiceRef.current = null; setVoiceModeActive(false); }, [setVoiceModeActive]);

  useEffect(() => {
    if (!agentId) return;
    getVoiceConfig(agentId).then((c) => setVoiceCfg(c)).catch(() => setVoiceCfg(null));
  }, [agentId]);

  // Intensidade pra esfera reagir à voz.
  const sphereIntensity = voice.listening || voice.speaking || speakingProvider ? 0.85 : 0;

  // Carrega pastas + sessões do agente.
  const treeLoad = useRef(0);
  const loadTree = useCallback(async () => {
    const mine = ++treeLoad.current;
    if (!agentId || !userId) return;
    const [f, s] = await Promise.all([listFolders(agentId, userId), listSessions(agentId, userId)]);
    if (mine !== treeLoad.current) return; // já trocou de colaborador: esta lista é do anterior
    // Esconde a pasta do orbe e suas sessões — o orbe tem conversa própria, fora
    // do painel (senão o painel auto-selecionaria a sessão do orbe).
    const orbFolderId = f.find((x) => x.name === ORB_FOLDER_NAME)?.id ?? null;
    const fVisible = orbFolderId ? f.filter((x) => x.id !== orbFolderId) : f;
    const sVisible = orbFolderId ? s.filter((x) => x.folderId !== orbFolderId) : s;
    setFolders(fVisible);
    setSessions(sVisible);
    setTreeLoaded(true);
    // Ao entrar no chat, abre na TELA DE BOAS-VINDAS (não pula pra última conversa);
    // dá pra retomar a última pelo atalho na própria tela.
  }, [agentId, userId]);

  useEffect(() => {
    setSessions([]);
    setFolders([]);
    setActiveId(null);
    setMessages([]);
    setView('orb');
    setHistOpen(false);
    setChatMode(false);
    setTreeLoaded(false);
    greetCacheRef.current = {};
    setDynGreet(null);
    loadTree();
  }, [loadTree]);

  // Mensagens da sessão ativa.
  const refetch = useCallback(async () => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    try {
      const msgs = await listMessages(activeId);
      // Só aplica se a sessão ainda é a ativa (fetch obsoleto não sobrescreve).
      if (activeIdRef.current === activeId) setMessages(msgs);
    } catch {
      /* silencioso */
    }
  }, [activeId]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  // Realtime: resposta do daemon aparece sozinha. Só refetch se o evento for da
  // conversa aberta — resposta chegando numa sessão espelhada (ex: WhatsApp) não
  // precisa re-buscar a conversa que está na tela.
  useEffect(() => {
    if (!userId) return;
    // Throttle (leading + trailing, ~350ms): o daemon atualiza a row a cada chunk
    // do streaming → sem isso cada token dispara um listMessages + setMessages que
    // re-renderiza a conversa inteira (O(n) por token). Colapsa a rajada em no
    // máximo ~3 refetches/s, mantendo o estado final. Principal causa do travamento
    // progressivo em conversa longa.
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const throttled = () => {
      const wait = 350 - (Date.now() - last);
      if (wait <= 0) { last = Date.now(); refetch(); }
      else if (!timer) { timer = setTimeout(() => { timer = null; last = Date.now(); refetch(); }, wait); }
    };
    const unsub = subscribeChat(userId, (info) => {
      if (info && info.sessionId && info.sessionId !== activeIdRef.current) return;
      throttled();
    });
    return () => { if (timer) clearTimeout(timer); unsub(); };
  }, [userId, refetch]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || messages.length === 0) return;
    const toBottom = () => { const s = scrollRef.current; if (s) s.scrollTo({ top: s.scrollHeight, behavior: 'auto' }); };
    // Abriu/trocou de conversa → SEMPRE aterrissa no fim, esperando o layout
    // final (markdown/imagens mudam a altura depois do commit). rAF duplo + um
    // timeout de segurança garantem que medimos a altura já estabilizada.
    if (scrolledSessionRef.current !== activeId) {
      scrolledSessionRef.current = activeId;
      stickToBottomRef.current = true;
      requestAnimationFrame(() => requestAnimationFrame(toBottom));
      setTimeout(toBottom, 120);
      return;
    }
    // Mesma conversa (streaming) → só acompanha se o usuário está grudado no fim
    if (!stickToBottomRef.current) return; // subiu pra ler — não puxa de volta
    toBottom();
  }, [messages, activeId]);

  // Fala uma resposta: provider configurado (áudio) ou voz nativa do navegador.
  async function speakReply(text: string, onEnd?: () => void, who = agentId) {
    // A Edge Function (service role) é a fonte da verdade do provider/voz — o front
    // NÃO lê agent_voice_config (RLS protege a api_key). Então sempre tenta o TTS do
    // provider; ttsBlob devolve null se a função decidir "browser" → aí sim navegador.
    if (who) {
      try {
        const blob = await ttsBlob(who, text);
        if (blob) {
          const audio = new Audio(URL.createObjectURL(blob));
          audioRef.current = audio;
          setSpeakingProvider(true);
          const done = () => { setSpeakingProvider(false); onEnd?.(); };
          audio.onended = done;
          audio.onerror = done;
          await audio.play();
          return;
        }
      } catch { /* cai pro navegador */ }
    }
    voice.speak(text, onEnd);
  }

  // TTS: fala a última resposta do assistente (quando ligado ou em modo voz).
  useEffect(() => {
    if (messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role === 'assistant' && last.status === 'done' && last.id !== spokenRef.current) {
      spokenRef.current = last.id;
      // No modo voz o VoiceController já fala a resposta — aqui só o TTS de texto.
      if (ttsOn && !voiceModeRef.current) speakReply(last.content, undefined, last.agentId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, ttsOn]);

  const active = sessions.find((s) => s.id === activeId) ?? null;
  // Só mostra a CONVERSA quando o usuário foi explicitamente pra ela (view='chat'),
  // há sessão ativa E ela tem mensagens. Senão o orbe é a tela — nunca branco/fantasma.
  const inChat = view === 'chat' && activeId != null && messages.length > 0;

  // Ponte offline? A ponte marca a msg como 'processing' ao pegá-la (poll de 3s).
  // Se ficar 'pending' por ~15s, provavelmente está fora do ar → avisa + reenviar.
  // Última mensagem "de turno" (ignora retornos de demanda que chegam no meio):
  // é ela que diz se há pedido esperando resposta.
  const turnMsgs = messages.filter(isTurnMessage);
  const lastTurn = turnMsgs[turnMsgs.length - 1];
  // Pedido aberto (pending/processing) ainda sem resposta streamando depois dele.
  // Não exige ser a ÚLTIMA msg: uma msg retomada após reinício da ponte fica ANTES
  // da resposta parcial que foi fechada — e segue rodando.
  const waitingMsg = waitingRequest(messages);
  const lastPending = waitingMsg?.status === 'pending';
  useEffect(() => {
    if (!lastPending) { setBridgeStale(false); return; }
    setBridgeStale(false);
    const t = window.setTimeout(() => setBridgeStale(true), 15000);
    return () => window.clearTimeout(t);
  }, [waitingMsg?.id, lastPending]);

  const { question, refresh: refreshQuestion } = usePendingQuestion(activeId, waitingMsg !== null || runningRequest(messages) !== null);
  const lastMsg = messages[messages.length - 1];
  const suggestion = lastMsg?.role === 'assistant' && lastMsg.status === 'done' ? lastMsg.meta?.suggestion ?? null : null;

  // Rede de segurança: enquanto aguarda resposta, refetch leve a cada 10s — cobre
  // o caso do canal realtime ter caído sem o reconnect ainda ter pego o evento.
  const awaiting = messages.some((m) => m.status === 'pending' || m.status === 'processing');
  useEffect(() => {
    if (!awaiting || !activeId) return;
    const id = window.setInterval(() => refetch(), 10000);
    return () => window.clearInterval(id);
  }, [awaiting, activeId, refetch]);

  // Composer auto-cresce até 3 linhas (12 quando expandido); passou disso, rola interno. (chat + orbe)
  useEffect(() => {
    for (const el of [composerRef.current, landingComposerRef.current]) {
      if (!el) continue;
      el.style.height = 'auto';
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || 24;
      const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const max = lh * (composerExpanded ? 12 : 3) + pad;
      el.style.height = `${Math.min(el.scrollHeight, max)}px`;
      el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
    }
  }, [input, inChat, composerExpanded]);

  // ── Busca na conversa ──────────────────────────────────────────────────────
  const searchMatches = useMemo(() => {
    const q = (convSearch ?? '').trim().toLowerCase();
    if (!q) return [] as string[];
    return messages.filter((m) => m.content.toLowerCase().includes(q)).map((m) => m.id);
  }, [convSearch, messages]);
  const scrollToMatch = (id: string) => {
    const el = scrollRef.current?.querySelector(`[data-msg-id="${id}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setFlashId(id);
    window.setTimeout(() => setFlashId((c) => (c === id ? null : c)), 1600);
  };
  const navSearch = (dir: number) => {
    if (!searchMatches.length) return;
    const i = (searchIdx + dir + searchMatches.length) % searchMatches.length;
    setSearchIdx(i);
    scrollToMatch(searchMatches[i]);
  };
  const searchKey = searchMatches.join('|');
  useEffect(() => {
    if (convSearch === null) return;
    setSearchIdx(0);
    if (searchMatches.length) scrollToMatch(searchMatches[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F') && inChat) {
        e.preventDefault();
        setConvSearch((s) => (s === null ? '' : s));
        window.setTimeout(() => searchInputRef.current?.focus(), 30);
      } else if (e.key === 'Escape' && convSearch !== null) {
        setConvSearch(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inChat, convSearch]);

  // Atenção da tela inicial (sistemas com problema, carregado async ao entrar no orbe).
  const [orbSystems, setOrbSystems] = useState<{ ok: number; total: number; issues: { name: string; status: string }[] } | null>(null);
  useEffect(() => {
    if (inChat) return;
    let alive = true;
    (async () => {
      if (platformConfigured) {
        try {
          const comps = await listStatusComponents();
          if (alive && comps.length) {
            const issues = comps.filter((c) => c.status !== 'operational').map((c) => ({ name: c.name, status: c.status }));
            setOrbSystems({ ok: comps.length - issues.length, total: comps.length, issues });
          }
        } catch { /* silencioso */ }
      }
    })();
    return () => { alive = false; };
  }, [inChat, userId]);
  const waiting = waitingMsg != null;
  waitingRef.current = waiting;
  // mensagem do usuário em processamento → chave dos passos "por trás"
  const lastUserMsgId = waitingMsg?.id ?? null;
  // Turno em andamento — mais amplo que `waiting`: cobre o ANTES do streaming
  // (última msg = user pending/processing) E o DURANTE (a ponte já inseriu a msg
  // do assistant e está streamando/executando passos). Sem isso o botão "Parar"
  // sumia assim que a resposta começava a aparecer, deixando um turno rodando sem
  // como cancelar. A ponte cancela pelo id da msg do USUÁRIO (pollCancel + kill),
  // que segue 'processing' até o fim — então é esse id que devolvemos.
  const running = waiting || (lastTurn?.role === 'assistant' && lastTurn.status === 'processing');
  const runningMsg = running ? runningRequest(messages) : null;
  const runningUserMsgId = runningMsg?.id ?? null;

  // Aurora reativa — o fundo (tema glass) pulsa quando o Bukowiski pensa e ganha
  // vida quando ele FALA (TTS). Limpa as classes ao desmontar.
  useEffect(() => {
    document.documentElement.classList.toggle('chat-busy', waiting);
  }, [waiting]);
  useEffect(() => {
    const speaking = speakingProvider || voice.speaking || panelPlayLevel > 0.03;
    document.documentElement.classList.toggle('chat-speaking', speaking);
  }, [speakingProvider, voice.speaking, panelPlayLevel]);
  useEffect(() => () => { document.documentElement.classList.remove('chat-busy', 'chat-speaking'); }, []);

  // Saudação dinâmica POR CONTEXTO — só no orbe (não no chat). Relembra a última
  // coisa feita na conversa PRIMADA (activeId) ou, na entrada, na mais recente.
  // Cacheada por conversa → muda quando você navega de chat e não re-chama o modelo.
  useEffect(() => {
    if (inChat || !agentId || !treeLoaded) return;
    const key = activeId ?? '__landing__';
    const cached = greetCacheRef.current[key];
    if (cached) { setDynGreet(cached); return; } // já temos pra esse contexto
    setDynGreet(null);
    let cancelled = false;
    const FALLBACK = `Como vai${period === 'noite' ? ' a noite' : ' hoje'}? O que a gente resolve agora?`;
    const fb = setTimeout(() => { if (!cancelled) setDynGreet((p) => p ?? FALLBACK); }, 6000);
    (async () => {
      // conversa-alvo: a primada (activeId) ou a mais recente (landing).
      const target = activeId ? sessionsRef.current.find((s) => s.id === activeId) : sessionsRef.current.find((x) => !x.archivedAt);
      let ctx = '';
      if (target) {
        try {
          const msgs = await listMessages(target.id);
          const lastA = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content.trim());
          if (lastA) ctx = `Conversa "${target.title}". Última coisa feita: ${lastA.content.replace(/\s+/g, ' ').slice(0, 280)}`;
          else if (msgs.length) ctx = `Conversa: "${target.title}".`;
          // sem mensagens → ctx vazio = saudação fresca (começo do zero)
        } catch { ctx = `Conversa: "${target.title}".`; }
      }
      let line = '';
      try { line = await greetLine(agentId, { name: firstName, period, lastContext: ctx }); } catch { /* 429/erro → fallback */ }
      if (cancelled) return;
      clearTimeout(fb);
      const v = line || FALLBACK;
      greetCacheRef.current[key] = v;
      setDynGreet(v);
    })();
    return () => { cancelled = true; clearTimeout(fb); };
    // sessions lido via sessionsRef → não re-dispara a saudação a cada refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, activeId, inChat, treeLoaded, period]);

  // Botão "Parar": marca a msg como cancelada (a ponte mata o claude) + UI otimista.
  // Também congela a resposta do assistant que estiver streamando (cursor + passos
  // ao vivo) na hora — a ponte confirma o estado final logo em seguida.
  async function cancelTurn(msgId: string) {
    setMessages((m) => m.map((x) => {
      if (x.id === msgId) return { ...x, status: 'cancelled' };
      if (x.role === 'assistant' && x.status === 'processing') return { ...x, status: 'done' };
      return x;
    }));
    try { await cancelMessage(msgId); }
    catch (e) { useAppStore.getState().addToast('Falha ao parar: ' + (e as Error).message, 'red'); }
  }

  // Agrupa sessões por pasta + hierarquia de pastas (só as ATIVAS — arquivadas
  // ficam numa seção à parte no rodapé). Fixadas (pin) sobem pro topo.
  const liveSessions = useMemo(() => sessions
    .filter((s) => !s.archivedAt)
    .sort((a, b) => (a.pinnedAt ? 0 : 1) - (b.pinnedAt ? 0 : 1)), [sessions]); // estável: mantém updated_at desc dentro de cada grupo
  const archivedSessions = useMemo(() => sessions.filter((s) => s.archivedAt), [sessions]);
  const ungrouped = useMemo(() => liveSessions.filter((s) => !s.folderId), [liveSessions]);
  const byFolder = (fid: string) => liveSessions.filter((s) => s.folderId === fid);
  // Busca da lateral — resultado flat (todas as sessões, ativas + arquivadas) por título.
  const sq = sidebarQuery.trim().toLowerCase();
  const searchResults = useMemo(() => (sq ? sessions.filter((s) => s.title.toLowerCase().includes(sq)) : []), [sessions, sq]);
  // Separadores por data (Hoje/Ontem/…) pelas conversas SEM pasta e não-fixadas.
  const dateBucket = (iso: string): string => {
    const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
    const t = new Date(iso).getTime(); const d0 = startToday.getTime(); const day = 86400000;
    if (t >= d0) return 'Hoje';
    if (t >= d0 - day) return 'Ontem';
    if (t >= d0 - 7 * day) return 'Últimos 7 dias';
    if (t >= d0 - 30 * day) return 'Últimos 30 dias';
    return 'Mais antigo';
  };
  const DATE_ORDER = ['Hoje', 'Ontem', 'Últimos 7 dias', 'Últimos 30 dias', 'Mais antigo'];
  const rootFolders = folders.filter((f) => !f.parentId);
  const childFolders = (pid: string) => folders.filter((f) => f.parentId === pid);

  const patchSession = (id: string, patch: Partial<ChatSession>) =>
    setSessions((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  // Compactar conversa (caminho C): seta a flag; a ponte gera o resumo, insere o
  // marcador (role='system') e recomeça o contexto. Histórico visual fica intacto.
  const [compacting, setCompacting] = useState(false);
  const isCompacting = compacting || active?.compactRequested === true;
  const sysCount = useMemo(() => messages.filter((m) => m.role === 'system').length, [messages]);
  const prevSysCount = useRef(sysCount);
  useEffect(() => {
    if (sysCount > prevSysCount.current && compacting) {
      setCompacting(false);
      useAppStore.getState().addToast('Conversa compactada — contexto recomeçado do resumo', 'green');
    }
    prevSysCount.current = sysCount;
  }, [sysCount, compacting]);
  // Timeout de segurança: se a ponte falhar/estiver offline, não deixa o spinner
  // preso pra sempre — solta em 90s com aviso (a flag no banco é best-effort).
  useEffect(() => {
    if (!compacting) return;
    const t = window.setTimeout(() => {
      setCompacting(false);
      useAppStore.getState().addToast('A compactação demorou demais — confira a ponte e tente de novo', 'red');
    }, 90000);
    return () => window.clearTimeout(t);
  }, [compacting]);
  async function compactConversation() {
    if (!activeId) return;
    const ok = await useAppStore.getState().askConfirm({
      title: 'Compactar conversa?',
      message: 'O histórico continua visível aqui. O Bukowiski gera um resumo e recomeça o contexto a partir dele — as próximas mensagens ficam mais baratas.',
      confirmLabel: 'Compactar',
      danger: false,
    });
    if (!ok) return;
    try {
      setCompacting(true);
      await requestCompaction(activeId);
      useAppStore.getState().addToast('Compactando a conversa…', 'green');
    } catch (e) {
      setCompacting(false);
      useAppStore.getState().addToast('Falha ao compactar: ' + (e as Error).message, 'red');
    }
  }

  async function toggleArchive(s: ChatSession) {
    try {
      const archivedAt = await setSessionArchived(s.id, !s.archivedAt);
      patchSession(s.id, { archivedAt });
      if (!s.archivedAt && activeId === s.id) { setActiveId(null); setMessages([]); setView('orb'); }
      useAppStore.getState().addToast(s.archivedAt ? 'Conversa desarquivada' : 'Conversa arquivada', 'green');
    } catch (e) {
      useAppStore.getState().addToast('Falha ao arquivar: ' + (e as Error).message, 'red');
    }
  }

  async function togglePin(s: ChatSession) {
    try {
      const pinnedAt = await setSessionPinned(s.id, !s.pinnedAt);
      patchSession(s.id, { pinnedAt });
    } catch (e) {
      useAppStore.getState().addToast('Falha ao fixar: ' + (e as Error).message, 'red');
    }
  }

  async function changeColor(s: ChatSession, color: string | null) {
    try { await setSessionColor(s.id, color); patchSession(s.id, { color }); }
    catch (e) { useAppStore.getState().addToast('Falha ao mudar cor: ' + (e as Error).message, 'red'); }
  }

  async function changeTitleSize(s: ChatSession, titleSize: TitleSize | null) {
    try { await setSessionTitleSize(s.id, titleSize); patchSession(s.id, { titleSize }); }
    catch (e) { useAppStore.getState().addToast('Falha ao mudar o tamanho: ' + (e as Error).message, 'red'); }
  }

  async function moveToFolder(s: ChatSession, folderId: string | null) {
    try { await moveSession(s.id, folderId); patchSession(s.id, { folderId }); }
    catch (e) { useAppStore.getState().addToast('Falha ao mover: ' + (e as Error).message, 'red'); }
  }

  async function forkSessionAction(s: ChatSession) {
    if (!userId) return;
    try {
      const copy = await forkSession(s, userId);
      setSessions((prev) => [copy, ...prev]);
      setMessages([]);
      setActiveId(copy.id);
      setView('chat'); setChatMode(true);
      useAppStore.getState().addToast('Conversa duplicada', 'green');
    } catch (e) {
      useAppStore.getState().addToast('Falha ao duplicar: ' + (e as Error).message, 'red');
    }
  }

  // ─── Drag-drop: organizar conversas e pastas ────────────────────────────────
  function isDescendant(folderId: string, ancestorId: string): boolean {
    let cur: ChatFolder | undefined = folders.find((f) => f.id === folderId);
    while (cur) {
      if (cur.parentId === ancestorId) return true;
      cur = folders.find((f) => f.id === cur!.parentId);
    }
    return false;
  }
  async function dropOnTarget(targetFolderId: string | null) {
    const item = dragItemRef.current;
    dragItemRef.current = null;
    setDragOverId(null);
    if (!item) return;
    if (item.type === 'session') {
      await moveSession(item.id, targetFolderId);
      setSessions((prev) => prev.map((s) => (s.id === item.id ? { ...s, folderId: targetFolderId } : s)));
    } else if (item.type === 'folder') {
      if (item.id === targetFolderId) return;
      if (targetFolderId && isDescendant(targetFolderId, item.id)) return; // não aninhar numa subpasta sua
      await updateFolder(item.id, { parentId: targetFolderId });
      setFolders((prev) => prev.map((f) => (f.id === item.id ? { ...f, parentId: targetFolderId } : f)));
    }
  }

  // Selecionar uma conversa: no orbe (landing) prima e mostra "Abrir conversa";
  // já em chatMode vai DIRETO pro chat (navegar entre chats não volta pro orbe).
  function selectConversation(id: string) {
    setConvDrawer(false); // mobile: fecha o drawer ao escolher
    // Já no chat → entra direto (pré-carrega, sem flash). No celular também: o
    // "prime + Abrir conversa" da landing parecia que o toque não fez nada.
    if (chatMode || isMobile) { void enterConversation(id); return; }
    setActiveId(id);
    setMessages([]); // landing: orbe não mostra msgs, então limpa
    setHistOpen(false);
    setView('orb');
  }
  // Entrar de fato no chat (Abrir conversa / retomar última): pré-carrega e vai pro chat.
  // Briefing: abre o modo voz, o colaborador monta o briefing ESTRUTURADO no chat
  // por trás e a voz conta o essencial quando chega. No chat o pedido aparece
  // como etiqueta (BRIEFING_MARK), não como o prompt inteiro.
  async function playBriefing() {
    if (!agent) return;
    const pedido = `${BRIEFING_MARK} ` + (agent.isSupervisor
      ? 'Monte o briefing do meu dia agora, com dados reais (caixa, infra/sistemas, demandas em aberto, agenda). '
      : 'Monte o briefing de como está a sua área agora, com dados reais (o que precisa de atenção, pendências, próximos passos). ')
      + 'Formato pra LEITURA no chat: comece por "## Atenção agora" (só o que pede ação, com o porquê), depois uma seção "##" por frente, '
      + 'bullets curtos com números concretos, e feche com "## Próximos passos". Sem enrolação; nada inventado — se não conseguir um dado, diga.';
    const freshSession = !activeIdRef.current && !voiceSessionIdRef.current;
    let ctrl = panelVoiceRef.current;
    if (!ctrl) {
      bindVoiceSession(activeIdRef.current);
      panelAbortRef.current = new AbortController();
      setVoiceCaption({ user: '', assistant: '' });
      ctrl = await startRealtimeVoice();
    }
    if (!(ctrl instanceof RealtimeVoice)) {
      // Sem tempo real (fallback clássico ou falhou): briefing no chat + leitura em voz.
      if (panelVoiceRef.current) stopPanelVoice();
      setTtsOn(true);
      void send(pedido);
      return;
    }
    void ctrl.runTask({
      label: 'Briefing do dia',
      pedido,
      announce: 'Diga em UMA frase curta e natural que vai puxar o briefing do dia agora. Não cite nenhum dado.',
      speak: 'O BRIEFING CHEGOU — já está estruturado no chat. Conte em voz, natural, em 5 a 8 frases: comece pelo que pede atenção, '
        + 'depois o resto; números arredondados, sem ler listas nem markdown. No fim, ofereça detalhar alguma frente. Conteúdo:',
      onSent: (sid) => {
        if (!freshSession) return;
        void renameSession(sid, 'Briefing do dia').catch(() => {});
        setSessions((prev) => prev.map((x) => (x.id === sid ? { ...x, title: 'Briefing do dia' } : x)));
      },
    });
  }

  async function enterConversation(id: string) {
    activeIdRef.current = id; // síncrono → guard confiável contra cliques rápidos
    setActiveId(id);
    setHistOpen(false);
    setChatMode(true);
    try { const msgs = await listMessages(id); if (activeIdRef.current === id) setMessages(msgs); } catch { /* refetch cobre */ }
    setView('chat');
  }

  useEffect(() => {
    if (!sessionParam || !treeLoaded || !agentId) return;
    let on = true;
    (async () => {
      const listed = sessionsRef.current.find((s) => s.id === sessionParam);
      const s = listed ?? await getSession(sessionParam).catch(() => null);
      if (!on) return;
      if (s && s.agentId !== agentId) { navigate(`/talk?agent=${s.agentId}&session=${s.id}`, { replace: true }); return; }
      setSearchParams((p) => { p.delete('session'); return p; }, { replace: true });
      if (!s) { useAppStore.getState().addToast('Não encontrei essa conversa', 'amber'); return; }
      if (!listed) {
        // Conversa rápida (pasta escondida do orbe): vira conversa normal ao continuar aqui. Fora
        // dela, só é mais nova que a lista: fica na pasta em que está.
        const orb = s.folderId && (await listFolders(s.agentId, userId ?? '').catch(() => [])).find((f) => f.name === ORB_FOLDER_NAME)?.id;
        const hidden = Boolean(orb) && s.folderId === orb;
        if (hidden) {
          await moveSession(s.id, null).catch(() => {});
          if (localStorage.getItem(ORB_SESSION_KEY) === s.id) localStorage.removeItem(ORB_SESSION_KEY); // a orbe começa outra
        }
        setSessions((prev) => (prev.some((x) => x.id === s.id) ? prev : [hidden ? { ...s, folderId: null } : s, ...prev]));
      }
      void enterConversation(s.id);
    })();
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionParam, treeLoaded, agentId]);

  // Pasta solta na janela do app do Mac → pasta de trabalho desta conversa (ou da próxima).
  async function takeFolder(path: string) {
    try {
      const dir = (await ensureWorkFolder(path)).path;
      if (!active) setPendingWorkingDir(dir);
      else {
        await setSessionWorkingDir(active.id, dir);
        patchSession(active.id, { workingDir: dir });
        if (!messages.length && active.isolate !== pendingIsolate) changeIsolate(pendingIsolate);
      }
      useAppStore.getState().addToast(`Pasta de trabalho: ${dir.split('/').pop()}`, 'green');
    } catch (e) {
      useAppStore.getState().addToast('Não consegui usar esta pasta: ' + (e as Error).message, 'red');
    }
  }

  async function newSession(folderId: string | null = null) {
    if (!agentId || !userId) return;
    setConvDrawer(false); // mobile: fecha o drawer de conversas
    const s = await createSession(agentId, userId, { folderId });
    setSessions((prev) => [s, ...prev]);
    setActiveId(s.id);
    setMessages([]);
    // Sessão zerada → tela do orbe (saudação fresca sai sozinha: sessão sem mensagens).
    setView('orb');
    setHistOpen(false);
    setChatMode(false);
  }

  async function newFolder(parentId: string | null = null) {
    if (!agentId || !userId) return;
    const name = (await useAppStore.getState().askPrompt({ title: parentId ? 'Nova subpasta' : 'Nova pasta', label: 'Nome', placeholder: 'Ex: Estratégia' }))?.trim();
    if (!name) return;
    const f = await createFolder(agentId, userId, name, { parentId });
    setFolders((prev) => [...prev, f]);
    if (parentId) setCollapsed((c) => { const n = new Set(c); n.delete(parentId); return n; });
  }

  async function renameFolderAction(f: ChatFolder) {
    const name = (await useAppStore.getState().askPrompt({ title: 'Renomear pasta', label: 'Nome', initial: f.name }))?.trim();
    if (!name) return;
    await updateFolder(f.id, { name });
    setFolders((prev) => prev.map((x) => (x.id === f.id ? { ...x, name } : x)));
  }

  async function setFolderColor(f: ChatFolder, color: string | null) {
    await updateFolder(f.id, { color });
    setFolders((prev) => prev.map((x) => (x.id === f.id ? { ...x, color } : x)));
  }

  async function renameSessionAction(s: ChatSession) {
    const title = (await useAppStore.getState().askPrompt({ title: 'Renomear conversa', label: 'Título', initial: s.title }))?.trim();
    if (!title) return;
    await renameSession(s.id, title);
    setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, title } : x)));
  }

  async function removeSession(id: string) {
    const ok = await useAppStore.getState().askConfirm({ title: 'Apagar conversa', message: 'Esta conversa e todas as mensagens dela serão apagadas. Não dá pra desfazer.', confirmLabel: 'Apagar' });
    if (!ok) return;
    const side = await findSideSession(id).catch(() => null); // some junto com a principal
    await deleteSession(id);
    dropRuns(id);
    if (side) dropRuns(side.id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeId === id) { setActiveId(null); setMessages([]); setView('orb'); }
  }

  async function removeFolder(f: ChatFolder) {
    const ok = await useAppStore.getState().askConfirm({ title: 'Apagar pasta', message: `A pasta "${f.name}" (e subpastas) será apagada. As conversas voltam para "Sem pasta".`, confirmLabel: 'Apagar' });
    if (!ok) return;
    await deleteFolder(f.id);
    await loadTree();
  }

  function toggle(fid: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(fid) ? next.delete(fid) : next.add(fid);
      return next;
    });
  }

  /** O pedido vai pra conversa onde o artifact foi aberto: com duas na tela, pode não ser a principal. */
  function askAboutArtifact(a: ArtifactRef | ArtifactVersion, text: string) {
    const owner = artifact?.sessionId ?? a.sessionId;
    if (!artifactDocked || isMobile) closeArtifact(); // cobrindo o chat, sai da frente
    if (!owner || owner === activeId || !agent || !userId) { void send(text, null, false); return; }
    sendMessage(owner, agent.id, userId, text)
      .then(() => {
        if (owner !== beside?.id) useAppStore.getState().addToast('Pedido enviado pra outra conversa', 'green');
        return touchSession(owner);
      })
      .catch((e: Error) => useAppStore.getState().addToast('Falha ao enviar: ' + e.message, 'red'));
  }

  // Vira o texto digitado numa DEMANDA (fila async), opcionalmente delegada a outro agente.
  // Ações por mensagem (hover): copiar, ouvir, refazer, virar demanda.
  function copyMsg(text: string) { navigator.clipboard.writeText(plainImages(text).trim()); useAppStore.getState().addToast('Copiado', 'green'); }
  function startReply(m: ChatMessage) {
    setReplyTo({ id: m.id, role: m.role, text: summarizeForQuote(m.content), ...(m.role === 'assistant' && guestIds.length ? { agentId: m.agentId, by: nameOf(m.agentId) } : {}) });
    requestAnimationFrame(() => composerRef.current?.focus());
  }
  async function improveMyPrompt(m: ChatMessage) {
    const original = parseReply(m.content).body;
    if (!agent || !original.trim() || improvingId) return;
    setImprovingId(m.id);
    try {
      const improved = await improvePrompt(agent.id, original);
      if (improved && improved !== original) {
        setInput(improved);
        useAppStore.getState().addToast('Prompt melhorado no campo — revise e reenvie', 'green');
      } else {
        useAppStore.getState().addToast('Sem mudanças sugeridas', 'amber');
      }
    } catch (e) {
      useAppStore.getState().addToast('Melhorar prompt indisponível: ' + (e as Error).message, 'red');
    } finally {
      setImprovingId(null);
    }
  }
  /** Refaz a resposta com quem a deu; na vez passada por um colega, o pedido é o que abriu a rodada. */
  function regenerate(mi: number) {
    const asked = [...messages.slice(0, mi)].reverse().find((x) => x.role === 'user' && x.meta?.type !== ROOM_TURN);
    if (asked) void send(parseReply(asked.content).body, undefined, planMode, messages[mi].agentId);
  }
  async function msgToDemand(text: string, fromAgent = false) {
    if (!userId || !agent) return;
    try {
      await createDemand(userId, { title: demandTitle(plainImages(text)), description: demandDescription(text, { messages, agentName: agent.name, nameOf }), agentId: agent.id, callbackSessionId: activeId, tags: fromAgent ? [DELEGATED_TAG] : [] });
      useAppStore.getState().addToast(activeId ? 'Jogado nas Demandas — o resultado volta nesta conversa' : 'Jogado nas Demandas', 'green');
    } catch (e) { useAppStore.getState().addToast('Falha: ' + (e as Error).message, 'red'); }
  }

  // Ações a partir do resultado de um passo (modal): manda pro chat / demandas / hub.
  function handleStepAct(action: StepAction, ev: RunEvent) {
    const body = (ev.result ?? ev.input ?? '').trim();
    if (!body) return;
    if (action === 'demand') { msgToDemand(body, true); return; }
    const prompts: Record<Exclude<StepAction, 'demand'>, string> = {
      explica: `Sobre este resultado de um passo que você executou:\n\n${body}\n\nExplica isso pra mim em PT-BR, claro e direto.`,
      edai: `Sobre este resultado:\n\n${body}\n\nE daí? O que isso significa na prática e o que eu faço agora?`,
      resume: `Resume em até 4 bullets:\n\n${body}`,
      hub: `Publica este conteúdo como relatório no Hub Thribus (hub.thribustech.com) e me devolve o link de compartilhamento:\n\n${body}`,
    };
    send(prompts[action]);
  }

  // "+" → Virar demanda / Delegar pra…: vai direto pro time, com o contexto da conversa.
  function toDemand(targetAgentId: string) {
    const text = input.trim();
    if (!text) return;
    setPlusOpen(false); setDelegateOpen(false);
    sendToDemands(text, replyTo, targetAgentId);
  }

  // Manda o pedido pro quadro de demandas: a demanda roda em background (sem
  // ocupar o chat nem o teto de tempo do chat) e o RESULTADO VOLTA NESTA CONVERSA
  // (callback da ponte), entrando no contexto do próximo turno.
  async function sendToDemands(text: string, reply: ReplyRef | null, targetAgentId: string) {
    if (!agent || !userId || toTeamBusy) return;
    setToTeamBusy(true);
    try {
      let sessionId = activeId;
      if (!sessionId) {
        const s = await createSession(agent.id, userId, { workingDir: pendingWorkingDir, isolate: pendingIsolate, modelOverride: pendingBrain?.model, effortOverride: pendingBrain?.effort });
        const title = text.slice(0, 40);
        await renameSession(s.id, title).catch(() => {});
        setSessions((prev) => [{ ...s, title }, ...prev]);
        setActiveId(s.id);
        sessionId = s.id;
      }
      const d = await createDemand(userId, {
        title: demandTitle(plainImages(text)),
        description: demandDescription(text, { reply, messages, agentName: agent.name, nameOf }),
        agentId: targetAgentId,
        orchestrate: targetAgentId === 'bukowiski-thribus',
        scheduledAt: new Date().toISOString(),
        workingDir: sessions.find((x) => x.id === sessionId)?.workingDir ?? pendingWorkingDir ?? null,
        effort: asksUltracode(text) ? 'ultra' : null,
        callbackSessionId: sessionId,
      });
      // A demanda já existe: daqui pra frente nada pode reabrir o card (um 2º
      // clique criaria demanda duplicada). Falha no registro = sucesso parcial.
      setInput(''); setReplyTo(null);
      let recorded = true;
      try {
        await recordSentToDemands(sessionId, agent.id, userId, buildReplyContent(reply, text), d.id);
        await touchSession(sessionId).catch(() => {});
      } catch { recorded = false; }
      // listMessages direto (não refetch): vindo do orbe, o refetch desta closure
      // ainda vê a sessão antiga (null) e zeraria a lista.
      try {
        const msgs = await listMessages(sessionId);
        if (activeIdRef.current === sessionId) setMessages(msgs);
      } catch { /* o realtime traz */ }
      setView('chat'); setChatMode(true);
      useAppStore.getState().addToast(
        recorded
          ? 'Mandado pro quadro de demandas — o resultado volta aqui quando terminar'
          : 'Demanda criada no quadro (não consegui registrar aqui na conversa) — o resultado volta aqui mesmo assim',
        recorded ? 'green' : 'amber',
      );
    } catch (e) {
      useAppStore.getState().addToast('Falha ao mandar pro quadro: ' + (e as Error).message, 'red');
    } finally {
      setToTeamBusy(false);
    }
  }

  /** Verdadeiro só quando a mensagem foi mesmo gravada. `to` = só este responde, cite quem citar. */
  async function send(textArg?: string, replyArg?: ReplyRef | null, plan = planMode, to?: string): Promise<boolean> {
    const text = (textArg ?? input).trim();
    // Citação: só do composer principal (textArg undefined). Envio programático
    // (sugestões, refazer) pode passar replyArg explícito; senão vai sem citação.
    const reply = replyArg !== undefined ? replyArg : (textArg === undefined ? replyTo : null);
    const atts = attachments;
    if ((!text && atts.length === 0) || !agent || !userId) return false;
    if (sending || uploading > 0) {
      useAppStore.getState().addToast(sending ? 'Ainda estou enviando a mensagem anterior. Tente de novo em instantes.' : 'Espere o anexo terminar de subir e envie de novo.', 'amber');
      return false;
    }
    // Se falhar, o texto volta sem apagar o que ele escreveu nesse meio-tempo.
    const giveBack = () => setInput((cur) => (textArg === undefined && cur ? `${text}\n${cur}` : cur || text));
    // Com pergunta aberta a execução está parada esperando: o que ele digita é a resposta.
    if (question && textArg === undefined && !atts.length && !editingFrom) {
      setInput('');
      try { await answerQuestion(question.id, question.questions.map((q) => ({ question: q.question, answer: text }))); }
      catch (e) {
        setInput(text);
        useAppStore.getState().addToast('Não consegui responder: ' + (e as Error).message, 'red');
      }
      void refreshQuestion();
      return false;
    }
    stickToBottomRef.current = true; // ao enviar, volta a acompanhar o fundo
    setSending(true);
    setHistOpen(false);
    const edit = editingFrom;
    setEditingFrom(null);
    if (textArg === undefined) { setInput(''); setAttachments([]); setReplyTo(null); }
    // Marcador de reply embutido no content (invisível na UI, lido pela ponte).
    const content = buildReplyContent(reply, text);
    const { targets: [target, ...next], invite: called } = to
      ? { targets: [to === agent.id || guestIds.includes(to) ? to : agent.id], invite: [] }
      : addressed(text, { hostId: agent.id, guestIds, people: roomPeople, fallback: reply?.agentId ?? speakingTo });
    const meta: ChatMessageMeta | null = plan || next.length ? { ...(plan ? { plan: true } : {}), ...(next.length ? { room: { next } } : {}) } : null;

    let sessionId = activeId;
    let isFirst = false;
    if (!sessionId) {
      // Guard: sem id válido NÃO seguimos — senão `${undefined}` vira "undefined"
      // no .eq('id', …) e o Postgres rejeita ("invalid input syntax for type uuid").
      // Capturamos o erro REAL (não engolimos) pra diagnosticar a causa: JWT
      // expirado (autoRefresh falhou) vs RLS vs rede.
      let s: Awaited<ReturnType<typeof createSession>> | null = null;
      let createErr: unknown = null;
      try {
        s = await createSession(agent.id, userId, { workingDir: pendingWorkingDir, isolate: pendingIsolate, modelOverride: pendingBrain?.model, effortOverride: pendingBrain?.effort });
      } catch (err) {
        createErr = err;
      }
      if (!s?.id) {
        const errObj = createErr as { message?: string; code?: string; status?: number } | null;
        const errMsg = errObj?.message ?? '';
        const errCode = errObj?.code ?? errObj?.status ?? '';
        console.warn('[talk] createSession falhou; envio abortado', { message: errMsg, code: errCode, error: createErr, session: s });
        const isAuth = /jwt|expired|token|not authenticated|auth/i.test(errMsg) || errCode === 'PGRST301' || errObj?.status === 401;
        setSending(false);
        giveBack();
        setAttachments(atts);
        // Charles só vê print da tela (sem DevTools) → o detalhe real vai no toast.
        const detail = errMsg || String(errCode) || 'erro desconhecido';
        useAppStore.getState().addToast(
          (isAuth ? 'Sessão expirada — faça login de novo.' : `Não consegui criar a conversa: ${detail}`).slice(0, 140),
          'amber',
        );
        return false;
      }
      setSessions((prev) => [s, ...prev]);
      setActiveId(s.id);
      sessionId = s.id;
      isFirst = true;
    } else {
      isFirst = messages.length === 0;
    }

    // Editar & reenviar: apaga a msg editada e tudo depois antes de inserir a nova.
    if (edit && edit.createdAt && sessionId && edit.sessionId === sessionId) {
      try {
        await deleteMessagesFrom(sessionId, edit.createdAt);
        messages.filter((x) => x.createdAt >= edit.createdAt).forEach((x) => dropRuns(`${sessionId}/${x.id}`));
        setMessages((m) => m.filter((x) => !x.createdAt || x.createdAt < edit.createdAt));
      } catch (e) {
        setSending(false);
        giveBack();
        setEditingFrom(edit);
        useAppStore.getState().addToast('Falha ao editar: ' + (e as Error).message, 'red');
        return false;
      }
    }

    setMessages((m) => [
      ...m,
      { id: `tmp-${m.length}`, sessionId, agentId: target, userId, role: 'user', content, status: 'pending', channel: 'thribus', error: null, attachments: atts, createdAt: '', meta },
    ]);
    setView('chat'); setChatMode(true); // só vai pro chat com sessão + mensagem já no ar (sem flash)

    try {
      await joinRoom(sessionId, called);
      await sendMessage(sessionId, target, userId, content, atts, false, meta);
      await touchSession(sessionId);
      // auto-título na primeira mensagem
      if (isFirst) {
        const title = (text || atts[0]?.name || 'Anexo').slice(0, 40);
        await renameSession(sessionId, title).then(() => patchSession(sessionId, { title })).catch(() => { /* a mensagem já foi; fica “Nova conversa” */ });
      }
      await refetch();
      return true;
    } catch (e) {
      setMessages((m) => m.filter((x) => !x.id.startsWith('tmp-')));
      giveBack();
      setAttachments(atts);
      useAppStore.getState().addToast('Falha ao enviar: ' + (e as Error).message, 'red');
      return false;
    } finally {
      setSending(false);
    }
  }

  /** Abre a lista de colaboradores do @: citar quem está fora chama pra conversa. */
  function startInvite() {
    setInput((cur) => (/(^|\s)@$/.test(cur) ? cur : cur && !/\s$/.test(cur) ? `${cur} @` : `${cur}@`));
    requestAnimationFrame(() => (composerRef.current ?? landingComposerRef.current)?.focus());
  }
  /** Clicar em alguém da sala começa a mensagem por ele. */
  function talkTo(p: { name: string }) {
    setInput((cur) => `@${p.name} ${cur}`);
    requestAnimationFrame(() => composerRef.current?.focus());
  }
  function retryRoomTurn(m: ChatMessage) {
    retryTurn(m.id).then(refetch).catch((e: Error) => useAppStore.getState().addToast('Falha ao tentar de novo: ' + e.message, 'red'));
  }

  // Render recursivo de pasta → subpastas → sessões.
  const renderFolder = (f: ChatFolder, depth: number) => {
    const open = !collapsed.has(f.id);
    const sess = byFolder(f.id);
    const subs = childFolders(f.id);
    const dot = f.color ?? '#64748b';
    return (
      <div key={f.id}>
        <div
          draggable
          onDragStart={(e) => { dragItemRef.current = { type: 'folder', id: f.id }; e.dataTransfer.effectAllowed = 'move'; }}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOverId(f.id); }}
          onDragLeave={() => setDragOverId((c) => (c === f.id ? null : c))}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); dropOnTarget(f.id); }}
          className={`group flex items-center gap-1.5 pr-1 py-2.5 rounded-lg transition-colors ${dragOverId === f.id ? 'bg-brand/15 ring-1 ring-brand/40' : 'hover:bg-surface-hover'}`}
          style={{ paddingLeft: depth * 14 + 8 }}
        >
          <button onClick={() => toggle(f.id)} className="flex items-center gap-2 flex-1 min-w-0 text-left">
            {open ? <ChevronDown size={17} className="text-creme-faint shrink-0" /> : <ChevronRight size={17} className="text-creme-faint shrink-0" />}
            <Folder size={17} className="shrink-0" style={{ color: dot }} />
            <span className="text-[16.5px] font-semibold text-creme-dim truncate" style={f.color ? { color: f.color } : undefined}>{f.name}</span>
            <span className="text-[12px] text-creme-faint">{sess.length + subs.length}</span>
          </button>
          <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0">
            <button onClick={() => newFolder(f.id)} title="Criar pasta" className="text-creme-faint hover:text-brand p-1"><SubfolderIcon size={15} /></button>
            <button
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenuPos({ x: r.right, y: r.bottom }); setMenuFor(menuFor === f.id ? null : f.id); }}
              title="Opções"
              className={`p-1 transition-colors ${menuFor === f.id ? 'text-brand' : 'text-creme-faint hover:text-creme'}`}
            ><Cog size={15} /></button>
          </div>
        </div>
        {colorPickerFor === f.id && (
          <div className="flex items-center gap-1.5 py-1.5" style={{ paddingLeft: depth * 12 + 26 }}>
            {FOLDER_COLORS.map((c) => (
              <button key={c} onClick={() => { setFolderColor(f, c); setColorPickerFor(null); }} className="w-4 h-4 rounded-full border border-default hover:scale-110 transition-transform" style={{ background: c }} />
            ))}
            <button onClick={() => { setFolderColor(f, null); setColorPickerFor(null); }} title="Sem cor" className="w-4 h-4 rounded-full border border-default text-[10px] text-creme-faint flex items-center justify-center">×</button>
          </div>
        )}
        {open && (
          <div>
            {subs.map((sf) => renderFolder(sf, depth + 1))}
            {sess.map((s) => (
              <SessionItem key={s.id} session={s} active={s.id === activeId} depth={depth + 1} onClick={() => selectConversation(s.id)} onMenu={(pos) => setSessMenu({ id: s.id, ...pos })} onDragStartItem={() => { dragItemRef.current = { type: 'session', id: s.id }; }} />
            ))}
            {sess.length === 0 && subs.length === 0 && (
              <div className="text-[13px] text-creme-faint italic py-1" style={{ paddingLeft: (depth + 1) * 12 + 14 }}>vazia</div>
            )}
          </div>
        )}
      </div>
    );
  };

  function changeIsolate(on: boolean) {
    setPendingIsolate(on);
    isolatePreference.set(on);
    if (!active) return;
    patchSession(active.id, { isolate: on });
    setSessionIsolate(active.id, on).catch(() => {
      patchSession(active.id, { isolate: !on });
      useAppStore.getState().addToast('Falha ao salvar a escolha', 'red');
    });
  }
  const toggleCode = () => { if (codeOpen) useCodePanel.getState().close(); else useCodePanel.getState().show(); };
  const openSide = (id: string | null) => {
    if (id) { useCodePanel.getState().close(); setBesideId(null); closeArtifact(); }
    setSideFor(id);
  };
  const openBeside = (s: ChatSession) => {
    useCodePanel.getState().close(); setSideFor(null); closeArtifact();
    setBesideId(s.id);
    if (active?.workingDir && s.workingDir === active.workingDir && !(active.isolate && s.isolate)) {
      useAppStore.getState().addToast('As duas conversas mexem na mesma pasta. Evite pedir mudanças nos mesmos arquivos ao mesmo tempo.', 'amber');
    }
  };
  async function newBeside() {
    if (!agent || !userId) return;
    try {
      const s = await createSession(agent.id, userId, { workingDir: active?.workingDir, isolate: isolatePreference.get() });
      setSessions((prev) => [s, ...prev]);
      openBeside(s);
    } catch (e) {
      useAppStore.getState().addToast('Não consegui criar a conversa: ' + (e as Error).message, 'red');
    }
  }
  const openWindow = (s: ChatSession) => {
    openAppWindow(`/janela/conversa/${s.id}`, s.title).catch((e: Error) => useAppStore.getState().addToast(e.message, 'red'));
  };
  const saveNote = (text: string) => {
    const plain = finalAnswer(plainImages(text));
    const title = plain.split('\n').find((l) => /\p{L}/u.test(l))?.replace(/[#*_`>]/g, '').trim().slice(0, 80) || `Resposta do ${agent?.name ?? 'Bukowiski'}`;
    saveToNotes(title, plain)
      .then(() => useAppStore.getState().addToast('Salvo no app Notas', 'green'))
      .catch((e: Error) => useAppStore.getState().addToast(e.message, 'red'));
  };
  const createOnMac = (kind: 'reminder' | 'event', text = '') => {
    const plain = finalAnswer(plainImages(text));
    setMacDialog({ kind, title: plain.split('\n')[0].replace(/[#*_`>]/g, '').trim().slice(0, 80), notes: plain.slice(0, 2000) });
  };
  const lastReplyId = [...messages].reverse().find((m) => m.role === 'assistant' && m.status === 'done')?.id ?? '';
  const codePanelOn = Boolean(inChat && active && codeOpen);
  const beside = !isMobile && inChat && !(voiceMode && voiceSplit) ? sessions.find((s) => s.id === besideId && s.id !== activeId) ?? null : null;
  const artifactDocked = Boolean(inChat && artifact && !codePanelOn && !beside && sideFor !== activeId && !(voiceMode && voiceSplit));
  const wideAside = codePanelOn || Boolean(beside) || artifactDocked || Boolean(inChat && active && sideFor === active.id); // tela estreita: ocupa o lugar da lista de conversas
  const openPath = useOpenPath(activeId, Boolean(active?.workingDir));
  const fileDrop = useFileDrop((e) => { void dropFiles(e); });

  // ─── Comandos "//" — ações do painel, não viram mensagem ──────────────────────
  const panelCommands: PanelCommand[] = [
    { id: 'limpar', label: 'Nova conversa', hint: 'limpa o contexto', icon: <Plus size={15} />, keywords: ['clear', 'nova', 'limpar', 'novo', 'reset', 'new'], run: () => newSession(null) },
    { id: 'plano', label: planMode ? 'Desligar modo plano' : 'Modo plano', hint: 'planeja antes de executar', icon: <Lightbulb size={15} />, keywords: ['plano', 'plan', 'planejar'], run: () => setPlanMode((p) => !p) },
    { id: 'chamar', label: 'Chamar colaborador', hint: 'entra nesta conversa', icon: <UserPlus size={15} />, keywords: ['chamar', 'convidar', 'sala', 'grupo', 'time', 'invite'], run: startInvite },
    { id: 'anexar', label: 'Anexar arquivo', hint: 'img · PDF · vídeo', icon: <Paperclip size={15} />, keywords: ['anexar', 'arquivo', 'file', 'upload', 'attach'], run: () => (fileInputRef.current ?? heroFileRef.current)?.click() },
    ...(active && messages.length > 0 ? [{ id: 'lateral', label: 'Conversa lateral', hint: 'pergunta à parte, sem sujar esta', icon: <Columns2 size={15} />, keywords: ['lateral', 'side', 'btw', 'paralelo'], run: () => openSide(active.id) }] : []),
    ...(active && messages.length > 0 ? [{ id: 'codigo', label: 'Código', hint: 'mudanças, arquivos, PR e preview', icon: <Code2 size={15} />, keywords: ['codigo', 'code', 'diff', 'mudancas', 'arquivos', 'pr', 'preview', 'terminal'], run: () => useCodePanel.getState().show() }] : []),
    ...(!isMobile && inChat ? [{ id: 'ao-lado', label: 'Nova conversa ao lado', hint: 'duas conversas na mesma tela', icon: <PanelRight size={15} />, keywords: ['lado', 'dividir', 'split', 'duas'], run: () => { void newBeside(); } }] : []),
    ...(!isMobile && active && messages.length > 0 ? [{ id: 'janela', label: 'Abrir em outra janela', hint: 'esta conversa numa janela só dela', icon: <AppWindow size={15} />, keywords: ['janela', 'window', 'separar'], run: () => openWindow(active) }] : []),
    ...(isMacApp() ? [
      { id: 'lembrete', label: 'Criar lembrete', hint: 'no app Lembretes', icon: <BellPlus size={15} />, keywords: ['lembrete', 'reminder', 'lembrar'], run: () => createOnMac('reminder') },
      { id: 'evento', label: 'Criar evento', hint: 'no app Calendário', icon: <CalendarPlus size={15} />, keywords: ['evento', 'agenda', 'calendario', 'reuniao'], run: () => createOnMac('event') },
      { id: 'atalho', label: 'Rodar um Atalho do Mac', hint: 'app Atalhos', icon: <Workflow size={15} />, keywords: ['atalho', 'shortcut', 'automacao'], run: () => setMacDialog({ kind: 'shortcut', input: '' }) },
    ] : []),
    { id: 'agendar', label: 'Agendar rotina', hint: 'repetir no tempo', icon: <Clock size={15} />, keywords: ['agendar', 'rotina', 'schedule', 'cron'], run: () => setRoutineOpen(true) },
    { id: 'voz', label: 'Modo voz', hint: 'conversar falando', icon: <AudioLines size={15} />, keywords: ['voz', 'voice', 'falar', 'audio'], run: () => startPanelVoice() },
    { id: 'usage', label: 'Uso do contexto', hint: 'quanto da janela já usei', icon: <BarChart3 size={15} />, keywords: ['usage', 'uso', 'contexto', 'context', 'tokens', 'janela'], run: () => {
      const tokens = active?.contextTokens ?? 0;
      Promise.all([getCortexConfig(), active ? getSessionContextLimit(active.id) : Promise.resolve(null)]).then(([c, own]) => {
        const limit = own ?? c.contextLimitTokens;
        const pct = Math.min(100, Math.round((tokens / limit) * 100));
        const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
        useAppStore.getState().addToast(`Contexto: ${fmt(tokens)} / ${fmt(limit)} (${pct}%)`, 'green');
      }).catch(() => useAppStore.getState().addToast('Não consegui checar o uso agora.', 'red'));
    } },
    { id: 'compress', label: 'Comprimir contexto', hint: 'resume e libera a janela', icon: <Archive size={15} />, keywords: ['compress', 'comprimir', 'resumir', 'compact', 'limpar contexto'], run: () => compactConversation() },
    { id: 'skill', label: 'Salvar como skill', hint: 'vira procedimento reusável', icon: <Sparkles size={15} />, keywords: ['skill', 'salvar', 'procedimento', 'aprender', 'save'], run: () => send('/skill save') },
  ];
  const planChip = planMode && (
    <button onClick={() => setPlanMode(false)} className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand/15 text-brand-bright text-[11px] shrink-0" title="Só leitura: ele planeja e espera você aprovar. Clique pra desligar">
      <Lightbulb size={11} /> Modo plano <X size={11} />
    </button>
  );
  const composerMenu = useComposerMenu({
    input, setInput, commands: panelCommands, people: roomPeople, agentId,
    folder: (active ? active.workingDir : pendingWorkingDir) ?? null, guestIds,
  });

  if (!chatConfigured) {
    return <div className="p-6 text-creme-mute text-[13px]">Supabase não configurado — defina <code className="font-mono text-creme">.env.local</code>.</div>;
  }
  if (!agent && agentsLoading) {
    return (
      <div className="p-6 flex items-center gap-2 text-creme-faint text-[13px]">
        <Loader2 size={14} className="animate-spin" /> Carregando colaboradores…
      </div>
    );
  }
  if (!agent) {
    return <div className="p-6 text-creme-faint text-[13px]">Colaborador não encontrado.</div>;
  }

  // "Processar aqui": usa o que está no composer (o card é desta conversa) ou o
  // texto original, se o composer foi esvaziado.
  return (
    <LocalPathContext.Provider value={openPath}>
    <div className="relative flex-1 min-h-0 flex overflow-hidden">
      {/* Backdrop do drawer de conversas (mobile). absolute (não fixed): fica dentro
          da área do app, sem invadir a barra de status/notch no iOS. */}
      {convDrawer && <div className="md:hidden absolute inset-0 bg-black/55 z-[55]" onClick={() => setConvDrawer(false)} />}
      {/* Sessões + pastas — inline no desktop (recolhível), drawer no mobile */}
      <div className={`glass-strong border-r border-default flex flex-col bg-surface-1 min-h-0
        absolute inset-y-0 left-0 z-[60] w-[86vw] max-w-[320px] transition-transform duration-200 ${convDrawer ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}
        md:static md:z-auto md:translate-x-0 md:shadow-none md:w-[300px] md:shrink-0 ${navCollapsed ? 'md:hidden' : wideAside ? '[@media(min-width:768px)_and_(max-width:1700px)]:hidden' : ''}`}>
        <div className="p-3.5 border-b border-default space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-bold uppercase tracking-widest text-creme-faint">Conversas</span>
            <span className="flex-1" />
            {/* Celular: um menu só — o menu do app abre daqui (não há 2º hambúrguer) */}
            <button onClick={() => { setConvDrawer(false); setMobileNavOpen(true); }} className="md:hidden h-8 px-2.5 mr-1 rounded-lg border border-default text-[12px] font-semibold text-creme-dim hover:text-creme hover:bg-surface-hover inline-flex items-center gap-1.5 transition-colors">
              <Menu size={14} /> Menu do app
            </button>
            <button onClick={() => (isMobile ? setConvDrawer(false) : toggleNav())} title={isMobile ? 'Fechar' : 'Recolher conversas'} className="w-7 h-7 rounded-md text-creme-faint hover:text-creme hover:bg-surface-hover inline-flex items-center justify-center transition-colors">
              {isMobile ? <X size={16} /> : <PanelLeftClose size={15} />}
            </button>
          </div>
          <button
            onClick={() => newSession(null)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-white text-[14px] font-semibold transition-all bg-brand/85 hover:bg-brand backdrop-blur-md border border-brand-bright/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_10px_26px_-10px_rgba(107,143,94,0.55)]"
          >
            <Plus size={16} /> Nova sessão
          </button>
          <button
            onClick={() => newFolder(null)}
            className="glass-panel w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-surface-2 border border-default text-creme-mute text-[13px] hover:text-creme hover:bg-surface-hover transition-all"
          >
            <FolderPlus size={14} /> Nova pasta
          </button>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-creme-faint pointer-events-none" />
            <input
              value={sidebarQuery}
              onChange={(e) => setSidebarQuery(e.target.value)}
              placeholder="Buscar conversas…"
              className="w-full bg-surface-2 border border-default rounded-xl pl-9 pr-7 py-2 text-[14px] text-creme placeholder-creme-faint outline-none focus:border-brand transition-colors"
            />
            {sidebarQuery && (
              <button onClick={() => setSidebarQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-creme-faint hover:text-creme" title="Limpar"><X size={13} /></button>
            )}
          </div>
        </div>

        <div
          className={`flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5 transition-colors ${dragOverId === 'root' ? 'bg-brand/[0.06]' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOverId('root'); }}
          onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOverId((c) => (c === 'root' ? null : c)); }}
          onDrop={(e) => { e.preventDefault(); dropOnTarget(null); }}
        >
          {sq ? (
            /* ── Resultados da busca (flat) ───────────────────────────────── */
            searchResults.length > 0 ? (
              <div className="space-y-0.5">
                <div className="px-2 pt-1 pb-0.5 text-[12px] font-bold uppercase tracking-wider text-creme-faint">{searchResults.length} resultado{searchResults.length > 1 ? 's' : ''}</div>
                {searchResults.map((s) => (
                  <SessionItem key={s.id} session={s} active={s.id === activeId} depth={0} onClick={() => selectConversation(s.id)} onMenu={(pos) => setSessMenu({ id: s.id, ...pos })} onDragStartItem={() => { dragItemRef.current = { type: 'session', id: s.id }; }} />
                ))}
              </div>
            ) : (
              <div className="px-2 py-6 text-center text-[13.5px] text-creme-faint">Nenhuma conversa com "{sidebarQuery}".</div>
            )
          ) : (
          <>
          {rootFolders.map((f) => renderFolder(f, 0))}

          {/* Sessões sem pasta — com separadores por data (fixadas no topo) */}
          {ungrouped.length > 0 && (
            <div className="pt-1">
              {(() => {
                const pinned = ungrouped.filter((s) => s.pinnedAt);
                const rest = ungrouped.filter((s) => !s.pinnedAt);
                const groups = new Map<string, ChatSession[]>();
                for (const s of rest) { const b = dateBucket(s.updatedAt); if (!groups.has(b)) groups.set(b, []); groups.get(b)!.push(s); }
                const blocks: { label: string; pin?: boolean; items: ChatSession[] }[] = [];
                if (pinned.length) blocks.push({ label: 'Fixadas', pin: true, items: pinned });
                for (const b of DATE_ORDER) if (groups.has(b)) blocks.push({ label: b, items: groups.get(b)! });
                return blocks.map(({ label, pin, items }) => (
                  <div key={label}>
                    <div className="px-2 pt-1.5 pb-0.5 text-[12px] font-bold uppercase tracking-wider text-creme-faint flex items-center gap-1">{pin && <Pin size={10} className="text-brand-bright" />}{label}</div>
                    <div className="space-y-0.5">
                      {items.map((s) => (
                        <SessionItem key={s.id} session={s} active={s.id === activeId} depth={0} onClick={() => selectConversation(s.id)} onMenu={(pos) => setSessMenu({ id: s.id, ...pos })} onDragStartItem={() => { dragItemRef.current = { type: 'session', id: s.id }; }} />
                      ))}
                    </div>
                  </div>
                ));
              })()}
            </div>
          )}

          {sessions.length === 0 && (
            <div className="px-2 py-6 text-center text-[13.5px] text-creme-faint">
              Nenhuma sessão ainda.<br />Crie uma em "Nova sessão".
            </div>
          )}

          {/* Arquivadas */}
          {archivedSessions.length > 0 && (
            <div className="pt-2 mt-1 border-t border-default">
              <button onClick={() => setShowArchived((v) => !v)} className="w-full flex items-center gap-2 px-2 py-1.5 text-[12px] font-bold uppercase tracking-wider text-creme-faint hover:text-creme-mute transition-colors">
                {showArchived ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <Archive size={13} /> Arquivadas <span className="text-creme-faint/70">{archivedSessions.length}</span>
              </button>
              {showArchived && (
                <div className="space-y-0.5">
                  {archivedSessions.map((s) => (
                    <SessionItem key={s.id} session={s} active={s.id === activeId} depth={0} onClick={() => selectConversation(s.id)} onMenu={(pos) => setSessMenu({ id: s.id, ...pos })} onDragStartItem={() => { dragItemRef.current = { type: 'session', id: s.id }; }} />
                  ))}
                </div>
              )}
            </div>
          )}
          </>
          )}
        </div>

        {/* Config & docs + skill de voz */}
        <div className="p-2 border-t border-default shrink-0 space-y-0.5">
          <button
            onClick={() => setEditOpen(true)}
            className="group/cfg w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-surface-hover transition-colors text-left"
          >
            <div className="w-8 h-8 rounded-lg bg-brand/12 border border-brand/20 flex items-center justify-center text-brand-bright shrink-0 group-hover/cfg:bg-brand/18 transition-colors">
              <Settings2 size={15} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-semibold text-creme-dim group-hover/cfg:text-creme truncate transition-colors">Configurar {agent.name}</div>
              <div className="text-[11px] text-creme-faint truncate">Persona · modelo · skills · canal</div>
            </div>
            <ChevronRight size={15} className="text-creme-faint opacity-0 -translate-x-1 group-hover/cfg:opacity-60 group-hover/cfg:translate-x-0 transition-all shrink-0" />
          </button>
        </div>
      </div>

      {/* Thread */}
      <div {...fileDrop.handlers} className={`relative flex-1 flex flex-col bg-surface-0 min-w-0 min-h-0 ${wideAside ? 'md:min-w-[380px]' : ''} ${voiceMini ? 'pt-12' : ''}`}>
        {fileDrop.over && (
          <div className="absolute inset-2 z-[57] pointer-events-none rounded-2xl border-2 border-dashed border-brand/60 bg-surface-1/80 flex flex-col items-center justify-center gap-1.5 text-center">
            <FileDown size={26} className="text-brand-bright" />
            <div className="text-[15px] font-semibold text-creme">Solte aqui</div>
            <div className="text-[13px] text-creme-mute">{isMacApp() ? 'Arquivo vira anexo. Pasta vira a pasta de trabalho desta conversa.' : 'O arquivo vira anexo desta conversa.'}</div>
          </div>
        )}
        <div className="glass-panel relative z-30 h-14 md:h-16 px-1.5 md:px-6 flex items-center justify-between gap-1 md:gap-3 border-b border-default shrink-0">
          <div className="flex items-center gap-1 md:gap-3 min-w-0 flex-1 md:flex-initial">
            {/* Celular: um menu só — abre as conversas (e de lá o menu do app) */}
            <button onClick={() => setConvDrawer(true)} aria-label="Abrir menu" className="md:hidden w-11 h-11 rounded-xl text-creme-dim hover:text-creme hover:bg-surface-hover inline-flex items-center justify-center transition-colors shrink-0">
              <Menu size={20} />
            </button>
            {navCollapsed && (
              <button onClick={toggleNav} title="Mostrar conversas" className="hidden md:inline-flex w-9 h-9 rounded-lg text-creme-faint hover:text-creme hover:bg-surface-hover items-center justify-center transition-colors shrink-0">
                <PanelLeft size={17} />
              </button>
            )}
            {/* Avatar + nome abrem o perfil do colaborador (voltar pro orbe fica no botão "Orbe" da toolbar) */}
            <button
              onClick={() => setInfoOpen(true)}
              title={`Ver perfil de ${agent.name}`}
              className="hidden md:flex w-10 h-10 rounded-full bg-gradient-to-br from-brand-dim to-brand items-center justify-center text-[15px] font-bold text-white shrink-0 hover:ring-2 hover:ring-brand/50 active:scale-95 transition-all cursor-pointer"
            >
              {agent.name[0]}
            </button>
            {/* Título = a conversa aberta (antes não aparecia); sem conversa, o agente. */}
            <button onClick={() => setInfoOpen(true)} title={`Ver perfil de ${agent.name}`} className="min-w-0 flex-1 md:flex-initial text-left">
              <div className={`${HEADER_TITLE_CLASS[(inChat && active?.titleSize) || 'md']} font-bold tracking-tight text-creme flex items-center gap-2 hover:text-brand-bright transition-colors min-w-0`}>
                <span className="truncate" style={inChat && active ? titleColorStyle(active.color) : undefined}>{inChat && active ? sessionSource(active.title, active.source).clean : agent.name}</span>
                {!(inChat && active) && agent.isSupervisor && <Crown size={15} className="text-gold-bright shrink-0" />}
              </div>
              <div className="text-[12px] md:text-[12.5px] text-creme-faint truncate flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-semantic-green shrink-0" />
                {inChat && active ? `${[agent.id, ...guestIds].map(nameOf).join(', ')} · ${agent.status}` : `${agent.sector} · ${agent.status}`}
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1 md:gap-2 shrink-0">
            {/* Celular: voz em destaque + ⋯ com o resto (orbe, busca, uso, colaboradores) */}
            <button onClick={() => startPanelVoice()} aria-label="Modo voz" className="md:hidden w-11 h-11 rounded-xl bg-brand/12 text-brand-bright inline-flex items-center justify-center active:scale-95 transition-transform">
              <Headphones size={20} />
            </button>
            <div className="relative md:hidden">
              <button onClick={() => setMoreOpen((o) => !o)} aria-label="Mais opções" className="w-11 h-11 rounded-xl text-creme-dim hover:bg-surface-hover inline-flex items-center justify-center">
                <MoreVertical size={20} className="rotate-90" />
              </button>
              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-[55]" onClick={() => setMoreOpen(false)} />
                  <div className="absolute right-0 mt-1.5 w-60 bg-surface-1 border border-default rounded-2xl shadow-[0_20px_50px_-12px_rgba(0,0,0,0.8)] z-[56] p-1.5">
                    {[
                      { label: 'Tela inicial', icon: <Sparkles size={16} />, on: () => { setActiveId(null); setMessages([]); setView('orb'); setChatMode(false); setHistOpen(false); } },
                      ...(inChat ? [{ label: 'Buscar na conversa', icon: <Search size={16} />, on: () => { setConvSearch(''); window.setTimeout(() => searchInputRef.current?.focus(), 30); } }] : []),
                      ...(inChat && active ? [{ label: 'Chamar colaborador', icon: <UserPlus size={16} />, on: startInvite }, { label: 'Conversa lateral', icon: <Columns2 size={16} />, on: () => openSide(active.id) }, { label: 'Código', icon: <Code2 size={16} />, on: toggleCode }] : []),
                      ...(inChat && messages.length >= 8 && !waiting ? [{ label: isCompacting ? 'Compactando…' : 'Compactar conversa', icon: <History size={16} />, on: () => { if (!isCompacting) compactConversation(); } }] : []),
                      { label: 'Uso por sessão', icon: <BarChart3 size={16} />, on: () => setUsageOpen(true) },
                      { label: 'Trocar colaborador', icon: <Users size={16} />, on: () => setSwitcherOpen(true) },
                      { label: 'Menu do app', icon: <Menu size={16} />, on: () => setMobileNavOpen(true) },
                    ].map((it) => (
                      <button key={it.label} onClick={() => { setMoreOpen(false); it.on(); }} className="w-full h-11 px-3 rounded-xl flex items-center gap-3 text-[14px] text-creme-dim hover:bg-surface-hover hover:text-creme text-left">
                        <span className="text-creme-faint">{it.icon}</span>{it.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {inChat && active && (
              <div className="hidden md:block">
                <InviteButton people={roomPeople} hostId={agent.id} guestIds={guestIds} onInvite={invite} className="w-9 h-9 rounded-xl text-creme-faint hover:text-brand-bright hover:bg-brand/10 inline-flex items-center justify-center transition-colors" />
              </div>
            )}
            {/* Desktop: toolbar segmentada de vidro — orbe · uso · voz */}
            <div className="hidden md:flex items-center gap-0.5 p-1 rounded-2xl glass-panel bg-surface-2/80 border border-default shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_24px_-16px_rgba(0,0,0,0.55)]">
              <button
                onClick={() => { setActiveId(null); setMessages([]); setView("orb"); setChatMode(false); setHistOpen(false); }}
                title="Tela inicial — o orbe"
                className="group/seg h-8 px-1.5 flex items-center rounded-xl text-creme-mute hover:text-brand-bright hover:bg-brand/10 active:scale-90 transition-all"
              >
                <Sparkles size={16} className="shrink-0" />
                <span className="max-w-0 group-hover/seg:max-w-[120px] group-hover/seg:ml-1.5 overflow-hidden whitespace-nowrap text-[12px] font-semibold transition-all duration-200">Orbe</span>
              </button>
              <button
                onClick={() => setUsageOpen(true)}
                title="Uso por sessão — tokens, custo e contexto de cada conversa"
                className="group/seg h-8 px-1.5 flex items-center rounded-xl text-creme-mute hover:text-creme hover:bg-surface-hover active:scale-90 transition-all"
              >
                <BarChart3 size={16} className="shrink-0" />
                <span className="max-w-0 group-hover/seg:max-w-[120px] group-hover/seg:ml-1.5 overflow-hidden whitespace-nowrap text-[12px] font-semibold transition-all duration-200">Uso</span>
              </button>
              <button
                onClick={() => startPanelVoice()}
                title="Modo voz — conversa falando nesta conversa"
                className="group/seg h-8 px-1.5 flex items-center rounded-xl text-creme-mute hover:text-brand-bright hover:bg-brand/10 active:scale-90 transition-all"
              >
                <Headphones size={16} className="shrink-0" />
                <span className="max-w-0 group-hover/seg:max-w-[120px] group-hover/seg:ml-1.5 overflow-hidden whitespace-nowrap text-[12px] font-semibold transition-all duration-200">Voz</span>
              </button>
            </div>

            {inChat && active && (
              <button
                onClick={() => openSide(sideFor === active.id ? null : active.id)}
                title="Conversa lateral: pergunta à parte, sem sujar esta"
                aria-pressed={sideFor === active.id}
                className={`hidden md:inline-flex w-9 h-9 rounded-xl items-center justify-center transition-colors shrink-0 ${sideFor === active.id ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover'}`}
              >
                <Columns2 size={16} />
              </button>
            )}
            {inChat && active && (
              <button
                onClick={toggleCode}
                title="Código: mudanças, arquivos, PR e preview"
                aria-label="Código"
                aria-pressed={codeOpen}
                className={`hidden md:inline-flex w-9 h-9 rounded-xl items-center justify-center transition-colors shrink-0 ${codeOpen ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover'}`}
              >
                <Code2 size={16} />
              </button>
            )}
            {inChat && (
              <button
                onClick={() => { setConvSearch((s) => (s === null ? '' : null)); window.setTimeout(() => searchInputRef.current?.focus(), 30); }}
                title="Buscar nesta conversa (⌘F)"
                className={`hidden md:inline-flex w-9 h-9 rounded-xl items-center justify-center transition-colors shrink-0 ${convSearch !== null ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover'}`}
              >
                <Search size={16} />
              </button>
            )}

            {/* Trocar colaborador */}
            <div className="relative">
            <button
              onClick={() => setSwitcherOpen((o) => !o)}
              className="hidden md:flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-2xl glass-panel bg-surface-2/80 border border-default text-[13px] font-semibold text-creme-dim hover:text-creme hover:border-brand/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_24px_-16px_rgba(0,0,0,0.55)] transition-colors"
            >
              <span className="w-7 h-7 rounded-xl bg-brand/12 flex items-center justify-center shrink-0"><Users size={15} className="text-brand-bright" /></span>
              <span className="hidden lg:inline">Colaboradores</span>
              <ChevronDown size={14} className={`text-creme-faint transition-transform ${switcherOpen ? 'rotate-180' : ''}`} />
            </button>
            {switcherOpen && (
              <>
                <div className="fixed inset-0 z-[55]" onClick={() => { setSwitcherOpen(false); setSwitcherQuery(''); }} />
                <div className="glass-strong absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] max-h-[66vh] flex flex-col bg-surface-1 border border-default rounded-2xl shadow-2xl z-[56] overflow-hidden">
                  <div className="p-2 border-b border-default">
                    <div className="relative">
                      <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-creme-faint pointer-events-none" />
                      <input
                        value={switcherQuery}
                        onChange={(e) => setSwitcherQuery(e.target.value)}
                        placeholder="Buscar colaborador…"
                        autoFocus
                        className="w-full bg-surface-2 border border-default rounded-lg pl-8 pr-2 py-1.5 text-[12.5px] text-creme placeholder-creme-faint outline-none focus:border-brand transition-colors"
                      />
                    </div>
                  </div>
                  <div className="overflow-y-auto py-1.5 px-1.5 space-y-0.5">
                    {(() => {
                      const q = switcherQuery.trim().toLowerCase();
                      const list = q ? collaborators.filter((c) => c.name.toLowerCase().includes(q) || (c.sector ?? '').toLowerCase().includes(q)) : collaborators;
                      if (list.length === 0) return <div className="px-3 py-4 text-center text-[12px] text-creme-faint">Nenhum colaborador.</div>;
                      // Agrupa por setor — Liderança no topo, "Sem setor" no fim.
                      const LEAD = 'Liderança';
                      const groups = new Map<string, typeof list>();
                      for (const c of list) {
                        const key = c.isSupervisor ? LEAD : (c.sector || 'Sem setor');
                        if (!groups.has(key)) groups.set(key, []);
                        groups.get(key)!.push(c);
                      }
                      const keys = [...groups.keys()].sort((a, b) =>
                        a === LEAD ? -1 : b === LEAD ? 1 : a === 'Sem setor' ? 1 : b === 'Sem setor' ? -1 : a.localeCompare(b),
                      );
                      return keys.map((key) => (
                        <div key={key} className="mb-0.5">
                          <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-creme-faint">{key}</div>
                          {groups.get(key)!.map((c) => (
                            <button
                              key={c.id}
                              onClick={() => { setSwitcherOpen(false); setSwitcherQuery(''); setView('orb'); setActiveId(null); setMessages([]); navigate(`/talk?agent=${c.id}`); }}
                              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-left transition-colors ${c.id === agent.id ? 'bg-brand/12 ring-1 ring-brand/25' : 'hover:bg-surface-hover'}`}
                            >
                              <div className="flex-1 min-w-0">
                                <div className="text-[13px] font-semibold text-creme flex items-center gap-1 truncate">{c.name}{c.isSupervisor && <Crown size={11} className="text-gold-bright shrink-0" />}</div>
                              </div>
                              {c.id === agent.id && <Check size={14} className="text-brand-bright shrink-0" />}
                            </button>
                          ))}
                        </div>
                      ));
                    })()}
                  </div>
                </div>
              </>
            )}
            </div>
          </div>
        </div>

        {/* Busca dentro da conversa (⌘F) */}
        {convSearch !== null && inChat && (
          <div className="shrink-0 flex items-center gap-2 px-6 py-2 border-b border-default bg-surface-1/90">
            <Search size={15} className="text-creme-faint shrink-0" />
            <input
              ref={searchInputRef}
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); navSearch(e.shiftKey ? -1 : 1); }
                else if (e.key === 'Escape') { e.preventDefault(); setConvSearch(null); }
              }}
              placeholder="Buscar nesta conversa…"
              className="flex-1 bg-transparent text-[14px] text-creme placeholder-creme-faint focus:outline-none"
            />
            <span className="text-[12px] font-mono text-creme-faint shrink-0 tabular-nums">
              {searchMatches.length ? `${searchIdx + 1}/${searchMatches.length}` : (convSearch.trim() ? 'nada' : '')}
            </span>
            <button onClick={() => navSearch(-1)} disabled={!searchMatches.length} title="Anterior (Shift+Enter)" className="w-7 h-7 rounded-lg flex items-center justify-center text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-30 transition-colors"><ChevronUp size={15} /></button>
            <button onClick={() => navSearch(1)} disabled={!searchMatches.length} title="Próximo (Enter)" className="w-7 h-7 rounded-lg flex items-center justify-center text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-30 transition-colors"><ChevronDown size={15} /></button>
            <button onClick={() => setConvSearch(null)} title="Fechar (Esc)" className="w-7 h-7 rounded-lg flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors"><X size={16} /></button>
          </div>
        )}

        <div className="flex-1 relative overflow-hidden">
          {!inChat ? (
            /* Boas-vindas estilo CORTEX — esfera animada + saudação */
            <div className="absolute inset-0 flex flex-col items-center justify-end md:justify-center overflow-hidden">
              {/* Esfera — mais acesa (opacidade alta). Celular: menor e no alto (a ação fica embaixo, no polegar). */}
              <div
                className="absolute top-[26%] md:top-auto aspect-square w-[min(76vw,44vh)] md:w-[min(82vmin,640px)] rounded-full overflow-hidden opacity-90"
                style={{ WebkitMaskImage: 'radial-gradient(circle, #000 86%, transparent 99%)', maskImage: 'radial-gradient(circle, #000 86%, transparent 99%)' }}
              >
                <NeuralSphere className="absolute inset-0" intensity={sphereIntensity} pulseSpeed={0.9} />
              </div>

              {/* Scrim — escurece o centro pra o texto/composer ficarem legíveis */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ background: 'radial-gradient(60% 52% at 50% 50%, rgb(var(--surface-0) / 0.88) 0%, rgb(var(--surface-0) / 0.5) 48%, transparent 74%)' }}
              />

              {/* Saudação "Bom dia, Charles" (pela hora) — FORA da esfera, no topo,
                  entra DIGITANDO + brilho, como se estivesse te cumprimentando. */}
              <div className="absolute top-[6vh] inset-x-0 z-0 text-center px-6 pointer-events-none">
                <div>
                  {/* short: só entra em tela baixa (notebook Windows) — Mac normal fica com o vw original */}
                  <div className="greet-anim inline-block text-[clamp(30px,4.8vw,52px)] short:text-[clamp(26px,5.2vmin,38px)] font-extrabold tracking-tight leading-none">
                    <Typewriter once phrases={[`${greeting}, ${firstName}`]} speed={85} />
                  </div>
                </div>
                {/* Linha dinâmica — EMBAIXO do nome, MESMO efeito de digitação + brilho */}
                {dynGreet && (
                  <div className="mt-3">
                    <div className="greet-anim inline-block text-[clamp(15px,2.4vw,23px)] short:text-[clamp(13px,2.8vmin,18px)] font-semibold tracking-tight leading-snug max-w-[620px]">
                      <Typewriter key={dynGreet} once phrases={[dynGreet]} speed={30} />
                    </div>
                  </div>
                )}
              </div>

              {/* short: barra acompanha a esfera (que já escala por vmin) só em
                  tela baixa/larga (notebook) — no Mac (altura normal) fica 600px fixo */}
              <div className="relative z-10 w-full max-w-[600px] short:max-w-[min(600px,74vmin)] flex flex-col items-center text-center px-3 md:px-6 pb-3 md:pb-0">
                {/* Começo rápido — chips do COO (caixa/infra/demandas) SÓ pro Bukowiski (supervisor).
                    Pros outros colaboradores não faz sentido — fica só a barra. */}
                {/* Atenção agora — só aparece quando há algo real pra ver (escalações + sistemas com problema) */}
                {agent.isSupervisor && (() => {
                  const prio: Record<string, string> = { critical: '#ef4444', high: '#f97316', medium: '#f59e0b', low: '#64748b' };
                  const items: { color: string; text: string; on: () => void }[] = [
                    ...escalations.map((e) => ({ color: prio[e.priority] ?? '#f59e0b', text: `Escalação · ${e.agentName}: ${e.reason}`, on: () => send(`Me ajuda a resolver a escalação do ${e.agentName}: ${e.reason}`) })),
                    ...(orbSystems?.issues ?? []).map((s) => ({ color: '#ef4444', text: `Sistema · ${s.name} (${s.status.replace(/_/g, ' ')})`, on: () => navigate('/status') })),
                  ];
                  if (items.length === 0) return null;
                  return (
                    <div className="w-full mb-4 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-left backdrop-blur-md shadow-[0_12px_30px_-18px_rgba(0,0,0,0.7)]">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300/90 mb-2">
                        <AlertTriangle size={12} /> Atenção agora · {items.length}
                      </div>
                      <div className="space-y-1.5">
                        {items.slice(0, 4).map((a, i) => (
                          <button key={i} onClick={a.on} className="group/at w-full flex items-center gap-2 text-[13px] text-creme-dim hover:text-creme transition-colors text-left">
                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: a.color }} />
                            <span className="flex-1 min-w-0 truncate">{a.text}</span>
                            <ChevronRight size={13} className="text-creme-faint shrink-0 group-hover/at:translate-x-0.5 transition-transform" />
                          </button>
                        ))}
                        {items.length > 4 && <div className="text-[11.5px] text-creme-faint pl-3.5">+{items.length - 4} mais</div>}
                      </div>
                    </div>
                  );
                })()}


                {/* Composer no MEIO (igual à referência) — onde estava. Celular: por último, no polegar. */}
                <div className="w-full order-last md:order-none mt-3 md:mt-0">
                  {/* Anexos selecionados no hero — mesmo state do composer da conversa */}
                  <AttachmentChips attachments={attachments} uploading={uploading} onRemove={removeAttachment} className="justify-center" />
                  <input ref={heroFileRef} type="file" multiple className="hidden" onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
                  {recording ? (
                    <AudioRecorderBar agentId={agentId ?? ''} onResult={(t) => { setRecording(false); if (t) setInput((c) => (c ? `${c} ${t}` : t)); }} onCancel={() => setRecording(false)} />
                  ) : (
                    <div
                      className="glass-panel relative flex items-center gap-2 bg-surface-2 border border-default rounded-2xl pl-4 pr-2.5 py-2.5 transition-colors shadow-[0_18px_46px_-22px_rgba(0,0,0,0.75)]"
                    >
                      {composerMenu.menu}
                      <textarea
                        ref={landingComposerRef}
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={(e) => { if (composerMenu.onKeyDown(e)) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                        onPaste={(e) => { const fs = Array.from(e.clipboardData?.files ?? []); if (fs.length) { e.preventDefault(); addFiles(fs); } }}
                        rows={1}
                        placeholder={`Mensagem para ${agent.name}…`}
                        className="flex-1 resize-none bg-transparent py-1 text-[15px] leading-[1.5] text-creme placeholder-creme-faint focus:outline-none"
                      />
                      <button onClick={() => heroFileRef.current?.click()} title="Anexar arquivo — img · PDF · vídeo" className="w-9 h-9 rounded-xl flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors"><Paperclip size={17} /></button>
                      <button onClick={() => startPanelVoice()} title="Modo voz" className="w-9 h-9 rounded-xl flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors"><Headphones size={17} /></button>
                      <button onClick={() => setRecording(true)} title="Gravar áudio" className="w-9 h-9 rounded-xl flex items-center justify-center text-creme-faint hover:text-creme hover:bg-surface-hover transition-colors"><Mic size={17} /></button>
                      <button onClick={() => send()} disabled={sending || uploading > 0 || (!input.trim() && attachments.length === 0)} className="w-10 h-10 rounded-xl bg-brand text-white flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-brand-bright transition-colors">{sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}</button>
                    </div>
                  )}
                  {/* Pasta de trabalho da 1ª mensagem — onde o colaborador vai rodar.
                      Se já houver sessão ativa (vazia), aplica nela; senão guarda pra criação. */}
                  <div className="mt-2 flex items-center justify-start gap-1.5 px-1">
                    <CortexBrainBar sessionId={activeId} compact draft={pendingBrain} onDraftChange={setPendingBrain} />
                    <WorkFolderBar
                      workingDir={active ? active.workingDir : pendingWorkingDir}
                      isolate={active ? active.isolate : pendingIsolate}
                      onIsolate={changeIsolate}
                      started={messages.length > 0}
                      onChange={(path) => {
                        setPendingWorkingDir(path);
                        if (active) {
                          patchSession(active.id, { workingDir: path });
                          setSessionWorkingDir(active.id, path).catch(() => useAppStore.getState().addToast('Falha ao salvar a pasta', 'red'));
                          if (!messages.length && active.isolate !== pendingIsolate) changeIsolate(pendingIsolate);
                        }
                      }}
                    />
                    {planChip}
                    <button
                      onClick={playBriefing}
                      className="md:hidden ml-auto h-[30px] flex items-center gap-1.5 px-2.5 rounded-full border border-gold/40 bg-gold/10 text-gold-bright text-[12px] font-semibold whitespace-nowrap active:bg-gold/20 transition-colors"
                    >
                      <Volume2 size={13} className="shrink-0" /> Briefing
                    </button>
                  </div>
                </div>

                {/* Modo de fala — briefing falado, ABAIXO da barra (desktop). No celular
                    vira um chip ao lado do modelo/pasta. Texto adaptado ao colaborador. */}
                <button
                  onClick={playBriefing}
                  className="hidden md:flex w-full md:w-auto justify-center md:justify-start mt-2 md:mt-5 short:mt-3 items-center gap-2 pl-3.5 pr-4 py-3 md:py-2.5 short:py-2 rounded-2xl border border-gold/45 bg-gold/10 text-gold-bright text-[14px] short:text-[13px] font-semibold hover:bg-gold/20 transition-colors shadow-[0_12px_30px_-16px_rgba(0,0,0,0.7)]"
                >
                  <Volume2 size={15} className="shrink-0" /> Ouvir briefing do dia
                </button>

                {/* Histórico: lista clicável (dropdown) + retomar última. Você escolhe ir pro chat. */}
                {(() => {
                  const visible = sessions.filter((x) => !x.archivedAt);
                  if (visible.length === 0) return null;
                  const sorted = [...visible].sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1));
                  const last = sorted[0];
                  return (
                    <div className="order-1 md:order-none w-full md:w-auto mt-0 md:mt-5 short:mt-3 relative max-w-[calc(100vw-1.5rem)]">
                      <div className="flex items-center gap-3 max-w-full text-[13px] rounded-full bg-surface-1/80 backdrop-blur-md border border-default px-4 py-2 shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65)]">
                        <button onClick={() => setHistOpen((o) => !o)} className="flex items-center gap-1.5 shrink-0 text-creme-mute hover:text-creme transition-colors">
                          <Clock size={13} className="text-creme-faint" /> histórico <span className="text-creme font-bold">{visible.length}</span>
                          <ChevronDown size={12} className={`text-creme-faint transition-transform ${histOpen ? 'rotate-180' : ''}`} />
                        </button>
                        <span className="w-px h-3.5 bg-creme/15" />
                        <button onClick={() => enterConversation(active && messages.length > 0 ? active.id : last.id)} className="flex items-center gap-1.5 text-brand-bright font-semibold hover:text-brand transition-colors min-w-0 max-w-[280px]">
                          <ChevronRight size={13} className="shrink-0" /> <span className="truncate">{last.title ? `Retomar · ${last.title}` : 'retornar ao chat'}</span>
                        </button>
                      </div>
                      {histOpen && (
                        <>
                          <div className="fixed inset-0 z-[40]" onClick={() => setHistOpen(false)} />
                          <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-72 max-w-[calc(100vw-1.5rem)] max-h-72 overflow-y-auto bg-surface-1 border border-default rounded-xl shadow-2xl z-[41] py-1.5 text-left">
                            <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-creme-faint">Conversas recentes</div>
                            {sorted.map((s) => (
                              <button key={s.id} onClick={() => selectConversation(s.id)} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-surface-hover transition-colors">
                                <MessageSquare size={13} className="text-creme-faint shrink-0" />
                                <span className="flex-1 min-w-0 truncate text-[15px] text-left text-creme-dim" style={titleColorStyle(s.color)}>{s.title}</span>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : (
            <div
              ref={scrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                // "grudado" = a até 80px do fundo. Subiu mais que isso → pausa o auto-scroll.
                stickToBottomRef.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
              className="absolute inset-0 overflow-y-auto px-3 md:px-6 py-4 md:py-6 space-y-5"
            >
              {/* Compactar conversa — flutua no topo em conversas longas. Gera um
                  resumo (TL;DR) e recomeça o contexto a partir dele; o histórico
                  visual fica intacto. Ver requestCompaction / ponte (caminho C). */}
              {/* Celular: o banner cobria o texto — lá a ação mora no menu ⋯ do cabeçalho. */}
              {messages.length >= 8 && !waiting && !isMobile && (
                <div className="sticky top-0 z-20 flex justify-center pointer-events-none -mt-2 mb-1">
                  <button
                    onClick={compactConversation}
                    disabled={isCompacting}
                    title="Compactar: gera um resumo e recomeça o contexto a partir dele (o histórico continua visível). Deixa as próximas mensagens mais baratas."
                    className="pointer-events-auto flex items-center gap-2 pl-2.5 pr-3.5 py-1.5 rounded-full glass-panel bg-surface-2/80 border border-default text-[12px] shadow-[0_8px_24px_-14px_rgba(0,0,0,0.6)] hover:border-brand/40 disabled:opacity-60 transition-colors"
                  >
                    {isCompacting ? <Loader2 size={13} className="text-brand-bright shrink-0 animate-spin" /> : <History size={13} className="text-brand-bright shrink-0" />}
                    <span className="font-semibold text-creme-dim">{isCompacting ? 'Compactando…' : 'Compactar conversa'}</span>
                    {!isCompacting && <span className="text-creme-faint">{messages.length} mensagens · TL;DR</span>}
                  </button>
                </div>
              )}
              {messages.map((m, mi) =>
                m.role === 'system' ? (
                  /* Marcador de compactação — divisor + o TL;DR (recolhível). Daqui
                     pra cima o modelo só "lembra" do resumo; as msgs continuam visíveis. */
                  <div key={m.id} data-msg-id={m.id} className="flex flex-col items-center gap-2 py-1 scroll-mt-4">
                    <div className="flex items-center gap-2 w-full">
                      <div className="flex-1 h-px bg-default" />
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-creme-faint shrink-0"><Pin size={11} className="text-brand-bright" /> Contexto compactado</span>
                      <div className="flex-1 h-px bg-default" />
                    </div>
                    <div className="w-full max-w-[88%] glass-panel bg-surface-2/70 border border-default rounded-2xl px-4 py-3">
                      <button onClick={() => toggleExpanded(m.id)} className="flex items-center gap-2 mb-1 text-[11px] font-semibold text-brand-bright hover:text-brand transition-colors">
                        <History size={12} /> Resumo da conversa {expandedMsgs.has(m.id) ? '· recolher' : '· ver'}
                      </button>
                      {expandedMsgs.has(m.id) ? (
                        /* Mesmo renderizador rico das mensagens (markdown: títulos, tabelas, código, negrito) */
                        <StreamingMarkdown text={m.content} streaming={false} onAction={handleSuggestion} onOpenArtifact={openArtifact} />
                      ) : (
                        <button onClick={() => toggleExpanded(m.id)} className="text-left w-full">
                          <div className="whitespace-pre-wrap line-clamp-3 text-[13.5px] leading-relaxed text-creme-dim">{m.content}</div>
                        </button>
                      )}
                    </div>
                  </div>
                ) : m.role === 'user' && m.content.startsWith(BRIEFING_MARK) ? (
                  <div key={m.id} data-msg-id={m.id} className="flex justify-end">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-gold/40 bg-gold/10 text-gold-bright text-[13px] font-semibold">
                      <Volume2 size={13} /> Briefing do dia
                    </span>
                  </div>
                ) : m.meta?.type === ROOM_TURN ? (
                  <div key={m.id} data-msg-id={m.id}><RoomTurnLine message={m} nameOf={nameOf} onRetry={retryRoomTurn} /></div>
                ) : m.meta?.type === 'files_restored' ? (
                  <div key={m.id} data-msg-id={m.id}>
                    <RestoredNote text={m.content} onUndo={m.meta.point && m.sessionId ? () => restoreFiles(m.sessionId!, m.meta!.point!) : undefined} />
                  </div>
                ) : m.role === 'user' ? (() => {
                  const { reply, body } = parseReply(m.content);
                  const COLLAPSE_AT = 440;
                  const isLong = body.length > COLLAPSE_AT;
                  const open = expandedMsgs.has(m.id);
                  const shown = isLong && !open ? body.slice(0, COLLAPSE_AT).trimEnd() : body;
                  const time = m.createdAt ? new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
                  return (
                  <div key={m.id} data-msg-id={m.id} onClick={toggleActions(m.id)} className={`group flex flex-col items-end gap-1 scroll-mt-4 rounded-[20px] transition-shadow ${flashId === m.id ? 'ring-2 ring-brand/60' : ''}`}>
                    <div className="flex items-end gap-2.5 max-w-[85%] md:max-w-[82%]">
                      <div className="px-3.5 py-2.5 md:px-[18px] md:py-3 rounded-[18px] rounded-br-md bg-brand-dim text-white text-[15px] md:text-[16px] leading-[1.5] shadow-[0_12px_28px_-16px_rgba(0,0,0,0.55)] min-w-0">
                        {reply && (
                          <div className="mb-2">
                            <ReplyQuote role={reply.role} text={reply.text} agentName={reply.by ?? agent.name} variant="onBrand" />
                          </div>
                        )}
                        {m.attachments.length > 0 && <MessageAttachments items={m.attachments} />}
                        {body && (
                          <span className="whitespace-pre-wrap">
                            {shown}{isLong && !open && '… '}
                            {isLong && (
                              <button onClick={() => toggleExpanded(m.id)} className="text-white/85 underline underline-offset-2 hover:text-white text-[13px] font-semibold">
                                {open ? 'ver menos' : 'ver mais'}
                              </button>
                            )}
                          </span>
                        )}
                        {m.status === 'error' && (
                          <div className="text-[11px] mt-1 text-white/80 flex items-center gap-2 flex-wrap">
                            <span>erro: {m.error}</span>
                            <button onClick={() => send(body)} disabled={sending} className="underline underline-offset-2 hover:text-white disabled:opacity-50 shrink-0">↻ Reenviar</button>
                          </div>
                        )}
                      </div>
                    </div>
                    {m.meta?.type === 'sent_to_demands' && m.meta.demand_id && (
                      <DemandCard demandId={m.meta.demand_id} agentNames={agentNames} onOpen={() => navigate('/demands')} onStepAct={handleStepAct} />
                    )}
                    {m.meta?.plan && (
                      <span className="flex items-center gap-1 mr-0.5 text-[11px] font-semibold text-creme-faint"><Lightbulb size={12} className="text-brand-bright" /> Modo plano</span>
                    )}
                    {m.meta?.type === 'pr_fix' && (
                      <span className="flex items-center gap-1 mr-0.5 text-[11px] font-semibold text-creme-faint"><GitPullRequest size={12} className="text-brand-bright" /> Pedido automático do PR</span>
                    )}
                    {m.meta?.steered_into && (
                      <span className="flex items-center gap-1.5 mr-0.5 text-[11px] font-semibold text-creme-faint" title="Ele leu enquanto trabalhava no pedido anterior; a resposta sai junto">
                        <Check size={12} className="text-brand-bright" /> Lida durante a tarefa
                      </span>
                    )}
                    {/* horário + ações: hover no desktop, toque na mensagem no celular */}
                    <div className={`items-center gap-1 mr-0.5 flex-wrap justify-end ${isMobile ? (actionsFor === m.id ? 'flex' : 'hidden') : 'flex opacity-0 group-hover:opacity-100 transition-opacity'}`}>
                      {time && <span className="text-[10.5px] text-creme-faint mr-1">{time}</span>}
                      {[
                        { icon: Reply, label: 'Responder', on: () => startReply(m) },
                        { icon: Pencil, label: 'Editar & reenviar', on: () => { if (!m.sessionId) return; setInput(body); setEditingFrom({ id: m.id, sessionId: m.sessionId, createdAt: m.createdAt }); requestAnimationFrame(() => composerRef.current?.focus()); useAppStore.getState().addToast('Editando — ao reenviar, esta e as mensagens seguintes são substituídas', 'green'); } },
                        { icon: Copy, label: 'Copiar', on: () => copyMsg(body) },
                        { icon: GitBranch, label: 'Bifurcar a conversa', on: () => { if (active) forkSessionAction(active); } },
                        ...(m.meta?.point && m.sessionId ? [{ icon: History, label: 'Voltar os arquivos pra antes daqui', on: () => { void restoreFiles(m.sessionId!, m.meta!.point!); } }] : []),
                        { icon: ListChecks, label: 'Virar demanda', on: () => msgToDemand(body) },
                      ].map((a) => (
                        <button key={a.label} onClick={a.on} title={a.label} className="group/act h-7 px-1.5 rounded-lg bg-surface-3 border border-default text-creme-faint hover:text-creme hover:bg-surface-hover flex items-center transition-all">
                          <a.icon size={12} className="shrink-0" />
                          <span className="max-w-0 group-hover/act:max-w-[230px] group-hover/act:ml-1.5 overflow-hidden whitespace-nowrap text-[11px] font-semibold transition-all duration-200">{a.label}</span>
                        </button>
                      ))}
                      <button
                        onClick={() => improveMyPrompt(m)}
                        disabled={improvingId === m.id}
                        title="Melhorar meu prompt (IA reescreve)"
                        className="group/act h-7 px-1.5 rounded-lg bg-gold/10 border border-gold/30 text-gold-bright hover:bg-gold/20 flex items-center transition-all disabled:opacity-60"
                      >
                        {improvingId === m.id ? <Loader2 size={12} className="animate-spin shrink-0" /> : <Sparkles size={12} className="shrink-0" />}
                        <span className="max-w-0 group-hover/act:max-w-[160px] group-hover/act:ml-1.5 overflow-hidden whitespace-nowrap text-[11px] font-semibold transition-all duration-200">{improvingId === m.id ? 'Melhorando…' : 'Melhorar prompt'}</span>
                      </button>
                    </div>
                  </div>
                  );
                })() : (
                  <div key={m.id} data-msg-id={m.id} onClick={toggleActions(m.id)} className={`group flex w-full md:max-w-[88%] scroll-mt-4 rounded-[20px] transition-shadow ${flashId === m.id ? 'ring-2 ring-brand/60' : ''}`}>
                    <div className="min-w-0 flex-1">
                      {/* Resposta do agente sem balão (texto corrido, estilo documento) */}
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="w-[22px] h-[22px] rounded-[7px] bg-brand text-surface-0 text-[12px] font-extrabold flex items-center justify-center shrink-0">{nameOf(m.agentId)[0]}</span>
                        <span className="text-[13px] font-bold text-creme-dim">{nameOf(m.agentId)}</span>
                        {m.meta?.type === 'demand_callback' && (
                          <button
                            onClick={(e) => { e.stopPropagation(); navigate('/demands'); }}
                            title="Abrir no quadro de demandas"
                            className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold border transition-colors ${m.meta.status === 'error' ? 'border-semantic-red/40 bg-semantic-red/10 text-semantic-red' : 'border-semantic-green/40 bg-semantic-green/10 text-semantic-green'} hover:brightness-125`}
                          >
                            <ListChecks size={11} /> Retorno da demanda
                          </button>
                        )}
                      </div>
                      <div className="text-creme text-[15px] md:text-[16px] leading-[1.6]">
                        <CommandArea scope={m.sessionId && `${m.sessionId}/${m.id}`} onAction={handleSuggestion}>
                          <StreamingMarkdown text={m.content} streaming={m.status === 'pending' || m.status === 'processing'} onAction={handleSuggestion} onOpenArtifact={openArtifact} />
                        </CommandArea>
                        {/* Streaming: cursor piscando enquanto a resposta ainda chega */}
                        {(m.status === 'pending' || m.status === 'processing') && <span className="inline-block w-[2px] h-[1.1em] -mb-[2px] ml-0.5 bg-brand-bright align-middle animate-[twBlink_1.05s_step-end_infinite]" />}
                        {m.status === 'error' && <div className="text-[11px] mt-1 text-semantic-red">erro: {m.error}</div>}
                      </div>
                      {(() => {
                        const uid = precedingUserId.get(m.id) ?? null;
                        const um = uid ? msgById.get(uid) : undefined;
                        const isLive = m.status === 'pending' || m.status === 'processing';
                        const callback = m.meta?.type === 'demand_callback';
                        return callback ? null : (
                          <MessageSteps
                            refId={uid}
                            live={isLive}
                            onAct={handleStepAct}
                            startedAt={um?.startedAt ?? null}
                            durationMs={um?.durationMs ?? null}
                          />
                        );
                      })()}
                      {m.status === 'done' && m.meta?.changes && <div><ChangesChip changes={m.meta.changes} /></div>}
                      <RoutingBadge info={routingMap[precedingUserId.get(m.id) ?? '']} swap={m.meta?.swap} />
                      {/* Ações: hover no desktop, toque na mensagem no celular */}
                      {m.status === 'done' && (
                        <div className={`items-center gap-1 mt-1.5 flex-wrap ${isMobile ? (actionsFor === m.id ? 'flex' : 'hidden') : 'flex opacity-0 group-hover:opacity-100 transition-opacity'}`}>
                          {[
                            { icon: Reply, label: 'Responder', on: () => startReply(m), gold: false },
                            { icon: Copy, label: 'Copiar', on: () => copyMsg(m.content), gold: false },
                            { icon: Volume2, label: 'Ouvir', on: () => speakReply(m.content, undefined, m.agentId), gold: true },
                            ...(m.meta?.type === 'demand_callback' ? [] : [{ icon: RefreshCw, label: 'Refazer', on: () => regenerate(mi), gold: false }]),
                            { icon: ListChecks, label: 'Virar demanda', on: () => msgToDemand(m.content, true), gold: false },
                            ...(isMacApp() ? [
                              { icon: NotebookPen, label: 'Salvar nas Notas', on: () => saveNote(m.content), gold: false },
                              { icon: BellPlus, label: 'Criar lembrete', on: () => createOnMac('reminder', m.content), gold: false },
                            ] : []),
                          ].map((a) => (
                            <button key={a.label} onClick={a.on} title={a.label} className={`group/act h-7 px-1.5 rounded-lg border flex items-center transition-all ${a.gold ? 'bg-surface-3 border-gold/30 text-gold-bright hover:bg-gold/10' : 'bg-surface-3 border-default text-creme-faint hover:text-creme hover:bg-surface-hover'}`}>
                              <a.icon size={13} className="shrink-0" />
                              <span className="max-w-0 group-hover/act:max-w-[150px] group-hover/act:ml-1.5 overflow-hidden whitespace-nowrap text-[11px] font-semibold transition-all duration-200">{a.label}</span>
                            </button>
                          ))}
                          {/* Respostas longas → abrir no painel lateral (canvas) */}
                          {m.content.length > 1200 && (
                            <button onClick={() => openArtifact({ title: 'Resposta de ' + nameOf(m.agentId), type: 'análise', content: m.content })} title="Abrir no painel" className="group/act h-7 px-1.5 rounded-lg border bg-surface-3 border-brand/30 text-brand-bright hover:bg-brand/10 flex items-center transition-all">
                              <FileText size={13} className="shrink-0" />
                              <span className="max-w-0 group-hover/act:max-w-[150px] group-hover/act:ml-1.5 overflow-hidden whitespace-nowrap text-[11px] font-semibold transition-all duration-200">Abrir no painel</span>
                            </button>
                          )}
                        </div>
                      )}
                      {/* Sugestões de próximo passo (só na última resposta) */}
                      {m.status === 'done' && mi === messages.length - 1 && m.meta?.plan && (
                        <div className="flex flex-wrap items-center gap-2 mt-3">
                          <button
                            onClick={() => { setPlanMode(false); void send('Plano aprovado. Pode executar.', null, false, m.agentId); }}
                            disabled={sending}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand text-white text-[13px] font-semibold hover:bg-brand-bright disabled:opacity-50 transition-colors"
                          >
                            <Check size={14} /> Executar o plano
                          </button>
                          <button
                            onClick={() => { setPlanMode(true); requestAnimationFrame(() => composerRef.current?.focus()); }}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-3 border border-default text-creme-dim text-[13px] font-semibold hover:text-creme hover:bg-surface-hover transition-colors"
                          >
                            <Pencil size={13} /> Ajustar
                          </button>
                        </div>
                      )}
                      {m.status === 'done' && mi === messages.length - 1 && !m.meta?.plan && (
                        <div className="flex flex-wrap gap-2 mt-3">
                          {['Detalha isso', 'Resume em 1 linha', 'Próximos passos', 'Vira relatório'].map((f) => (
                            <button key={f} onClick={() => send(f, undefined, planMode, m.agentId)} className="flex items-center gap-1.5 pl-2.5 pr-3 py-1.5 rounded-xl bg-surface-3 border border-brand/25 text-creme-dim text-[12.5px] font-medium hover:border-brand/50 hover:text-creme hover:bg-surface-hover transition-all">
                              <ArrowRight size={13} className="text-brand-bright" /> {f}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ),
              )}
              {activeId && messages.length > 0 && <LostRuns scope={activeId} onAction={handleSuggestion} />}
              {waiting && !bridgeStale && (
                <ThinkingActivity
                  agentName={waitingMsg ? nameOf(waitingMsg.agentId) : agent.name}
                  refId={lastUserMsgId}
                  onAct={handleStepAct}
                  queuedAt={waitingMsg?.createdAt || null}
                  startedAt={waitingMsg?.startedAt ?? null}
                />
              )}
              {waiting && bridgeStale && (
                <div className="flex">
                  <div className="flex items-start gap-2.5 px-4 py-3 rounded-2xl rounded-tl-md bg-semantic-amber/10 border border-semantic-amber/30 max-w-full">
                    <AlertTriangle size={15} className="text-semantic-amber shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-creme">Sem resposta da ponte</div>
                      <div className="text-[12.5px] text-creme-mute mt-0.5 leading-snug">{waitingMsg ? nameOf(waitingMsg.agentId) : agent.name} roda por uma ponte no seu Mac — ela pode estar offline. A mensagem fica na fila e é respondida quando a ponte voltar.</div>
                      {lastUserMsgId && <button onClick={() => cancelTurn(lastUserMsgId)} className="mt-2 text-[12.5px] font-semibold text-semantic-amber hover:underline">Cancelar envio</button>}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {inChat && (
        <div className="px-3 md:px-6 py-3 md:py-4 border-t border-default shrink-0">
          {/* Desktop: indicadores acima do composer. No celular eles viram chips
              dentro do composer (modelo + contexto). */}
          <div className="hidden md:flex flex-wrap items-center justify-between mb-2 px-1 gap-2 gap-y-1.5">
            <div className={`flex flex-wrap items-center gap-2 gap-y-1.5 min-w-0 w-full md:w-auto [&>*]:shrink-0 ${wideAside ? '' : 'md:flex-nowrap md:[&>*]:shrink'}`}>
              <CortexBrainBar sessionId={activeId} />
              <CortexUsageBadge />
              <ReasoningViewBadge />
              {active && (
                <WorkFolderBar
                  workingDir={active.workingDir}
                  isolate={active.isolate}
                  onIsolate={changeIsolate}
                  started={messages.length > 0}
                  onChange={(path) => {
                    patchSession(active.id, { workingDir: path });
                    setSessionWorkingDir(active.id, path).catch(() => useAppStore.getState().addToast('Falha ao salvar a pasta', 'red'));
                  }}
                />
              )}
              {planChip}
            </div>
            {active && active.contextTokens > 0 && <ContextMeter key={active.id} sessionId={active.id} tokens={active.contextTokens} />}
          </div>

          {editingFrom && (
            <div className="flex items-center gap-2 mb-2 px-2.5 py-1.5 rounded-lg bg-brand/10 border border-brand/30 text-[12px] text-brand-bright">
              <Pencil size={13} className="shrink-0" />
              <span className="flex-1 truncate">Editando — ao reenviar, esta mensagem e as seguintes serão substituídas.</span>
              <button onClick={() => { setEditingFrom(null); setInput(''); }} title="Cancelar edição" className="shrink-0 text-creme-faint hover:text-creme"><X size={14} /></button>
            </div>
          )}

          {replyTo && (
            <div className="mb-2">
              <ReplyQuote role={replyTo.role} text={replyTo.text} agentName={replyTo.by ?? agent.name} onCancel={() => setReplyTo(null)} />
            </div>
          )}

          {question && <AskCard key={question.id} question={question} agentName={runningMsg ? nameOf(runningMsg.agentId) : agent.name} onAnswered={refreshQuestion} />}

          {suggestion && !input && !question && (
            <button
              onClick={() => { setInput(suggestion); requestAnimationFrame(() => composerRef.current?.focus()); }}
              title="Usar esta sugestão"
              className="flex items-center gap-2 mb-2 max-w-full pl-2.5 pr-2 py-1.5 rounded-xl border border-dashed border-brand/35 text-[13px] text-creme-mute hover:text-creme hover:border-brand/60 hover:bg-surface-hover transition-colors"
            >
              <ArrowRight size={13} className="shrink-0 text-brand-bright" />
              <span className="truncate">{suggestion}</span>
              <kbd className="hidden md:inline shrink-0 px-1.5 rounded border border-default bg-surface-3 font-sans text-[10.5px] text-creme-faint">Tab</kbd>
            </button>
          )}

          {inChat && !question && runningMsg?.startedAt && active?.source === 'panel' && runningMsg.agentId === agent.id && !runningMsg.meta?.room && !runningMsg.meta?.demand_id && !teamAskOff.has(runningMsg.id) && !teamAskOff.has(runningMsg.sessionId ?? '') && (
            <TeamAsk
              key={runningMsg.id}
              message={runningMsg}
              onKeep={() => setTeamAskOff((x) => new Set(x).add(runningMsg.id))}
              onMute={() => setTeamAskOff((x) => new Set(x).add(runningMsg.sessionId ?? runningMsg.id))}
            />
          )}

          <RoomBar host={agent} guestIds={guestIds} people={roomPeople} speakingTo={replyTo?.agentId ?? speakingTo} onPick={talkTo} onDismiss={dismiss} />

          <AttachmentChips attachments={attachments} uploading={uploading} onRemove={removeAttachment} />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}
          />
          {recording ? (
            <AudioRecorderBar
              agentId={agentId ?? ''}
              onResult={(t) => { setRecording(false); if (t) setInput((cur) => (cur ? `${cur} ${t}` : t)); }}
              onCancel={() => setRecording(false)}
            />
          ) : (
          <div
            className="glass-panel relative flex flex-wrap md:flex-nowrap items-end gap-1 md:gap-2.5 bg-surface-2 border border-default rounded-[22px] md:rounded-2xl px-2.5 md:px-3 pt-2 pb-2 transition-colors"
          >
            {composerMenu.menu}
            <div className="relative shrink-0">
              <button
                onClick={() => { setPlusOpen((o) => !o); setDelegateOpen(false); }}
                title="Mais ações"
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${plusOpen ? 'bg-brand/15 text-brand-bright' : 'text-creme-faint hover:text-creme hover:bg-surface-hover'}`}
              >
                <Plus size={18} />
              </button>
              {plusOpen && (
                <>
                  <div className="fixed inset-0 z-[60]" onClick={() => { setPlusOpen(false); setDelegateOpen(false); }} />
                  <div className="absolute bottom-full mb-2 left-0 z-[61] w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-default bg-surface-1 shadow-2xl p-1.5">
                    <MenuRow icon={<Paperclip size={15} />} label="Anexar arquivo" hint="img · PDF · vídeo" onClick={() => { setPlusOpen(false); fileInputRef.current?.click(); }} />
                    <MenuRow icon={<ListChecks size={15} />} label="Virar demanda" hint="2º plano" disabled={!input.trim()} onClick={() => agent && toDemand(agent.id)} />
                    <div>
                      <MenuRow icon={<Users size={15} />} label="Delegar pra…" chevron disabled={!input.trim()} onClick={() => setDelegateOpen((o) => !o)} />
                      {delegateOpen && (
                        <div className="mt-1 mb-1 max-h-48 overflow-y-auto rounded-lg border border-default bg-surface-2 p-1">
                          {collaborators.map((c) => (
                            <button key={c.id} onClick={() => toDemand(c.id)} className="w-full text-left px-2.5 py-1.5 rounded-md text-[12.5px] text-creme-mute hover:bg-surface-hover hover:text-creme flex items-center gap-2">
                              {c.id === 'bukowiski-thribus' && <Crown size={12} className="text-gold-bright shrink-0" />}
                              <span className="truncate">{c.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <MenuRow icon={<Lightbulb size={15} />} label="Modo plano" hint={planMode ? 'ligado' : 'planeja antes'} active={planMode} onClick={() => { setPlanMode((p) => !p); setPlusOpen(false); }} />
                    <MenuRow icon={<Clock size={15} />} label="Agendar rotina" hint="repetir" onClick={() => { setPlusOpen(false); setRoutineOpen(true); }} />
                  </div>
                </>
              )}
            </div>
            {/* Celular: chips de modelo e contexto dentro do composer (somem com o teclado) */}
            <div className="md:hidden flex items-center gap-1 min-w-0 flex-1 self-center">
              {!composerFocused && <CortexBrainBar sessionId={activeId} compact />}
              {!composerFocused && active && active.contextTokens > 0 && <ContextMeter key={active.id} sessionId={active.id} tokens={active.contextTokens} compact />}
            </div>
            <button
              onClick={() => setComposerExpanded((v) => !v)}
              title={composerExpanded ? 'Recolher' : 'Expandir barra de texto'}
              className="hidden md:flex w-9 h-9 rounded-xl items-center justify-center shrink-0 transition-colors text-creme-faint hover:text-creme hover:bg-surface-hover"
            >
              {composerExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <textarea
              ref={composerRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => { const fs = Array.from(e.clipboardData?.files ?? []); if (fs.length) { e.preventDefault(); addFiles(fs); } }}
              onKeyDown={(e) => {
                if (composerMenu.onKeyDown(e)) return;
                if (e.key === 'Tab' && !e.shiftKey && !input && suggestion) { e.preventDefault(); setInput(suggestion); return; }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={1}
              onFocus={() => setComposerFocused(true)}
              onBlur={() => setComposerFocused(false)}
              placeholder={voice.listening ? 'Ouvindo… fale agora' : question ? 'Escreva sua resposta…' : `Mensagem para ${nameOf(replyTo?.agentId ?? speakingTo)}…`}
              className="order-first md:order-none basis-full md:basis-auto flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[16px] md:text-[16.5px] leading-[1.5] text-creme placeholder-creme-faint focus:outline-none"
            />
            {voice.ttsSupported && (
              <button
                onClick={() => { const next = !ttsOn; setTtsOn(next); if (!next) voice.cancelSpeak(); }}
                title={ttsOn ? 'Voz do colaborador: ligada' : 'Voz do colaborador: desligada'}
                className={`hidden md:flex w-9 h-9 rounded-xl items-center justify-center shrink-0 transition-colors ${ttsOn ? 'bg-brand/15 text-brand-bright' : 'text-creme-faint hover:text-creme hover:bg-surface-hover'}`}
              >
                {ttsOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
              </button>
            )}
            <button
              onClick={() => setRecording(true)}
              title="Gravar áudio (transcrever)"
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors text-creme-faint hover:text-creme hover:bg-surface-hover"
            >
              <Mic size={17} />
            </button>
            {running && runningUserMsgId ? (
              <button
                onClick={() => cancelTurn(runningUserMsgId)}
                title="Parar a resposta"
                className="w-10 h-10 rounded-xl bg-semantic-red/15 text-semantic-red flex items-center justify-center shrink-0 hover:bg-semantic-red/25 transition-colors animate-pulse"
              >
                <Square size={15} className="fill-current" />
              </button>
            ) : (
              <button
                onClick={() => send()}
                disabled={sending || uploading > 0 || (!input.trim() && attachments.length === 0)}
                className="w-10 h-10 rounded-xl bg-brand text-white flex items-center justify-center shrink-0 disabled:opacity-40 hover:bg-brand-bright transition-colors"
              >
                {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
              </button>
            )}
          </div>
          )}
        </div>
        )}
      </div>

      {inChat && active && userId && sideFor === active.id && (
        <SideChat
          parent={active}
          userId={userId}
          agentName={agent.name}
          onClose={() => setSideFor(null)}
          onBring={(t) => {
            setInput((cur) => `${cur ? `${cur}\n\n` : ''}Da conversa lateral:\n${plainImages(t).trim()}`);
            if (isMobile) setSideFor(null);
            requestAnimationFrame(() => composerRef.current?.focus());
          }}
        />
      )}

      {codePanelOn && active && (
        <CodePanel
          sessionId={active.id}
          hasFolder={Boolean(active.workingDir)}
          isolated={active.isolate}
          version={lastReplyId}
          onSend={async (t) => {
            if (isMobile) useCodePanel.getState().close();
            const ok = await send(t, null, false, agent.id);
            if (!ok && !isMobile) setInput((cur) => (cur === t.trim() ? '' : cur)); // o painel guardou: aqui seria repetido
            return ok;
          }}
        />
      )}

      {beside && userId && (
        <ConversationPane
          key={beside.id}
          session={beside}
          userId={userId}
          agentName={agent.name}
          onClose={() => setBesideId(null)}
          drafts={draftsRef.current}
          keptFiles={keptFiles}
          onOpenMain={() => { const back = activeId; if (back) draftsRef.current.set(back, input); void enterConversation(beside.id); setBesideId(back); }}
          onNewWindow={() => { openWindow(beside); setBesideId(null); }}
          onSessionChange={(patch) => patchSession(beside.id, patch)}
        />
      )}

      {usageOpen && (
        <SessionUsageModal
          agentId={agent.id}
          agentName={agent.name}
          sessions={sessions}
          folders={folders}
          activeId={activeId}
          onClose={() => setUsageOpen(false)}
          onOpenSession={(id) => { setActiveId(id); setMessages([]); setView('chat'); setChatMode(true); }}
        />
      )}
      {infoOpen && <AgentInfoModal agent={agent} onClose={() => setInfoOpen(false)} onEdit={() => setEditOpen(true)} />}
      {editOpen && <AgentDetailModal agent={agent} onClose={() => setEditOpen(false)} />}
      {routineOpen && userId && (
        <RoutineModal
          userId={userId}
          agents={collaborators}
          initialTitle={input.trim() || undefined}
          onClose={() => setRoutineOpen(false)}
          onCreated={() => { setRoutineOpen(false); setInput(''); useAppStore.getState().addToast('Rotina agendada', 'green'); }}
        />
      )}

      {/* Menu (engrenagem) da pasta */}
      {menuFor && menuPos && (() => {
        const mf = folders.find((x) => x.id === menuFor);
        if (!mf) return null;
        const top = Math.min(menuPos.y + 4, window.innerHeight - 188);
        return (
          <>
            <div className="fixed inset-0 z-[58]" onClick={() => setMenuFor(null)} />
            <div className="fixed z-[59] w-44 bg-surface-1 border border-default rounded-xl shadow-2xl py-1 text-[13px]" style={{ left: Math.max(8, menuPos.x - 176), top }}>
              <button onClick={() => { newSession(mf.id); setMenuFor(null); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-hover text-creme-dim"><Plus size={14} className="text-creme-faint" /> Nova sessão</button>
              <button onClick={() => { setColorPickerFor(colorPickerFor === mf.id ? null : mf.id); setMenuFor(null); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-hover text-creme-dim"><Palette size={14} className="text-creme-faint" /> Mudar cor</button>
              <button onClick={() => { renameFolderAction(mf); setMenuFor(null); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-hover text-creme-dim"><Pencil size={14} className="text-creme-faint" /> Renomear</button>
              <div className="my-1 border-t border-default" />
              <button onClick={() => { removeFolder(mf); setMenuFor(null); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-hover text-semantic-red"><Trash2 size={14} /> Apagar</button>
            </div>
          </>
        );
      })()}

      {/* Menu (…) de uma conversa */}
      {sessMenu && (() => {
        const s = sessions.find((x) => x.id === sessMenu.id);
        if (!s) return null;
        return (
          <SessionContextMenu
            session={s}
            folders={folders}
            pos={sessMenu}
            onClose={() => setSessMenu(null)}
            onRename={() => renameSessionAction(s)}
            onTogglePin={() => togglePin(s)}
            onSetColor={(c) => changeColor(s, c)}
            onSetSize={(size) => changeTitleSize(s, size)}
            onMove={(fid) => moveToFolder(s, fid)}
            onFork={() => forkSessionAction(s)}
            onTranscript={() => setTranscriptFor(s)}
            onToggleArchive={() => toggleArchive(s)}
            onDelete={() => removeSession(s.id)}
            onOpenBeside={!isMobile && inChat && s.id !== activeId ? () => openBeside(s) : undefined}
            onOpenWindow={isMobile ? undefined : () => openWindow(s)}
          />
        );
      })()}

      {transcriptFor && agent && (
        <TranscriptModal sessionId={transcriptFor.id} title={transcriptFor.title} agentName={agent.name} nameOf={nameOf} onClose={() => setTranscriptFor(null)} />
      )}

      <ArtifactPanel
        artifact={artifact}
        docked={artifactDocked}
        onClose={closeArtifact}
        onPublish={(a) => askAboutArtifact(a, publishRequest(a))}
        onRestore={(v) => askAboutArtifact(v, restoreRequest(v))}
      />

      {macDialog && macDialog.kind !== 'shortcut' && (
        <CreateOnMacDialog kind={macDialog.kind} title={macDialog.title} notes={macDialog.notes} onClose={() => setMacDialog(null)} />
      )}
      {macDialog?.kind === 'shortcut' && (
        <ShortcutPickerDialog
          input={macDialog.input}
          onUse={(t) => { setInput((cur) => (cur ? `${cur}\n\n${t}` : t)); setMacDialog(null); }}
          onClose={() => setMacDialog(null)}
        />
      )}

      {/* Modo voz — tela cheia imersiva (estilo CORTEX) ou coluna à direita
          (dividido: o chat continua navegável ao lado). */}
      {/* Modo voz minimizado (celular): pílula colada no notch, estilo Dynamic Island.
          Toque abre a voz em tela cheia; mic e encerrar à mão. */}
      {voiceMini && (() => {
        const color = panelVoiceState === 'thinking' ? '244 194 103' : panelVoiceState === 'speaking' ? '127 176 245' : '124 217 154';
        const label = panelVoiceState === 'speaking' ? 'Respondendo' : panelVoiceState === 'thinking' ? 'Pensando' : panelVoiceState === 'talking' ? 'Você falando' : panelMuted ? 'Mic pausado' : 'Ouvindo';
        const lvl = panelVoiceState === 'speaking' ? panelPlayLevel : panelLevel;
        return (
          <div className="absolute top-1.5 left-1/2 -translate-x-1/2 z-[66] flex items-center gap-1 h-10 pl-1.5 pr-1 rounded-full bg-black border border-white/10 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.8)]">
            <button onClick={toggleVoiceLayout} title="Abrir o modo voz" className="flex items-center gap-2 pr-1">
              <span className="relative w-7 h-7 rounded-full flex items-center justify-center" style={{ background: `radial-gradient(circle, rgba(${color}/0.9) 0%, rgba(${color}/0.25) 70%)`, transform: `scale(${1 + lvl * 0.35})`, transition: 'transform 80ms linear' }}>
                <span className="w-2 h-2 rounded-full bg-white/90" />
              </span>
              <span className="text-[12px] font-semibold whitespace-nowrap" style={{ color: `rgb(${color})` }}>{label}</span>
              <span className="flex items-end gap-[2px] h-4">
                {[0.55, 1, 0.7, 0.85].map((k, i) => (
                  <span key={i} className="w-[3px] rounded-full" style={{ height: `${Math.max(3, Math.min(16, 3 + lvl * 16 * k))}px`, background: `rgb(${color})` }} />
                ))}
              </span>
            </button>
            <button onClick={togglePanelMute} title={panelMuted ? 'Religar o microfone' : 'Pausar o microfone'} className={`w-8 h-8 rounded-full flex items-center justify-center ${panelMuted ? 'text-semantic-red' : 'text-white/70'}`}>
              {panelMuted ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            <button onClick={stopPanelVoice} title="Encerrar o modo voz" className="w-8 h-8 rounded-full flex items-center justify-center text-white/70">
              <X size={15} />
            </button>
          </div>
        );
      })()}

      {voiceMode && !voiceMini && (
        <div
          className={voiceSplit
            ? 'relative shrink-0 w-[min(420px,36vw)] min-h-0 border-l border-default flex flex-col items-center justify-start pt-24 overflow-hidden'
            : 'fixed inset-0 z-[65] flex flex-col items-center justify-center overflow-hidden'}
          style={{ background: 'radial-gradient(ellipse at center, #142e1f 0%, #040805 76%)' }}
        >
          <style>{`@keyframes orbDot{0%,100%{opacity:.2;transform:scaleY(1)}50%{opacity:1;transform:scaleY(2.4)}}`}</style>

          {/* Topo: rótulo + mutar mic + fechar */}
          <div className={`absolute top-0 inset-x-0 h-16 flex items-center justify-between gap-2 ${voiceSplit ? 'px-4' : 'px-7'}`}>
            <div className="min-w-0 truncate text-[11px] font-semibold uppercase tracking-[0.35em] text-creme-faint">Modo voz{voiceConnecting ? ' · conectando' : ''}{panelMuted ? ' · mic pausado' : ''}</div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={toggleVoiceLayout}
                title={isMobile ? 'Minimizar pro topo (chat livre, voz segue ouvindo)' : voiceSplit ? 'Tela cheia' : 'Dividir com o chat (voz ao lado, chat navegável)'}
                className="w-9 h-9 rounded-full border border-default bg-surface-1/60 backdrop-blur text-creme-mute hover:text-creme hover:bg-surface-hover flex items-center justify-center transition-colors"
              >
                {isMobile ? <Minimize2 size={16} /> : voiceSplit ? <Maximize2 size={16} /> : <Columns2 size={16} />}
              </button>
              <button
                onClick={switchVoiceEngine}
                disabled={voiceConnecting}
                title={runningEngine === 'realtime' ? 'Tempo real (OpenAI Realtime). Clique pra usar o modo clássico.' : 'Modo clássico (Whisper + TTS). Clique pra usar tempo real.'}
                className="h-9 px-3 rounded-full border border-default bg-surface-1/60 backdrop-blur text-[11px] font-semibold uppercase tracking-[0.2em] text-creme-mute hover:text-creme hover:bg-surface-hover disabled:opacity-50 transition-colors"
              >
                {runningEngine === 'realtime' ? (voiceSplit ? 'Real' : 'Tempo real') : 'Clássico'}
              </button>
              <button
                onClick={togglePanelMute}
                title={panelMuted ? 'Religar o microfone' : 'Pausar o microfone (ele não escuta)'}
                className={`w-9 h-9 rounded-full border backdrop-blur flex items-center justify-center transition-colors ${panelMuted ? 'border-semantic-red/50 bg-semantic-red/15 text-semantic-red' : 'border-default bg-surface-1/60 text-creme-mute hover:text-creme hover:bg-surface-hover'}`}
              >
                {panelMuted ? <MicOff size={17} /> : <Mic size={17} />}
              </button>
              <button
                onClick={stopPanelVoice}
                title="Encerrar o modo voz"
                className="w-9 h-9 rounded-full border border-default bg-surface-1/60 backdrop-blur text-creme-mute hover:text-creme hover:bg-surface-hover flex items-center justify-center transition-colors"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* Esfera central + status — reage à voz (nível do mic) e muda de COR por
              estado, igual ao CORTEX: verde (ouvindo/falando) → âmbar (pensando) →
              azul (respondendo). */}
          {(() => {
            const hue = panelVoiceState === 'thinking' ? -62 : panelVoiceState === 'speaking' ? 95 : 0;
            const color = panelVoiceState === 'thinking' ? '244 194 103' : panelVoiceState === 'speaking' ? '127 176 245' : '124 217 154';
            const label = panelVoiceState === 'speaking' ? 'Respondendo' : panelVoiceState === 'thinking' ? 'Pensando' : panelVoiceState === 'talking' ? 'Você falando' : 'Ouvindo';
            const talking = panelVoiceState === 'talking';
            const responding = panelVoiceState === 'speaking';
            const reacting = talking || responding;
            // Você falando → reage ao mic. Ele respondendo → reage ao áudio REAL do TTS.
            const intensity = responding ? 0.6 + panelPlayLevel * 0.4 : panelVoiceState === 'thinking' ? 0.5 : 0.4 + panelLevel * 0.55;
            const sphereScale = talking ? 1 + panelLevel * 0.16 : responding ? 1 + panelPlayLevel * 0.22 : 1;
            const sphereAnim = undefined;
            return (
              <div className="relative z-10 flex flex-col items-center gap-8">
                <style>{`@keyframes orbSpin{to{transform:rotate(360deg)}}@keyframes voiceBreathe{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}@keyframes voiceRipple{0%{transform:scale(0.9);opacity:.55}100%{transform:scale(1.7);opacity:0}}`}</style>
                <div className={`relative aspect-square ${voiceSplit ? 'w-[min(26vw,260px)]' : 'w-[min(84vmin,760px)]'}`}>
                  {/* Ondas (ripple) emanando — quando você fala ou ele responde */}
                  {reacting && [0, 1, 2].map((i) => (
                    <span key={i} className="absolute inset-0 rounded-full border-2 pointer-events-none" style={{ borderColor: `rgba(${color}/0.5)`, animation: `voiceRipple ${responding ? 1.9 : 1.5}s ease-out ${i * 0.55}s infinite` }} />
                  ))}
                  <div
                    className="absolute inset-0 rounded-full overflow-hidden transition-[filter,transform] duration-300"
                    style={{ WebkitMaskImage: 'radial-gradient(circle, #000 86%, transparent 99%)', maskImage: 'radial-gradient(circle, #000 86%, transparent 99%)', filter: hue ? `hue-rotate(${hue}deg)` : undefined, transform: `scale(${sphereScale})`, animation: sphereAnim }}
                  >
                    <NeuralSphere className="absolute inset-0" intensity={intensity} interactionMultiplier={0} parallaxMultiplier={0} ambient={false} />
                  </div>
                  <div className="absolute -inset-6 rounded-full pointer-events-none transition-all duration-500" style={{ background: `radial-gradient(circle, rgba(${color}/${reacting ? 0.32 : 0.22}) 0%, transparent 66%)` }} />
                  <div className="absolute -inset-[7%] rounded-full border border-dashed pointer-events-none" style={{ borderColor: `rgba(${color}/0.3)`, animation: 'orbSpin 18s linear infinite' }} />
                </div>
                <div className="flex items-center gap-2.5 px-5 py-2 rounded-full border backdrop-blur transition-all duration-300" style={{ borderColor: `rgba(${color}/0.4)`, background: `rgba(${color}/0.08)` }}>
                  <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: `rgb(${color})` }} />
                  <span className="text-[12px] font-semibold uppercase tracking-[0.3em]" style={{ color: `rgb(${color})` }}>{label}</span>
                </div>
                {voiceSplit && voiceSessionId && voiceSessionId !== activeId && (
                  <button onClick={openVoiceConversation} className="flex items-center gap-1.5 text-[12px] text-brand-bright hover:underline">
                    <MessageSquare size={13} /> Voltar à conversa da voz
                  </button>
                )}
              </div>
            );
          })()}

          {/* Legenda ao vivo — o que você disse e o que ele está falando. */}
          {(voiceCaption.user || voiceCaption.assistant) && (
            <div className={voiceSplit
              ? 'relative z-10 mt-6 w-full px-5 space-y-2 text-center'
              : 'absolute bottom-8 right-7 z-10 w-[min(440px,40vw)] space-y-2 text-right'}
            >
              {voiceCaption.user && <div className="text-[13px] leading-snug text-white/50">Você: {captionTail(voiceCaption.user, 160)}</div>}
              {voiceCaption.assistant && <div className="text-[15px] leading-relaxed text-white/90">{captionTail(voiceCaption.assistant, 320)}</div>}
            </div>
          )}

          {/* Fila de falas — canto inferior esquerdo. Clique no item pra ver o texto
              completo. Mostra o que está processando agora e o que está na fila. */}
          {panelTurns.length > 0 && (() => {
            const pend = panelTurns.filter((t) => t.status !== 'done').length;
            return (
            <div className={`absolute z-10 flex flex-col gap-2 ${voiceSplit ? 'bottom-4 left-4 right-4' : 'bottom-8 left-7 w-[min(440px,48vw)]'}`}>
              <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.22em] text-white/85">
                <ListChecks size={15} className="text-brand-bright" />
                Fila {pend > 0 && <span className="ml-0.5 px-2 py-0.5 rounded-full bg-brand text-white text-[11px]">{pend} pendente{pend > 1 ? 's' : ''}</span>}
              </div>
              <div className={`flex flex-col gap-2 overflow-y-auto pr-1 ${voiceSplit ? 'max-h-[28vh]' : 'max-h-[52vh]'}`}>
                {panelTurns.map((t) => {
                  const done = t.status === 'done';
                  const queued = t.status === 'queued';
                  const editing = editingTurn === t.id;
                  // Etapa NA FILA em edição → textarea + salvar/remover.
                  if (queued && editing) {
                    return (
                      <div key={t.id} className="flex flex-col gap-2 px-3.5 py-3 rounded-xl border border-brand-bright/60 bg-[#16241a]">
                        <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-bright">Editar etapa</div>
                        <textarea
                          value={editTurnText}
                          onChange={(e) => setEditTurnText(e.target.value)}
                          rows={3}
                          autoFocus
                          className="w-full resize-none rounded-lg bg-black/60 border border-default px-3 py-2 text-[14px] text-white leading-relaxed focus:outline-none focus:border-brand-bright"
                        />
                        <div className="flex items-center gap-2">
                          <button onClick={() => { panelVoiceRef.current?.editTurn(t.id, editTurnText.trim()); setEditingTurn(null); }} disabled={!editTurnText.trim()} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand text-white text-[12px] font-semibold disabled:opacity-40 hover:bg-brand-bright transition-colors"><Check size={13} /> Salvar</button>
                          <button onClick={() => setEditingTurn(null)} className="px-3 py-1.5 rounded-lg border border-default text-creme-mute text-[12px] hover:text-creme transition-colors">Cancelar</button>
                          <button onClick={() => { panelVoiceRef.current?.removeTurn(t.id); setEditingTurn(null); }} title="Remover da fila" className="ml-auto w-8 h-8 rounded-lg border border-semantic-red/40 text-semantic-red flex items-center justify-center hover:bg-semantic-red/15 transition-colors"><Trash2 size={14} /></button>
                        </div>
                      </div>
                    );
                  }
                  const open = expandedTurn === t.id;
                  return (
                    <div
                      key={t.id}
                      className={`flex items-start gap-2.5 px-3.5 py-3 rounded-xl border transition-colors ${t.status === 'processing' ? 'border-brand-bright/60 bg-[#16241a]' : done ? 'border-white/10 bg-black/70' : 'border-brand/30 bg-black/80'}`}
                    >
                      {t.status === 'processing'
                        ? <Loader2 size={16} className="text-brand-bright animate-spin shrink-0 mt-0.5" />
                        : done
                          ? <Check size={16} className="text-brand-bright shrink-0 mt-0.5" />
                          : <Clock size={16} className="text-brand-bright shrink-0 mt-0.5" />}
                      <button onClick={() => setExpandedTurn(open ? null : t.id)} className="min-w-0 flex-1 text-left">
                        <div className={`text-[10px] font-bold uppercase tracking-[0.18em] mb-1 ${done ? 'text-white/45' : 'text-brand-bright'}`}>
                          {t.status === 'processing' ? 'Respondendo' : done ? 'Feito' : 'Na fila'}
                        </div>
                        <span className={`block text-[14px] leading-relaxed ${done ? 'text-white/60' : 'text-white'} ${open ? 'whitespace-pre-wrap' : 'truncate'}`}>{t.text}</span>
                        <div className="text-[10px] text-white/40 mt-1">{open ? 'tocar pra recolher' : 'tocar pra ver tudo'}</div>
                      </button>
                      {queued && (
                        <button onClick={() => { setEditingTurn(t.id); setEditTurnText(t.text); }} title="Editar etapa" className="shrink-0 w-8 h-8 rounded-lg border border-brand/40 text-brand-bright flex items-center justify-center hover:bg-brand/15 transition-colors">
                          <Pencil size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            );
          })()}
        </div>
      )}
    </div>
    </LocalPathContext.Provider>
  );
}

// Legenda: mostra só o final do texto (a fala corre; o começo já foi ouvido).
function captionTail(t: string, max: number): string {
  const s = t.trim();
  return s.length > max ? '…' + s.slice(-max) : s;
}

// Efeito de digitação (typewriter). once=true → digita uma vez e para (entrada);
// senão fica digitando/apagando as frases em loop. Cursor piscando.
function Typewriter({ phrases, className, once = false, speed = 65 }: { phrases: string[]; className?: string; once?: boolean; speed?: number }) {
  const [txt, setTxt] = useState('');
  const [pi, setPi] = useState(0);
  const [del, setDel] = useState(false);
  useEffect(() => {
    const full = phrases[pi % phrases.length] ?? '';
    if (once && txt === full) return; // terminou de digitar → para
    let delay = del ? Math.round(speed * 0.6) : speed;
    if (!del && txt === full) delay = 1700;
    else if (del && txt === '') delay = 320;
    const t = setTimeout(() => {
      if (!del && txt === full) { setDel(true); return; }
      if (del && txt === '') { setDel(false); setPi((p) => (p + 1) % phrases.length); return; }
      setTxt(del ? full.slice(0, txt.length - 1) : full.slice(0, txt.length + 1));
    }, delay);
    return () => clearTimeout(t);
  }, [txt, del, pi, phrases, once, speed]);
  const done = once && txt === (phrases[pi % phrases.length] ?? '');
  return <span className={className}>{txt}{!done && <span className="tw-caret">|</span>}</span>;
}

// Origem da conversa: 'claude_code' vem da coluna `source` (espelho cc-mirror); o
// daemon usa prefixo "WhatsApp"/"Telegram" no título. Sem emoji — o badge é um
// ícone limpo (Monitor). Mantém o strip de emoji legado pra títulos antigos.
const DESKTOP_RE = /^(\u{1F4BB}|\u{1F5A5})️?\s*/u; // 💻 🖥️ (legado)
function sessionSource(title: string, sourceCol?: string): { source: 'desktop' | 'whatsapp' | 'telegram' | 'panel'; clean: string } {
  const t = (title || '').trim();
  if (sourceCol === 'claude_code') return { source: 'desktop', clean: t.replace(DESKTOP_RE, '') };
  if (DESKTOP_RE.test(t)) return { source: 'desktop', clean: t.replace(DESKTOP_RE, '') };
  if (/^whatsapp\b/i.test(t)) return { source: 'whatsapp', clean: t.replace(/^whatsapp\s*[·:–—-]?\s*/i, '') };
  if (/^telegram\b/i.test(t)) return { source: 'telegram', clean: t.replace(/^telegram\s*[·:–—-]?\s*/i, '') };
  const clean = t.replace(/^\p{Extended_Pictographic}️?\s*/u, ''); // remove emoji decorativo (✨ etc.)
  return { source: 'panel', clean: clean || t };
}

function SessionItem({ session, active, depth = 0, onClick, onMenu, onDragStartItem }: { session: ChatSession; active: boolean; depth?: number; onClick: () => void; onMenu: (pos: { x: number; y: number }) => void; onDragStartItem: () => void }) {
  const { source, clean } = sessionSource(session.title, session.source);
  const SrcIcon = source === 'desktop' ? Monitor : source === 'whatsapp' ? MessageCircle : source === 'telegram' ? Send : MessageSquare;
  const srcColor = source === 'whatsapp' ? 'text-semantic-green' : source === 'telegram' ? 'text-semantic-blue' : source === 'desktop' ? 'text-creme-mute' : (session.color ? '' : 'text-creme-faint');
  const srcLabel = source === 'desktop' ? 'Claude Code (desktop)' : source === 'whatsapp' ? 'WhatsApp' : source === 'telegram' ? 'Telegram' : 'Painel';
  const openMenu = (e: React.MouseEvent) => { e.stopPropagation(); e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); onMenu({ x: r.right, y: r.bottom }); };
  return (
    <div
      draggable
      onDragStart={(e) => { onDragStartItem(); e.dataTransfer.effectAllowed = 'move'; }}
      onContextMenu={openMenu}
      className={`group flex items-center gap-2.5 pr-2 py-2.5 rounded-lg cursor-pointer transition-colors ${active ? 'bg-brand/10' : 'hover:bg-surface-hover'}`}
      style={{ paddingLeft: depth * 14 + 12 }}
      onClick={onClick}
    >
      {session.archivedAt
        ? <Archive size={14} className="text-creme-faint shrink-0" />
        : <span title={srcLabel} className="shrink-0 inline-flex"><SrcIcon size={15} className={srcColor} style={source === 'panel' ? titleColorStyle(session.color) : undefined} /></span>}
      {session.pinnedAt && !session.archivedAt && <Pin size={11} className="text-brand-bright shrink-0 -ml-1" />}
      <span className={`flex-1 min-w-0 font-semibold ${LIST_TITLE_CLASS[session.titleSize ?? 'md']} ${active ? 'text-creme' : 'text-creme-dim'}`} style={titleColorStyle(session.color)} title={clean}>{clean}</span>
      <button onClick={openMenu} className="opacity-0 group-hover:opacity-100 text-creme-faint hover:text-creme p-1 shrink-0" title="Opções da conversa">
        <MoreVertical size={14} />
      </button>
    </div>
  );
}

// Linha do menu "+" do chat.
function MenuRow({ icon, label, hint, onClick, disabled, active, chevron }: {
  icon: React.ReactNode; label: string; hint?: string; onClick: () => void; disabled?: boolean; active?: boolean; chevron?: boolean;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${active ? 'bg-brand/10 text-brand-bright' : 'text-creme-mute hover:bg-surface-hover hover:text-creme'}`}
    >
      <span className={`shrink-0 ${active ? 'text-brand-bright' : 'text-creme-faint'}`}>{icon}</span>
      <span className="flex-1 text-left font-medium">{label}</span>
      {hint && <span className="text-[10.5px] text-creme-faint shrink-0">{hint}</span>}
      {chevron && <ChevronRight size={13} className="text-creme-faint shrink-0" />}
    </button>
  );
}

// Janela de contexto da conversa: uso atual vs TETO desta conversa. O padrão do time
// vem do /cortex-brain; o slider aqui libera mais (ou menos) só pra ESTA conversa
// (chat_sessions.context_limit_override) — processo longo sem mudar o padrão.
function ContextMeter({ tokens, sessionId, compact = false }: { tokens: number; sessionId: string; compact?: boolean }) {
  const [teamLimit, setTeamLimit] = useState(CONTEXT_LIMIT_MIN);
  const [own, setOwn] = useState<number | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    getCortexConfig().then((c) => setTeamLimit(c.contextLimitTokens)).catch(() => {});
    getSessionContextLimit(sessionId).then(setOwn).catch(() => {});
  }, [sessionId]);
  const limit = draft ?? own ?? teamLimit;
  const pct = Math.min(100, (tokens / limit) * 100);
  const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const fmtLimit = (n: number) => (n >= 1_000_000 ? `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M` : `${Math.round(n / 1000)}k`);
  const save = async (v: number | null) => {
    const prev = own;
    const next = v === teamLimit ? null : v;
    setOwn(next);
    setDraft(null);
    try { await saveSessionContextLimit(sessionId, next); }
    catch { setOwn(prev); useAppStore.getState().addToast('Não consegui salvar o teto desta conversa.', 'red'); }
  };
  return (
    <div className="relative shrink-0">
      {compact ? (
      // Chip do composer no celular: anel + % (o detalhe abre no toque).
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={`Contexto ${pct.toFixed(0)}% usado`}
        className="h-[30px] px-2.5 rounded-full border border-default flex items-center gap-1.5 text-[12px] font-mono text-creme-mute"
      >
        <svg width="14" height="14" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="none" stroke="rgb(var(--surface-4))" strokeWidth="5" />
          <circle cx="18" cy="18" r="14" fill="none" stroke={pct >= 85 ? '#fbbf24' : 'rgb(var(--brand))'} strokeWidth="5" strokeDasharray={`${(pct / 100) * 88} 88`} transform="rotate(-90 18 18)" />
        </svg>
        {pct.toFixed(0)}%
      </button>
      ) : (
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 text-[12.5px] text-creme-faint hover:text-creme-mute transition-colors"
        title="Teto de contexto desta conversa — clique pra ajustar. Ao passar do teto, ela compacta resumindo o fio."
      >
        <span>contexto</span>
        <div className="w-16 h-1.5 rounded-full bg-surface-3 overflow-hidden">
          <div className={`h-full rounded-full ${pct >= 85 ? 'bg-amber-400' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="font-mono text-creme-mute">{fmt(tokens)}/{fmtLimit(limit)} · {pct.toFixed(0)}%</span>
      </button>
      )}
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className={`absolute ${compact ? 'left-0' : 'right-0'} bottom-full mb-2 z-50 w-64 rounded-xl border border-default bg-surface-2 p-3 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.6)]`}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12px] font-semibold text-creme">Teto desta conversa</span>
              <span className="text-[11px] font-mono text-creme-mute">{fmtLimit(limit)} tokens</span>
            </div>
            <input
              type="range"
              min={CONTEXT_LIMIT_MIN}
              max={CONTEXT_LIMIT_MAX}
              step={CONTEXT_LIMIT_STEP}
              value={limit}
              onChange={(e) => setDraft(Number(e.target.value))}
              onPointerUp={() => save(limit)}
              onKeyUp={() => save(limit)}
              className="w-full accent-brand-bright cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-creme-faint font-mono mt-0.5">
              <span>100k · enxuto</span><span>1M · memória longa</span>
            </div>
            <p className="text-[11px] text-creme-mute mt-1.5 leading-snug">
              Ao passar de <strong className="text-creme-mute font-semibold">{fmtLimit(limit)}</strong>, a conversa compacta: resume o fio e segue. Aumente pra processos longos; o padrão do time ({fmtLimit(teamLimit)}) fica em /cortex-brain.
            </p>
            {own != null && (
              <button onClick={() => save(null)} className="mt-2 text-[11px] text-brand-bright hover:underline">
                Voltar ao padrão do time ({fmtLimit(teamLimit)})
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
