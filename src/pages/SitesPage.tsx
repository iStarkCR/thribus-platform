import { useEffect, useMemo, useState } from 'react';
import {
  ExternalLink, Eye, Globe, MessageCircle, Percent, RefreshCw, TrendingDown, TrendingUp, Users,
} from 'lucide-react';
import { clsx } from 'clsx';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { previousPeriod, resolveRange, type RangeKey } from '@/lib/dateRanges';
import {
  buildBuckets, change, daysBetween, formatDay, niceMax, rate, sourceLabel, toDayRange, type Bucket,
} from '@/lib/siteMetrics';
import { getSiteSummary, listTrackedSites, type SiteSummary, type TrackedSite } from '@/services/siteMetrics';

const n = (v: number) => v.toLocaleString('pt-BR');
const DEVICES: Record<string, string> = { celular: 'Celular', tablet: 'Tablet', computador: 'Computador' };

/** Sites — visitas e cliques no WhatsApp dos sites públicos. */
export function SitesPage() {
  const [sites, setSites] = useState<TrackedSite[] | null>(null);
  const [siteId, setSiteId] = useState('');
  const [rangeKey, setRangeKey] = useState<RangeKey>('7d');
  const [summary, setSummary] = useState<SiteSummary | null>(null);
  const [previous, setPrevious] = useState<SiteSummary['totals'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const range = useMemo(() => resolveRange(rangeKey), [rangeKey]);
  const site = sites?.find((s) => s.id === siteId);

  useEffect(() => {
    listTrackedSites()
      .then((list) => {
        setError('');
        setSites(list);
        setSiteId((id) => id || list[0]?.id || '');
        if (list.length === 0) setLoading(false);
      })
      .catch((e: Error) => {
        setError(e.message);
        setLoading(false);
      });
  }, [reload]);

  useEffect(() => {
    if (!siteId) return;
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([
      getSiteSummary(siteId, toDayRange(range)),
      rangeKey === 'all' ? null : getSiteSummary(siteId, toDayRange(previousPeriod(range))),
    ])
      .then(([current, prev]) => {
        if (!active) return;
        setSummary(current);
        setPrevious(prev?.totals ?? null);
      })
      .catch((e: Error) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [siteId, range, rangeKey, reload]);

  const buckets = useMemo(() => (summary ? buildBuckets(summary.daily, toDayRange(range)) : []), [summary, range]);
  const prevLabel = `vs ${previousPeriod(range).label.toLowerCase()}`;
  const hasData = !!summary && summary.totals.views + summary.totals.visits > 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h1 className="flex items-center gap-2 text-[15px] font-bold text-creme mr-auto">
          <Globe size={16} className="text-creme-mute" /> Sites
          {site && (
            <a
              href={`https://${site.domain}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-normal text-creme-mute hover:text-creme ml-1"
            >
              {site.domain} <ExternalLink size={11} />
            </a>
          )}
        </h1>
        {sites && sites.length > 1 && (
          <select
            aria-label="Site"
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            className="bg-surface-2 border border-default rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-creme"
          >
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <DateRangeFilter value={rangeKey} onChange={setRangeKey} />
        <button
          onClick={() => {
            setLoading(true);
            setReload((r) => r + 1);
          }}
          title="Atualizar"
          aria-label="Atualizar"
          className="w-8 h-8 rounded-lg border border-default text-creme-mute hover:text-creme hover:border-hover inline-flex items-center justify-center"
        >
          <RefreshCw size={13} className={clsx(loading && 'animate-spin')} />
        </button>
      </div>

      {error && <Notice title="Não foi possível carregar as métricas" text={error} />}
      {!error && sites?.length === 0 && (
        <Notice title="Nenhum site cadastrado" text="Quando um site for ligado à plataforma, as visitas e os cliques aparecem aqui." />
      )}
      {!error && !summary && loading && <p className="text-[13px] text-creme-mute">Carregando…</p>}

      {!error && summary && site && (
        <div className={clsx('space-y-4 transition-opacity', loading && 'opacity-60')}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi icon={<Users size={14} />} label="Visitas" value={n(summary.totals.visits)}
              delta={previous && change(summary.totals.visits, previous.visits)} context={prevLabel} />
            <Kpi icon={<MessageCircle size={14} />} label="Foram para o WhatsApp" value={n(summary.totals.leads)}
              delta={previous && change(summary.totals.leads, previous.leads)} context={prevLabel} />
            <Kpi icon={<Percent size={14} />} label="Taxa para o WhatsApp" value={rate(summary.totals.leads, summary.totals.visits)}
              sub="visitas que clicaram no WhatsApp" />
            <Kpi icon={<Eye size={14} />} label="Páginas vistas" value={n(summary.totals.views)}
              delta={previous && change(summary.totals.views, previous.views)} context={prevLabel} />
          </div>

          {!hasData ? (
            <Notice title="Sem visitas neste período" text="Escolha outro período ou aguarde as primeiras visitas." />
          ) : (
            <>
              <VisitsChart buckets={buckets} />

              <Card title="Páginas">
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-left text-[11.5px] text-creme-mute">
                        <th className="font-semibold pb-2 pr-3">Página</th>
                        <th className="font-semibold pb-2 px-3 text-right">Visitas</th>
                        <th className="font-semibold pb-2 px-3 text-right">WhatsApp</th>
                        <th className="font-semibold pb-2 pl-3 text-right">Taxa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows(site, summary).map((p) => (
                        <tr key={p.path} className="border-t border-default">
                          <td className="py-2 pr-3 text-creme">{p.label}</td>
                          <td className="py-2 px-3 text-right font-mono text-creme-dim">{n(p.views)}</td>
                          <td className="py-2 px-3 text-right font-mono text-creme-dim">{n(p.clicks)}</td>
                          <td className="py-2 pl-3 text-right font-mono text-creme">{rate(p.clicks, p.views)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card title="De onde vieram">
                  <BarList rows={summary.sources.map((s) => ({
                    label: sourceLabel(s.name), value: s.visits, note: `${rate(s.leads, s.visits)} para o WhatsApp`,
                  }))} />
                </Card>
                <Card title="Aparelho">
                  <BarList rows={summary.devices.map((d) => ({
                    label: DEVICES[d.name] ?? d.name, value: d.visits, note: `${rate(d.leads, d.visits)} para o WhatsApp`,
                  }))} />
                </Card>
                <Card title="Perfil escolhido">
                  <BarList empty="Ninguém escolheu um perfil neste período." rows={summary.profiles.map((p) => ({
                    label: p.name, value: p.chosen, note: `${n(p.clicks)} no WhatsApp`,
                  }))} />
                </Card>
                <Card title="Para que querem o crédito">
                  <BarList empty="Ninguém informou o motivo neste período." rows={summary.needs.map((d) => ({
                    label: d.name, value: d.clicks,
                  }))} />
                </Card>
                {summary.campaigns.length > 0 && (
                  <Card title="Campanhas">
                    <BarList rows={summary.campaigns.map((c) => ({
                      label: c.name, value: c.visits, note: `${rate(c.leads, c.visits)} para o WhatsApp`,
                    }))} />
                  </Card>
                )}
              </div>
            </>
          )}

          <p className="text-[12px] text-creme-mute">
            Conta o clique no WhatsApp, não a mensagem enviada. Sem cookie e sem dados de quem visitou.
          </p>
        </div>
      )}
    </>
  );
}

/** Todas as páginas cadastradas, inclusive as sem visita, pra dar pra comparar. */
function pageRows(site: TrackedSite, summary: SiteSummary) {
  const seen = new Set(summary.pages.map((p) => p.path));
  const missing = Object.keys(site.pages).filter((path) => !seen.has(path)).map((path) => ({ path, views: 0, clicks: 0 }));
  return [...summary.pages, ...missing].map((p) => ({
    ...p,
    label: site.pages[p.path] ?? (p.path === '(outras)' ? 'Outras páginas' : p.path),
  }));
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-surface-2 border border-default rounded-[10px] p-5 min-w-0">
      <h2 className="text-[14px] font-bold text-creme mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Notice({ title, text }: { title: string; text: string }) {
  return (
    <div className="bg-surface-2 border border-default rounded-[10px] p-6 text-center">
      <p className="text-[14px] font-bold text-creme mb-1">{title}</p>
      <p className="text-[13px] text-creme-mute">{text}</p>
    </div>
  );
}

function Kpi({ icon, label, value, sub, delta, context }: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  delta?: number | null;
  context?: string;
}) {
  const pct = typeof delta === 'number' ? Math.round(delta) : null;
  return (
    <div className="bg-surface-2 border border-default rounded-[10px] p-4 min-w-0">
      <div className="flex items-center gap-2 text-[12px] text-creme-mute mb-2">
        <span className="shrink-0">{icon}</span>
        <span className="leading-tight">{label}</span>
      </div>
      <div className="text-[26px] font-extrabold text-creme tracking-tight leading-none">{value}</div>
      {sub && <div className="text-[11.5px] text-creme-mute mt-1.5">{sub}</div>}
      {pct !== null && (
        <div className="flex flex-wrap items-center gap-x-1 mt-1.5 text-[11.5px] text-creme-mute">
          {pct > 0 && <TrendingUp size={11} className="text-semantic-green" />}
          {pct < 0 && <TrendingDown size={11} className="text-semantic-red" />}
          <span className="font-semibold text-creme-dim">{pct > 0 ? '+' : ''}{n(pct)}%</span>
          <span>{context}</span>
        </div>
      )}
    </div>
  );
}

function BarList({ rows, empty = 'Sem dados neste período.' }: {
  rows: Array<{ label: string; value: number; note?: string }>;
  empty?: string;
}) {
  if (rows.length === 0) return <p className="text-[13px] text-creme-mute">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="text-creme truncate">{r.label}</span>
            <span className="font-mono text-creme-dim shrink-0">{n(r.value)}</span>
          </div>
          <div className="h-2 mt-1">
            <div className="h-full bg-creme-faint rounded-r" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          {r.note && <div className="text-[11.5px] text-creme-mute mt-1">{r.note}</div>}
        </li>
      ))}
    </ul>
  );
}

function VisitsChart({ buckets }: { buckets: Bucket[] }) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceMax(Math.max(...buckets.map((b) => b.visits), 1));
  // Até ~8 rótulos no eixo; o tooltip mostra a data de qualquer barra.
  const every = Math.ceil(buckets.length / 8);
  const period = (b: Bucket) => (b.day === b.end ? formatDay(b.day) : `${formatDay(b.day)} a ${formatDay(b.end)}`);

  // Desloca a dica na mesma proporção da barra: ela nunca passa da borda do gráfico.
  const tipAt = active === null ? 0 : ((active + 0.5) / buckets.length) * 100;
  const days = buckets[0] ? daysBetween(buckets[0].day, buckets[0].end) : 1;

  return (
    <Card title={days === 1 ? 'Visitas por dia' : `Visitas a cada ${days} dias`}>
      <div className="flex flex-wrap gap-4 text-[12px] text-creme-dim mb-4">
        <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-brand" /> Foram para o WhatsApp</span>
        <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-semantic-blue" /> Só visitaram</span>
      </div>
      <div className="flex gap-2">
        <div className="relative w-8 h-[160px] text-[11px] text-creme-mute text-right" aria-hidden="true">
          {[top, top / 2, 0].map((t, i) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${i * 50}%` }}>{n(t)}</span>
          ))}
        </div>
        <div className="flex-1 min-w-0">
          <div className="relative h-[160px]" onMouseLeave={() => setActive(null)}>
            {[0, 50, 100].map((y) => (
              <div key={y} className="absolute inset-x-0 border-t border-default" style={{ top: `${y}%` }} />
            ))}
            <div className="absolute inset-0 flex">
              {buckets.map((b, i) => (
                <button
                  key={b.day}
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  onClick={() => setActive(i)}
                  aria-label={`${period(b)}: ${n(b.visits)} visitas, ${n(b.leads)} foram para o WhatsApp`}
                  className={clsx('flex-1 min-w-0 h-full flex flex-col justify-end items-center px-px focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand', active === i && 'bg-surface-hover')}
                >
                  <span className="w-full max-w-[24px] flex flex-col justify-end gap-[2px] rounded-t overflow-hidden" style={{ height: `${(b.visits / top) * 100}%` }}>
                    {b.visits > b.leads && <span className="block w-full bg-semantic-blue" style={{ flex: `${b.visits - b.leads} 0 0` }} />}
                    {b.leads > 0 && <span className="block w-full bg-brand" style={{ flex: `${b.leads} 0 0` }} />}
                  </span>
                </button>
              ))}
            </div>
            {active !== null && buckets[active] && (
              <div
                className="pointer-events-none absolute bottom-full mb-1 z-10 bg-surface-4 border border-default rounded-lg px-3 py-2 text-[12px] text-creme-dim whitespace-nowrap shadow-lg"
                style={{ left: `${tipAt}%`, transform: `translateX(-${tipAt}%)` }}
              >
                <div className="text-creme-mute mb-1">{period(buckets[active])}</div>
                <div><b className="text-creme">{n(buckets[active].visits)}</b> visitas</div>
                <div><b className="text-creme">{n(buckets[active].leads)}</b> foram para o WhatsApp</div>
              </div>
            )}
          </div>
          <div className="flex mt-2 text-[11px] text-creme-mute" aria-hidden="true">
            {buckets.map((b, i) => (
              <span key={b.day} className="flex-1 min-w-0 flex justify-center">
                <span className="whitespace-nowrap">{i % every === 0 ? formatDay(b.day) : ''}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
