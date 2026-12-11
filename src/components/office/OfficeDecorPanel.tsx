/**
 * Painel do modo decoração do Escritório 3D: móvel selecionado, catálogo para
 * adicionar, salas do andar em vista (pintura/piso) e rodapé com desfazer/salvar.
 * Mesmo slot e linguagem visual do OfficeInspector (desktop: lateral direita;
 * celular: bottom sheet, com o seletor de andar, já que a barra some). O estado vem
 * do motor (onDecorState/Select/Room/LevelChange).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { clsx } from 'clsx';
import {
  Archive,
  Armchair,
  ArrowUpDown,
  Camera,
  DoorOpen,
  Fence,
  Flower,
  Gamepad2,
  Joystick,
  Mic,
  Microwave,
  Server,
  Briefcase,
  BriefcaseBusiness,
  Check,
  Circle,
  CircleDot,
  Coffee,
  CookingPot,
  Copy,
  Flower2,
  GlassWater,
  History,
  LampCeiling,
  LampFloor,
  Layers,
  Leaf,
  Library,
  Lightbulb,
  Lock,
  Monitor,
  Mountain,
  Package,
  PaintBucket,
  Phone,
  Printer,
  RectangleHorizontal,
  Redo2,
  Refrigerator,
  RotateCcw,
  RotateCw,
  Save,
  Shrub,
  Sofa,
  Sprout,
  StretchHorizontal,
  TreeDeciduous,
  Trees,
  Trash2,
  Umbrella,
  Undo2,
  Users,
  Utensils,
  Wine,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { OfficeEngineApi } from './engine/contracts';
import type { OfficeLayoutDraft } from '@/services/office-layout';
import { DECOR_CATALOG, type CatalogCategory } from './engine/decor';
import type { DecorRoomInfo, DecorRoomStyle, DecorSelection, DecorState, FloorKind, FurnitureType, LevelInfo } from './engine/types';

/** 'switch' = trocar de empresa com alterações não salvas (descarta a sessão). */
export type DecorConfirm = 'reset' | 'discard' | 'switch' | null;

const ITEM_ICON: Partial<Record<FurnitureType, LucideIcon>> = {
  desk: Monitor,
  ceoDesk: Monitor,
  receptionDesk: Monitor,
  monitor: Monitor,
  deskChair: Armchair,
  execChair: BriefcaseBusiness,
  meetingChair: Users,
  meetingTable: Users,
  bookshelf: Library,
  cabinet: Archive,
  printer: Printer,
  phoneBooth: Phone,
  sofa: Sofa,
  sofaL: Sofa,
  outdoorSofa: Sofa,
  armchair: Armchair,
  beanbag: Circle,
  coffeeTable: RectangleHorizontal,
  rug: Layers,
  floorLamp: LampFloor,
  pendantLamp: LampCeiling,
  coffeeMachine: Coffee,
  waterCooler: GlassWater,
  fridge: Refrigerator,
  kitchenCounter: CookingPot,
  diningTable: Utensils,
  diningChair: Armchair,
  barStool: CircleDot,
  plantLarge: Leaf,
  plantSmall: Sprout,
  plantHanging: Flower2,
  tree: TreeDeciduous,
  bush: Shrub,
  rock: Mountain,
  bench: StretchHorizontal,
  groundLight: Lightbulb,
  poolTable: CircleDot,
  arcadeCabinet: Joystick,
  consoleStand: Gamepad2,
  ringLight: Circle,
  studioCamera: Camera,
  podcastTable: Mic,
  auditoriumSeat: Armchair,
  serverRack: Server,
  microwave: Microwave,
  stairs: ArrowUpDown,
  stairHouse: DoorOpen,
  railing: Fence,
  barCounter: Wine,
  parasol: Umbrella,
  planter: Flower,
};

const CATEGORY_ICON: Record<CatalogCategory['id'], LucideIcon> = {
  office: Briefcase,
  living: Sofa,
  kitchen: Coffee,
  plants: Sprout,
  garden: Trees,
  leisure: Gamepad2,
};

/** Paleta Thribus + alguns neutros. null = cor padrão da planta. */
const WALL_PAINTS: { hex: string; label: string }[] = [
  { hex: '#6B8F5E', label: 'Sage' },
  { hex: '#3F5A36', label: 'Sage profundo' },
  { hex: '#A9BFA0', label: 'Sage névoa' },
  { hex: '#142014', label: 'Floresta' },
  { hex: '#F0ECE2', label: 'Creme' },
  { hex: '#D9CFBA', label: 'Areia' },
  { hex: '#E6DDCB', label: 'Linho' },
  { hex: '#C6A45A', label: 'Ouro' },
  { hex: '#C9CED6', label: 'Cinza azulado' },
  { hex: '#E8C9B5', label: 'Pêssego' },
  { hex: '#9FB8C8', label: 'Azul névoa' },
];

const FLOORS: { value: FloorKind; label: string; tint: string }[] = [
  { value: 'wood', label: 'Madeira', tint: '#C69A68' },
  { value: 'woodDark', label: 'Madeira escura', tint: '#6E4A32' },
  { value: 'tile', label: 'Piso cerâmico', tint: '#D8D3C6' },
  { value: 'carpet', label: 'Carpete', tint: '#7D8471' },
  { value: 'concrete', label: 'Cimento', tint: '#A7A39A' },
  { value: 'deck', label: 'Deck', tint: '#9A6B43' },
  { value: 'marble', label: 'Mármore', tint: '#ECE9E2' },
];

const MOD_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Cmd' : 'Ctrl';

function isDarkHex(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum < 140;
}

const sameHex = (a: string | null, b: string | null) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();

function draftTime(iso: string | null): string {
  const t = iso ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return '';
  return t.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export interface OfficeDecorPanelProps {
  engine: OfficeEngineApi | null;
  /** Rótulo da empresa cujo layout está sendo editado. */
  companyName: string;
  state: DecorState;
  selection: DecorSelection | null;
  room: DecorRoomInfo | null;
  /** Salas editáveis do andar em vista. */
  rooms: DecorRoomInfo[];
  /** Escolha na lista: seleciona a sala (e o pai leva a câmera até ela). */
  onPickRoom: (roomId: string) => void;
  /** Andares do prédio e o em vista (só ele é editável). */
  levels: LevelInfo[];
  level: number;
  onLevel: (level: number) => void;
  confirm: DecorConfirm;
  onConfirmChange: (c: DecorConfirm) => void;
  onRoomStyle: (roomId: string, style: DecorRoomStyle) => void;
  onSave: () => void;
  onDiscard: () => void;
  /** X do cabeçalho (o pai confirma o descarte se houver alterações). */
  onClose: () => void;
  /** Rótulo da empresa escolhida no seletor (confirm === 'switch'). */
  switchTo?: string | null;
  onConfirmSwitch?: () => void;
  /** Sessão anterior não salva desta empresa, oferecida para recuperar. */
  draft?: OfficeLayoutDraft | null;
  onRecoverDraft?: () => void;
  onDropDraft?: () => void;
}

export function OfficeDecorPanel({
  engine,
  companyName,
  state,
  selection,
  room,
  rooms,
  onPickRoom,
  levels,
  level,
  onLevel,
  confirm,
  onConfirmChange,
  onRoomStyle,
  onSave,
  onDiscard,
  onClose,
  switchTo,
  onConfirmSwitch,
  draft,
  onRecoverDraft,
  onDropDraft,
}: OfficeDecorPanelProps) {
  const [categoryId, setCategoryId] = useState<CatalogCategory['id'] | null>(null);
  // Celular: a folha recolhida deixa só cabeçalho e rodapé. Posicionando, recolhe
  // sozinha (o fantasma nasce no centro da cena, que a folha aberta cobre).
  const [collapsed, setCollapsed] = useState(false);
  const autoCollapsedRef = useRef(false);
  const placing = state.placing;
  useEffect(() => {
    if (placing && !collapsed) {
      autoCollapsedRef.current = true;
      setCollapsed(true);
    } else if (!placing && autoCollapsedRef.current) {
      autoCollapsedRef.current = false;
      setCollapsed(false);
    }
    // Só reage ao começo/fim do posicionamento; recolher à mão não dispara nada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placing]);
  const category = DECOR_CATALOG.find((c) => c.id === categoryId) ?? DECOR_CATALOG[0];
  const placingLabel = state.placing ? DECOR_CATALOG.flatMap((c) => c.items).find((i) => i.type === state.placing)?.label : null;
  const SelIcon = selection ? ITEM_ICON[selection.type] ?? Package : Package;
  const canDuplicate = !!selection && selection.movable && selection.duplicable;
  // roomInfos devolve a cor efetiva (a Diretoria já nasce pintada): "Padrão" = sem
  // pintura na sessão, não cor null.
  const paintIsDefault = room ? (engine?.getDecorOverrides().rooms[room.id]?.paint ?? null) === null : false;
  const multiLevel = levels.length > 1;
  const levelLabel = multiLevel ? levels.find((l) => l.index === level)?.label : undefined;

  return (
    <aside
      aria-label="Modo decoração"
      className={clsx(
        'office-decor office-hud glass-panel absolute z-30 flex flex-col overflow-hidden bg-surface-2/90 border border-default',
        'inset-x-0 bottom-0 rounded-t-2xl max-h-[55%]',
        'md:inset-x-auto md:right-3 md:top-[64px] md:bottom-3 md:w-[360px] md:max-h-none md:h-auto md:rounded-2xl',
      )}
    >
      {/* Alça do bottom sheet (celular): recolhe/expande */}
      <button
        type="button"
        onClick={() => {
          autoCollapsedRef.current = false;
          setCollapsed((c) => !c);
        }}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expandir painel de decoração' : 'Recolher painel de decoração'}
        className="md:hidden flex justify-center pt-2 pb-1 -mb-1 shrink-0"
      >
        <span className="w-9 h-1 rounded-full bg-creme/15" />
      </button>

      {/* Cabeçalho */}
      <div className="flex items-start gap-3 px-4 pt-3 md:pt-4 pb-3 shrink-0">
        <div className="w-11 h-11 rounded-xl bg-brand/12 text-brand-bright flex items-center justify-center shrink-0">
          <Armchair size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[15px] font-bold tracking-tight text-creme">
            <span className="truncate">Modo decoração</span>
            {state.dirty && (
              <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md border bg-gold/12 text-gold-bright border-gold/30">
                Não salvo
              </span>
            )}
          </div>
          <div className="text-[12px] text-creme-mute truncate mt-0.5">Layout de {companyName}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Sair do modo decoração"
          aria-label="Sair do modo decoração"
          className="w-7 h-7 -mr-1 rounded-lg text-creme-faint hover:text-creme hover:bg-surface-hover flex items-center justify-center shrink-0"
        >
          <X size={15} />
        </button>
      </div>

      {/* Celular: a barra de ferramentas some na decoração; o andar em vista troca aqui. */}
      {multiLevel && (
        <div className="md:hidden px-4 pb-3 -mt-1 shrink-0">
          <div
            role="group"
            aria-label="Andar"
            className="grid gap-0.5 p-1 rounded-xl bg-surface-1/60 border border-default"
            style={{ gridTemplateColumns: `repeat(${levels.length}, minmax(0, 1fr))` }}
          >
            {levels.map((l) => {
              const on = l.index === level;
              return (
                <button
                  key={l.index}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onLevel(l.index)}
                  className={clsx(
                    'px-1 py-1.5 rounded-lg text-[11px] font-semibold truncate transition-colors',
                    on ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover',
                  )}
                >
                  {l.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className={clsx('office-scroll flex-1 min-h-0 overflow-y-auto px-4 pb-4 space-y-4', collapsed && 'hidden md:block')}>
        {draft && (
          <div className="rounded-xl border border-gold/30 bg-gold/10 px-3 py-2.5 space-y-2" role="status">
            <div className="flex items-start gap-2 text-[12px] leading-snug text-creme-dim">
              <History size={14} className="shrink-0 mt-px text-gold-bright" />
              <span>
                Há um rascunho não salvo desta empresa{draftTime(draft.savedAt) ? ` (${draftTime(draft.savedAt)})` : ''}.
              </span>
            </div>
            <div className="flex gap-1.5">
              <ActionButton label="Descartar" onClick={() => onDropDraft?.()} className="flex-1" />
              <button
                type="button"
                onClick={() => onRecoverDraft?.()}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border bg-brand/85 border-brand-bright/25 text-white text-[12px] font-semibold hover:bg-brand transition-colors"
              >
                Recuperar rascunho
              </button>
            </div>
          </div>
        )}

        {/* Selecionado */}
        <section>
          <SectionTitle>Selecionado</SectionTitle>
          {selection ? (
            <div className="rounded-xl bg-surface-1/60 border border-default px-3 py-2.5 space-y-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-lg bg-brand/12 text-brand-bright flex items-center justify-center shrink-0">
                  <SelIcon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-bold text-creme truncate">{selection.label}</div>
                  <div className="text-[11.5px] text-creme-mute truncate">{selection.roomLabel}</div>
                </div>
              </div>
              {selection.lockReason && (
                <div className="flex items-start gap-1.5 text-[11.5px] leading-snug text-semantic-amber">
                  <Lock size={12} className="shrink-0 mt-px" />
                  <span>{selection.lockReason}</span>
                </div>
              )}
              <div className="grid grid-cols-3 gap-1.5">
                <ActionButton icon={<RotateCw size={13} />} label="Girar" disabled={!selection.movable} onClick={() => engine?.decorRotate(1)} />
                <ActionButton icon={<Copy size={13} />} label="Duplicar" disabled={!canDuplicate} onClick={() => engine?.decorDuplicate()} />
                <ActionButton icon={<Trash2 size={13} />} label="Remover" danger disabled={!selection.removable} onClick={() => engine?.decorRemove()} />
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-creme-faint leading-relaxed">
              Clique num móvel para selecionar. Arraste para mover; segure Shift para um passo mais fino.
            </p>
          )}
          <div className="hidden md:flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-2 text-[10.5px] text-creme-faint">
            <span><Kbd>R</Kbd> gira</span>
            <span><Kbd>Delete</Kbd> remove</span>
            <span><Kbd>{MOD_KEY}+D</Kbd> duplica</span>
            <span><Kbd>{MOD_KEY}+Z</Kbd> desfaz</span>
            <span><Kbd>Esc</Kbd> solta</span>
          </div>
        </section>

        {/* Catálogo */}
        {category && (
          <section>
            <SectionTitle>Catálogo</SectionTitle>
            <div
              role="tablist"
              aria-label="Categorias do catálogo"
              className="grid gap-0.5 p-1 rounded-xl bg-surface-1/60 border border-default"
              style={{ gridTemplateColumns: `repeat(${DECOR_CATALOG.length}, minmax(0, 1fr))` }}
            >
              {DECOR_CATALOG.map((c) => {
                const Icon = CATEGORY_ICON[c.id] ?? Package;
                const on = c.id === category.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    title={c.label}
                    onClick={() => setCategoryId(c.id)}
                    className={clsx(
                      'flex flex-col items-center justify-center gap-1 px-1 py-1.5 rounded-lg text-[10px] font-semibold leading-tight text-center transition-colors',
                      on ? 'bg-brand/15 text-brand-bright' : 'text-creme-mute hover:text-creme hover:bg-surface-hover',
                    )}
                  >
                    <Icon size={14} className="shrink-0" />
                    <span className="max-w-full truncate">{c.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-1.5 mt-2">
              {category.items.map((it) => {
                const Icon = ITEM_ICON[it.type] ?? Package;
                const on = state.placing === it.type;
                return (
                  <button
                    key={it.type}
                    type="button"
                    aria-pressed={on}
                    title={on ? `Cancelar: ${it.label}` : `Adicionar ${it.label}`}
                    onClick={() => (on ? engine?.decorCancel() : engine?.decorStartPlacing(it.type))}
                    className={clsx(
                      'flex flex-col items-center justify-center gap-1.5 px-1.5 py-2.5 rounded-xl border text-center transition-colors',
                      on
                        ? 'bg-brand/15 border-brand/40 text-brand-bright'
                        : 'bg-surface-1/60 border-default text-creme-dim hover:text-creme hover:bg-surface-hover',
                    )}
                  >
                    <Icon size={18} className="shrink-0" />
                    <span className="text-[11px] font-semibold leading-tight line-clamp-2">{it.label}</span>
                  </button>
                );
              })}
            </div>
            {placingLabel && (
              <p className="mt-2 text-[11.5px] text-brand-bright leading-snug">
                Clique no piso para posicionar: {placingLabel}. Esc cancela.
              </p>
            )}
          </section>
        )}

        {/* Sala: só as do andar em vista */}
        <section>
          <SectionTitle>{levelLabel ? `Sala · ${levelLabel}` : 'Sala'}</SectionTitle>
          {rooms.length > 0 && (
            <div role="group" aria-label="Salas do andar" className="flex flex-wrap gap-1 mb-2">
              {rooms.map((r) => {
                const on = room?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    title={r.label}
                    onClick={() => onPickRoom(r.id)}
                    className={clsx(
                      'max-w-full truncate px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors',
                      on
                        ? 'bg-brand/15 border-brand/40 text-brand-bright'
                        : 'bg-surface-3/70 border-default text-creme-dim hover:text-creme hover:bg-surface-hover',
                    )}
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>
          )}
          {room ? (
            <div className="rounded-xl bg-surface-1/60 border border-default px-3 py-2.5 space-y-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13.5px] font-bold text-creme truncate flex-1">{room.label}</span>
                {room.outdoor && (
                  <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md border bg-brand/10 text-brand-bright border-brand/25">
                    Área externa
                  </span>
                )}
              </div>
              {!room.outdoor && (
                <div>
                  <div className="text-[11px] font-semibold text-creme-mute mb-1.5">Paredes</div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={paintIsDefault}
                      onClick={() => onRoomStyle(room.id, { paint: null })}
                      title="Cor padrão da planta"
                      className={clsx(
                        'h-7 px-2.5 rounded-full border text-[11px] font-semibold transition-colors',
                        paintIsDefault
                          ? 'bg-brand/15 border-brand/40 text-brand-bright'
                          : 'bg-surface-3/70 border-default text-creme-dim hover:text-creme hover:bg-surface-hover',
                      )}
                    >
                      Padrão
                    </button>
                    {WALL_PAINTS.map((p) => {
                      const on = !paintIsDefault && sameHex(room.paint, p.hex);
                      return (
                        <button
                          key={p.hex}
                          type="button"
                          aria-pressed={on}
                          aria-label={p.label}
                          title={p.label}
                          onClick={() => onRoomStyle(room.id, { paint: p.hex })}
                          className={clsx(
                            'w-7 h-7 rounded-full border flex items-center justify-center transition-transform hover:scale-110',
                            on ? 'border-brand-bright ring-2 ring-brand/40' : 'border-creme/15',
                          )}
                          style={{ background: p.hex }}
                        >
                          {/* Cor fixa (não do tema): o fundo do swatch não muda com claro/escuro. */}
                          {on && <Check size={13} style={{ color: isDarkHex(p.hex) ? '#F0ECE2' : '#142014' }} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div>
                <div className="text-[11px] font-semibold text-creme-mute mb-1.5">Piso</div>
                <div className="flex flex-wrap gap-1.5">
                  {FLOORS.map((f) => {
                    const on = room.floor === f.value;
                    return (
                      <button
                        key={f.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onRoomStyle(room.id, { floor: f.value })}
                        className={clsx(
                          'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11.5px] font-semibold transition-colors',
                          on
                            ? 'bg-brand/15 border-brand/40 text-brand-bright'
                            : 'bg-surface-3/70 border-default text-creme-dim hover:text-creme hover:bg-surface-hover',
                        )}
                      >
                        <span className="w-2.5 h-2.5 rounded-sm border border-creme/15 shrink-0" style={{ background: f.tint }} />
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-default px-3 py-4 text-center text-[12px] text-creme-faint">
              <PaintBucket size={16} />
              {rooms.length > 0 ? 'Escolha uma sala ou clique no piso dela para pintar' : 'Clique no piso de uma sala para pintar'}
            </div>
          )}
        </section>
      </div>

      {/* Rodapé fixo */}
      <div className="shrink-0 border-t border-default px-4 py-3 space-y-2">
        {confirm === 'reset' ? (
          <InlineConfirm
            text="Voltar esta empresa para a planta padrão? Dá para desfazer antes de salvar."
            cancelLabel="Cancelar"
            okLabel="Restaurar"
            onCancel={() => onConfirmChange(null)}
            onOk={() => {
              engine?.decorResetAll();
              onConfirmChange(null);
            }}
          />
        ) : confirm === 'switch' ? (
          <InlineConfirm
            text={`Trocar para ${switchTo ?? 'outra empresa'}? As alterações desta sessão serão descartadas.`}
            cancelLabel="Continuar editando"
            okLabel="Descartar e trocar"
            danger
            onCancel={() => onConfirmChange(null)}
            onOk={() => onConfirmSwitch?.()}
          />
        ) : confirm === 'discard' ? (
          <InlineConfirm
            text="Descartar as alterações desta sessão?"
            cancelLabel="Continuar editando"
            okLabel="Descartar"
            danger
            onCancel={() => onConfirmChange(null)}
            onOk={onDiscard}
          />
        ) : (
          <>
            <div className="flex items-center gap-1">
              <IconButton title={`Desfazer (${MOD_KEY}+Z)`} disabled={!state.canUndo} onClick={() => engine?.decorUndo()}>
                <Undo2 size={14} />
              </IconButton>
              <IconButton title={`Refazer (${MOD_KEY}+Shift+Z)`} disabled={!state.canRedo} onClick={() => engine?.decorRedo()}>
                <Redo2 size={14} />
              </IconButton>
              <button
                type="button"
                onClick={() => onConfirmChange('reset')}
                className="ml-auto inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] font-semibold text-creme-mute hover:text-creme hover:bg-surface-hover transition-colors"
              >
                <RotateCcw size={12} /> Restaurar padrão
              </button>
            </div>
            <div className="flex gap-1.5">
              {state.dirty && <ActionButton label="Descartar" onClick={() => onConfirmChange('discard')} className="px-4" />}
              <button
                type="button"
                onClick={onSave}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-brand/85 border border-brand-bright/25 text-white text-[12.5px] font-semibold hover:bg-brand transition-colors"
              >
                {state.dirty ? <Save size={14} /> : <Check size={14} />}
                {state.dirty ? 'Salvar' : 'Concluir'}
              </button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-creme-faint mb-2">{children}</div>;
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="px-1 py-px rounded border border-default bg-surface-3/70 font-mono text-[9.5px] font-semibold text-creme-dim">
      {children}
    </kbd>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
  disabled,
  danger,
  className,
}: {
  icon?: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={clsx(
        'flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-[12px] font-semibold transition-colors',
        'disabled:opacity-40 disabled:pointer-events-none',
        danger
          ? 'bg-semantic-red/10 border-semantic-red/30 text-semantic-red hover:bg-semantic-red/20'
          : 'bg-surface-3/70 border-default text-creme-dim hover:text-creme hover:bg-surface-hover',
        className,
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function IconButton({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="w-8 h-8 rounded-lg flex items-center justify-center border border-default bg-surface-3/70 text-creme-dim hover:text-creme hover:bg-surface-hover transition-colors disabled:opacity-40 disabled:pointer-events-none"
    >
      {children}
    </button>
  );
}

function InlineConfirm({
  text,
  cancelLabel,
  okLabel,
  danger,
  onCancel,
  onOk,
}: {
  text: string;
  cancelLabel: string;
  okLabel: string;
  danger?: boolean;
  onCancel: () => void;
  onOk: () => void;
}) {
  return (
    <div className="office-fade-up space-y-2" role="alertdialog" aria-label={text}>
      <p className="text-[12px] text-creme-dim leading-snug">{text}</p>
      <div className="flex gap-1.5">
        <ActionButton label={cancelLabel} onClick={onCancel} className="flex-1" />
        <button
          type="button"
          onClick={onOk}
          className={clsx(
            'flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-[12px] font-semibold transition-colors',
            danger
              ? 'bg-semantic-red/15 border-semantic-red/35 text-semantic-red hover:bg-semantic-red/25'
              : 'bg-brand/85 border-brand-bright/25 text-white hover:bg-brand',
          )}
        >
          {okLabel}
        </button>
      </div>
    </div>
  );
}
