"use client";

import * as React from "react";

/**
 * Finance Bento — um painel de finanças pessoais escuro, montado em bento: o patrimônio em caixa, ações e cripto, a
 * alocação, a rentabilidade, o caixa livre, as contas a pagar, as metas, o fluxo de caixa, a cripto e as ações.
 *
 * Os gráficos são SVG e DOM desenhados à mão num efeito, sem biblioteca: o patrimônio é uma faixa das três classes que
 * cresce a partir da linha do meio, com o total em pontos que se acendem contando; a alocação, um meio mostrador de
 * tracinhos; o fluxo de caixa, ondas espelhadas (as entradas em cima, as saídas embaixo, o ano atual por cima dos
 * anteriores); as ações, colunas em cápsula por dia. Os botões de cima trocam o período (1M, 3M, 12M, Tudo) e a moeda,
 * e tudo se redesenha contando. Passar o mouse nos gráficos abre um balão com os valores.
 *
 * O painel segue a largura dele, não a da tela (container queries): três fileiras a partir de 1200 px, e abaixo disso
 * os cartões se reorganizam até virar uma coluna só, abaixo de 520 px.
 *
 * Largura, margem e posição aceitam as classes do projeto (Tailwind, CSS Modules, CSS comum). Autocontido: o React é o
 * único import. Sem Tailwind, sem bibliotecas, sem arquivo CSS: o CSS mora numa <style> com classes fpb-*, e o painel
 * não herda nada da página. As fontes são a Geist e a Geist Mono, que a página carrega.
 */

export interface FinanceBentoBalance {
  /** O dia do saldo: "2026-10-01" (lido na hora local) ou qualquer data que o Date entenda. */
  date: string;
  /** Dinheiro parado: conta, poupança, reserva. */
  fiat: number;
  stocks: number;
  crypto: number;
}

export interface FinanceBentoData {
  /**
   * Os saldos de cada classe, do mais antigo ao mais novo, na moeda base (a primeira de currencies). Um por mês basta:
   * o 12M mostra os últimos 12 meses, o Tudo mostra todos, e o 1M e o 3M ligam os meses semana a semana, em linha reta
   * (com saldos semanais ou diários, eles usam os de verdade).
   */
  history: FinanceBentoBalance[];
  /** O caixa livre hoje e o gasto de um mês: o fôlego é quantos meses um cobre o outro. */
  cash: { free: number; monthlySpend: number };
  /** As contas a pagar; date é o texto que aparece ("1 nov"). */
  payments: { name: string; date: string; amount: number }[];
  payments_all_count?: number;
  payments_all_total?: number;
  has_investments?: boolean;
  /** progress vai de 0 a 1. */
  goals: { name: string; progress: number; target: number }[];
  /**
   * Entradas e saídas de cada mês. A primeira linha é a do ano atual (a do balão); as de baixo, de anos anteriores,
   * aparecem mais apagadas por trás.
   */
  cashflow: { months: string[]; income: number[][]; spending: number[][] };
  /** share: a fatia do total em cripto (somam 1); change: a variação em 24 h, em %; closes: os fechamentos de 7 dias. */
  crypto: { name: string; symbol: string; share: number; change: number; closes: number[] }[];
  /** O volume comprado e vendido em cada dia da semana (o último é hoje) e a variação da carteira na semana, em %. */
  stocks: { days: string[]; bought: number[]; sold: number[]; change: number };
  /** O selo do cartão de alocação ("Meta 70/30"); sem ele, o selo some. */
  target?: string;
}

export interface FinanceBentoCurrency {
  /** O que o botão mostra ("BRL"). */
  code: string;
  /** O que vai antes dos valores ("R$"). */
  symbol: string;
  /** Quanto 1 da moeda base vale nesta (a base tem 1). */
  rate: number;
}

export interface FinanceBentoProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "children" | "title" | "dangerouslySetInnerHTML"> {
  data: FinanceBentoData;
  title?: string;
  subtitle?: string;
  /** A foto do perfil, no canto de cima. */
  avatar?: string;
  avatarAlt?: string;
  /** As moedas do seletor; a primeira é a dos dados. Com uma só, o seletor some. */
  currencies?: FinanceBentoCurrency[];
}

/* As cores ficam aqui, para o CSS e os gráficos usarem as mesmas. */
const ACC = "#E8FF1F"; // o acento: as altas, o fôlego, as metas e a coluna de hoje
const T2 = "rgba(255,255,255,.56)";
const T3 = "rgba(255,255,255,.38)";
const HAIR = "rgba(255,255,255,.14)";
const COL = { fiat: "#FFFFFF", stocks: "#A9B2FF", crypto: "#FFB37A" };
const SPEND = "#FFD0E6"; // as saídas do fluxo de caixa
// o degradê de cada cartão: o topo claro, a cor no meio, a base, e um miolo escuro desfocado por cima
const GR = {
  blue: { top: "#b9a6ff", base: "#2e43ff", bottom: "#6d7dff", core: "#05082a" },
  graph: { top: "#9a9aa8", base: "#3a3a44", bottom: "#55555f", core: "#060608" },
  pink: { top: "#ffb3d6", base: "#ff2a85", bottom: "#ff6aa8", core: "#3a031c" },
  copper: { top: "#f6bf96", base: "#c2683a", bottom: "#dc8a5c", core: "#1d0b05" },
  green: { top: "#a6e8c8", base: "#36956f", bottom: "#58b58c", core: "#061d15" },
  lime: { top: "#f4ffb8", base: "#a3c400", bottom: "#c9e03a", core: "#121700" },
};
type Gradient = (typeof GR)[keyof typeof GR];
// a Geist do next/font (o create-next-app já a carrega nessas variáveis) ou, sem ela, a do Google Fonts
const SANS = "var(--font-geist-sans, Geist), ui-sans-serif, system-ui, -apple-system, sans-serif";
const MONO = 'var(--font-geist-mono, "Geist Mono"), ui-monospace, monospace';

// O React 19 sobe uma <style> com href e precedence para o <head>, uma vez só para todos os painéis. O React 18 não
// conhece isso: lá ela vai ao lado do painel, escondida e com o CSS cru, porque como filho de texto o SSR do 18
// escaparia as aspas e quebraria os seletores.
const HOISTS_STYLES = Number(React.version.split(".")[0]) >= 19;

function FinanceBentoStyles() {
  if (HOISTS_STYLES) {
    const hoist = { href: "finance-bento", precedence: "default" } as React.StyleHTMLAttributes<HTMLStyleElement>;
    return <style {...hoist}>{FPB_CSS}</style>;
  }
  return <style hidden dangerouslySetInnerHTML={{ __html: FPB_CSS }} />;
}

const BRL: FinanceBentoCurrency[] = [{ code: "BRL", symbol: "R$", rate: 1 }];

export function FinanceBento({
  data,
  title = "Visão geral",
  subtitle = "",
  avatar,
  avatarAlt = "Perfil",
  currencies = BRL,
  className,
  ...props
}: FinanceBentoProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  // a casca (o topo e os cartões vazios) sai já no HTML do servidor, e o painel não pula quando os gráficos entram
  const html = markup({ title, subtitle, avatar, avatarAlt, currencies: currencies.length > 1 });
  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    return mount(root, data, currencies);
  }, [data, currencies, html]);
  return (
    <>
      <FinanceBentoStyles />
      <div
        ref={ref}
        {...props}
        className={"fpb" + (className ? " " + className : "")}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </>
  );
}

export default FinanceBento;

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function markup(o: { title: string; subtitle: string; avatar?: string; avatarAlt: string; currencies: boolean }) {
  return `<div class="fpb-c">
  <div class="fpb-top">
    <h1>${esc(o.title)}<span class="fpb-sub">${esc(o.subtitle)}</span></h1>
    <div class="fpb-ctrls"><div class="fpb-seg fpb-period" role="group" aria-label="Período"></div>${o.currencies ? `<div class="fpb-seg fpb-ccy" role="group" aria-label="Moeda"></div>` : ""}</div>
    ${o.avatar ? `<img class="fpb-ava" alt="${esc(o.avatarAlt)}" src="${esc(o.avatar)}">` : ""}
  </div>
  <div class="fpb-grid">
    <section class="fpb-card fpb-h1 fpb-nw" aria-label="Patrimônio"></section>
    <section class="fpb-card fpb-h1 fpb-alloc" aria-label="Alocação"></section>
    <section class="fpb-card fpb-h2 fpb-kpi fpb-ret" aria-label="Rentabilidade"></section>
    <section class="fpb-card fpb-glass fpb-h2 fpb-kpi fpb-cash" aria-label="Caixa livre"></section>
    <section class="fpb-card fpb-glass fpb-h2 fpb-kpi fpb-pay" aria-label="A pagar"></section>
    <section class="fpb-card fpb-glass fpb-h2 fpb-kpi fpb-goals" aria-label="Metas"></section>
    <section class="fpb-card fpb-h3 fpb-flow" aria-label="Fluxo de caixa"></section>
    <section class="fpb-card fpb-h3 fpb-crypto" aria-label="Cripto"></section>
    <section class="fpb-card fpb-h3 fpb-stocks" aria-label="Ações"></section>
  </div>
</div>
<div class="fpb-tip" aria-hidden="true"></div>`;
}

type Period = "1M" | "3M" | "12M" | "Tudo";
type Balance = { d: Date; fiat: number; stocks: number; crypto: number };
type Point = Balance & { l: string };

const PERIODS: Period[] = ["1M", "3M", "12M", "Tudo"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const DAY = 864e5;
const NS = "http://www.w3.org/2000/svg";
// o total do patrimônio em pontos: 5 × 7 por algarismo (1 × 7 no ponto e na vírgula)
const DOTS: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "€": ["00111", "01000", "11110", "01000", "11110", "01000", "00111"],
  ".": ["0", "0", "0", "0", "0", "0", "1"],
  ",": ["0", "0", "0", "0", "0", "1", "1"],
  "−": ["000", "000", "000", "111", "000", "000", "000"],
  " ": ["00", "00", "00", "00", "00", "00", "00"],
};
const DOT_COLS = 60;

// um prefixo por painel nos ids do SVG (degradês e máscara): com dois painéis na página, cada um usa os seus
let seq = 0;

function mount(root: HTMLElement, data: FinanceBentoData, currencies: FinanceBentoCurrency[]): () => void {
  let alive = true;
  // se o React trocar a casca (outro título, por exemplo), o que este mount deixou agendado não mexe na nova
  const shell = root.firstElementChild;
  const live = () => alive && root.firstElementChild === shell;
  const frames = new Set<number>();
  const raf = (cb: (now: number) => void) => {
    if (!live()) return 0;
    const id = requestAnimationFrame(now => {
      frames.delete(id);
      if (live()) cb(now);
    });
    frames.add(id);
    return id;
  };
  const $ = <E extends Element = HTMLElement>(sel: string) => root.querySelector<E>(sel)!;
  const uid = "fpb" + ++seq;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ease = (t: number) => 1 - Math.pow(1 - t, 3);
  const el = (tag: string, attrs: Record<string, string | number>, parent: Element) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    parent.appendChild(e);
    return e;
  };

  /* ---------- estado, números e datas ---------- */
  const S = { period: "12M" as Period, ccy: currencies[0] };
  const num = (v: number, dec = 0) =>
    v.toLocaleString("pt-BR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  // na moeda da tela; compact abrevia em mil e mi
  const money = (v: number, compact = false) => {
    const x = v * S.ccy.rate, a = Math.abs(x), s = (x < 0 ? "−" : "") + S.ccy.symbol + " ";
    if (compact && a >= 1e6) return s + num(a / 1e6, a >= 1e7 ? 0 : 1) + " mi";
    if (compact && a >= 1000) return s + num(a / 1000, a >= 10000 ? 0 : 1) + " mil";
    return s + num(a);
  };
  const signed = (v: number) => (v >= 0 ? "↑ " : "↓ ") + num(Math.abs(v), 1) + "%";
  // as marcas dos eixos, já na moeda da tela e sem o símbolo
  const axis = (v: number) => (v >= 1000 ? num(v / 1000, v % 1000 ? 1 : 0) + " mil" : num(v));
  // a escala de um gráfico na moeda da tela: marcas em passos de 1, 2 ou 5 e o topo meio passo acima do maior valor
  const scale = (max: number, marks: number) => {
    const top = max * S.ccy.rate;
    if (!(top > 0)) return { top: 1, ticks: [0] };
    const raw = top / marks, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
    const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
    const ticks: number[] = [];
    for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
    return { top: ((Math.floor(top / (step / 2)) + 1) * (step / 2)) / S.ccy.rate, ticks };
  };
  const parse = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  };
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const label = (d: Date) =>
    S.period === "Tudo"
      ? cap(MONTHS[d.getMonth()]) + "/" + String(d.getFullYear()).slice(2)
      : S.period === "12M"
        ? cap(MONTHS[d.getMonth()])
        : d.getDate() + " " + MONTHS[d.getMonth()];

  /* ---------- os saldos e os períodos ---------- */
  const H: Balance[] = data.history.map(h => ({ d: parse(h.date), fiat: h.fiat, stocks: h.stocks, crypto: h.crypto }));
  const last = H[H.length - 1].d;
  const total = (p: Balance) => p.fiat + p.stocks + p.crypto;
  // o saldo num dia qualquer, em linha reta entre os dois saldos em volta
  const at = (d: Date): Balance => {
    const t = d.getTime(), i = H.findIndex(h => h.d.getTime() >= t);
    if (i <= 0) return { ...H[Math.max(0, i)], d };
    const a = H[i - 1], b = H[i], f = (t - a.d.getTime()) / (b.d.getTime() - a.d.getTime());
    const mix = (k: "fiat" | "stocks" | "crypto") => a[k] + (b[k] - a[k]) * f;
    return { d, fiat: mix("fiat"), stocks: mix("stocks"), crypto: mix("crypto") };
  };
  const BACK: Record<Period, number> = { "1M": 1, "3M": 3, "12M": 12, Tudo: Infinity };
  function series(): Point[] {
    let pts = H;
    const back = BACK[S.period];
    if (back !== Infinity) {
      const cut = new Date(last);
      cut.setMonth(cut.getMonth() - back);
      pts = H.filter(h => h.d.getTime() >= cut.getTime() - 4 * DAY);
      // menos de um saldo por semana: um ponto por semana, entre os saldos em volta
      const weeks = Math.round((last.getTime() - cut.getTime()) / (7 * DAY));
      if (back <= 3 && pts.length < weeks + 1)
        pts = Array.from({ length: weeks + 1 }, (_, k) => at(new Date(last.getTime() - (weeks - k) * 7 * DAY)));
    }
    return pts.map(p => ({ ...p, l: label(p.d) }));
  }
  const months = (last.getFullYear() - H[0].d.getFullYear()) * 12 + last.getMonth() - H[0].d.getMonth();
  const years = Math.round(months / 12);
  const all = months < 12 ? (months === 1 ? "1 mês" : months + " meses") : years === 1 ? "1 ano" : years + " anos";
  const IN: Record<Period, string> = { "1M": "em 1 mês", "3M": "em 3 meses", "12M": "em 12 meses", Tudo: "em " + all };
  const LAST: Record<Period, string> = {
    "1M": "último mês",
    "3M": "últimos 3 meses",
    "12M": "últimos 12 meses",
    Tudo: all.startsWith("1 ") ? "último " + all.slice(2) : "últimos " + all,
  };

  /* ---------- ajudantes ---------- */
  const bg = (g: Gradient) =>
    `<div class="fpb-g" style="background:linear-gradient(180deg,${g.top} 0%,${g.base} 36%,${g.base} 74%,${g.bottom} 100%)"></div><div class="fpb-core" style="background:${g.core}"></div>`;
  // uma curva suave pelos pontos (Catmull-Rom em Bézier)
  function smoothPath(P: [number, number][], move = true) {
    let d = (move ? "M" : "L") + `${P[0][0]},${P[0][1]}`;
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2, k = 0.17;
      d += `C${p1[0] + (p2[0] - p0[0]) * k},${p1[1] + (p2[1] - p0[1]) * k} ${p2[0] - (p3[0] - p1[0]) * k},${p2[1] - (p3[1] - p1[1]) * k} ${p2[0]},${p2[1]}`;
    }
    return d;
  }
  const polar = (r: number, a: number) => [r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180)];

  // o total em pontos, que se acendem coluna a coluna enquanto o número conta
  function dotNumber(host: HTMLElement) {
    const svg = el("svg", { class: "fpb-dots", "aria-hidden": "true" }, host);
    let cells: [number, number, SVGElement][] = [], pitch = 0, text = "", frame = 0, cur = 0;
    const build = (p: number) => {
      pitch = p;
      svg.textContent = "";
      cells = [];
      for (let c = 0; c < DOT_COLS; c++)
        for (let r = 0; r < 7; r++) {
          const ci = el("circle", { cx: c * p + p / 2, cy: r * p + p / 2, r: p * 0.36, fill: "#fff", opacity: 0 }, svg);
          ci.style.transitionDelay = c * 7 + "ms";
          cells.push([c, r, ci]);
        }
    };
    const set = (t: string) => {
      text = t;
      const on = new Set<number>();
      let x = 0;
      for (const ch of t) {
        const g = DOTS[ch] ?? DOTS[" "], w = g[0].length;
        for (let r = 0; r < 7; r++) for (let k = 0; k < w; k++) if (g[r][k] === "1") on.add((x + k) * 8 + r);
        x += w + 1;
      }
      const used = Math.max(1, x - 1);
      for (const [c, r, ci] of cells) {
        const v = on.has(c * 8 + r);
        ci.setAttribute("opacity", v ? "1" : c < used ? ".08" : "0");
        ci.style.transform = v ? "none" : "scale(.55)";
      }
      svg.setAttribute("width", String(used * pitch));
      svg.setAttribute("height", String(7 * pitch));
      svg.setAttribute("viewBox", `0 0 ${used * pitch} ${7 * pitch}`);
    };
    return {
      size(p: number) {
        if (p === pitch) return;
        build(p);
        if (text) set(text);
      },
      count(to: number, dur = 900) {
        cancelAnimationFrame(frame);
        const from = cur, t0 = performance.now();
        const f = (now: number) => {
          const t = reduce ? 1 : Math.min(1, (now - t0) / dur);
          cur = from + (to - from) * ease(t);
          const s = (cur < 0 ? "−" : "") + S.ccy.symbol + num(Math.round(Math.abs(cur) * S.ccy.rate));
          if (s !== text) set(s);
          if (t < 1) frame = raf(f);
        };
        frame = raf(f);
      },
    };
  }

  // um número que conta do que está na tela até o novo
  const shown = new WeakMap<HTMLElement, number>(), tweens = new WeakMap<HTMLElement, number>();
  function tween(node: HTMLElement, to: number, fmt: (v: number) => string, dur = 900) {
    const from = shown.get(node) ?? 0, t0 = performance.now();
    cancelAnimationFrame(tweens.get(node) ?? 0);
    const f = (now: number) => {
      const t = reduce ? 1 : Math.min(1, (now - t0) / dur), v = from + (to - from) * ease(t);
      shown.set(node, v);
      node.textContent = fmt(v);
      if (t < 1) tweens.set(node, raf(f));
    };
    f(t0);
  }

  // o balão fica dentro do painel, nas coordenadas dele: funciona também com o painel encolhido por um transform
  const tip = $(".fpb-tip");
  function showTip(x: number, y: number, title: string, rows: [string, string, string?][]) {
    tip.innerHTML =
      `<div class="fpb-tip-t">${esc(title)}</div>` +
      rows
        .map(([k, v, c]) => `<div class="fpb-tip-r"><span>${c ? `<i style="background:${c}"></i>` : ""}${esc(k)}</span><b>${esc(v)}</b></div>`)
        .join("");
    tip.classList.add("fpb-on");
    const R = root.getBoundingClientRect(), z = R.width / root.offsetWidth || 1;
    const lx = (x - R.left) / z, ly = (y - R.top) / z, w = tip.offsetWidth, h = tip.offsetHeight;
    let L = lx + 16, T = ly - h - 14;
    if (L + w > root.offsetWidth - 8) L = Math.max(8, lx - w - 16);
    if (T < 8) T = ly + 16;
    tip.style.left = L + "px";
    tip.style.top = T + "px";
  }
  const hideTip = () => tip.classList.remove("fpb-on");

  /* ================= os cartões ================= */

  /* ---- Patrimônio: a faixa das três classes ---- */
  const nw = $(".fpb-nw");
  nw.innerHTML = `${bg(GR.blue)}<div class="fpb-body">
  <div class="fpb-row fpb-nw-head" style="justify-content:space-between"><div class="fpb-ttl">Patrimônio</div>
    <div class="fpb-legend"><span><i style="background:${COL.fiat}"></i>Caixa</span><span><i style="background:${COL.stocks}"></i>Ações</span><span><i style="background:${COL.crypto}"></i>Cripto</span></div></div>
  <div class="fpb-row fpb-nw-total" style="margin-top:16px;align-items:flex-end;gap:16px"><div class="fpb-nwn"></div><span class="fpb-sr fpb-nwv"></span>
    <div style="padding-bottom:6px"><div class="fpb-delta fpb-nwd"></div><div class="fpb-muted fpb-nwc" style="margin-top:3px"></div></div></div>
  <svg class="fpb-nws" style="position:absolute;left:0;right:0;bottom:0" aria-hidden="true"></svg></div><div class="fpb-rim"></div>`;
  const nwNum = dotNumber($(".fpb-nwn"));
  const pitchFor = () => (nw.clientWidth < 460 ? 5.4 : 7);
  let nwGrow = 0, nwFrame = 0, D: Point[] = [];
  function drawNW() {
    const svg = $<SVGSVGElement>(".fpb-nws"), W = nw.clientWidth, Hh = 226, top = 26, bot = 26;
    const mid = top + (Hh - top - bot) / 2, half = (Hh - top - bot) / 2;
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(Hh));
    svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
    const n = D.length, tots = D.map(total), mx = Math.max(...tots, 0), mn = Math.min(...tots, 0);
    const floor = mx > mn ? mn - (mx - mn) * 0.9 : mn / 2;
    const span = Math.max(1, mx - floor);
    // a espessura da faixa sobe do piso ao maior total: as diferenças entre os meses aparecem
    const k = (p: Balance) => {
      const tp = total(p);
      return tp > 0 ? (((tp - floor) / span) * half * 2) / tp : 0;
    };
    const X = (i: number) => -20 + (i / Math.max(1, n - 1)) * (W + 40);
    // cresce a partir da linha do meio
    const g = ease(nwGrow);
    const lay = D.map(p => {
      const q = (k(p) * g) / 2, f = p.fiat * q, s = p.stocks * q, c = p.crypto * q;
      return { f, fs: f + s, fsc: f + s + c };
    });
    const band = (key: "f" | "fs" | "fsc") => {
      const T = D.map((_, i): [number, number] => [X(i), mid - lay[i][key]]);
      const B = D.map((_, i): [number, number] => [X(i), mid + lay[i][key]]).reverse();
      return smoothPath(T) + smoothPath(B, false) + "Z";
    };
    const marks = [Math.round((n - 1) * 0.18), Math.round((n - 1) * 0.55), n - 1];
    svg.innerHTML = `
    <defs><linearGradient id="${uid}-nwf" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".0"/><stop offset=".25" stop-color="#fff" stop-opacity="1"/></linearGradient>
      <mask id="${uid}-nwm"><rect width="${W}" height="${Hh}" fill="url(#${uid}-nwf)"/></mask></defs>
    <g mask="url(#${uid}-nwm)"><path d="${band("fsc")}" fill="${COL.crypto}" opacity=".95"/><path d="${band("fs")}" fill="${COL.stocks}"/><path d="${band("f")}" fill="${COL.fiat}" opacity=".95"/></g>
    ${marks
      .map((i, j) => {
        const v = money(total(D[i]), true), l = D[i].l;
        const wt = Math.max(68, v.length * 6.6 + 16), wb = Math.max(60, l.length * 6.3 + 16), hw = Math.max(wt, wb) / 2;
        const x = Math.min(W - hw - 2, Math.max(hw + 2, X(i)));
        return `<g style="opacity:${g > 0.6 ? 1 : 0};transition:opacity .4s ${j * 0.08}s">
      <line x1="${x}" x2="${x}" y1="${top - 4}" y2="${Hh - bot + 4}" stroke="rgba(0,0,0,.55)" stroke-width="1.5"/>
      <rect x="${x - wt / 2}" y="${top - 14}" width="${wt}" height="22" rx="11" fill="#000"/><text x="${x}" y="${top + 1}" text-anchor="middle" font-size="11" font-weight="600" fill="#fff">${esc(v)}</text>
      <rect x="${x - wb / 2}" y="${Hh - bot - 8}" width="${wb}" height="22" rx="11" fill="#000"/><text x="${x}" y="${Hh - bot + 7}" text-anchor="middle" font-size="10.5" font-weight="500" fill="rgba(255,255,255,.7)">${esc(l)}</text></g>`;
      })
      .join("")}
    <line class="fpb-hl" y1="${top}" y2="${Hh - bot}" stroke="#fff" stroke-width="1.5" opacity="0"/>
    <rect width="${W}" height="${Hh}" fill="transparent" class="fpb-hit"/>`;
    const hit = svg.querySelector<SVGRectElement>(".fpb-hit")!, hl = svg.querySelector<SVGLineElement>(".fpb-hl")!;
    hit.onpointermove = e => {
      const r = svg.getBoundingClientRect(), z = r.width / W, x = (e.clientX - r.left) / z;
      const i = Math.max(0, Math.min(n - 1, Math.round(((x + 20) / (W + 40)) * (n - 1)))), p = D[i];
      hl.setAttribute("x1", String(X(i)));
      hl.setAttribute("x2", String(X(i)));
      hl.setAttribute("opacity", "1");
      showTip(r.left + X(i) * z, r.top + (mid - lay[i].fsc) * z, p.l, [
        ["Cripto", money(p.crypto), COL.crypto],
        ["Ações", money(p.stocks), COL.stocks],
        ["Caixa", money(p.fiat), COL.fiat],
        ["Total", money(total(p))],
      ]);
    };
    hit.onpointerleave = () => {
      hl.setAttribute("opacity", "0");
      hideTip();
    };
  }
  function updateNW() {
    D = series();
    const a = total(D[0]), b = total(D[D.length - 1]);
    nwNum.count(b);
    $(".fpb-nwv").textContent = money(b);
    const delta = $(".fpb-nwd");
    const nwPct = a > 0 ? ((b - a) / a) * 100 : 0;
    delta.textContent = signed(nwPct);
    delta.classList.toggle("fpb-down", b < a);
    $(".fpb-nwc").textContent = (b >= a ? "+" : "−") + money(Math.abs(b - a)) + " " + IN[S.period];
    cancelAnimationFrame(nwFrame);
    const t0 = performance.now();
    nwGrow = 0;
    const f = (now: number) => {
      nwGrow = reduce ? 1 : Math.min(1, (now - t0) / 1100);
      drawNW();
      if (nwGrow < 1) nwFrame = raf(f);
    };
    nwFrame = raf(f);
  }

  /* ---- Alocação: meio mostrador de tracinhos ---- */
  const al = $(".fpb-alloc");
  al.innerHTML = `${bg(GR.graph)}<div class="fpb-body">
  <div class="fpb-row" style="justify-content:space-between"><div class="fpb-ttl">Alocação</div>${data.target ? `<span class="fpb-chip" style="background:rgba(255,255,255,.12)">${esc(data.target)}</span>` : ""}</div>
  <svg class="fpb-alg" width="300" height="168" viewBox="-150 -150 300 168" style="position:absolute;left:50%;margin-left:-150px;top:70px" aria-hidden="true"></svg>
  <div class="fpb-all" style="position:absolute;left:24px;right:24px;bottom:20px"></div></div><div class="fpb-rim"></div>`;
  function updateAlloc() {
    const p = D[D.length - 1], rawT = total(p), t = rawT > 0 ? rawT : 1;
    const fr = rawT > 0
      ? { stocks: p.stocks / t, crypto: p.crypto / t, fiat: p.fiat / t }
      : { stocks: 0, crypto: 0, fiat: 1 };
    const n = 56;
    let s = "";
    for (let i = 0; i <= n; i++) {
      const f = i / n, a = 180 + f * 180;
      const cls = f <= fr.stocks ? "stocks" : f <= fr.stocks + fr.crypto ? "crypto" : "fiat";
      const [x1, y1] = polar(136, a), [x2, y2] = polar(i % 7 === 0 ? 112 : 118, a);
      s += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${COL[cls]}" stroke-opacity="${cls === "fiat" ? 0.35 : 1}" stroke-width="3.2" stroke-linecap="round"${reduce ? "" : ` style="opacity:0;animation:fpb-tk .4s ${i * 12}ms forwards"`}/>`;
    }
    const inv = rawT > 0 ? Math.round((fr.stocks + fr.crypto) * 100) : 0;
    s += `<text y="-22" text-anchor="middle" font-weight="200" font-size="52" fill="#fff" letter-spacing="-2">${inv}<tspan font-size="17" dy="-24" fill="${T2}">%</tspan></text><text y="0" text-anchor="middle" font-size="12" font-weight="500" fill="${T3}">investido</text>`;
    $(".fpb-alg").innerHTML = s;
    const rows: [string, number, number, keyof typeof COL][] = [
      ["Ações", rawT > 0 ? fr.stocks : 0, p.stocks, "stocks"],
      ["Cripto", rawT > 0 ? fr.crypto : 0, p.crypto, "crypto"],
      ["Caixa", rawT > 0 ? fr.fiat : 0, p.fiat, "fiat"],
    ];
    $(".fpb-all").innerHTML = rows
      .map(
        ([k, f, v, c], i) =>
          `<div class="fpb-row" style="height:30px;${i ? "border-top:1px solid rgba(255,255,255,.1)" : ""}"><i style="width:8px;height:8px;border-radius:50%;background:${COL[c]}"></i><span style="flex:1;font-size:13px;font-weight:600">${k}</span><span class="fpb-mono fpb-muted" style="width:44px;text-align:right">${Math.round(f * 100)}%</span><span class="fpb-mono" style="width:84px;text-align:right;font-size:13px">${money(v)}</span></div>`,
      )
      .join("");
  }

  /* ---- Rentabilidade (ações + cripto) ---- */
  const ret = $(".fpb-ret");
  ret.innerHTML = `${bg(GR.lime)}<div class="fpb-body"><div class="fpb-row" style="justify-content:space-between"><div class="fpb-cap">Rentabilidade</div><span class="fpb-chip fpb-rtc"></span></div>
  <div style="position:absolute;left:22px;bottom:32px;display:flex;align-items:center;gap:8px"><svg class="fpb-rta" width="30" height="36" viewBox="0 0 34 40" aria-hidden="true"><path d="M17 37V5M5 17L17 5l12 12" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span class="fpb-big fpb-rtv" style="font-size:52px">0%</span></div>
  <div class="fpb-muted fpb-rtp" style="position:absolute;left:24px;bottom:14px;font-size:11.5px"></div></div><div class="fpb-rim"></div>`;
  function updateRet() {
    const a = D[0].stocks + D[0].crypto, b = D[D.length - 1].stocks + D[D.length - 1].crypto;
    const hasInv = (data.has_investments ?? (a > 0 || b > 0)) && a > 0;
    const r = hasInv ? ((b - a) / a) * 100 : 0;
    tween($(".fpb-rtv"), Math.abs(r), v => num(v, 1) + "%");
    $(".fpb-rtc").textContent = hasInv ? (b >= a ? "+" : "−") + money(Math.abs(b - a), true) : "Sem ativos";
    $(".fpb-rta").style.transform = r < 0 ? "rotate(180deg)" : "";
    $(".fpb-rtp").textContent = hasInv ? "Ações + cripto · " + LAST[S.period] : "Somente caixa líquido neste contexto";
  }

  /* ---- Caixa livre, com o fôlego em tracinhos (12 meses) ---- */
  const cash = $(".fpb-cash");
  cash.innerHTML = `<div class="fpb-body"><div class="fpb-row" style="justify-content:space-between"><div class="fpb-cap">Caixa livre</div><span class="fpb-muted">Fôlego</span></div>
  <div class="fpb-row" style="margin-top:14px;align-items:baseline;justify-content:space-between"><span class="fpb-big fpb-csv" style="font-size:38px">0</span><span class="fpb-mono" style="font-size:20px;font-weight:500"><span class="fpb-crw">0</span><span class="fpb-muted" style="font-size:12px"> meses</span></span></div>
  <svg class="fpb-cst" height="22" style="position:absolute;left:24px;bottom:22px;width:calc(100% - 48px)" aria-hidden="true"></svg></div>`;
  function updateCash() {
    const v = data.cash.free, spend = data.cash.monthlySpend;
    const mo = spend > 0 ? Math.max(0, v / spend) : 0;
    tween($(".fpb-csv"), v, x => money(x));
    tween($(".fpb-crw"), mo, x => num(x, 1));
    const W = cash.clientWidth - 48, n = 36;
    let s = "";
    for (let i = 0; i < n; i++) {
      const x = 1 + (i * (W - 2)) / (n - 1), on = i / (n - 1) <= mo / 12;
      s += `<line x1="${x}" x2="${x}" y1="${i % 6 === 0 ? 2 : 8}" y2="20" stroke="${on ? ACC : "rgba(255,255,255,.28)"}" stroke-width="1.6" stroke-linecap="round" style="transition:stroke .2s ${i * 14}ms"/>`;
    }
    $(".fpb-cst").innerHTML = s;
  }

  /* ---- A pagar ---- */
  const pay = $(".fpb-pay");
  function updatePay() {
    const sum = data.payments_all_total ?? data.payments.reduce((a, p) => a + p.amount, 0);
    const totalCount = data.payments_all_count ?? data.payments.length;
    const extraCount = Math.max(0, totalCount - data.payments.length);
    pay.innerHTML = `<div class="fpb-body" style="padding-bottom:14px"><div class="fpb-row" style="justify-content:space-between"><div class="fpb-cap">A pagar</div><span class="fpb-mono fpb-muted">${money(sum)}</span></div>
  <div style="margin-top:10px">${
    data.payments.length === 0
      ? `<div class="fpb-muted" style="font-size:12px;padding-top:14px">Sem pendências no período</div>`
      : data.payments
          .map(
            (p, i) =>
              `<div class="fpb-row" style="height:34px;${i ? "border-top:1px solid rgba(255,255,255,.08)" : ""}"><i style="width:24px;height:24px;border-radius:8px;background:rgba(255,255,255,.1);display:grid;place-items:center;font:600 11px ${SANS};font-style:normal">${esc(p.name.charAt(0).toUpperCase())}</i><span style="flex:1;min-width:0;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</span><span class="fpb-muted fpb-mono" style="font-size:11.5px">${esc(p.date)}</span><span class="fpb-mono" style="width:72px;text-align:right;font-size:13px">${money(p.amount)}</span></div>`,
          )
          .join("") +
        (extraCount > 0
          ? `<div class="fpb-muted" style="font-size:11px;margin-top:4px">+ ${extraCount} outro(s) no Fluxo de Caixa</div>`
          : "")
  }</div></div>`;
  }

  /* ---- Metas ---- */
  const goals = $(".fpb-goals");
  function updateGoals(instant = false) {
    const n = data.goals.length;
    goals.innerHTML = `<div class="fpb-body"><div class="fpb-row" style="justify-content:space-between"><div class="fpb-cap">Metas</div><span class="fpb-muted">${n} ${n === 1 ? "ativa" : "ativas"}</span></div>
  ${data.goals
    .map(
      (g, k) =>
        `<div style="margin-top:${k ? 14 : 16}px"><div class="fpb-row" style="justify-content:space-between;font-size:13px;font-weight:600"><span>${esc(g.name)}</span><span class="fpb-mono" style="font-weight:500">${Math.round(g.progress * 100)}%<span class="fpb-muted"> de ${money(g.target, true)}</span></span></div>
    <svg class="fpb-gl" height="12" style="margin-top:8px;width:100%" aria-hidden="true"></svg></div>`,
    )
    .join("")}</div>`;
    const W = goals.clientWidth - 48;
    goals.querySelectorAll<SVGSVGElement>(".fpb-gl").forEach((svg, k) => {
      const f = data.goals[k].progress, n = 40;
      let s = "";
      for (let i = 0; i < n; i++) {
        const x = 1 + (i * (W - 2)) / (n - 1), on = i / (n - 1) <= f;
        s += `<line x1="${x}" x2="${x}" y1="${i % 8 === 0 ? 0 : 4}" y2="12" stroke="${on ? ACC : "rgba(255,255,255,.28)"}" stroke-width="1.6" stroke-linecap="round"${instant || reduce ? "" : ` style="opacity:0;animation:fpb-tk .3s ${300 + k * 150 + i * 12}ms forwards"`}/>`;
      }
      svg.innerHTML = s;
    });
  }

  /* ---- Fluxo de caixa: ondas espelhadas, as entradas em cima e as saídas embaixo ---- */
  const flow = $(".fpb-flow");
  const MON = data.cashflow.months, INC = data.cashflow.income, SPN = data.cashflow.spending;
  const net = INC[0].reduce((a, v, i) => a + v - SPN[0][i], 0) / INC[0].length;
  flow.innerHTML = `${bg(GR.pink)}<div class="fpb-body">
  <div class="fpb-row" style="justify-content:space-between"><div><div class="fpb-ttl">Fluxo de caixa</div><div class="fpb-muted" style="margin-top:4px">${net >= 0 ? "Sobra" : "Falta"} <span class="fpb-mono fpb-net" style="color:${ACC}"></span> por mês</div></div>
    <div class="fpb-legend" style="flex-direction:column;gap:4px;align-items:flex-end"><span><i style="background:#fff"></i>Entradas</span><span><i style="background:${SPEND}"></i>Saídas</span></div></div>
  <svg class="fpb-fls" style="position:absolute;left:0;bottom:12px" aria-hidden="true"></svg></div><div class="fpb-rim"></div>`;
  let flowFrame = 0;
  function updateFlow(instant = false) {
    $(".fpb-net").textContent = (net >= 0 ? "+" : "−") + money(Math.abs(net));
    const { top: max, ticks } = scale(Math.max(100, ...INC.flat(), ...SPN.flat()), 3);
    // a margem da esquerda cabe a marca mais comprida do eixo ("6 mil"), a 14 px da borda
    const L = Math.max(44, 26 + Math.max(...ticks.map(t => axis(t).length)) * 6);
    const svg = $<SVGSVGElement>(".fpb-fls"), W = flow.clientWidth, Hh = 246, R = W - 36, mid = Hh / 2, lab = 16;
    const amp = mid - lab - 8;
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(Hh));
    svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
    const X = (i: number) => L + (i / Math.max(1, MON.length - 1)) * (R - L);
    cancelAnimationFrame(flowFrame);
    const t0 = instant ? -1e6 : performance.now();
    const frame = (now: number) => {
      const g = ease(reduce ? 1 : Math.min(1, (now - t0) / 1200));
      const path = (arr: number[], dir: number) =>
        smoothPath(arr.map((v, i): [number, number] => [X(i), mid + dir * (lab + (v / max) * amp * g)]));
      let s = "";
      ticks.forEach(v => {
        const u = v / S.ccy.rate, yT = mid - lab - (u / max) * amp, yB = mid + lab + (u / max) * amp, t = axis(v);
        s += `<line x1="${L}" x2="${R}" y1="${yT}" y2="${yT}" stroke="${HAIR}"/><line x1="${L}" x2="${R}" y1="${yB}" y2="${yB}" stroke="${HAIR}"/>
        <text x="${L - 12}" y="${yT + 3.5}" text-anchor="end" font-size="10" fill="${T3}">${t}</text><text x="${L - 12}" y="${yB + 3.5}" text-anchor="end" font-size="10" fill="${T3}">${t}</text>
        <line x1="${R + 8}" x2="${R + 14}" y1="${yT}" y2="${yT}" stroke="${T3}"/><line x1="${R + 8}" x2="${R + 14}" y1="${yB}" y2="${yB}" stroke="${T3}"/>`;
      });
      MON.forEach((m, i) => {
        s += `<text x="${X(i)}" y="${mid + 4}" text-anchor="middle" font-size="10.5" font-weight="500" fill="rgba(255,255,255,.75)">${esc(m)}</text>`;
      });
      // os anos anteriores primeiro, mais apagados; o atual por cima
      const lines = (rows: number[][], dir: number, color: string) =>
        rows
          .map((a, j) => `<path d="${path(a, dir)}" fill="none" stroke="${color}" stroke-opacity="${[1, 0.55, 0.3][j] ?? 0.2}" stroke-width="${j ? 1.6 : 2.4}" stroke-linecap="round"/>`)
          .reverse()
          .join("");
      s += lines(INC, -1, "#fff") + lines(SPN, 1, SPEND);
      s += `<line class="fpb-hl" y1="10" y2="${Hh - 10}" stroke="#fff" stroke-opacity=".5" opacity="0"/><rect class="fpb-hit" x="${L - 10}" width="${R - L + 20}" height="${Hh}" fill="transparent"/>`;
      svg.innerHTML = s;
      const hit = svg.querySelector<SVGRectElement>(".fpb-hit")!, hl = svg.querySelector<SVGLineElement>(".fpb-hl")!;
      hit.onpointermove = e => {
        const r = svg.getBoundingClientRect(), z = r.width / W, x = (e.clientX - r.left) / z, n = MON.length - 1;
        const i = Math.max(0, Math.min(n, Math.round(((x - L) / (R - L)) * n)));
        hl.setAttribute("x1", String(X(i)));
        hl.setAttribute("x2", String(X(i)));
        hl.setAttribute("opacity", "1");
        showTip(r.left + X(i) * z, r.top + (mid - lab - (INC[0][i] / max) * amp) * z, MON[i], [
          ["Entradas", money(INC[0][i]), "#fff"],
          ["Saídas", money(SPN[0][i]), SPEND],
          ["Sobra", money(INC[0][i] - SPN[0][i])],
        ]);
      };
      hit.onpointerleave = () => {
        hl.setAttribute("opacity", "0");
        hideTip();
      };
      if (g < 1) flowFrame = raf(frame);
    };
    flowFrame = raf(frame);
  }

  /* ---- Cripto: a divisão numa barra e cada moeda com a linha de 7 dias ---- */
  const cr = $(".fpb-crypto"), CA = data.crypto;
  const hasCrypto = CA.length > 0 && (data.has_investments ?? true);
  const shares = CA.reduce((a, c) => a + c.share, 0) || 1;
  const crChange = CA.reduce((a, c) => a + c.share * c.change, 0) / shares;
  cr.innerHTML = `${bg(GR.copper)}<div class="fpb-body"><div class="fpb-row" style="justify-content:space-between"><div class="fpb-ttl">Cripto</div><span class="fpb-muted">7 dias</span></div>
  <div class="fpb-row" style="margin-top:14px;align-items:flex-end;justify-content:space-between"><span class="fpb-big fpb-crv">0</span><span style="padding-bottom:4px"><span class="fpb-delta${crChange < 0 ? " fpb-down" : ""}">${signed(crChange)}</span><span class="fpb-muted"> 24h</span></span></div>
  <div class="fpb-crb" style="margin-top:16px"></div>
  <div class="fpb-crl" style="position:absolute;left:24px;right:24px;bottom:14px"></div></div><div class="fpb-rim"></div>`;
  function spark(closes: number[], i: number) {
    const W = 96, H = 30, lo = Math.min(...closes), hi = Math.max(...closes), pad = (hi - lo) * 0.15 || 1;
    const Y = (v: number) => H - 3 - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - 6);
    const P = closes.map((v, j): [number, number] => [2 + (j / Math.max(1, closes.length - 1)) * (W - 6), Y(v)]);
    const e = P[P.length - 1], up = closes[closes.length - 1] >= closes[0], gid = `${uid}-sg${i}`;
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path d="${smoothPath(P)}L${e[0]},${H}L${P[0][0]},${H}Z" fill="url(#${gid})"/><path d="${smoothPath(P)}" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${e[0]}" cy="${e[1]}" r="3" fill="${up ? ACC : "#fff"}" stroke="rgba(0,0,0,.35)" stroke-width="1"/></svg>`;
  }
  const pct = (v: number) => (v >= 0 ? "+" : "−") + num(Math.abs(v), 1) + "%";
  function updateCrypto() {
    if (!hasCrypto) {
      cr.style.display = "none";
      return;
    }
    cr.style.display = "";
    const v = D[D.length - 1].crypto;
    tween($(".fpb-crv"), v, x => money(x));
    $(".fpb-crb").innerHTML = `<div style="display:flex;gap:3px;height:6px">${CA.map(
      (c, i) =>
        `<div class="fpb-crs" style="flex:0 0 calc(${(c.share / shares) * 100}% - 2px);border-radius:3px;background:rgba(255,255,255,${[0.95, 0.6, 0.32][i] ?? 0.2});transform-origin:left;transform:scaleX(0);transition:transform .8s var(--fpb-ease) ${0.1 + i * 0.1}s"></div>`,
    ).join("")}</div>
    <div style="display:flex;gap:3px;margin-top:7px">${CA.map(
      c => `<span class="fpb-mono fpb-muted" style="flex:0 0 calc(${(c.share / shares) * 100}% - 2px);font-size:11px;white-space:nowrap">${esc(c.symbol)} ${Math.round((c.share / shares) * 100)}%</span>`,
    ).join("")}</div>`;
    raf(() => raf(() => root.querySelectorAll<HTMLElement>(".fpb-crs").forEach(b => (b.style.transform = "scaleX(1)"))));
    $(".fpb-crl").innerHTML = CA.map(
      (c, i) => `<div class="fpb-row" style="height:50px;${i ? "border-top:1px solid rgba(255,255,255,.1)" : ""}">
    <div style="flex:1;min-width:0"><div style="font-size:13.5px;font-weight:600">${esc(c.name)}</div><div class="fpb-mono fpb-muted" style="font-size:11px">${esc(c.symbol)} · 7d</div></div>${spark(c.closes, i)}
    <div style="width:84px;text-align:right"><div class="fpb-mono" style="font-size:13px">${money((v * c.share) / shares)}</div><div class="fpb-mono" style="font-size:11px;color:${c.change >= 0 ? ACC : T3}">${pct(c.change)}</div></div></div>`,
    ).join("");
  }

  /* ---- Ações: uma coluna em cápsula por dia ---- */
  const st = $(".fpb-stocks"), SD = data.stocks;
  const hasStocks = SD.days.length > 0 && (data.has_investments ?? true);
  if (!hasCrypto && !hasStocks) {
    flow.style.gridColumn = "span 12";
  }
  st.innerHTML = `${bg(GR.green)}<div class="fpb-body"><div class="fpb-ttl">Ações</div>
  <div style="margin-top:14px"><span class="fpb-big fpb-stv" style="font-size:34px">0</span></div><div class="fpb-row" style="margin-top:6px;gap:8px"><span class="fpb-delta${SD.change < 0 ? " fpb-down" : ""}">${signed(SD.change)}</span><span class="fpb-muted">nesta semana</span></div>
  <svg class="fpb-sts" style="position:absolute;left:18px;bottom:14px" aria-hidden="true"></svg></div><div class="fpb-rim"></div>`;
  function updateStocks(instant = false) {
    if (!hasStocks) {
      st.style.display = "none";
      return;
    }
    st.style.display = "";
    if (!instant) tween($(".fpb-stv"), D[D.length - 1].stocks, x => money(x));
    const vol = SD.bought.map((b, i) => b + (SD.sold[i] || 0)), n = vol.length;
    const { top: max, ticks } = scale(Math.max(100, ...vol), 2.5), labels = ticks.map(t => axis(t));
    const svg = $<SVGSVGElement>(".fpb-sts"), W = st.clientWidth - 36, Hh = 160, pb = 18, bw = 22;
    const x0 = Math.max(24, Math.max(...labels.map(l => l.length)) * 5.7 + 6), gap = (W - x0 - bw * n) / Math.max(1, n - 1);
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(Hh));
    const Y = (x: number) => (Hh - pb) * (1 - x / max);
    let s = "";
    ticks.forEach((t, i) => {
      s += `<text x="0" y="${Y(t / S.ccy.rate) + 3.5}" font-size="9.5" fill="${T3}">${labels[i]}</text>`;
    });
    vol.forEach((x, i) => {
      const X = x0 + i * (bw + gap), today = i === n - 1, y = Y(x), h = Hh - pb - y;
      s += `<rect x="${X}" y="${Y(max)}" width="${bw}" height="${Hh - pb - Y(max)}" rx="${bw / 2}" fill="rgba(0,0,0,.28)"/>
      <rect class="fpb-sb" x="${X}" y="${instant ? y : Hh - pb}" width="${bw}" height="${instant ? h : 0}" rx="${bw / 2}" fill="${today ? ACC : "#fff"}" data-y="${y}" data-h="${h}"${instant ? "" : ` style="transition:y .8s var(--fpb-ease) ${i * 70}ms,height .8s var(--fpb-ease) ${i * 70}ms"`}/>
      <text x="${X + bw / 2}" y="${Hh - 3}" text-anchor="middle" font-size="10" fill="${today ? "#fff" : T3}">${esc(SD.days[i])}</text>
      <rect class="fpb-hit" x="${X - 4}" y="0" width="${bw + 8}" height="${Hh}" fill="transparent" data-i="${i}"/>`;
    });
    svg.innerHTML = s;
    if (!instant)
      raf(() =>
        raf(() =>
          svg.querySelectorAll<SVGRectElement>(".fpb-sb").forEach(b => {
            b.setAttribute("y", b.dataset.y!);
            b.setAttribute("height", b.dataset.h!);
          }),
        ),
      );
    svg.querySelectorAll<SVGRectElement>(".fpb-hit").forEach(h => {
      const i = Number(h.dataset.i);
      h.onpointermove = e =>
        showTip(e.clientX, e.clientY, SD.days[i] + " · volume negociado", [
          ["Compras", money(SD.bought[i]), "#fff"],
          ["Vendas", money(SD.sold[i])],
        ]);
      h.onpointerleave = hideTip;
    });
  }

  /* ---------- os botões de cima ---------- */
  function seg(host: HTMLElement, items: string[], current: () => string, pick: (k: string) => void) {
    host.innerHTML = items
      .map(k => `<button type="button" data-k="${esc(k)}" aria-pressed="${current() === k}">${esc(k)}</button>`)
      .join("");
    host.querySelectorAll<HTMLButtonElement>("button").forEach(b => {
      b.onclick = () => {
        if (current() === b.dataset.k) return;
        pick(b.dataset.k!);
        host.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
        updateAll();
      };
    });
  }
  seg($(".fpb-period"), PERIODS, () => S.period, k => (S.period = k as Period));
  if (currencies.length > 1)
    seg(
      $(".fpb-ccy"),
      currencies.map(c => c.code),
      () => S.ccy.code,
      k => (S.ccy = currencies.find(c => c.code === k)!),
    );
  function updateAll() {
    updateNW();
    updateAlloc();
    updateRet();
    updateCash();
    updatePay();
    updateGoals();
    updateFlow();
    updateCrypto();
    updateStocks();
  }

  // numa largura nova, os gráficos se redesenham já prontos (a primeira medida de cada cartão só fica guardada)
  const widths = new Map<Element, number>();
  let rz = 0;
  const ro = new ResizeObserver(entries => {
    let changed = false;
    for (const e of entries) {
      const w = Math.round(e.contentRect.width);
      if (widths.has(e.target) && widths.get(e.target) !== w) changed = true;
      widths.set(e.target, w);
    }
    if (!changed) return;
    clearTimeout(rz);
    rz = window.setTimeout(() => {
      if (!live() || !D.length) return;
      nwNum.size(pitchFor());
      cancelAnimationFrame(nwFrame);
      nwGrow = 1;
      drawNW();
      updateFlow(true);
      updateStocks(true);
      updateCash();
      updateGoals(true);
    }, 120);
  });
  [nw, flow, st, cash].forEach(c => ro.observe(c));

  // com as fontes prontas, os cartões entram um a um e os números contam
  document.fonts.ready.then(() => {
    if (!live()) return;
    nwNum.size(pitchFor());
    root.querySelectorAll<HTMLElement>(".fpb-card").forEach((c, i) => (c.style.transitionDelay = i * 60 + "ms"));
    $(".fpb-grid").classList.add("fpb-shown");
    updateAll();
  });

  return () => {
    alive = false;
    frames.forEach(id => cancelAnimationFrame(id));
    ro.disconnect();
    clearTimeout(rz);
    hideTip();
  };
}

const FPB_CSS = `
/* o que o projeto pode trocar com uma classe (posição, largura, margem): na camada base, que vem antes dos utilitários
   (Tailwind v4) e perde para o CSS fora de camada (Tailwind v3, CSS Modules, CSS comum) */
@layer base {
  .fpb { position: relative; width: 100%; margin: 0; }
}
/* o painel não herda nada da página: fonte, entrelinha e espaçamento são dele */
.fpb {
  container: fpb / inline-size;
  --fpb-ease: cubic-bezier(.32,.72,0,1);
  font: 400 16px/1.5 ${SANS};
  letter-spacing: normal;
  text-align: left;
  text-transform: none;
  text-indent: 0;
  word-spacing: normal;
  color: #fff;
  -webkit-font-smoothing: antialiased;
}
.fpb *, .fpb *::before, .fpb *::after { box-sizing: border-box; }
.fpb svg { display: block; }
.fpb .fpb-c { position: relative; padding: 20px 22px 22px; border-radius: 28px; background: #000; color: #fff; }
.fpb .fpb-top { display: flex; align-items: center; gap: 14px; height: 44px; margin-bottom: 16px; }
.fpb .fpb-top h1 { flex: 1; margin: 0; padding: 0; font-family: inherit; font-size: 28px; font-weight: 700; line-height: inherit; letter-spacing: -.03em; color: inherit; text-transform: none; }
.fpb .fpb-sub { margin-left: 12px; font-size: 15px; font-weight: 500; letter-spacing: -.01em; color: ${T3}; }
.fpb .fpb-ctrls { display: flex; gap: 10px; }
.fpb .fpb-seg { display: flex; gap: 2px; padding: 3px; border-radius: 14px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); }
.fpb .fpb-seg button { height: 28px; min-width: 44px; margin: 0; padding: 0 12px; border: 0; border-radius: 11px; background: transparent; color: ${T2}; font: 600 12.5px ${SANS}; letter-spacing: normal; text-transform: none; cursor: pointer; transition: background .25s, color .25s; }
.fpb .fpb-seg button[aria-pressed="true"] { background: #fff; color: #0b0b0c; }
.fpb .fpb-seg button:focus-visible { outline: 2px solid ${ACC}; outline-offset: 2px; }
.fpb .fpb-ava { flex: 0 0 auto; width: 40px; height: 40px; max-width: none; border-radius: 50%; object-fit: cover; box-shadow: 0 0 0 2px rgba(255,255,255,.18); }
.fpb .fpb-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 14px; }
.fpb .fpb-h1 { height: 376px; }
.fpb .fpb-h2 { height: 168px; }
.fpb .fpb-h3 { height: 330px; }
.fpb .fpb-nw { grid-column: span 8; }
.fpb .fpb-alloc { grid-column: span 4; }
.fpb .fpb-kpi { grid-column: span 3; }
.fpb .fpb-flow { grid-column: span 5; }
.fpb .fpb-crypto { grid-column: span 4; }
.fpb .fpb-stocks { grid-column: span 3; }
@container fpb (max-width: 1199px) {
  .fpb .fpb-nw { grid-column: span 12; }
  .fpb .fpb-alloc { grid-column: span 6; grid-row: span 2; height: auto; }
  .fpb .fpb-kpi { grid-column: span 6; }
  .fpb .fpb-flow { grid-column: span 12; }
  .fpb .fpb-crypto, .fpb .fpb-stocks { grid-column: span 6; }
}
@container fpb (max-width: 767px) {
  .fpb .fpb-c { padding: 16px 14px; }
  .fpb .fpb-top { flex-wrap: wrap; height: auto; gap: 12px; }
  .fpb .fpb-top h1 { font-size: 24px; }
  .fpb .fpb-sub { display: block; margin: 4px 0 0; }
  .fpb .fpb-ctrls { order: 3; flex: 1 0 100%; justify-content: space-between; }
  .fpb .fpb-ava { order: 2; }
  .fpb .fpb-nw { height: 420px; }
  .fpb .fpb-nw .fpb-legend { order: 3; flex: 1 0 100%; margin-top: 8px; }
  .fpb .fpb-nw-head { flex-wrap: wrap; }
  .fpb .fpb-nw-total { flex-wrap: wrap; }
  .fpb .fpb-alloc { grid-column: span 12; grid-row: auto; height: 376px; }
  .fpb .fpb-kpi { grid-column: span 6; }
  .fpb .fpb-crypto, .fpb .fpb-stocks { grid-column: span 12; }
  .fpb .fpb-grid { gap: 12px; }
}
@container fpb (max-width: 520px) {
  .fpb .fpb-kpi { grid-column: span 12; }
}
.fpb .fpb-card { position: relative; margin: 0; padding: 0; border-radius: 28px; overflow: hidden; opacity: 0; transform: translateY(14px) scale(.985); transition: opacity .7s ease, transform .9s var(--fpb-ease); }
.fpb .fpb-shown .fpb-card { opacity: 1; transform: none; }
.fpb .fpb-rim { position: absolute; inset: 0; z-index: 9; border-radius: inherit; box-shadow: inset 0 1px 0 rgba(255,255,255,.2), inset 0 0 0 1px rgba(255,255,255,.06); pointer-events: none; }
.fpb .fpb-g { position: absolute; inset: 0; }
.fpb .fpb-core { position: absolute; left: 10%; right: 10%; top: 16%; bottom: -6%; border-radius: 90px; filter: blur(60px); }
.fpb .fpb-glass { background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px); }
.fpb .fpb-body { position: absolute; inset: 0; z-index: 2; padding: 22px 24px; }
.fpb .fpb-ttl { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 600; letter-spacing: -.02em; }
.fpb .fpb-cap { font-size: 11.5px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: ${T2}; }
.fpb .fpb-big { font-size: 40px; font-weight: 200; letter-spacing: -.04em; line-height: 1; font-variant-numeric: tabular-nums; }
.fpb .fpb-delta { font: 600 12.5px ${MONO}; letter-spacing: -.02em; color: ${ACC}; }
.fpb .fpb-delta.fpb-down { color: ${T2}; }
.fpb .fpb-muted { font-size: 12.5px; font-weight: 500; letter-spacing: -.01em; color: ${T3}; }
.fpb .fpb-chip { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 11px; background: rgba(0,0,0,.85); color: #fff; font: 600 11px ${MONO}; letter-spacing: -.02em; white-space: nowrap; }
.fpb .fpb-legend { display: flex; gap: 16px; font-size: 12px; font-weight: 500; color: ${T2}; }
.fpb .fpb-legend span { display: inline-flex; align-items: center; gap: 6px; }
.fpb .fpb-legend i { width: 8px; height: 8px; border-radius: 50%; }
.fpb .fpb-row { display: flex; align-items: center; gap: 12px; }
.fpb .fpb-mono { font-family: ${MONO}; font-variant-numeric: tabular-nums; }
/* os textos dos gráficos: a fonte vem daqui, não de atributo, para aceitar as variáveis */
.fpb svg text { font-family: ${MONO}; }
.fpb .fpb-alg text { font-family: ${SANS}; }
.fpb .fpb-dots circle { transition: opacity .26s, transform .26s; transform-box: fill-box; transform-origin: center; }
.fpb .fpb-rta { transition: transform .4s var(--fpb-ease); }
.fpb .fpb-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.fpb .fpb-tip { position: absolute; left: 0; top: 0; z-index: 50; min-width: 150px; padding: 9px 11px; border: 1px solid rgba(255,255,255,.12); border-radius: 14px; background: rgba(14,14,16,.92); color: #fff; font-size: 12px; white-space: nowrap; pointer-events: none; -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); box-shadow: 0 12px 30px -10px rgba(0,0,0,.6); opacity: 0; transform: translateY(4px); transition: opacity .15s, transform .15s; }
.fpb .fpb-tip.fpb-on { opacity: 1; transform: none; }
.fpb .fpb-tip-t { margin-bottom: 5px; font-weight: 500; color: ${T2}; }
.fpb .fpb-tip-r { display: flex; justify-content: space-between; align-items: center; gap: 14px; line-height: 19px; }
.fpb .fpb-tip-r span { display: inline-flex; align-items: center; gap: 6px; color: ${T2}; }
.fpb .fpb-tip i { width: 7px; height: 7px; border-radius: 50%; }
.fpb .fpb-tip b { font: 500 12px ${MONO}; }
@keyframes fpb-tk { to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .fpb .fpb-card { transition: none; }
}
`;
