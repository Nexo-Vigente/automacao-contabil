'use client';

/**
 * Financeiro do escritório.
 *
 * Faixa ③ padrão: título + abas em chip à esquerda; mês e ações à direita.
 * Ações seguem o ciclo da plataforma: loading no próprio chip → recarrega →
 * toast global de sucesso/erro; excluir sempre passa por ConfirmModal.
 */
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import contabilService from '@/services/contabilService';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { HubStripChipButton, HubStripPillSelect, HubStripSep } from '@/components/EmpresaHub/HubStripControls';
import { notificarToast } from '@/components/Toast/Toast';
import { useFiscalPage, formatCnpj } from '@/hooks/useFiscalPage';
import '@/components/EmpresaHub/EmpresaHub.css';
import '../fiscal-modulos.css';
import './financeiro.css';

const VISTAS = [
  ['visao-geral', 'Visão geral'],
  ['contas-receber', 'Contas a receber'],
  ['contas-pagar', 'Contas a pagar'],
  ['cps', 'CPS'],
  ['clientes', 'Clientes'],
];

// Ordem = ordem dos grupos no Contas a pagar.
const CATEGORIAS = [
  ['cartao', 'Cartão de crédito'],
  ['parcelamento', 'Parcelamentos e dívidas'],
  ['empresa', 'Despesas fixas da empresa'],
  ['tributo', 'Tributos'],
  ['pessoal', 'Pessoal / casa'],
  ['outro', 'Outros'],
];
const CATEGORIA_LABEL = Object.fromEntries(CATEGORIAS);

const STATUS_CLIENTE = { ativo: 'Ativo', inativo: 'Inativo', inadimplente: 'Inadimplente' };

// ---------- formatação ----------
function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—';
}
function dateBr(value) {
  if (!value) return '—';
  const [a, m, d] = String(value).slice(0, 10).split('-');
  return d ? `${d}/${m}/${a}` : '—';
}
function cpfBr(value) {
  const d = String(value || '').replace(/\D/g, '');
  return d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '';
}
function companyName(e) { return e.nomeFantasia || e.razaoSocial || '—'; }
function documentOf(e) { return e.tipoPessoa === 'PJ' ? formatCnpj(e.cnpj) : cpfBr(e.cpf); }
function hojeIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function mesAtual() { return hojeIso().slice(0, 7); }
function somaMeses(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function ultimoDiaMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
}
function rotuloMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  const txt = new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
  return txt.replace('.', '').replace(' de ', '/');
}
function parseValor(txt) {
  const s = String(txt || '').trim();
  if (!s) return NaN;
  if (s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.'));
  // "2.210" ou "1.200.000" = ponto de milhar (padrão brasileiro), não decimal.
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ''));
  return Number(s);
}
function valorInput(n) {
  return n == null || n === '' ? '' : Number(n).toFixed(2).replace('.', ',');
}

/** Títulos do mês escolhido + os em aberto de meses anteriores (atrasados). */
function titulosDoMes(titulos, mes) {
  const inicio = `${mes}-01`;
  const fim = ultimoDiaMes(mes);
  return (titulos || []).filter((t) => (t.vencimento >= inicio && t.vencimento <= fim)
    || (t.status === 'aberto' && t.vencimento < inicio));
}
function somaAbertos(titulos, mes) {
  const inicio = `${mes}-01`;
  const fim = ultimoDiaMes(mes);
  return (titulos || []).filter((t) => t.status === 'aberto' && t.vencimento >= inicio && t.vencimento <= fim)
    .reduce((s, t) => s + t.valor, 0);
}
function somaVencidos(titulos) {
  const hoje = hojeIso();
  return (titulos || []).filter((t) => t.status === 'aberto' && t.vencimento < hoje).reduce((s, t) => s + t.valor, 0);
}
function somaPagos(titulos, mes) {
  return (titulos || []).filter((t) => t.status === 'pago' && String(t.pagoEm || t.vencimento).slice(0, 7) === mes)
    .reduce((s, t) => s + (t.valorPago ?? t.valor), 0);
}

// ---------- peças ----------
function Kpi({ label, value, hint, tom }) {
  return (
    <div className={`fin-kpi${tom ? ` fin-kpi--${tom}` : ''}`}>
      <p className="fin-kpi__label">{label}</p>
      <p className="fin-kpi__value">{value}</p>
      <p className="fin-kpi__hint">{hint}</p>
    </div>
  );
}

function Breakdown({ title, subtitle, items }) {
  const max = Math.max(1, ...items.map((i) => Number(i.total) || 0));
  return (
    <div className="fis-card">
      <div className="fin-breakdown__head"><h3 className="fis-sectiontitle">{title}</h3><span className="fin-breakdown__sub">{subtitle}</span></div>
      {!items.length ? <p className="fin-muted">Sem dados ainda.</p> : (
        <ul className="fin-breakdown__list">{items.map((i) => (
          <li key={i.chave || i.rotulo}>
            <div className="fin-breakdown__row"><span className="fin-breakdown__rotulo">{i.rotulo}</span><strong className="fin-breakdown__valor">{money(i.total)}</strong></div>
            <div className="fin-bar"><div className="fin-bar__fill" style={{ width: `${(i.total / max) * 100}%` }} /></div>
            <span className="fin-breakdown__qtd">{i.quantidade} {i.quantidade === 1 ? 'item' : 'itens'}</span>
          </li>
        ))}</ul>
      )}
    </div>
  );
}

function StatusTag({ titulo }) {
  if (titulo.status === 'pago') return <span className="fis-tag fis-tag--ok">Pago {titulo.pagoEm ? dateBr(titulo.pagoEm).slice(0, 5) : ''}</span>;
  if (titulo.status === 'cancelado') return <span className="fis-tag">Cancelado</span>;
  if (titulo.vencimento < hojeIso()) return <span className="fis-tag fis-tag--danger">Vencido</span>;
  return <span className="fis-tag fis-tag--warn">Em aberto</span>;
}

function FiltroStatus({ value, onChange }) {
  return (
    <>
      {[['todos', 'Todos'], ['aberto', 'Em aberto'], ['vencido', 'Vencidos'], ['pago', 'Pagos'], ['cancelado', 'Cancelados']].map(([id, label]) => (
        <HubStripChipButton key={id} active={value === id} onClick={() => onChange(id)}>{label}</HubStripChipButton>
      ))}
    </>
  );
}

function filtrarStatus(lista, filtro) {
  if (filtro === 'todos') return lista;
  if (filtro === 'vencido') return lista.filter((t) => t.status === 'aberto' && t.vencimento < hojeIso());
  return lista.filter((t) => t.status === filtro);
}

/** Posição da lista antes de recarregar: a linha clicada continua no mesmo lugar da tela. */
function lerAncora(el, chave) {
  if (!el) return null;
  const id = chave ? String(chave) : '';
  let delta = null;
  if (id) {
    const row = el.querySelector(`[data-fin-chave="${CSS.escape(id)}"]`);
    if (row) delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top;
  }
  const top = el.scrollTop;
  const ativo = document.activeElement;
  if (ativo instanceof HTMLElement && ativo !== document.body) ativo.blur();
  return { top, chave: id, delta };
}

function aplicarAncora(el, ancora) {
  if (!el || !ancora) return;
  if (ancora.chave && ancora.delta != null) {
    const row = el.querySelector(`[data-fin-chave="${CSS.escape(ancora.chave)}"]`);
    if (row) {
      const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top;
      if (Math.abs(delta - ancora.delta) > 1) el.scrollTop += delta - ancora.delta;
      return;
    }
  }
  if (Math.abs(el.scrollTop - ancora.top) > 1) el.scrollTop = ancora.top;
}

const DESPESA_VAZIA = {
  id: null, descricao: '', categoria: 'empresa', valor: '', recorrente: true,
  primeiroVencimento: '', diaDefinido: true, parcelado: false, parcelaInicial: '', totalParcelas: '', observacao: '',
};
const TITULO_VAZIO = { empresaId: '', clienteNome: '', tipo: 'outro', vencimento: '', descricao: '', valor: '', parcelas: '1', jaRecebido: false };

export default function FinanceiroPage() {
  const { token, authLoading } = useFiscalPage();
  const [view, setView] = useState('visao-geral');
  const [mes, setMes] = useState(mesAtual);
  const [summary, setSummary] = useState(null);
  const [receber, setReceber] = useState(null);
  const [pagar, setPagar] = useState(null);
  const [proj, setProj] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erroCarga, setErroCarga] = useState('');
  const [filtroReceber, setFiltroReceber] = useState('todos');
  const [selecao, setSelecao] = useState(() => new Set());
  const [filtroPagar, setFiltroPagar] = useState('todos');
  const [filtroCliente, setFiltroCliente] = useState('todos');
  const [busy, setBusy] = useState('');
  const [confirmar, setConfirmar] = useState(null);
  const [formDespesa, setFormDespesa] = useState(null);
  const [formTitulo, setFormTitulo] = useState(null);
  const [formCliente, setFormCliente] = useState(null);
  const [erroForm, setErroForm] = useState('');
  const bodyRef = useRef(null);
  const ancoraRef = useRef(null);
  const linhaRef = useRef('');

  const capturarScroll = (chave) => {
    const ancora = lerAncora(bodyRef.current, chave);
    if (!ancora) return;
    ancora.versao = (ancoraRef.current?.versao || 0) + 1;
    ancoraRef.current = ancora;
  };

  const soltarScroll = () => {
    const versao = ancoraRef.current?.versao;
    const aplicar = () => {
      if (!ancoraRef.current || ancoraRef.current.versao !== versao) return false;
      aplicarAncora(bodyRef.current, ancoraRef.current);
      return true;
    };
    requestAnimationFrame(() => requestAnimationFrame(aplicar));
    setTimeout(() => {
      if (aplicar()) ancoraRef.current = null;
    }, 120);
  };

  useLayoutEffect(() => {
    aplicarAncora(bodyRef.current, ancoraRef.current);
  });

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('view');
    if (VISTAS.some(([id]) => id === initial)) setView(initial);
  }, []);

  const changeView = (next) => {
    setSelecao(new Set());
    setView(next);
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    window.history.replaceState({}, '', url);
  };

  // Janela: 6 meses antes do mês escolhido (atrasados) até o fim dele.
  const periodo = useMemo(() => ({ inicio: `${somaMeses(mes, -6)}-01`, fim: ultimoDiaMes(mes) }), [mes]);

  const load = useCallback(async ({ silencioso = false } = {}) => {
    if (!silencioso) setLoading(true);
    setErroCarga('');
    try {
      const pIni = `${mesAtual()}-01`;
      const pFim = ultimoDiaMes(somaMeses(mesAtual(), 11));
      const [s, r, p, pr, pp] = await Promise.all([
        contabilService.getFinanceiroResumo(),
        contabilService.getFinanceiroRecebiveis(periodo.inicio, periodo.fim),
        contabilService.getFinanceiroPagaveis(periodo.inicio, periodo.fim),
        contabilService.getFinanceiroRecebiveis(pIni, pFim),
        contabilService.getFinanceiroPagaveis(pIni, pFim),
      ]);
      setSelecao(new Set());
      setSummary(s); setReceber(r); setPagar(p); setProj({ receber: pr.titulos || [], pagar: pp.titulos || [] });
      return true;
    } catch (e) {
      setErroCarga(e.message || 'Erro ao carregar o financeiro.');
      return false;
    } finally {
      if (!silencioso) setLoading(false);
    }
  }, [periodo]);

  useEffect(() => { if (token) load(); }, [load, token]);

  /** ação → refresh → toast → desbloqueio (padrão da tela). A lista fica na linha clicada. */
  const executar = async (id, fn, sucesso) => {
    const chaveLinha = id === 'form' || id === 'confirm' ? linhaRef.current : id;
    capturarScroll(chaveLinha);
    setBusy(id);
    try {
      await fn();
      await load({ silencioso: true });
      notificarToast(sucesso);
      return true;
    } catch (e) {
      notificarToast(e.message || 'Não foi possível concluir.', 'erro');
      return false;
    } finally {
      linhaRef.current = '';
      setBusy('');
      soltarScroll();
    }
  };

  const meses = useMemo(() => {
    const base = mesAtual();
    return Array.from({ length: 19 }, (_, i) => somaMeses(base, i - 6));
  }, []);

  const companies = useMemo(() => summary?.empresas || [], [summary]);
  const clientesVisiveis = useMemo(
    () => companies.filter((e) => filtroCliente === 'todos' || e.statusCliente === filtroCliente),
    [companies, filtroCliente],
  );
  const receberMes = useMemo(() => titulosDoMes(receber?.titulos, mes), [receber, mes]);
  const pagarMes = useMemo(() => titulosDoMes(pagar?.titulos, mes), [pagar, mes]);
  const receberLista = useMemo(() => filtrarStatus(receberMes, filtroReceber), [receberMes, filtroReceber]);
  const pagarLista = useMemo(() => filtrarStatus(pagarMes, filtroPagar), [pagarMes, filtroPagar]);

  const tot = useMemo(() => {
    const aReceber = somaAbertos(receber?.titulos, mes);
    const aReceberMensal = somaAbertos((receber?.titulos || []).filter((t) => t.tipo === 'mensalidade'), mes);
    const aPagar = somaAbertos(pagar?.titulos, mes);
    const pessoal = (pagar?.titulos || []).filter((t) => t.categoria === 'pessoal' && t.vencimento.startsWith(mes))
      .reduce((s, t) => s + t.valor, 0);
    const pagarTotalMes = (pagar?.titulos || []).filter((t) => t.vencimento.startsWith(mes) && t.status !== 'cancelado')
      .reduce((s, t) => s + t.valor, 0);
    return {
      aReceber,
      aReceberMensal,
      aReceberTitulos: aReceber - aReceberMensal,
      aPagar,
      recebido: somaPagos(receber?.titulos, mes),
      pago: somaPagos(pagar?.titulos, mes),
      vencidoReceber: somaVencidos(receber?.titulos),
      vencidoPagar: somaVencidos(pagar?.titulos),
      pessoal,
      empresa: pagarTotalMes - pessoal,
    };
  }, [receber, pagar, mes]);

  // Projeção: tudo que está previsto (aberto + pago, sem cancelado) em cada um dos próximos 12 meses.
  const projecao = useMemo(() => {
    if (!proj) return [];
    const valorDe = (t) => (t.status === 'pago' ? (t.valorPago ?? t.valor) : t.valor);
    let acumulado = 0;
    return Array.from({ length: 12 }, (_, i) => {
      const m = somaMeses(mesAtual(), i);
      const doMes = (lista) => lista.filter((t) => t.status !== 'cancelado' && t.vencimento.startsWith(m));
      const rec = doMes(proj.receber);
      const mensal = rec.filter((t) => t.tipo === 'mensalidade').reduce((acc, t) => acc + valorDe(t), 0);
      const titulos = rec.filter((t) => t.tipo !== 'mensalidade').reduce((acc, t) => acc + valorDe(t), 0);
      const pagarMesTotal = doMes(proj.pagar).reduce((acc, t) => acc + valorDe(t), 0);
      const saldo = mensal + titulos - pagarMesTotal;
      acumulado += saldo;
      return { mes: m, mensal, titulos, pagar: pagarMesTotal, saldo, acumulado };
    });
  }, [proj]);

  const porCategoria = useMemo(() => {
    const m = new Map();
    for (const t of pagarMes) {
      if (t.status === 'cancelado' || !t.vencimento.startsWith(mes)) continue;
      const cur = m.get(t.categoria) || { chave: t.categoria, rotulo: CATEGORIA_LABEL[t.categoria] || t.categoria, total: 0, quantidade: 0 };
      cur.total += t.valor; cur.quantidade += 1;
      m.set(t.categoria, cur);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [pagarMes, mes]);

  // ---------- ações: contas a receber ----------
  const statusReceber = (t, status, msg) => executar(t.chave, () => contabilService.atualizarFinanceiroRecebivel(t.chave, { status }), msg);
  const statusPagar = (t, status, msg) => executar(t.chave, () => contabilService.atualizarFinanceiroPagavel(t.chave, { status }), msg);

  const salvarTitulo = async () => {
    const f = formTitulo;
    const valor = parseValor(f.valor);
    const parcelas = Number(f.parcelas || 1);
    if (!f.vencimento || !f.descricao.trim() || !(valor > 0)) { setErroForm('Preencha descrição, data e valor.'); return; }
    if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 120) { setErroForm('Parcelas: de 1 a 120.'); return; }
    const payload = {
      empresaId: f.empresaId || null,
      clienteNome: f.empresaId ? '' : f.clienteNome,
      tipo: f.tipo,
      vencimento: f.vencimento,
      descricao: f.descricao.trim(),
      valor,
      parcelas,
      jaRecebido: f.jaRecebido,
      recebidoEm: f.jaRecebido ? f.vencimento : null,
    };
    const ok = await executar('form', () => contabilService.criarFinanceiroRecebivel(payload), parcelas > 1 ? `${parcelas} parcelas lançadas, uma por mês.` : f.jaRecebido ? 'Recebimento lançado como recebido.' : 'Título lançado no contas a receber.');
    if (ok) { setFormTitulo(null); setErroForm(''); }
  };

  const salvarDespesa = async () => {
    const f = formDespesa;
    const valor = parseValor(f.valor);
    if (!f.descricao.trim() || !f.primeiroVencimento || !(valor > 0)) { setErroForm('Preencha descrição, vencimento e valor.'); return; }
    if (f.parcelado && (!f.parcelaInicial || !f.totalParcelas)) { setErroForm('Informe a parcela do primeiro vencimento e o total de parcelas.'); return; }
    const payload = {
      descricao: f.descricao.trim(),
      categoria: f.categoria,
      valor,
      recorrente: f.recorrente,
      primeiroVencimento: f.primeiroVencimento,
      diaDefinido: f.diaDefinido,
      parcelaInicial: f.recorrente && f.parcelado ? Number(f.parcelaInicial) : null,
      totalParcelas: f.recorrente && f.parcelado ? Number(f.totalParcelas) : null,
      parcelaFinal: f.recorrente && f.parcelado ? Number(f.totalParcelas) : null,
      observacao: f.observacao,
    };
    const ok = await executar('form', () => contabilService.salvarFinanceiroDespesa(f.id, payload), f.id ? 'Conta atualizada.' : 'Conta cadastrada no contas a pagar.');
    if (ok) { setFormDespesa(null); setErroForm(''); }
  };

  const salvarCliente = async () => {
    const f = formCliente;
    const valor = f.valorMensal === '' ? null : parseValor(f.valorMensal);
    const dia = f.diaVencimento === '' ? null : Number(f.diaVencimento);
    if (valor != null && !(valor > 0)) { setErroForm('Valor mensal inválido.'); return; }
    if (dia != null && !(dia >= 1 && dia <= 31)) { setErroForm('Dia de vencimento entre 1 e 31.'); return; }
    const ok = await executar('form', () => contabilService.configurarFinanceiroCliente(f.empresaId, {
      inicioMensalidade: f.inicioMensalidade || null, valorMensal: valor, diaVencimento: dia, ativo: f.ativo,
    }), 'Cobrança do cliente atualizada.');
    if (ok) { setFormCliente(null); setErroForm(''); }
  };

  const abrirDespesa = (d, categoria) => {
    setErroForm('');
    if (!d) {
      linhaRef.current = '';
      setFormDespesa({ ...DESPESA_VAZIA, categoria: categoria || DESPESA_VAZIA.categoria, primeiroVencimento: `${mes}-${categoria === 'cartao' ? '20' : '10'}` });
      return;
    }
    setFormDespesa({
      id: d.id, descricao: d.descricao, categoria: d.categoria, valor: valorInput(d.valor), recorrente: d.recorrente,
      primeiroVencimento: d.primeiroVencimento, diaDefinido: d.diaDefinido, parcelado: d.totalParcelas != null,
      parcelaInicial: d.parcelaInicial ?? '', totalParcelas: d.totalParcelas ?? '', observacao: d.observacao || '',
    });
  };

  const configPorEmpresa = useMemo(() => new Map((receber?.configs || []).map((c) => [c.empresaId, c])), [receber]);
  const despesaPorId = useMemo(() => new Map((pagar?.despesas || []).map((d) => [d.id, d])), [pagar]);

  const confirmarAcao = async () => {
    const c = confirmar;
    const ok = await executar('confirm', c.acao, c.sucesso);
    if (ok) setConfirmar(null);
  };

  const abrirTitulo = () => { setErroForm(''); setFormTitulo({ ...TITULO_VAZIO, vencimento: hojeIso().startsWith(mes) ? hojeIso() : `${mes}-20` }); };

  // Mesma tabela para os dois grupos do contas a receber (mensalidades × títulos).
  function TabelaReceber({ titulo, descricao, lista, vazio, acao }) {
    const aberto = lista.filter((t) => t.status === 'aberto').reduce((acc, t) => acc + t.valor, 0);
    const recebido = lista.filter((t) => t.status === 'pago').reduce((acc, t) => acc + (t.valorPago ?? t.valor), 0);
    return (
      <div className="fis-card">
        <div className="fin-card-head">
          <div><h2>{titulo}</h2><p>{descricao}</p></div>
          <div className="fin-card-head__acoes">
            <span className="fin-subtotal">{lista.length} {lista.length === 1 ? 'título' : 'títulos'} · em aberto <strong>{money(aberto)}</strong> · recebido <strong>{money(recebido)}</strong></span>
            {acao}
          </div>
        </div>
        <div className="fin-table-wrap"><table className="fis-table fin-table fin-table--receber">
          <thead><tr><th className="fin-col-data">Data</th><th>Cliente</th><th>Descrição</th><th className="fin-col-num">Valor</th><th className="fin-col-status">Status</th><th className="fin-col-num fin-col-acoes">Ações</th></tr></thead>
          <tbody>
            {lista.map((t) => {
              const vencido = t.status === 'aberto' && t.vencimento < hojeIso();
              const lancado = t.tipo !== 'mensalidade';
              const nome = t.empresa || 'Avulso';
              return (
                <tr key={t.chave} data-fin-chave={t.chave} className={`${vencido ? 'fin-row--vencido' : ''}${t.status === 'cancelado' ? ' fin-row--apagado' : ''}`}>
                  <td className="fin-data">{dateBr(t.vencimento)}</td>
                  <td><span className="fin-nome">{nome}</span><span className="fin-sub">{t.tipo === 'mensalidade' ? 'Mensalidade · CPS' : t.tipo === 'implementacao' ? 'Implementação' : t.semCliente ? 'Avulso · sem cadastro' : 'Avulso'}</span></td>
                  <td>{t.descricao}</td>
                  <td className="fin-col-num fin-valor">{money(t.status === 'pago' ? (t.valorPago ?? t.valor) : t.valor)}</td>
                  <td><StatusTag titulo={t} /></td>
                  <td><div className="fin-acoes">
                    {t.status === 'aberto' && <HubStripChipButton gold disabled={!!busy} onClick={() => statusReceber(t, 'pago', `${nome}: recebimento baixado.`)}>{busy === t.chave ? 'Baixando…' : 'Receber'}</HubStripChipButton>}
                    {t.status !== 'aberto' && <HubStripChipButton disabled={!!busy} onClick={() => statusReceber(t, 'aberto', 'Título reaberto.')}>{busy === t.chave ? 'Reabrindo…' : 'Reabrir'}</HubStripChipButton>}
                    {t.status === 'aberto' && !lancado && <HubStripChipButton disabled={!!busy} onClick={() => { linhaRef.current = t.chave; setConfirmar({ titulo: 'Cancelar esta mensalidade?', mensagem: `${nome} · ${dateBr(t.vencimento)} · ${money(t.valor)}`, detalhe: 'O mês sai do contas a receber. Dá para reabrir depois.', label: 'Cancelar mês', acao: () => contabilService.atualizarFinanceiroRecebivel(t.chave, { status: 'cancelado' }), sucesso: 'Mensalidade cancelada.' }); }}>Cancelar</HubStripChipButton>}
                    {lancado && <HubStripChipButton className="fin-chip--perigo" disabled={!!busy} onClick={() => { linhaRef.current = t.chave; setConfirmar({ titulo: 'Excluir este título?', mensagem: `${nome} · ${t.descricao} · ${money(t.valor)}`, detalhe: 'O título é apagado do banco e não pode ser recuperado.', label: 'Excluir', perigo: true, acao: () => contabilService.excluirFinanceiroRecebivel(t.chave), sucesso: 'Título excluído.' }); }}>Excluir</HubStripChipButton>}
                  </div></td>
                </tr>
              );
            })}
            {!lista.length && <tr><td colSpan="6" className="fis-empty">{vazio}</td></tr>}
          </tbody>
        </table></div>
      </div>
    );
  }

  // Um card por grupo do contas a pagar (cartão, parcelamentos, fixas, tributos, pessoal).
  function tabelaPagar(categoria, titulo, lista) {
    const abertas = lista.filter((t) => t.status === 'aberto');
    const marcadas = abertas.filter((t) => selecao.has(t.chave));
    const todas = marcadas.length === abertas.length;
    const total = marcadas.reduce((s, t) => s + Math.round(t.valor * 100), 0) / 100;
    const bloqueado = loading || !!busy;
    function marcar(contas, incluir) {
      setSelecao((anterior) => {
        const nova = new Set(anterior);
        for (const t of contas) {
          if (incluir) nova.add(t.chave);
          else nova.delete(t.chave);
        }
        return nova;
      });
    }
    function confirmarLote() {
      const itens = marcadas.map(({ chave, descricao, vencimento, valor }) => ({ chave, descricao, vencimento, valor }));
      const anteriores = itens.filter((t) => t.vencimento < `${mes}-01`).length;
      const quantidade = itens.length === 1 ? '1 conta' : `${itens.length} contas`;
      linhaRef.current = itens[0].chave;
      setConfirmar({
        titulo: 'Marcar como pago?',
        mensagem: `${titulo} · ${rotuloMes(mes)} · ${quantidade} · ${money(total)}`,
        detalhe: `${anteriores ? `Vencimentos de meses anteriores incluídos: ${anteriores}. ` : ''}A baixa será registrada hoje, sem movimentar o banco.`,
        label: 'Confirmar baixa',
        acao: () => contabilService.baixarFinanceiroLote({ categoria, itens }),
        sucesso: `Baixa registrada em ${quantidade} · ${money(total)}.`,
      });
    }
    const aberto = abertas.reduce((acc, t) => acc + t.valor, 0);
    const pago = lista.filter((t) => t.status === 'pago').reduce((acc, t) => acc + (t.valorPago ?? t.valor), 0);
    return (
      <div key={categoria} className="fis-card">
        <div className="fin-card-head">
          <div><h2>{titulo}</h2></div>
          <div className="fin-card-head__acoes">
            <span className="fin-subtotal">{lista.length} {lista.length === 1 ? 'conta' : 'contas'} · em aberto <strong>{money(aberto)}</strong> · pago <strong>{money(pago)}</strong></span>
            {abertas.length > 0 && <>
              <HubStripChipButton disabled={bloqueado} onClick={() => marcar(abertas, !todas)}>
                {todas ? 'Desmarcar todos' : 'Selecionar todos'}
              </HubStripChipButton>
              <HubStripChipButton gold disabled={bloqueado || !marcadas.length} onClick={confirmarLote}>
                Pagar selecionados{marcadas.length > 0 && ` (${marcadas.length}) · ${money(total)}`}
              </HubStripChipButton>
            </>}
            <HubStripChipButton onClick={() => abrirDespesa(null, categoria)}>+ Adicionar</HubStripChipButton>
          </div>
        </div>
        <div className="fin-table-wrap"><table className="fis-table fin-table fin-table--receber fin-table--pagar">
          <thead><tr><th className="fin-col-data">Vencimento</th><th className="fin-col-conta">Conta</th><th>Observação</th><th className="fin-col-num">Valor</th><th className="fin-col-status">Status</th><th className="fin-col-num fin-col-acoes">Ações</th></tr></thead>
          <tbody>
            {lista.map((t) => {
              const vencido = t.status === 'aberto' && t.vencimento < hojeIso();
              const despesa = despesaPorId.get(t.despesaId);
              return (
                <tr key={t.chave} data-fin-chave={t.chave} className={`${vencido ? 'fin-row--vencido' : ''}${t.status === 'cancelado' ? ' fin-row--apagado' : ''}`}>
                  <td className="fin-data"><span className="fin-selecao">
                    {t.status === 'aberto' && <input type="checkbox" disabled={bloqueado}
                      aria-label={`Selecionar ${t.descricao} · ${dateBr(t.vencimento)}`}
                      checked={selecao.has(t.chave)} onChange={(e) => marcar([t], e.target.checked)} />}
                    {t.diaDefinido ? dateBr(t.vencimento) : `até ${dateBr(t.vencimento)}`}</span></td>
                  <td><span className="fin-nome">{t.descricao}</span>{t.parcela ? <span className="fin-sub">parcela {String(t.parcela).padStart(2, '0')} de {t.totalParcelas || '?'}</span> : <span className="fin-sub">{t.recorrente ? 'todo mês' : 'uma vez'}</span>}</td>
                  <td><span className="fin-sub fin-sub--obs">{t.observacao || '—'}</span></td>
                  <td className="fin-col-num fin-valor">{money(t.status === 'pago' ? (t.valorPago ?? t.valor) : t.valor)}</td>
                  <td><StatusTag titulo={t} /></td>
                  <td><div className="fin-acoes">
                    {t.status === 'aberto' && <HubStripChipButton gold disabled={!!busy} onClick={() => statusPagar(t, 'pago', `${t.descricao}: pagamento baixado.`)}>{busy === t.chave ? 'Baixando…' : 'Pagar'}</HubStripChipButton>}
                    {t.status !== 'aberto' && <HubStripChipButton disabled={!!busy} onClick={() => statusPagar(t, 'aberto', 'Conta reaberta.')}>{busy === t.chave ? 'Reabrindo…' : 'Reabrir'}</HubStripChipButton>}
                    {despesa && <HubStripChipButton disabled={!!busy} onClick={() => { linhaRef.current = t.chave; abrirDespesa(despesa); }}>Editar</HubStripChipButton>}
                    <HubStripChipButton className="fin-chip--perigo" disabled={!!busy} onClick={() => { linhaRef.current = t.chave; setConfirmar({ titulo: 'Excluir esta conta?', mensagem: `${t.descricao} · ${money(t.valor)}${t.recorrente ? ' por mês' : ''}`, detalhe: t.recorrente ? 'Apaga a conta inteira: todos os meses e as baixas já registradas. Para tirar só este mês, use Reabrir/Pagar.' : 'A conta é apagada do banco e não pode ser recuperada.', label: 'Excluir conta', perigo: true, acao: () => contabilService.excluirFinanceiroDespesa(t.despesaId), sucesso: 'Conta excluída do contas a pagar.' }); }}>Excluir</HubStripChipButton>
                  </div></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      </div>
    );
  }

  if (!authLoading && !token) return <LoginPrompt />;

  // ---------- faixa ③ ----------
  const acaoPrincipal = {
    'contas-receber': <HubStripChipButton gold onClick={abrirTitulo}>+ Lançar título</HubStripChipButton>,
    'contas-pagar': <HubStripChipButton gold onClick={() => abrirDespesa(null)}>+ Nova conta</HubStripChipButton>,
  }[view] || <Link className="eh-chip-btn eh-chip-btn--gold" href="/cadastro">+ Cadastrar cliente</Link>;

  return (
    <main className="fin-page">
      <header className="fin-strip">
        <div className="fin-strip__lead">
          <h1>Financeiro</h1>
          <HubStripSep />
          {VISTAS.map(([id, label]) => (
            <HubStripChipButton key={id} active={view === id} onClick={() => changeView(id)}>{label}</HubStripChipButton>
          ))}
        </div>
        <div className="fin-strip__acoes">
          {view !== 'cps' && view !== 'clientes' && (
            <HubStripPillSelect label="Mês" id="fin-mes" value={mes} onChange={(e) => { setSelecao(new Set()); setMes(e.target.value); }}>
              {meses.map((m) => <option key={m} value={m}>{rotuloMes(m)}</option>)}
            </HubStripPillSelect>
          )}
          <HubStripChipButton onClick={async () => { capturarScroll(''); try { const ok = await load({ silencioso: true }); if (ok) notificarToast('Financeiro atualizado.'); } finally { soltarScroll(); } }} disabled={loading}>Atualizar</HubStripChipButton>
          {acaoPrincipal}
        </div>
      </header>

      {loading && !summary ? <HubLoadingCentro text="Carregando financeiro…" /> : !summary ? (
        <div className="fin-body ui-scroll-y" ref={bodyRef}><div className="fis-card fis-empty">{erroCarga || 'Não foi possível carregar o financeiro.'}</div></div>
      ) : (
        <div className="fin-body ui-scroll-y" ref={bodyRef}>
          {erroCarga && <div className="fis-card fis-empty">{erroCarga}</div>}

          {view === 'visao-geral' && <>
            <div className="fis-card">
              <div className="fin-kpis">
                <Kpi label="Mensal contratado" value={money(summary.kpis.mrr)} hint={`${summary.kpis.comCps} de ${summary.kpis.totalEmpresas} clientes com CPS`} />
                <Kpi label="Anual + 13º" value={money(summary.kpis.receitaAnualCom13)} hint={`12 × mensal + ${money(summary.kpis.decimoTerceiro)}`} />
                <Kpi label={`A receber · ${rotuloMes(mes)}`} value={money(tot.aReceber)} hint={`recebido no mês ${money(tot.recebido)}`} />
                <Kpi label={`A pagar · ${rotuloMes(mes)}`} value={money(tot.aPagar)} hint={`pago no mês ${money(tot.pago)}`} />
                <Kpi label="Saldo previsto do mês" value={money(tot.aReceber + tot.recebido - tot.aPagar - tot.pago)} hint="receber − pagar do mês" tom={(tot.aReceber + tot.recebido - tot.aPagar - tot.pago) < 0 ? 'erro' : 'ok'} />
                <Kpi label="Vencidos" value={money(tot.vencidoReceber)} hint={`a pagar vencido ${money(tot.vencidoPagar)}`} tom={tot.vencidoReceber + tot.vencidoPagar > 0 ? 'erro' : undefined} />
              </div>
              {(summary.kpis.inativos > 0 || summary.kpis.inadimplentes > 0) && (
                <p className="fin-aviso">Fora dos totais de contrato: {summary.kpis.inativos} inativo(s) e {summary.kpis.inadimplentes} inadimplente(s). O honorário continua na aba CPS.</p>
              )}
            </div>
            <div className="fis-card">
              <div className="fin-card-head">
                <div><h2>Projeção · próximos 12 meses</h2><p>Mensalidades dos CPS, títulos lançados (inclusive parcelados) e contas a pagar até a última parcela. Clique no mês para abrir o contas a receber.</p></div>
              </div>
              <div className="fin-table-wrap"><table className="fis-table fin-table fin-table--proj">
                <thead><tr><th>Mês</th><th className="fin-col-num">Mensalidades</th><th className="fin-col-num">Títulos</th><th className="fin-col-num">A pagar</th><th className="fin-col-num">Saldo do mês</th><th className="fin-col-num">Acumulado</th></tr></thead>
                <tbody>
                  {projecao.map((l) => (
                    <tr key={l.mes} className={l.mes === mes ? 'fin-row--atual' : ''}>
                      <td><button type="button" className="fin-link-mes" onClick={() => { setMes(l.mes); changeView('contas-receber'); }}>{rotuloMes(l.mes)}</button></td>
                      <td className="fin-col-num">{money(l.mensal)}</td>
                      <td className="fin-col-num">{money(l.titulos)}</td>
                      <td className="fin-col-num">{money(l.pagar)}</td>
                      <td className={`fin-col-num fin-valor ${l.saldo < 0 ? 'fin-neg' : 'fin-pos'}`}>{money(l.saldo)}</td>
                      <td className={`fin-col-num ${l.acumulado < 0 ? 'fin-neg' : ''}`}>{money(l.acumulado)}</td>
                    </tr>
                  ))}
                  {projecao.length > 0 && (
                    <tr className="fin-total">
                      <td>12 meses</td>
                      <td className="fin-col-num">{money(projecao.reduce((a, l) => a + l.mensal, 0))}</td>
                      <td className="fin-col-num">{money(projecao.reduce((a, l) => a + l.titulos, 0))}</td>
                      <td className="fin-col-num">{money(projecao.reduce((a, l) => a + l.pagar, 0))}</td>
                      <td className="fin-col-num">{money(projecao.reduce((a, l) => a + l.saldo, 0))}</td>
                      <td />
                    </tr>
                  )}
                </tbody>
              </table></div>
            </div>
            <div className="fin-breakdown-grid">
              {summary.mostraModelosCps && <Breakdown title="Por modelo" subtitle="Contratos" items={summary.breakdown.porVariante} />}
              <Breakdown title="Por plano" subtitle="Honorário contratado" items={summary.breakdown.porPlano} />
              <Breakdown title="A pagar por categoria" subtitle={rotuloMes(mes)} items={porCategoria} />
            </div>
          </>}

          {view === 'contas-receber' && <>
            <div className="fis-card">
              <div className="fin-card-head">
                <div><h2>Contas a receber · {rotuloMes(mes)}</h2><p>Mensalidades dos contratos separadas dos títulos (implementação, vendas e avulsos). Atrasados de meses anteriores também aparecem.</p></div>
                <div className="fin-card-head__acoes"><FiltroStatus value={filtroReceber} onChange={setFiltroReceber} /></div>
              </div>
              <div className="fin-kpis fin-kpis--4 fin-kpis--sem-margem">
                <Kpi label="Mensalidades em aberto" value={money(tot.aReceberMensal)} hint="contratos · no mês" />
                <Kpi label="Títulos em aberto" value={money(tot.aReceberTitulos)} hint="implementação e avulsos · no mês" />
                <Kpi label="Vencido" value={money(tot.vencidoReceber)} hint="todos os meses" tom={tot.vencidoReceber > 0 ? 'erro' : undefined} />
                <Kpi label="Recebido no mês" value={money(tot.recebido)} hint="baixas e lançamentos recebidos" tom="ok" />
              </div>
            </div>
            <TabelaReceber
              titulo="Mensalidades · contratos"
              descricao="Honorário mensal de cada cliente, gerado pelo CPS."
              lista={receberLista.filter((t) => t.tipo === 'mensalidade')}
              vazio="Nenhuma mensalidade neste filtro."
            />
            <TabelaReceber
              titulo="Títulos e avulsos"
              descricao="Parcelas de implementação, vendas e outros recebimentos lançados à mão."
              lista={receberLista.filter((t) => t.tipo !== 'mensalidade')}
              vazio="Nenhum título neste filtro. Use + Lançar título."
              acao={<HubStripChipButton gold onClick={abrirTitulo}>+ Lançar título</HubStripChipButton>}
            />
          </>}

          {view === 'contas-pagar' && <>
            <div className="fis-card">
              <div className="fin-card-head">
                <div><h2>Contas a pagar · {rotuloMes(mes)}</h2><p>Separadas por grupo. Parceladas aparecem todo mês até a última parcela; atrasadas de meses anteriores também aparecem.</p></div>
                <div className="fin-card-head__acoes"><FiltroStatus value={filtroPagar} onChange={(f) => { setSelecao(new Set()); setFiltroPagar(f); }} /></div>
              </div>
              <div className="fin-kpis fin-kpis--4 fin-kpis--sem-margem">
                <Kpi label="Em aberto no mês" value={money(tot.aPagar)} hint="ainda não pago" />
                <Kpi label="Vencido" value={money(tot.vencidoPagar)} hint="todos os meses" tom={tot.vencidoPagar > 0 ? 'erro' : undefined} />
                <Kpi label="Pago no mês" value={money(tot.pago)} hint="baixas registradas" tom="ok" />
                <Kpi label="Empresa · Pessoal" value={money(tot.empresa)} hint={`pessoal ${money(tot.pessoal)}`} />
              </div>
            </div>
            {!pagarLista.length && <div className="fis-card fis-empty">{pagar?.despesas?.length ? 'Nenhuma conta neste filtro.' : 'Nenhuma conta cadastrada. Use + Nova conta.'}</div>}
            {CATEGORIAS.map(([cat, label]) => {
              const lista = pagarLista.filter((t) => t.categoria === cat);
              if (!lista.length) return null;
              return tabelaPagar(cat, label, lista);
            })}
          </>}

          {view === 'cps' && <div className="fis-card">
            <div className="fin-card-head">
              <div><h2>Contratos CPS</h2><p>Fonte do valor mensal e do vencimento de cada cliente. Só clientes ativos entram nos totais.</p></div>
              <div className="fin-card-head__acoes">
                {[['todos', 'Todos'], ['ativo', 'Ativos'], ['inativo', 'Inativos'], ['inadimplente', 'Inadimplentes']].map(([id, label]) => (
                  <HubStripChipButton key={id} active={filtroCliente === id} onClick={() => setFiltroCliente(id)}>{label}</HubStripChipButton>
                ))}
              </div>
            </div>
            <div className="fin-table-wrap"><table className="fis-table fin-table">
              <thead><tr><th>Cliente</th><th>Documento</th>{summary.mostraModelosCps && <th>Modelo</th>}<th>Plano</th><th className="fin-col-num">Honorário/mês</th><th>Vencimento</th><th>Status</th><th>Contrato</th></tr></thead>
              <tbody>
                {clientesVisiveis.map((e) => (
                  <tr key={e.empresaId} className={e.incluidoNaReceita ? '' : 'fin-row--apagado'}>
                    <td><span className="fin-nome">{companyName(e)}</span><span className="fin-sub">{e.regimeLabel}</span></td>
                    <td>{documentOf(e)}</td>
                    {summary.mostraModelosCps && <td>{e.variantLabel || '—'}</td>}
                    <td>{e.planoLabel || '—'}</td>
                    <td className="fin-col-num fin-valor">{e.temCps ? money(e.valorMensal) : '—'}</td>
                    <td>{e.temCps ? `dia ${e.diaVencimento}` : '—'}</td>
                    <td><span className={`fis-tag ${e.statusCliente === 'ativo' ? 'fis-tag--ok' : e.statusCliente === 'inadimplente' ? 'fis-tag--danger' : ''}`}>{STATUS_CLIENTE[e.statusCliente] || '—'}</span></td>
                    <td><span className={`fis-tag ${e.temCps ? 'fis-tag--ok' : 'fis-tag--warn'}`}>{e.temCps ? 'CPS gerado' : 'Sem CPS'}</span></td>
                  </tr>
                ))}
                {!clientesVisiveis.length && <tr><td colSpan="8" className="fis-empty">Nenhum cliente neste filtro.</td></tr>}
              </tbody>
            </table></div>
          </div>}

          {view === 'clientes' && <div className="fis-card">
            <div className="fin-card-head">
              <div><h2>Clientes e cobrança</h2><p>Cadastre clientes (CNPJ ou CPF), ajuste o início da cobrança e abra a configuração completa no Hub.</p></div>
            </div>
            <div className="fin-table-wrap"><table className="fis-table fin-table">
              <thead><tr><th>Cliente</th><th>Documento</th><th>Status</th><th className="fin-col-num">Mensal</th><th>Vencimento</th><th className="fin-col-num">Ações</th></tr></thead>
              <tbody>
                {companies.map((e) => (
                  <tr key={e.empresaId}>
                    <td><span className="fin-nome">{companyName(e)}</span><span className="fin-sub">{e.tipoPessoa === 'PJ' ? 'Pessoa jurídica' : 'Pessoa física'}</span></td>
                    <td>{documentOf(e)}</td>
                    <td><span className={`fis-tag ${e.statusCliente === 'ativo' ? 'fis-tag--ok' : e.statusCliente === 'inadimplente' ? 'fis-tag--danger' : ''}`}>{STATUS_CLIENTE[e.statusCliente] || '—'}</span></td>
                    <td className="fin-col-num fin-valor">{e.temCps ? money(e.valorMensal) : '—'}</td>
                    <td>{e.temCps ? `dia ${e.diaVencimento}` : '—'}</td>
                    <td><div className="fin-acoes">
                      {e.temCps && <HubStripChipButton disabled={!!busy} onClick={() => {
                        const cfg = configPorEmpresa.get(Number(e.empresaId));
                        setErroForm('');
                        setFormCliente({
                          empresaId: e.empresaId,
                          nome: companyName(e),
                          inicioMensalidade: cfg?.inicioMensalidade || '',
                          valorMensal: valorInput(cfg?.valorMensal ?? e.valorMensal),
                          diaVencimento: String(cfg?.diaVencimento ?? e.diaVencimento ?? ''),
                          ativo: cfg ? cfg.ativo : true,
                        });
                      }}>Cobrança</HubStripChipButton>}
                      <Link className="eh-chip-btn" href={`/empresas-hub?empresa=${e.empresaId}&tab=config`}>Configuração</Link>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>}
        </div>
      )}

      <ConfirmModal
        open={!!confirmar}
        title={confirmar?.titulo}
        message={confirmar?.mensagem}
        detail={confirmar?.detalhe}
        confirmLabel={confirmar?.label}
        variant={confirmar?.perigo ? 'danger' : 'primary'}
        loading={busy === 'confirm'}
        onConfirm={confirmarAcao}
        onCancel={() => { if (!busy) setConfirmar(null); }}
      />

      <ConfirmModal
        open={!!formTitulo}
        title="Lançar título a receber"
        message="Implementação, venda ou outro recebimento. Pode ser de cliente sem cadastro. A mensalidade vem do CPS e não precisa ser lançada."
        confirmLabel="Lançar"
        loading={busy === 'form'}
        onConfirm={salvarTitulo}
        onCancel={() => setFormTitulo(null)}
      >
        {formTitulo && <div className="fin-form">
          <label className="fin-form__full">Cliente
            <select className="ui-input" value={formTitulo.empresaId} onChange={(e) => setFormTitulo({ ...formTitulo, empresaId: e.target.value, tipo: e.target.value ? formTitulo.tipo : 'outro' })}>
              <option value="">Sem cadastro (avulso)</option>
              {companies.map((e) => <option key={e.empresaId} value={e.empresaId}>{companyName(e)}</option>)}
            </select>
          </label>
          {!formTitulo.empresaId && (
            <label className="fin-form__full">Nome de quem pagou (opcional)<input className="ui-input" value={formTitulo.clienteNome} placeholder="Ex.: João Silva" onChange={(e) => setFormTitulo({ ...formTitulo, clienteNome: e.target.value })} /></label>
          )}
          <label className="fin-form__full">Descrição<input className="ui-input" value={formTitulo.descricao} placeholder={formTitulo.tipo === 'implementacao' ? 'Implementação · parcela 2 de 3' : 'Ex.: Consultoria mensal'} onChange={(e) => setFormTitulo({ ...formTitulo, descricao: e.target.value })} /></label>
          <label>Tipo
            <select className="ui-input" value={formTitulo.tipo} onChange={(e) => setFormTitulo({ ...formTitulo, tipo: e.target.value })}>
              <option value="outro">Venda / avulso</option>
              {formTitulo.empresaId && <option value="implementacao">Implementação</option>}
            </select>
          </label>
          <label>Valor {Number(formTitulo.parcelas) > 1 ? 'de cada parcela' : ''} (R$)<input className="ui-input" inputMode="decimal" value={formTitulo.valor} placeholder="2.210,00" onChange={(e) => setFormTitulo({ ...formTitulo, valor: e.target.value })} /></label>
          <label>Parcelas<input className="ui-input" inputMode="numeric" value={formTitulo.parcelas} placeholder="1" onChange={(e) => setFormTitulo({ ...formTitulo, parcelas: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></label>
          <label className="fin-form__check">
            <input type="checkbox" checked={formTitulo.jaRecebido} onChange={(e) => setFormTitulo({ ...formTitulo, jaRecebido: e.target.checked })} />
            {Number(formTitulo.parcelas) > 1 ? '1ª parcela já recebida' : 'Já recebido'}
          </label>
          {Number(formTitulo.parcelas) > 1 && (parseValor(formTitulo.valor) > 0) && (
            <p className="fin-form__full fin-sub">{formTitulo.parcelas} × {money(parseValor(formTitulo.valor))} = {money(Number(formTitulo.parcelas) * parseValor(formTitulo.valor))}, uma parcela por mês a partir da data abaixo.</p>
          )}
          <label>{formTitulo.jaRecebido && Number(formTitulo.parcelas) <= 1 ? 'Recebido em' : Number(formTitulo.parcelas) > 1 ? '1º vencimento' : 'Vencimento'}<input className="ui-input" type="date" value={formTitulo.vencimento} onChange={(e) => setFormTitulo({ ...formTitulo, vencimento: e.target.value })} /></label>
          {erroForm && <p className="fin-form__erro">{erroForm}</p>}
        </div>}
      </ConfirmModal>

      <ConfirmModal
        open={!!formDespesa}
        title={formDespesa?.id ? 'Editar conta a pagar' : 'Nova conta a pagar'}
        confirmLabel={formDespesa?.id ? 'Salvar' : 'Cadastrar'}
        loading={busy === 'form'}
        onConfirm={salvarDespesa}
        onCancel={() => setFormDespesa(null)}
      >
        {formDespesa && <div className="fin-form">
          <label className="fin-form__full">Descrição<input className="ui-input" value={formDespesa.descricao} placeholder="Aluguel, Parcelamento Prefeitura…" onChange={(e) => setFormDespesa({ ...formDespesa, descricao: e.target.value })} /></label>
          <label>Categoria
            <select className="ui-input" value={formDespesa.categoria} onChange={(e) => setFormDespesa({ ...formDespesa, categoria: e.target.value })}>
              {CATEGORIAS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label>Valor (R$)<input className="ui-input" inputMode="decimal" value={formDespesa.valor} placeholder="0,00" onChange={(e) => setFormDespesa({ ...formDespesa, valor: e.target.value })} /></label>
          <label>{formDespesa.recorrente ? 'Primeiro vencimento' : 'Vencimento'}<input className="ui-input" type="date" value={formDespesa.primeiroVencimento} onChange={(e) => setFormDespesa({ ...formDespesa, primeiroVencimento: e.target.value })} /></label>
          <label>Repetição
            <select className="ui-input" value={formDespesa.recorrente ? (formDespesa.parcelado ? 'parcelado' : 'mensal') : 'unica'} onChange={(e) => setFormDespesa({ ...formDespesa, recorrente: e.target.value !== 'unica', parcelado: e.target.value === 'parcelado' })}>
              <option value="mensal">Todo mês</option><option value="parcelado">Parcelado</option><option value="unica">Uma vez</option>
            </select>
          </label>
          {formDespesa.recorrente && formDespesa.parcelado && <>
            <label>Parcela deste vencimento<input className="ui-input" inputMode="numeric" value={formDespesa.parcelaInicial} placeholder="6" onChange={(e) => setFormDespesa({ ...formDespesa, parcelaInicial: e.target.value.replace(/\D/g, '') })} /></label>
            <label>Total de parcelas<input className="ui-input" inputMode="numeric" value={formDespesa.totalParcelas} placeholder="13" onChange={(e) => setFormDespesa({ ...formDespesa, totalParcelas: e.target.value.replace(/\D/g, '') })} /></label>
          </>}
          <label className="fin-form__full fin-form__check">
            <input type="checkbox" checked={!formDespesa.diaDefinido} onChange={(e) => setFormDespesa({ ...formDespesa, diaDefinido: !e.target.checked })} />
            Dia de vencimento ainda não definido (conta no último dia do mês)
          </label>
          <label className="fin-form__full">Observação<input className="ui-input" value={formDespesa.observacao} onChange={(e) => setFormDespesa({ ...formDespesa, observacao: e.target.value })} /></label>
          {erroForm && <p className="fin-form__erro">{erroForm}</p>}
        </div>}
      </ConfirmModal>

      <ConfirmModal
        open={!!formCliente}
        title={`Cobrança · ${formCliente?.nome || ''}`}
        message="Valor e dia vêm do CPS. Ajuste aqui só se a cobrança combinada for diferente, ou para dizer quando a mensalidade começa."
        confirmLabel="Salvar"
        loading={busy === 'form'}
        onConfirm={salvarCliente}
        onCancel={() => setFormCliente(null)}
      >
        {formCliente && <div className="fin-form">
          <label>Primeira mensalidade<input className="ui-input" type="date" value={formCliente.inicioMensalidade} onChange={(e) => setFormCliente({ ...formCliente, inicioMensalidade: e.target.value })} /></label>
          <label>Valor mensal (R$)<input className="ui-input" inputMode="decimal" value={formCliente.valorMensal} onChange={(e) => setFormCliente({ ...formCliente, valorMensal: e.target.value })} /></label>
          <label>Dia de vencimento<input className="ui-input" inputMode="numeric" value={formCliente.diaVencimento} onChange={(e) => setFormCliente({ ...formCliente, diaVencimento: e.target.value.replace(/\D/g, '') })} /></label>
          <label className="fin-form__check"><input type="checkbox" checked={formCliente.ativo} onChange={(e) => setFormCliente({ ...formCliente, ativo: e.target.checked })} />Gerar cobrança mensal</label>
          {erroForm && <p className="fin-form__erro">{erroForm}</p>}
        </div>}
      </ConfirmModal>
    </main>
  );
}
