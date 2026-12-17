'use client';

import { useState, useCallback, useEffect, useRef, useMemo, Fragment } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import ContabilidadeRail from '@/components/Contabilidade/ContabilidadeRail';
import RelatoriosPanel from '@/components/Contabilidade/RelatoriosPanel';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';
import contabilService from '@/services/contabilService';
import CtbSubHeader, { CtbSeg, SubHeaderInfo } from './CtbSubHeader';
import CardLancamento, {
  CabecalhoCards, ContaCard, SubProcedencia, COLUNAS_CARD,
} from './CardLancamento';
import LancamentoOrigemPanel, {
  formatMoeda, formatDataHora, formatDataBr, formatDoc, formatQtd,
} from './LancamentoOrigem';
import { MESES_CURTOS, competenciaReferencia } from '@/components/Fiscal/CarteiraRail';
import { formatCnpj } from '@/hooks/useFiscalPage';
import { PIPELINE_ETAPAS } from '@/app/contabilidade/contabilidadeMock';
import { hubUrl } from '@/lib/hubRoutes';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { useHubCompetencia } from '@/components/EmpresaHub/HubCompetenciaContext';
import { HubStripPillSelect, HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import '@/app/fiscal-modulos.css';
import '@/app/geracao-das/geracao-das.css';
import '@/app/contabilidade/contabilidade.css';
import './ContabilidadeHub.css';

const ANO_FILTRO_MIN = 2018;

function hojeIsoLocal() {
  const d = new Date();
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function montarAnosFiltro(extras = []) {
  const atual = new Date().getFullYear();
  const set = new Set();
  for (let y = atual + 1; y >= ANO_FILTRO_MIN; y -= 1) set.add(y);
  for (const extra of extras) {
    const n = Number(extra);
    if (Number.isFinite(n) && n >= 1990 && n <= atual + 2) set.add(n);
  }
  return [...set].sort((a, b) => b - a);
}

function isoDeOfxYmd(s) {
  const d = String(s || '').replace(/\D/g, '').slice(0, 8);
  if (d.length !== 8) return null;
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

function peekPeriodoOfx(texto) {
  const posted = [];
  const rePosted = /<DTPOSTED>(\d{8})/gi;
  let m;
  while ((m = rePosted.exec(texto))) posted.push(m[1]);
  let ini = posted.length ? posted.reduce((a, b) => (a < b ? a : b)) : null;
  let fim = posted.length ? posted.reduce((a, b) => (a > b ? a : b)) : null;
  if (!ini) {
    const ds = String(texto || '').match(/<DTSTART>(\d{8})/i);
    const de = String(texto || '').match(/<DTEND>(\d{8})/i);
    if (ds) ini = ds[1];
    if (de) fim = de[1];
  }
  if (!ini) return null;
  if (!fim) fim = ini;
  const anosSet = new Set();
  const porCompetencia = {};
  for (const d of posted) {
    const y = Number(d.slice(0, 4));
    if (Number.isFinite(y)) anosSet.add(y);
    const ym = `${d.slice(0, 4)}-${d.slice(4, 6)}`;
    porCompetencia[ym] = (porCompetencia[ym] || 0) + 1;
  }
  const yIni = Number(ini.slice(0, 4));
  const yFim = Number(fim.slice(0, 4));
  if (Number.isFinite(yIni)) anosSet.add(yIni);
  if (Number.isFinite(yFim)) anosSet.add(yFim);
  const stmt = String(texto || '').match(/<STMTTRN>/gi);
  return {
    dataIni: isoDeOfxYmd(ini),
    dataFim: isoDeOfxYmd(fim),
    anos: [...anosSet].sort((a, b) => a - b),
    porCompetencia,
    totalArquivo: stmt ? stmt.length : posted.length,
  };
}

function formatarPeriodoOfx(periodo) {
  if (!periodo?.dataIni || !periodo?.dataFim) return '';
  const [yi, mi] = String(periodo.dataIni).split('-');
  const [yf, mf] = String(periodo.dataFim).split('-');
  const a = `${MESES_CURTOS[Number(mi) - 1] || mi}/${yi}`;
  const b = `${MESES_CURTOS[Number(mf) - 1] || mf}/${yf}`;
  return a === b ? a : `${a} — ${b}`;
}

function anoPrincipalDoOfx(periodo) {
  if (periodo?.porCompetencia && Object.keys(periodo.porCompetencia).length) {
    const acc = {};
    for (const [ym, qtd] of Object.entries(periodo.porCompetencia)) {
      const y = String(ym).slice(0, 4);
      acc[y] = (acc[y] || 0) + Number(qtd || 0);
    }
    const top = Object.entries(acc).sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0];
    if (top?.[0]) return String(top[0]);
  }
  if (periodo?.anos?.length) return String(periodo.anos[periodo.anos.length - 1]);
  if (periodo?.dataFim) return String(periodo.dataFim).slice(0, 4);
  if (periodo?.dataIni) return String(periodo.dataIni).slice(0, 4);
  return null;
}

function arquivoParaBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a planilha.'));
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.readAsDataURL(file);
  });
}

const MENU = [
  { id: 'visao', label: 'Visão geral', fase: 1 },
  { id: 'integracoes', label: 'Integrações', fase: 1 },
  { id: 'extratos', label: 'Importador de extrato', fase: 1 },
  { id: 'lancamentos', label: 'Lançamentos', fase: 1 },
  { id: 'conciliacao', label: 'Conciliação', fase: 1 },
  { id: 'relatorios', label: 'Relatórios', fase: 1 },
  { id: 'plano-contas', label: 'Plano de contas', fase: 1 },
  { id: 'sped', label: 'SPED Contábil', fase: 3 },
];


/* ============================================================
   Plano de contas — árvore com ações na linha
   ============================================================ */

/** Acima disto a árvore pagina: há empresas com ~1.000 contas e
 *  renderizar tudo de uma vez trava o navegador no scroll. */
const PLANO_LIMITE_ARVORE = 200;
/** Tamanho do lote de "carregar mais". */
const PLANO_PAGINA = 50;

/** Grupos do 1º dígito do código SPED. */
const PLANO_GRUPOS = [
  { id: 'todos', label: 'Todas' },
  { id: '1', label: '1 Ativo' },
  { id: '2', label: '2 Passivo' },
  { id: '3', label: '3 Receita' },
  { id: '4', label: '4 Despesa' },
];

/** Códigos de `tipo` gravados no plano referencial (A/P/PL/R/DR/D). */
const PLANO_TIPOS = [
  { v: 'A', label: 'Ativo' },
  { v: 'P', label: 'Passivo' },
  { v: 'PL', label: 'Patrimônio líquido' },
  { v: 'R', label: 'Receita' },
  { v: 'DR', label: 'Dedução de receita' },
  { v: 'D', label: 'Despesa' },
];

function labelTipoPlano(t) {
  return PLANO_TIPOS.find((x) => x.v === t)?.label || t || '—';
}

function labelRegime(r) {
  const s = String(r || '').toLowerCase();
  if (s.includes('simples')) return 'Simples Nacional';
  if (s.includes('presumido')) return 'Lucro Presumido';
  if (s.includes('mei')) return 'MEI';
  if (s.includes('real')) return 'Lucro Real';
  return r || '—';
}

function mesPipeline(pipeline, mes) {
  return pipeline?.meses?.find((m) => m.mes === mes) || { etapas: [], fechadoEm: null };
}

function labelContaAnalitica(c) {
  return (c.descricao || '').trim() || c.codigo;
}

function isContaBancoPlano(c, idsBanco) {
  if (!c) return false;
  if (idsBanco.has(Number(c.id))) return true;
  const ref = c.referencial_codigo || c.referencialCodigo || c.codigo || '';
  return /^1\.01\.01\.02/.test(String(ref));
}

/**
 * Lados da sugestão.
 * `planoPorId` é um Map — com quase mil contas e centenas de linhas, o
 * `find()` linear anterior fazia milhões de comparações a cada tecla digitada.
 *
 * Um lado é sempre o banco; o outro é o que o contador escolhe. Quando esse
 * outro lado ainda está vazio — o caso mais comum na fila — o retorno continua
 * sendo o par, com `classificacao: null`. Antes ele caía no `return
 * null` e a linha desenhava **dois** seletores empilhados, um deles já sabido:
 * era isso que fazia cada cartão da fila ocupar três alturas de linha.
 */
function resolverLadosSugestao(s, ed, planoPorId, idsBanco) {
  const bancoId = Number(s.bancoContaId);
  const debId = Number(ed.contaDebitoId || s.contaDebitoId || (s.tipo === 'C' ? bancoId : 0));
  const credId = Number(ed.contaCreditoId || s.contaCreditoId || (s.tipo === 'D' ? bancoId : 0));
  const deb = planoPorId.get(debId);
  const cred = planoPorId.get(credId);
  const debBanco = isContaBancoPlano(deb, idsBanco);
  const credBanco = isContaBancoPlano(cred, idsBanco);
  if (debBanco && !credBanco) {
    return { banco: deb, classificacao: cred || null, classificacaoField: 'contaCreditoId' };
  }
  if (credBanco && !debBanco) {
    return { banco: cred, classificacao: deb || null, classificacaoField: 'contaDebitoId' };
  }
  return null;
}

function titleContaAnalitica(c) {
  return `${c.codigo} — ${c.descricao || ''}`;
}

function formatDataBadge(iso) {
  const s = String(iso || '').slice(0, 10);
  const parts = s.split('-');
  if (parts.length !== 3) return s;
  return `${parts[2]}/${parts[1]}`;
}

function parseContaLanc(texto) {
  const s = String(texto || '').trim();
  const sp = s.indexOf(' ');
  if (sp < 0) return { codigo: s, nome: '' };
  return { codigo: s.slice(0, sp), nome: s.slice(sp + 1).trim() };
}

function naturezaLancamento(l) {
  const deb = parseContaLanc(l.debito).codigo;
  const cred = parseContaLanc(l.credito).codigo;
  const ehBanco = (c) => /^1\.01\.|^1\.1\.1\./.test(c);
  if (ehBanco(deb)) return 'entrada';
  if (ehBanco(cred)) return 'saida';
  return 'neutro';
}

function renderContaLanc(texto, tipo) {
  const c = parseContaLanc(texto);
  if (!c.nome) {
    return <span className="ctb-lanc-conta__nome">{c.codigo || '—'}</span>;
  }
  return (
    <span className={`ctb-lanc-conta ctb-lanc-conta--${tipo}`} title={texto}>
      <span className="ctb-lanc-conta__nome">{c.nome}</span>
      <span className="ctb-lanc-conta__cod">{c.codigo}</span>
    </span>
  );
}

function contasPartidaLancamento(lancamento, lado) {
  const campo = lado === 'debito' ? 'debito' : 'credito';
  const partidas = (lancamento?.partidas || []).filter((p) => Number(p?.[campo] || 0) > 0);
  if (!partidas.length) return renderContaLanc(lancamento?.[campo], campo);
  return (
    <span className="ctb-card__contas">
      {partidas.map((p) => (
        <ContaCard
          key={`${campo}-${p.id || p.contaId}`}
          nome={p.contaDescricao}
          codigo={p.contaCodigo}
        />
      ))}
    </span>
  );
}





/**
 * Seletor de conta contábil por busca.
 *
 * Substitui o `<select>` com o plano inteiro. Com ~1.000 contas analíticas e
 * centenas de linhas na tela, aquele select montava milhões de `<option>` e
 * travava o navegador. Aqui a lista só existe enquanto está aberta e mostra no
 * máximo 20 resultados — o DOM fechado custa um input.
 */
function SeletorConta({
  valor,
  contas,
  contaPorId,
  placeholder,
  onChange,
  onCriarConta,
  onAtivarContaSped,
}) {
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState('');
  const [ativandoSped, setAtivandoSped] = useState('');
  const buscaRef = useRef(null);
  const selecionada = valor ? contaPorId.get(Number(valor)) : null;

  const resultados = useMemo(() => {
    const t = termo.trim().toLowerCase();
    if (!t) return contas.slice(0, 60);
    const achados = [];
    for (const c of contas) {
      const alvo = `${c.codigo} ${c.descricao || ''}`.toLowerCase();
      if (alvo.includes(t)) achados.push(c);
      if (achados.length >= 60) break;
    }
    return achados;
  }, [termo, contas]);

  const abrirSeletor = useCallback(() => {
    setTermo('');
    setAberto(true);
  }, []);

  useEffect(() => {
    if (!aberto) return undefined;
    const frame = requestAnimationFrame(() => buscaRef.current?.focus());
    const fecharEsc = (e) => {
      if (e.key === 'Escape') setAberto(false);
    };
    document.addEventListener('keydown', fecharEsc);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', fecharEsc);
    };
  }, [aberto]);

  const escolher = async (c) => {
    if (c.disponivel) {
      if (!onAtivarContaSped) return;
      setAtivandoSped(c.codigo);
      try {
        const id = await onAtivarContaSped(c);
        if (id) onChange(String(id));
        setAberto(false);
      } finally {
        setAtivandoSped('');
      }
      return;
    }
    onChange(String(c.id));
    setAberto(false);
  };

  const modal = aberto ? (
    <div
      className="ctb-conta-modal"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setAberto(false);
      }}
    >
      <section className="ctb-conta-modal__painel" role="dialog" aria-modal="true" aria-label={placeholder}>
        <header className="ctb-conta-modal__header">
          <span className="ctb-conta-modal__titulo">
            <strong>{placeholder}</strong>
            <small>Escolha uma conta analítica do plano da empresa</small>
          </span>
          <button type="button" className="ctb-conta-modal__fechar" onClick={() => setAberto(false)} aria-label="Fechar seletor">×</button>
        </header>

        <div className="ctb-conta-modal__busca">
          <input
            ref={buscaRef}
            type="search"
            className="fis-input"
            placeholder="Digite o código ou o nome da conta…"
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
          />
          <span>{resultados.length}{termo.trim() ? ' encontradas' : ' sugestões'}</span>
        </div>

        {selecionada && (
          <div className="ctb-conta-modal__atual">
            <span>Conta atual</span>
            <strong>{selecionada.descricao || selecionada.codigo}</strong>
            <code>{selecionada.codigo}</code>
          </div>
        )}

        <div className="ctb-conta-modal__lista ui-scroll-y" role="listbox">
          {resultados.length === 0 ? (
            <p className="ctb-conta-modal__vazio">Nenhuma conta encontrada para esta busca.</p>
          ) : resultados.map((c) => (
            <button
              key={c.id ?? `sped-${c.codigo}`}
              type="button"
              role="option"
              aria-selected={Number(c.id) === Number(valor)}
              className={`ctb-conta-modal__opcao${c.disponivel ? ' ctb-conta-modal__opcao--sped' : ''}`}
              disabled={Boolean(ativandoSped)}
              onClick={() => escolher(c)}
            >
              <span className="ctb-conta-modal__opcao-texto">
                <strong>{c.descricao || c.codigo}</strong>
                <code>{c.codigo}</code>
              </span>
              <span className="ctb-conta-modal__opcao-status">
                {c.disponivel
                  ? (ativandoSped === c.codigo ? 'Abrindo…' : 'SPED oficial')
                  : Number(c.id) === Number(valor) ? 'Selecionada' : 'Escolher'}
              </span>
            </button>
          ))}
        </div>

        <footer className="ctb-conta-modal__footer">
          <span>Não encontrou a conta necessária?</span>
          {onCriarConta && (
            <button
              type="button"
              className="fis-btn fis-btn--sm"
              onClick={() => {
                setAberto(false);
                onCriarConta({ termo: termo.trim(), selecionada });
              }}
            >
              + Criar nova conta
            </button>
          )}
        </footer>
      </section>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={`ctb-conta-btn${selecionada ? '' : ' ctb-conta-btn--vazio'}`}
        onClick={abrirSeletor}
        aria-haspopup="dialog"
        aria-expanded={aberto}
        title={selecionada ? titleContaAnalitica(selecionada) : placeholder}
      >
        <span>{selecionada ? labelContaAnalitica(selecionada) : placeholder}</span>
        <span className="ctb-conta-btn__seta" aria-hidden="true">⌄</span>
      </button>
      {typeof document !== 'undefined' && modal ? createPortal(modal, document.body) : null}
    </>
  );
}

/**
 * Bloco de movimentos do extrato: altura fixa, rolagem própria e busca
 * no topo. Sem isso a tela cresce sem fim — um OFX de ano inteiro traz
 * milhares de linhas e os três estados ficam misturados num scroll só.
 */
const BLOCO_PAGINA = 50;

function BlocoExtrato({
  titulo, hint, contagem, tom, acao, busca, onBusca, itens, cabecalho, colunas, renderLinha,
  className = '',
  renderLote,
  // Altura do corpo rolável. Sem valor, usa o padrão do CSS (340px).
  altura,
  // `cards` troca a tabela pela lista de `CardLancamento`. O resto do
  // bloco — busca, chips de sentido, paginação — é o mesmo nos dois modos.
  modo = 'tabela',
  gridColunas,
  // Como ler o sentido de cada item: o extrato tem `tipo` C/D; o razão deduz
  // pela conta bancária. Sem isso os chips de entrada/saída zerariam fora do extrato.
  sentidoDe = (m) => (m.tipo === 'C' ? 'C' : 'D'),
  semSentido = false,
}) {
  // Paginação real: rolagem em CSS recorta, mas o React continuaria montando
  // todas as linhas. Com ~1.900 sugestões × ~1.000 contas isso travava a aba.
  const [limite, setLimite] = useState(BLOCO_PAGINA);
  // Entrada e saída misturadas atrapalham a classificação: quem confere
  // pensa "tudo que saiu" e depois "tudo que entrou".
  const [tipo, setTipo] = useState('todos');
  const todos = itens || [];

  const contaEntradas = todos.filter((m) => sentidoDe(m) === 'C').length;
  const contaSaidas = todos.length - contaEntradas;
  const lista = tipo === 'todos' ? todos : todos.filter((m) => sentidoDe(m) === tipo);

  useEffect(() => { setLimite(BLOCO_PAGINA); }, [busca, tipo, todos.length]);
  const visiveis = lista.slice(0, limite);
  const restantes = lista.length - visiveis.length;
  const idsDoBloco = todos.map((m) => Number(m.id));
  const idsVisiveis = visiveis.map((m) => Number(m.id));

  return (
    <section className={`ctb-bloco ctb-bloco--${tom}${className ? ` ${className}` : ''}`}>
      <header className="ctb-bloco__head">
        <h3 className="ctb-bloco__titulo">
          {titulo}
          <span className={`ctb-bloco__contagem ctb-bloco__contagem--${tom}`}>{contagem}</span>
        </h3>
        {!semSentido && (
        <div className="ctb-bloco__sentido" role="group" aria-label="Filtrar por sentido do valor">
          <button
            type="button"
            className={`ctb-sentido-chip${tipo === 'todos' ? ' ctb-sentido-chip--ativo' : ''}`}
            onClick={() => setTipo('todos')}
          >
            Tudo <span className="ctb-sentido-chip__n">{todos.length}</span>
          </button>
          <button
            type="button"
            className={`ctb-sentido-chip ctb-sentido-chip--entrada${tipo === 'C' ? ' ctb-sentido-chip--ativo' : ''}`}
            onClick={() => setTipo(tipo === 'C' ? 'todos' : 'C')}
            title="Entradas — valor positivo, dinheiro que chegou"
          >
            ↑ Entradas <span className="ctb-sentido-chip__n">{contaEntradas}</span>
          </button>
          <button
            type="button"
            className={`ctb-sentido-chip ctb-sentido-chip--saida${tipo === 'D' ? ' ctb-sentido-chip--ativo' : ''}`}
            onClick={() => setTipo(tipo === 'D' ? 'todos' : 'D')}
            title="Saídas — valor negativo, dinheiro que saiu"
          >
            ↓ Saídas <span className="ctb-sentido-chip__n">{contaSaidas}</span>
          </button>
        </div>
        )}
        <input
          type="search"
          className="fis-input fis-input--sm ctb-bloco__busca"
          placeholder="Buscar descrição, conta, valor…"
          value={busca}
          onChange={(e) => onBusca(e.target.value)}
        />
        {acao}
      </header>
      {hint && <p className="ctb-bloco__hint">{hint}</p>}
      {renderLote?.({ idsDoBloco, idsVisiveis })}
      <div className="ctb-bloco__corpo ui-scroll-y" style={altura ? { maxHeight: altura } : undefined}>
        {lista.length === 0 ? (
          <p className="fis-empty">Nada encontrado nesta busca.</p>
        ) : modo === 'cards' ? (
          <div className="ctb-cards">
            {colunas && <CabecalhoCards colunas={colunas} gridColunas={gridColunas} />}
            {visiveis.map(renderLinha)}
          </div>
        ) : (
          <table className="ctb-lanc-table ctb-mov-live-table ctb-mov-live-table--colunas">
            {colunas && (
              <colgroup>
                {colunas.map((w, i) => <col key={i} style={{ width: w }} />)}
              </colgroup>
            )}
            <thead>{cabecalho}</thead>
            <tbody>{visiveis.map(renderLinha)}</tbody>
          </table>
        )}
      </div>
      {restantes > 0 && (
        <footer className="ctb-bloco__rodape">
          <span className="ctb-bloco__mostrando">
            mostrando {visiveis.length} de {lista.length}
            {tipo !== 'todos' ? ` ${tipo === 'C' ? 'entradas' : 'saídas'}` : ''}
          </span>
          <button
            type="button"
            className="fis-btn fis-btn--sm"
            onClick={() => setLimite((v) => v + BLOCO_PAGINA)}
          >
            Carregar mais {Math.min(BLOCO_PAGINA, restantes)}
          </button>
          {restantes > BLOCO_PAGINA && (
            <button
              type="button"
              className="fis-btn fis-btn--sm fis-btn--ghost"
              onClick={() => setLimite(lista.length)}
            >
              Mostrar todos ({lista.length})
            </button>
          )}
        </footer>
      )}
    </section>
  );
}

/* Visão geral e Lançamentos mostram débito e crédito lado a lado; o valor
   fecha à direita. Uma medida só, para os cartões alinharem entre si. */
const COLUNAS_VISAO = '62px minmax(0,1fr) 150px 150px 96px 24px';
// Lançamentos troca o caret pelo botão Editar — a última coluna é mais larga.
const COLUNAS_LANC = '62px minmax(0,1fr) 150px 150px 96px 156px';
/* Importador: uma medida só para os três blocos. Antes cada bloco tinha
   a sua e os cartões não alinhavam de um para o outro — a mesma linha de banco
   caía em posições diferentes conforme o status. A última coluna é do botão de
   ação; nos blocos sem ação por linha ela fica vazia e o alinhamento se mantém. */
const COLUNAS_EXTRATO = '86px minmax(180px,1fr) minmax(170px,230px) minmax(170px,230px) 130px 104px 88px';

/** Faixa da confiança — cor por nível, não por número solto. */
function confiancaFaixa(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 'vazio';
  if (n >= 80) return 'alta';
  if (n >= 60) return 'media';
  return 'baixa';
}

/**
 * Conta contábil em duas linhas: código pequeno em cima, nome em destaque.
 * Padroniza a leitura — o código sozinho não diz nada e o nome sozinho
 * não permite conferir o plano.
 */
function CelulaConta({ texto, variante }) {
  const bruto = String(texto || '').trim();
  if (!bruto) return <span className="ctb-conta-cel ctb-conta-cel--vazio">—</span>;
  const sp = bruto.indexOf(' ');
  const codigo = sp > 0 ? bruto.slice(0, sp) : '';
  const nome = sp > 0 ? bruto.slice(sp + 1).trim() : bruto;
  return (
    <span className={`ctb-conta-cel${variante ? ` ctb-conta-cel--${variante}` : ''}`} title={bruto}>
      <span className="ctb-conta-cel__nome">{nome}</span>
      {codigo && <span className="ctb-conta-cel__cod">{codigo}</span>}
    </span>
  );
}

const IMPORT_OFX_IDLE = {
  status: 'idle',
  progress: 0,
  phase: '',
  inseridos: 0,
  duplicados: 0,
  arquivoNome: '',
  periodoLabel: '',
  anos: [],
  totalArquivo: 0,
  lancamentosGerados: 0,
  totalSugeridos: 0,
};
const PROCESSAR_LANC_IDLE = {
  status: 'idle',
  progress: 0,
  phase: '',
  lancamentosGerados: 0,
  totalSugeridos: 0,
  receitaSemNota: 0,
};

function IntegracaoPasso({
  num,
  titulo,
  descricao,
  fonte,
  fonteStatus,
  razaoStatus,
  scope,
  btnLabel,
  onClick,
  disabled,
  feedback,
  aviso,
  extras,
  rodando = false,
  tipo = 'padrao',
  acoes = null,
}) {
  return (
    <div className={`ctb-integ-passo ctb-integ-passo--${tipo}`}>
      <div className="ctb-integ-passo__head">
        <span className="ctb-integ-passo__num">{num}</span>
        <div>
          <h3 className="ctb-integ-passo__titulo">{titulo}</h3>
          <p className="ctb-integ-passo__desc">{descricao}</p>
        </div>
      </div>
      <p className="ctb-integ-passo__fonte">
        <span className="ctb-integ-passo__fonte-label">Fonte:</span> {fonte}
      </p>
      <div className="ctb-integ-passo__status">
        <span className={`ctb-integ-passo__pill${fonteStatus?.ok ? ' ctb-integ-passo__pill--ok' : ' ctb-integ-passo__pill--pend'}`}>
          {fonteStatus?.ok ? '✓' : '○'} {fonteStatus?.label}
        </span>
        <span className={`ctb-integ-passo__pill${razaoStatus?.ok ? ' ctb-integ-passo__pill--ok' : ' ctb-integ-passo__pill--pend'}`}>
          {razaoStatus?.ok ? '✓' : '○'} {razaoStatus?.label}
        </span>
      </div>
      {extras || null}
      {aviso ? <p className="ctb-integ-passo__aviso">{aviso}</p> : null}
      <div className="ctb-integ-passo__acoes">
        {Array.isArray(acoes) ? acoes.map((acao) => (
          <div className="ctb-integ-passo__acao" key={acao.scope}>
            <button
              type="button"
              className={`fis-btn fis-btn--sm${acao.principal ? ' fis-btn--primary' : ''}`}
              disabled={acao.disabled}
              onClick={acao.onClick}
            >
              {acao.label}
            </button>
            {acao.feedback || null}
          </div>
        )) : (
          <button type="button" className="fis-btn fis-btn--sm" disabled={disabled} onClick={onClick}>
            {btnLabel}
          </button>
        )}
        {/* Barra indeterminada: a importação é UMA requisição, sem fase
            intermediária para medir. Mostrar porcentagem aqui seria inventar
            número — a listra andando diz «trabalhando» sem mentir quanto. */}
        {rodando && (
          <span className="ctb-integ-barra" role="progressbar" aria-label="Importando" aria-busy="true">
            <span className="ctb-integ-barra__pulso" />
          </span>
        )}
        {feedback}
      </div>
    </div>
  );
}

function IntegracaoMatrizNotas({ num, tipo, titulo, descricao, fonte, linhas, total, acaoHeader = null }) {
  return (
    <div className={`ctb-integ-passo ctb-integ-passo--${tipo}`}>
      <div className="ctb-integ-passo__head">
        <span className="ctb-integ-passo__num">{num}</span>
        <div className="ctb-integ-passo__head-copy">
          <h3 className="ctb-integ-passo__titulo">{titulo}</h3>
          <p className="ctb-integ-passo__desc">{descricao}</p>
        </div>
        <div className="ctb-integ-passo__head-actions">
          <strong className="ctb-integ-matriz__total">{total}</strong>
          {acaoHeader}
        </div>
      </div>
      {fonte ? <p className="ctb-integ-passo__fonte"><span className="ctb-integ-passo__fonte-label">Fonte:</span> {fonte}</p> : null}
      <div className="ctb-integ-matriz" role="table" aria-label={titulo}>
        <div className="ctb-integ-matriz__head" role="row">
          <span>Origem</span><span>Documentos</span><span>Valor</span><span>Situação</span><span>Ação</span>
        </div>
        {linhas.map((linha) => {
          const temValor = Number(linha.documentos || 0) > 0 || Number(linha.valor || 0) > 0;
          const destacarValor = temValor && linha.destacarValor !== false;
          const classes = [
            'ctb-integ-matriz__row',
            linha.total ? 'ctb-integ-matriz__row--total' : '',
            linha.rodando ? 'ctb-integ-matriz__row--rodando' : '',
            linha.lancado && destacarValor ? 'ctb-integ-matriz__row--concluida' : '',
            !linha.lancado && destacarValor ? 'ctb-integ-matriz__row--disponivel' : '',
            !temValor ? 'ctb-integ-matriz__row--vazia' : '',
            linha.destaque ? 'ctb-integ-matriz__row--destaque' : '',
          ].filter(Boolean).join(' ');
          return (
          <div className={classes} role="row" aria-busy={linha.rodando || undefined} key={linha.scope}>
            <strong>{linha.nome}</strong>
            <span className="ctb-integ-matriz__metric">
              <span>{linha.documentos}</span>
              {linha.lancados > 0 && <small>{linha.lancados} lançado(s) · saldo {linha.saldo}</small>}
            </span>
            <span className="ctb-integ-matriz__metric">
              <span>{linha.valorAusente ? '—' : formatMoeda(linha.valor)}</span>
              {linha.lancados > 0 && <small>saldo {formatMoeda(linha.saldoValor)}</small>}
            </span>
            <span className={linha.documentos <= 0 || linha.informativa
              ? 'ctb-integ-matriz__vazio'
              : linha.lancado ? 'ctb-integ-matriz__ok' : 'ctb-integ-matriz__pendente'}>
              {linha.documentos > 0 || linha.mostrarSituacaoVazia ? (linha.situacao || 'Não lançado') : 'Sem documentos'}
            </span>
            <span className="ctb-integ-matriz__acao">
              <button type="button" className="fis-btn fis-btn--xs fis-btn--ghost" disabled={linha.disabled} onClick={linha.onClick}>{linha.label}</button>
              {linha.rodando ? (
                <span className="ctb-integ-matriz__progresso" aria-label="Processando" role="progressbar">
                  <span />
                </span>
              ) : null}
              {linha.feedback || null}
            </span>
          </div>
          );
        })}
      </div>
    </div>
  );
}

function CtbViewPanel({ className = '', chrome, children, bodyClassName = '' }) {
  return (
    <div className={['ctb-view-panel', className].filter(Boolean).join(' ')}>
      {chrome ? <div className="ctb-view-panel__chrome">{chrome}</div> : null}
      <div className={['sn-view-card', 'ctb-view-panel__body', 'ctb-scroll-y', bodyClassName].filter(Boolean).join(' ')}>
        {children}
      </div>
    </div>
  );
}

function ExtratoActionButton({
  idleLabel,
  busyPhase,
  busy,
  progress,
  done,
  doneText,
  onClick,
  disabled,
  primary,
}) {
  const cls = [
    'ctb-extrato-btn',
    'fis-btn',
    'fis-btn--sm',
    primary ? 'fis-btn--primary' : 'fis-btn--ghost',
    busy ? 'ctb-extrato-btn--busy' : '',
    done ? 'ctb-extrato-btn--done' : '',
  ].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      className={cls}
      disabled={disabled || busy}
      onClick={onClick}
    >
      <span className="ctb-extrato-btn__label">{busy ? busyPhase : done ? doneText : idleLabel}</span>
      {busy && (
        <span className="ctb-extrato-btn__track" aria-hidden>
          <span className="ctb-extrato-btn__bar" style={{ width: `${Math.min(100, progress)}%` }} />
        </span>
      )}
    </button>
  );
}

function ContabilidadePanel({ embedded = false, empresaIdFixo = null, cartao = null }) {
  const { user, token, loading: authLoading } = useAuth();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const refComp = useMemo(() => competenciaReferencia(), []);
  const hubComp = useHubCompetencia();
  const fileInputRef = useRef(null);
  const [contaImportId, setContaImportId] = useState(null);

  const [ano, setAno] = useState(String(refComp.ano));
  const [empresaId, setEmpresaId] = useState(embedded && empresaIdFixo ? String(empresaIdFixo) : (searchParams.get('empresa') || ''));
  const [view, setView] = useState(() => {
    const viewUrl = searchParams.get('ctb');
    return MENU.some((item) => item.id === viewUrl) ? viewUrl : 'visao';
  });
  const [railLinhas, setRailLinhas] = useState([]);
  const [hubEnrich, setHubEnrich] = useState(null);
  const [empresaSel, setEmpresaSel] = useState(null);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);
  const [fluxoProgresso, setFluxoProgresso] = useState(null);
  const [loadingCentro, setLoadingCentro] = useState(false);
  const [sugestoes, setSugestoes] = useState([]);
  const [sugestaoEdits, setSugestaoEdits] = useState({});
  const [extratoSelecionados, setExtratoSelecionados] = useState([]);
  const [contaLotePorBloco, setContaLotePorBloco] = useState({});
  const [loteBusy, setLoteBusy] = useState(false);
  const [mesOperacao, setMesOperacao] = useState(refComp.mes);
  const [acaoBusy, setAcaoBusy] = useState(null);

  const [pipeline, setPipeline] = useState(null);
  const [contasBanco, setContasBanco] = useState([]);
  const [lancamentos, setLancamentos] = useState([]);
  const [movimentos, setMovimentos] = useState([]);
  const [extratoResumo, setExtratoResumo] = useState(null);
  const [extratoMesFiltro, setExtratoMesFiltro] = useState('todos');
  const [importOfx, setImportOfx] = useState(IMPORT_OFX_IDLE);
  const [processarLanc, setProcessarLanc] = useState(PROCESSAR_LANC_IDLE);
  const [classifJob, setClassifJob] = useState(null);
  const classifPollRef = useRef(null);
  const extratoBusy = importOfx.status === 'loading' || processarLanc.status === 'loading' || !!classifJob?.rodando;
  const [planoContas, setPlanoContas] = useState([]);
  const [integracaoStatus, setIntegracaoStatus] = useState(null);
  const [integracaoStatusChave, setIntegracaoStatusChave] = useState('');
  const [integracaoConsulta, setIntegracaoConsulta] = useState({ chave: '', carregando: false, erro: '' });
  const [despesaFixaModal, setDespesaFixaModal] = useState(false);
  const [despesaFixaForm, setDespesaFixaForm] = useState({
    nome: '',
    valor: '',
    referencialDespesa: '4.02.02.04.19',
    inicioCompetencia: `${refComp.ano}-${String(refComp.mes).padStart(2, '0')}`,
    fimCompetencia: '',
    diaVencimento: '',
  });
  const dadosRequestRef = useRef(0);
  const [visaoDre, setVisaoDre] = useState(null);
  const [integModo, setIntegModo] = useState('mes');
  const [showLancForm, setShowLancForm] = useState(false);
  const [lancForm, setLancForm] = useState({
    data: '',
    historico: '',
    valor: '',
    contaDebitoId: '',
    contaCreditoId: '',
  });
  const [limparModalStep, setLimparModalStep] = useState(null);
  const [limparEscopo, setLimparEscopo] = useState('mes');
  const [limparReiniciarPlano, setLimparReiniciarPlano] = useState(false);
  const [limparOfxModal, setLimparOfxModal] = useState(false);
  const [limparOfxEscopo, setLimparOfxEscopo] = useState('ano');
  const [showContaForm, setShowContaForm] = useState(false);
  const [contaForm, setContaForm] = useState({
    referencialCodigo: '4.02.02.04.19',
    descricao: '',
  });
  const [planoEditId, setPlanoEditId] = useState(null);
  const [planoEditNome, setPlanoEditNome] = useState('');

  // --- Plano de contas: árvore com ações na linha ---
  const [planoGrupo, setPlanoGrupo] = useState('todos');
  const [planoBusca, setPlanoBusca] = useState('');
  const [planoLimite, setPlanoLimite] = useState(PLANO_PAGINA);
  /** Linha de criação inline: { ancoraId, ancoraCodigo, posicao, paiId, paiCodigo, nivel, referencialCodigo } */
  const [planoNovaLinha, setPlanoNovaLinha] = useState(null);
  const [planoNovaForm, setPlanoNovaForm] = useState({
    codigo: '',
    descricao: '',
    tipo: 'D',
    referencialCodigo: '',
  });
  /** Ids criados nesta sessão — só para o selo "novo"; nada persiste. */
  const [planoCriadasIds, setPlanoCriadasIds] = useState([]);
  /** Menu de contexto: { conta, x, y } em coordenadas de viewport. */
  const [planoMenu, setPlanoMenu] = useState(null);
  const [planoErro, setPlanoErro] = useState('');
  /** Token da linha aberta — descarta resposta atrasada de sugestão de código. */
  const planoNovaTokenRef = useRef(0);
  const [lancBusca, setLancBusca] = useState('');
  const [lancBuscaAplicada, setLancBuscaAplicada] = useState('');
  const [lancVerTodos, setLancVerTodos] = useState(false);
  const [editingLancId, setEditingLancId] = useState(null);
  const [origemAbertaId, setOrigemAbertaId] = useState(null);
  // Uma única fila de trabalho: a pessoa revisa o que o sistema sugeriu e o
  // que ainda ficou sem conta no mesmo lugar, sem aprender quatro leitores.
  const [buscaRevisao, setBuscaRevisao] = useState('');
  const [buscaConciliacao, setBuscaConciliacao] = useState('');
  const [modulosLanc, setModulosLanc] = useState([]);
  const [moduloFiltro, setModuloFiltro] = useState('todos');
  const [origemPorLanc, setOrigemPorLanc] = useState({});
  const [origemCarregandoId, setOrigemCarregandoId] = useState(null);
  const [origemErro, setOrigemErro] = useState('');
  const [lancEditForm, setLancEditForm] = useState({
    data: '',
    historico: '',
    valor: '',
    contaDebitoId: '',
    contaCreditoId: '',
  });
  const [pagamentoModal, setPagamentoModal] = useState(null);
  const [pagamentoForm, setPagamentoForm] = useState({
    data: hojeIsoLocal(),
    modo: 'a_conciliar',
    contaBancariaId: '',
    bancoNome: '',
    codigoContabil: '',
  });

  const bump = useCallback(() => setDataRefreshKey((k) => k + 1), []);

  const navegarView = useCallback((proximaView) => {
    if (!MENU.some((item) => item.id === proximaView)) return;
    setView(proximaView);
    const params = new URLSearchParams(searchParams.toString());
    if (proximaView === 'visao') params.delete('ctb');
    else params.set('ctb', proximaView);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleRailData = useCallback(({ linhas }) => {
    setRailLinhas(linhas || []);
  }, []);

  const selecionarEmpresa = useCallback((row) => {
    const id = String(row.empresaId || row.id);
    setEmpresaId(id);
    setEmpresaSel(row);
    navegarView('visao');
    setImportOfx(IMPORT_OFX_IDLE);
    setProcessarLanc(PROCESSAR_LANC_IDLE);
  }, [navegarView]);

  useEffect(() => {
    const viewUrl = searchParams.get('ctb');
    const viewDaUrl = MENU.some((item) => item.id === viewUrl) ? viewUrl : 'visao';
    setView((atual) => (atual === viewDaUrl ? atual : viewDaUrl));
  }, [searchParams]);

  useEffect(() => {
    if (embedded && empresaIdFixo) {
      setEmpresaId(String(empresaIdFixo));
      return;
    }
    const emp = searchParams.get('empresa');
    if (emp) setEmpresaId(emp);
  }, [searchParams, embedded, empresaIdFixo]);

  useEffect(() => {
    if (!embedded || !hubComp?.mesAtivo) return;
    const novoMes = Number(hubComp.mesAtivo);
    const novoAno = String(hubComp.railAno || ano);
    if (novoMes === mesOperacao && novoAno === ano) return;
    setMesOperacao(novoMes);
    setAno(novoAno);
  }, [embedded, hubComp?.mesAtivo, hubComp?.railAno, mesOperacao, ano]);

  useEffect(() => {
    setAcaoBusy(null);
  }, [empresaId, ano, mesOperacao]);

  /** Hub: status mês a mês sem exibir a carteira lateral */
  useEffect(() => {
    if (!embedded || !empresaId || authLoading || !token) return;
    let ativo = true;
    contabilService
      .getContabilidadeCarteiraAno(Number(ano), [Number(empresaId)], refComp.mes)
      .then((data) => {
        if (!ativo) return;
        const info = data?.empresas?.[empresaId] || data?.empresas?.[Number(empresaId)] || {};
        setHubEnrich({
          pendencias: info.pendencias ?? 0,
          mesesStatus: info.mesesStatus || [],
        });
      })
      .catch(() => {
        if (ativo) setHubEnrich(null);
      });
    return () => { ativo = false; };
  }, [embedded, empresaId, authLoading, token, ano, refComp.mes, dataRefreshKey]);

  const carregarDados = useCallback(async ({ showLoader = false, force = false } = {}) => {
    if (!empresaId) return;
    const id = Number(empresaId);
    const requestId = ++dadosRequestRef.current;
    const requestAtual = () => dadosRequestRef.current === requestId;
    const anoN = Number(ano);
    const chaveIntegracao = `${id}|${anoN}|${mesOperacao}`;
    const mesExtrato = extratoMesFiltro === 'todos' ? 'todos' : Number(extratoMesFiltro);
    const movParams = { ano: anoN, mes: mesExtrato, todos: extratoMesFiltro === 'todos' };
    const lancParams = {
      ano: anoN,
      mes: lancVerTodos ? 'todos' : mesOperacao,
      q: lancBuscaAplicada || undefined,
    };

    const cachedPipe = contabilService.getContabilidadePipelineCache(id, anoN, 12);
    const cachedContas = contabilService.getContabilidadeContasBancoCache(id);
    const cachedLanc = contabilService.getContabilidadeLancamentosCache(id, lancParams);
    const cachedMovs = contabilService.getContabilidadeExtratoMovimentosCache(id, movParams);
    const cachedExtResumo = contabilService.getContabilidadeExtratoResumoCache(id, { ano: anoN });
    const cachedPlano = contabilService.getContabilidadePlanoContasCache(id);
    const cachedInteg = contabilService.getContabilidadeIntegracaoStatusCache(id, { ano: anoN, mes: mesOperacao });
    const cachedSug = contabilService.getContabilidadeExtratoSugestoesCache(id, { ano: anoN });

    const temCache = !!(cachedPipe || cachedContas || cachedLanc || cachedMovs);
    const deveSinalizarIntegracao = view === 'integracoes' && (force || !cachedInteg);
    if (deveSinalizarIntegracao) {
      setIntegracaoConsulta({ chave: chaveIntegracao, carregando: true, erro: '' });
    }
    if (cachedPipe) setPipeline(cachedPipe);
    if (cachedContas) setContasBanco(cachedContas?.contas || []);
    if (cachedLanc) {
      setLancamentos(cachedLanc?.lancamentos || []);
      setModulosLanc(cachedLanc?.modulos || []);
    }
    if (cachedMovs) setMovimentos(cachedMovs?.movimentos || []);
    if (cachedExtResumo) setExtratoResumo(cachedExtResumo);
    if (cachedPlano) setPlanoContas(cachedPlano?.contas || []);
    if (cachedInteg) {
      setIntegracaoStatus(cachedInteg);
      setIntegracaoStatusChave(chaveIntegracao);
    }
    if (cachedSug) {
      const listaSug = Array.isArray(cachedSug) ? cachedSug : cachedSug?.sugestoes || [];
      setSugestoes(listaSug);
      setSugestaoEdits(() => {
        const next = {};
        for (const s of listaSug) {
          next[s.id] = {
            contaDebitoId: s.contaDebitoId ? String(s.contaDebitoId) : '',
            contaCreditoId: s.contaCreditoId ? String(s.contaCreditoId) : '',
          };
        }
        return next;
      });
    }

    if (showLoader && !temCache) setLoadingCentro(true);
    try {
      const reval = {
        pipe: (fresh) => { if (requestAtual()) setPipeline(fresh); },
        contas: (fresh) => { if (requestAtual()) setContasBanco(fresh?.contas || []); },
        lanc: (fresh) => {
          if (!requestAtual()) return;
          setLancamentos(fresh?.lancamentos || []);
          setModulosLanc(fresh?.modulos || []);
        },
        movs: (fresh) => { if (requestAtual()) setMovimentos(fresh?.movimentos || []); },
        extResumo: (fresh) => { if (requestAtual()) setExtratoResumo(fresh); },
        plano: (fresh) => { if (requestAtual()) setPlanoContas(fresh?.contas || []); },
        integ: (fresh) => {
          if (!requestAtual()) return;
          setIntegracaoStatus(fresh);
          setIntegracaoStatusChave(chaveIntegracao);
          setIntegracaoConsulta({ chave: chaveIntegracao, carregando: false, erro: '' });
        },
      };
      const requisicoes = [
        contabilService.getContabilidadePipeline(id, anoN, 12, { force, onRevalidate: reval.pipe }),
        contabilService.getContabilidadeContasBanco(id, { force, onRevalidate: reval.contas }),
        contabilService.getContabilidadeLancamentos(id, lancParams, { force, onRevalidate: reval.lanc }),
        contabilService.getContabilidadeExtratoMovimentos(id, movParams, { force, onRevalidate: reval.movs }),
        contabilService.getContabilidadeExtratoResumo(id, { ano: anoN }, { force, onRevalidate: reval.extResumo }),
        contabilService.getContabilidadePlanoContas(id, { force, onRevalidate: reval.plano }),
        contabilService.getContabilidadeIntegracaoStatus(id, { ano: anoN, mes: mesOperacao }, { force, onRevalidate: reval.integ }),
        contabilService.getContabilidadeExtratoSugestoes(id, { ano: anoN }, { force }),
        contabilService.getContabilidadeDre(id, { ano: anoN, mes: mesOperacao, formato: 'sintetico' }, { force }),
      ];

      // O cache geral da Contabilidade não prova que a matriz de Integrações
      // está pronta. Acompanhar especificamente a requisição de status evita
      // renderizar zeros provisórios enquanto as fontes ainda são agregadas.
      requisicoes[6]
        .then((fresh) => {
          if (!requestAtual()) return;
          setIntegracaoStatus(fresh);
          setIntegracaoStatusChave(chaveIntegracao);
          setIntegracaoConsulta({ chave: chaveIntegracao, carregando: false, erro: '' });
        })
        .catch((erro) => {
          if (!requestAtual()) return;
          setIntegracaoConsulta({
            chave: chaveIntegracao,
            carregando: false,
            erro: erro?.message || 'Não foi possível carregar as integrações.',
          });
        });

      // A tela inteira espera apenas os dados necessários à subaba aberta.
      // Consultas complementares continuam em paralelo e atualizam seus estados
      // quando prontas; integração/status não deve bloquear a Visão geral.
      const essenciaisPorView = {
        visao: [0, 2, 8],
        integracoes: [6],
        extratos: [1, 3, 4, 5, 7],
        lancamentos: [2, 5],
        conciliacao: [2, 3, 5],
        relatorios: [2, 5, 8],
        'plano-contas': [5],
        sped: [2, 5],
      };
      if (showLoader) {
        const essenciais = essenciaisPorView[view] || essenciaisPorView.visao;
        Promise.all(essenciais.map((indice) => requisicoes[indice]))
          .then(() => {
            if (requestAtual()) setLoadingCentro(false);
          })
          .catch(() => {
            // O catch principal apresenta o erro; aqui apenas libera o bloqueio.
            if (requestAtual()) setLoadingCentro(false);
          });
      }

      const [pipe, contas, lanc, movs, extResumo, plano, integ, sug, dreVisao] = await Promise.all(requisicoes);
      if (!requestAtual()) return;
      setPipeline(pipe);
      setContasBanco(contas?.contas || []);
      setLancamentos(lanc?.lancamentos || []);
      setModulosLanc(lanc?.modulos || []);
      setMovimentos(movs?.movimentos || []);
      setExtratoResumo(extResumo);
      setPlanoContas(plano?.contas || []);
      setIntegracaoStatus(integ);
      setVisaoDre(dreVisao);
      const listaSug = Array.isArray(sug) ? sug : sug?.sugestoes || [];
      setSugestoes(listaSug);
      setSugestaoEdits(() => {
        const next = {};
        for (const s of listaSug) {
          next[s.id] = {
            contaDebitoId: s.contaDebitoId ? String(s.contaDebitoId) : '',
            contaCreditoId: s.contaCreditoId ? String(s.contaCreditoId) : '',
          };
        }
        return next;
      });
    } catch (e) {
      if (requestAtual() && !temCache) {
        notificarToast(e.message || 'Erro ao carregar dados.', 'erro');
      }
    } finally {
      // A requisição mais nova sempre herda a responsabilidade de encerrar um
      // loader já aberto. Antes, uma reconsulta sem `showLoader` invalidava a
      // anterior e podia deixar a interface bloqueada para sempre.
      if (requestAtual()) setLoadingCentro(false);
    }
  }, [empresaId, ano, mesOperacao, lancVerTodos, extratoMesFiltro, lancBuscaAplicada, view]);

  useEffect(() => {
    const t = setTimeout(() => setLancBuscaAplicada(lancBusca.trim()), 400);
    return () => clearTimeout(t);
  }, [lancBusca]);

  useEffect(() => {
    setSugestaoEdits({});
    setLancVerTodos(false);
  }, [empresaId]);

  const prevEmpresaAno = useRef('');
  useEffect(() => {
    if (!empresaId) return;
    const chave = `${empresaId}|${ano}`;
    const showLoader = prevEmpresaAno.current !== chave;
    prevEmpresaAno.current = chave;
    carregarDados({ showLoader });
  }, [empresaId, ano, dataRefreshKey, carregarDados]);

  const runAcao = async (scope, fn, formatOk) => {
    setAcaoBusy(scope);
    try {
      const r = await fn();
      // A conclusão visual e o toast devem refletir o banco já relido. Sem
      // aguardar o refresh, a ação terminava mas a linha ainda parecia pendente.
      if (scope.startsWith('integ-')) {
        const statusAtualizado = await contabilService.getContabilidadeIntegracaoStatus(
          Number(empresaId),
          { ano: Number(ano), mes: mesOperacao },
          { force: true }
        );
        setIntegracaoStatus(statusAtualizado);
        // Os demais painéis atualizam em seguida; a matriz crítica já está
        // sincronizada antes de liberar o botão e anunciar a conclusão.
        bump();
      } else {
        await carregarDados({ force: true });
      }
      const mensagem = typeof formatOk === 'function' ? formatOk(r) : formatOk;
      if (mensagem) notificarToast(mensagem, 'sucesso');
    } catch (e) {
      notificarToast(e.message || 'Operação falhou.', 'erro');
    } finally {
      setAcaoBusy(null);
    }
  };

  const mesCompetenciaChips = (maxMes = 12, opts = {}) => {
    if (embedded) {
      if (opts.comTodos) {
        return (
          <div className="ctb-embedded-scope">
            <button
              type="button"
              className={`fis-btn fis-btn--sm${opts.todosAtivo ? '' : ' fis-btn--ghost'}`}
              onClick={() => opts.onTodos?.(!opts.todosAtivo)}
            >
              {opts.todosAtivo ? 'Filtrar um mês' : `Ver todo ${ano}`}
            </button>
          </div>
        );
      }
      return null;
    }
    const { comTodos = false, todosAtivo = false, onTodos } = opts;
    return (
    <div className="ctb-extrato-meses">
      <span className="ctb-mes-comp-label">Competência:</span>
      {Array.from({ length: maxMes }, (_, i) => i + 1).map((m) => {
        const st = mesPipeline(pipeline, m);
        const fechado = st.etapas?.includes('fechar');
        const ativo = !todosAtivo && mesOperacao === m;
        return (
          <button
            key={m}
            type="button"
            className={`ctb-extrato-mes-chip${ativo ? ' ctb-extrato-mes-chip--ativo' : ''}${fechado ? ' ctb-extrato-mes-chip--fechado' : ''}`}
            onClick={() => {
              if (onTodos) onTodos(false);
              setMesOperacao(m);
            }}
            title={fechado ? 'Mês fechado' : 'Selecionar competência'}
          >
            {MESES_CURTOS[m - 1]}{fechado ? ' ✓' : ''}
          </button>
        );
      })}
      {comTodos ? (
        <button
          type="button"
          className={`ctb-extrato-mes-chip${todosAtivo ? ' ctb-extrato-mes-chip--ativo' : ''}`}
          onClick={() => onTodos?.(true)}
        >
          Todos
        </button>
      ) : null}
    </div>
    );
  };

  const recarregarExtrato = () => bump();

  // Recarrega só o extrato (movimentos + resumo + sugestões) forçando dados frescos,
  // sem passar pelo cache — usado no polling da classificação ao vivo.
  const recarregarExtratoLive = useCallback(async () => {
    if (!empresaId) return;
    const id = Number(empresaId);
    const anoN = Number(ano);
    const mesExtrato = extratoMesFiltro === 'todos' ? 'todos' : Number(extratoMesFiltro);
    const movParams = { ano: anoN, mes: mesExtrato, todos: extratoMesFiltro === 'todos' };
    try {
      const [movs, extResumo, sug] = await Promise.all([
        contabilService.getContabilidadeExtratoMovimentos(id, movParams, { force: true }),
        contabilService.getContabilidadeExtratoResumo(id, { ano: anoN }, { force: true }),
        contabilService.getContabilidadeExtratoSugestoes(id, { ano: anoN }, { force: true }),
      ]);
      setMovimentos(movs?.movimentos || []);
      setExtratoResumo(extResumo);
      const listaSug = Array.isArray(sug) ? sug : sug?.sugestoes || [];
      setSugestoes(listaSug);
    } catch { /* transitório — próximo tick tenta de novo */ }
  }, [empresaId, ano, extratoMesFiltro]);

  const pararPollingClassif = useCallback(() => {
    if (classifPollRef.current) {
      clearInterval(classifPollRef.current);
      classifPollRef.current = null;
    }
  }, []);

  const iniciarClassificacaoLive = useCallback(async () => {
    if (!empresaId) return;
    setExtratoSelecionados([]);
    setContaLotePorBloco({});
    try {
      const inicial = await contabilService.iniciarContabilidadeExtratoClassificacao(Number(empresaId), { ano: Number(ano) });
      setClassifJob(inicial);
      pararPollingClassif();
      classifPollRef.current = setInterval(async () => {
        try {
          const prog = await contabilService.progressoContabilidadeExtratoClassificacao(Number(empresaId));
          setClassifJob(prog);
          await recarregarExtratoLive();
          if (!prog.rodando) {
            pararPollingClassif();
            notificarToast(
              prog.fase === 'erro'
                ? (prog.erro || 'A classificação automática terminou com erro.')
                : 'Classificação automática concluída.',
              prog.fase === 'erro' ? 'erro' : 'sucesso'
            );
            bump();
          }
        } catch { /* ignora tick com falha */ }
      }, 1600);
    } catch (err) {
      notificarToast(err.message || 'Falha ao iniciar classificação.', 'erro');
    }
  }, [empresaId, ano, bump, pararPollingClassif, recarregarExtratoLive]);

  const handlePararClassif = async () => {
    try {
      const st = await contabilService.pararContabilidadeExtratoClassificacao(Number(empresaId));
      setClassifJob(st);
      notificarToast('Classificação interrompida. O progresso já realizado foi preservado.');
    } catch (err) {
      notificarToast(err.message || 'Falha ao parar.', 'erro');
    }
  };

  // Limpa o polling ao desmontar ou trocar de empresa.
  useEffect(() => () => pararPollingClassif(), [pararPollingClassif]);
  useEffect(() => {
    pararPollingClassif();
    setClassifJob(null);
    setExtratoSelecionados([]);
  }, [empresaId, pararPollingClassif]);

  // Se a página for recarregada durante um job, reconecta ao progresso em vez
  // de parecer travada enquanto o backend continua trabalhando.
  useEffect(() => {
    if (!empresaId) return undefined;
    let cancelado = false;
    const reconectar = async () => {
      try {
        const st = await contabilService.progressoContabilidadeExtratoClassificacao(Number(empresaId));
        if (cancelado) return;
        setClassifJob(st);
        if (!st?.rodando) return;
        pararPollingClassif();
        classifPollRef.current = setInterval(async () => {
          try {
            const prog = await contabilService.progressoContabilidadeExtratoClassificacao(Number(empresaId));
            if (cancelado) return;
            setClassifJob(prog);
            await recarregarExtratoLive();
            if (!prog.rodando) { pararPollingClassif(); bump(); }
          } catch { /* o próximo tick tenta novamente */ }
        }, 1600);
      } catch { /* sem job ou backend reiniciando */ }
    };
    reconectar();
    return () => { cancelado = true; };
  }, [empresaId, ano, bump, pararPollingClassif, recarregarExtratoLive]);

  const handleImportOfx = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !empresaId) return;
    setImportOfx({
      status: 'loading',
      progress: 8,
      phase: `Lendo ${file.name}…`,
      inseridos: 0,
      duplicados: 0,
      arquivoNome: file.name,
      periodoLabel: '',
      anos: [],
      totalArquivo: 0,
    });
    try {
      const formato = String(file.name.split('.').pop() || '').toLowerCase();
      const ehOfx = formato === 'ofx';
      const conteudo = ehOfx ? await file.text() : null;
      const conteudoBase64 = ehOfx ? null : await arquivoParaBase64(file);
      const periodoLocal = ehOfx ? peekPeriodoOfx(conteudo) : null;
      const periodoLabel = formatarPeriodoOfx(periodoLocal);
      const anosLocal = periodoLocal?.anos || [];
      const anoAlvo = anoPrincipalDoOfx(periodoLocal);
      const totalArquivo = periodoLocal?.totalArquivo || 0;
      if (anoAlvo) setAno(String(anoAlvo));
      setExtratoMesFiltro('todos');
      setImportOfx({
        status: 'loading',
        progress: 42,
        phase: periodoLabel ? `Importando ${periodoLabel}…` : 'Parseando movimentos…',
        inseridos: 0,
        duplicados: 0,
        arquivoNome: file.name,
        periodoLabel,
        anos: anosLocal,
        totalArquivo,
      });
      const r = await contabilService.importarContabilidadeExtrato(Number(empresaId), {
        contaBancariaId: contaImportId,
        conteudo,
        conteudoBase64,
        arquivoNome: file.name,
        formato,
      });
      const periodoSrv = r.periodo || periodoLocal;
      const labelSrv = formatarPeriodoOfx(periodoSrv) || periodoLabel;
      const anosSrv = periodoSrv?.anos?.length ? periodoSrv.anos : anosLocal;
      const anoFinal = anoPrincipalDoOfx(periodoSrv) || anoAlvo;
      if (anoFinal) setAno(String(anoFinal));
      setImportOfx((s) => ({
        ...s,
        progress: 82,
        phase: labelSrv ? `Atualizando ${labelSrv}…` : 'Atualizando lista…',
        periodoLabel: labelSrv,
        anos: anosSrv,
        totalArquivo: r.totalParseados || s.totalArquivo,
      }));
      await recarregarExtrato();
      setImportOfx({
        status: 'done',
        progress: 100,
        phase: '',
        inseridos: r.inseridos || 0,
        duplicados: r.duplicados || 0,
        arquivoNome: file.name,
        periodoLabel: labelSrv,
        anos: anosSrv,
        totalArquivo: r.totalParseados || totalArquivo,
        lancamentosGerados: r.lancamentosGerados || 0,
        totalSugeridos: r.totalSugeridos || 0,
      });
      notificarToast(
        `Extrato importado: ${Number(r.inseridos || 0).toLocaleString('pt-BR')} movimento(s) novo(s)`
          + (r.duplicados ? ` · ${Number(r.duplicados).toLocaleString('pt-BR')} duplicado(s) ignorado(s).` : '.')
      );
      // Importar é só importar. A classificação virou um passo do
      // contador — botão «Classificar» — em vez de disparar sozinha no fim do
      // upload, quando ninguém pediu e ninguém sabia o que estava rodando.
    } catch (err) {
      setImportOfx(IMPORT_OFX_IDLE);
      notificarToast(err.message || 'Falha ao importar o extrato.', 'erro');
    } finally {
      e.target.value = '';
      setContaImportId(null);
    }
  };

  const handleProcessarPendentes = async () => {
    if (!empresaId || extratoBusy) return;
    setProcessarLanc({
      status: 'loading',
      progress: 15,
      phase: 'Gerando lançamentos confirmados…',
      lancamentosGerados: 0,
      totalSugeridos: 0,
      receitaSemNota: 0,
    });
    try {
      setProcessarLanc((s) => ({ ...s, progress: 45, phase: 'Postando no razão…' }));
      const r = await contabilService.gerarLancamentosContabilidadeExtrato(Number(empresaId), { ano: Number(ano) });
      setProcessarLanc((s) => ({ ...s, progress: 85, phase: 'Atualizando relatórios…' }));
      bump();
      setProcessarLanc({
        status: 'done',
        progress: 100,
        phase: '',
        lancamentosGerados: r.lancamentosGerados || 0,
        totalSugeridos: r.totalSugeridos || 0,
        receitaSemNota: r.receitaSemNota || 0,
      });
      notificarToast(
        `${Number(r.lancamentosGerados || 0).toLocaleString('pt-BR')} lançamento(s) gerado(s) a partir do extrato.`
      );
    } catch (err) {
      setProcessarLanc(PROCESSAR_LANC_IDLE);
      notificarToast(err.message || 'Falha ao gerar lançamentos do extrato.', 'erro');
    }
  };

  const handleConfirmarSugestao = async (movId) => {
    const ed = sugestaoEdits[movId] || {};
    try {
      await contabilService.confirmarContabilidadeExtratoSugestao(Number(empresaId), movId, {
        contaDebitoId: ed.contaDebitoId ? Number(ed.contaDebitoId) : undefined,
        contaCreditoId: ed.contaCreditoId ? Number(ed.contaCreditoId) : undefined,
      });
      setExtratoSelecionados((atual) => atual.filter((id) => id !== Number(movId)));
      notificarToast('Classificação confirmada.');
      bump();
    } catch (err) {
      notificarToast(err.message || 'Falha ao confirmar.', 'erro');
    }
  };

  const handleConfirmarTodasSugestoes = async () => {
    if (!sugestoes.length || extratoBusy || loteBusy) return;
    setLoteBusy(true);
    try {
      await contabilService.confirmarTodasContabilidadeExtratoSugestoes(Number(empresaId), { ano: Number(ano) });
      setExtratoSelecionados([]);
      notificarToast(`${sugestoes.length.toLocaleString('pt-BR')} classificação(ões) confirmada(s).`);
      bump();
    } catch (err) {
      notificarToast(err.message || 'Falha ao aprovar todos.', 'erro');
    } finally {
      setLoteBusy(false);
    }
  };

  const alternarExtratoSelecionado = (movId, marcado) => {
    setExtratoSelecionados((atual) => {
      const ids = new Set(atual);
      if (marcado) ids.add(Number(movId)); else ids.delete(Number(movId));
      return [...ids];
    });
  };

  const executarLoteExtrato = async (acao, opcoes = {}) => {
    const movimentoIds = opcoes.movimentoIds || extratoSelecionados;
    const contaId = opcoes.contaId || '';
    if (!movimentoIds.length || loteBusy) return;
    setLoteBusy(true);
    try {
      if (acao === 'aplicar' || acao === 'aplicar-confirmar') {
        if (!contaId) throw new Error('Escolha a conta que será aplicada ao lote.');
        await contabilService.aplicarContaContabilidadeExtratoSelecionados(Number(empresaId), {
          movimentoIds,
          contaClassificacaoId: Number(contaId),
          confirmar: acao === 'aplicar-confirmar',
        });
      } else if (acao === 'confirmar') {
        const overrides = Object.fromEntries(movimentoIds.map((id) => [id, sugestaoEdits[id] || {}]));
        await contabilService.confirmarContabilidadeExtratoSelecionados(Number(empresaId), {
          movimentoIds, overrides,
        });
      } else if (acao === 'excluir-valuation') {
        await contabilService.definirValuationContabilidadeExtratoSelecionados(Number(empresaId), {
          movimentoIds, incluirValuation: false,
        });
      }
      const processados = new Set(movimentoIds.map(Number));
      setExtratoSelecionados((atual) => atual.filter((id) => !processados.has(Number(id))));
      if (opcoes.loteChave) {
        setContaLotePorBloco((atual) => ({ ...atual, [opcoes.loteChave]: '' }));
      }
      notificarToast(`${movimentoIds.length.toLocaleString('pt-BR')} item(ns) processado(s).`);
      bump();
    } catch (err) {
      notificarToast(err.message || 'Falha ao processar os selecionados.', 'erro');
    } finally {
      setLoteBusy(false);
    }
  };

  const abrirImportOfx = (contaId = null) => {
    setContaImportId(contaId);
    fileInputRef.current?.click();
  };

  const labelBtn = (scope, label) => (acaoBusy === scope ? 'Processando…' : label);

  const handleFecharMes = () => runAcao(
    'visao-fechar',
    () => contabilService.fecharContabilidadePeriodo(Number(empresaId), { ano: Number(ano), mes: mesOperacao }),
    (r) => `${MESES_CURTOS[r.mes - 1]}/${r.ano} fechado.`
  );

  const periodoIntegracao = integModo === 'ano' ? 'todos' : mesOperacao;
  const labelPeriodoIntegracao = integModo === 'ano'
    ? `ano ${ano}`
    : `${MESES_CURTOS[mesOperacao - 1]}/${ano}`;

  /** Resumo curto de um passo do fluxo, para a linha do log. */
  const resumoPasso = (r = {}) => {
    const partes = [];
    const ger = r.gerados ?? r.lancamentosGerados ?? r.lancamentosReceita ?? r.lancamentosEntrada;
    if (ger != null && ger > 0) partes.push(`${ger} lançamento(s)`);
    if (r.corrigidos > 0) partes.push(`${r.corrigidos} corrigido(s)`);
    if (r.removidos > 0) partes.push(`${r.removidos} removido(s)`);
    if (r.conciliados > 0) partes.push(`${r.conciliados} conciliado(s)`);
    if (r.classificados > 0) partes.push(`${r.classificados} classificado(s)`);
    if (!partes.length && r.motivo) return r.motivo;
    if (!partes.length && r.ignorados > 0) return `${r.ignorados} já no razão`;
    return partes.join(' · ') || 'nada a fazer';
  };

  /**
   * Fluxo com acompanhamento: cada passo aparece no card assim que termina.
   * A barra mede passos concluídos — não é tempo estimado.
   */
  const handleFluxoStream = useCallback(async () => {
    if (fluxoProgresso?.rodando) return;
    setFluxoProgresso({ rodando: true, passos: [], indice: 0, total: 0, erro: null });
    try {
      await contabilService.executarContabilidadeFluxoStream(
        Number(empresaId),
        { ano: Number(ano), mes: mesOperacao },
        (evento) => {
          if (evento.tipo === 'inicio') {
            setFluxoProgresso({
              rodando: true,
              indice: 0,
              total: evento.passos.length,
              erro: null,
              passos: evento.passos.map((p) => ({ ...p, status: 'pendente', resumo: null })),
            });
          } else if (evento.tipo === 'passo') {
            setFluxoProgresso((prev) => ({
              ...prev,
              indice: evento.indice,
              total: evento.total,
              passos: (prev?.passos || []).map((p) =>
                p.passo === evento.passo
                  ? { ...p, status: 'ok', resumo: resumoPasso(evento.resultado) }
                  : p
              ),
            }));
          }
        }
      );
      setFluxoProgresso((prev) => ({ ...prev, rodando: false, concluido: true }));
      bump();
    } catch (err) {
      setFluxoProgresso((prev) => ({
        ...prev,
        rodando: false,
        erro: err?.message || 'Falha ao executar o fluxo.',
      }));
    }
  }, [empresaId, ano, mesOperacao, fluxoProgresso?.rodando, bump]);

  const handleFluxoCompleto = (scope = 'visao-fluxo') => runAcao(
    scope,
    () => contabilService.executarContabilidadeFluxoCompleto(Number(empresaId), {
      ano: Number(ano),
      mes: scope === 'visao-fluxo' ? mesOperacao : periodoIntegracao,
    }),
    (r) => {
      const fiscal = r.etapas?.find((e) => e.passo === 'fiscal');
      const ext = r.etapas?.find((e) => e.passo === 'extrato_lancar');
      const rotulo = scope === 'visao-fluxo' ? `${MESES_CURTOS[mesOperacao - 1]}/${ano}` : labelPeriodoIntegracao;
      return `Fluxo ${rotulo} concluído.${ext?.lancamentosGerados != null ? ` ${ext.lancamentosGerados} lanç. extrato.` : ''}${fiscal?.motivo ? ` ${fiscal.motivo}` : ''}`;
    }
  );

  const scopeNotaFonte = (sentido, fonte, periodo) => `integ-${sentido}-${fonte}-${periodo}`;

  const handleImportNotaFonte = (sentido, fonte, periodo = 'mes') => {
    const scope = scopeNotaFonte(sentido, fonte, periodo);
    return runAcao(
      scope,
      () => contabilService.importarContabilidadeNotasPorFonte(Number(empresaId), {
        ano: Number(ano),
        mes: periodo === 'ano' ? 'todos' : mesOperacao,
        sentido,
        fonte,
      }),
      (r) => {
        const nome = sentido === 'emitida' ? 'Saídas' : 'Entradas';
        const documentos = r.notas ?? 0;
        const gerados = r.gerados ?? 0;
        const duplicados = r.duplicadosDocumento ?? 0;
        return `${nome} · ${fonte.toUpperCase()}: ${documentos} documento(s), ${gerados} lançamento(s), ${formatMoeda(r.valorDocumentos || 0)}${duplicados ? ` · ${duplicados} duplicidade(s) contida(s)` : ''}.`;
      }
    );
  };

  const scopeAuditoriaFonte = (fonte, periodo) => `integ-aud-${fonte}-${periodo}`;

  const handleImportAuditoria = (fonte, periodo = 'mes') => {
    const scope = scopeAuditoriaFonte(fonte, periodo);
    return runAcao(
      scope,
      () => contabilService.importarContabilidadeAuditoria(Number(empresaId), {
        ano: Number(ano),
        mes: periodo === 'ano' ? 'todos' : mesOperacao,
        fonte,
      }),
      (r) => {
        if (fonte === 'prolabore') {
          const meses = r.porMes || [r];
          const patronais = meses.filter(m => m.patronal?.documentado);
          const pendentes = meses.filter(m => m.documentosValidos > 0 && !m.patronal?.documentado).length;
          if (!r.documentosValidos && !patronais.length) return 'Nenhum lançamento: sem fonte documental vinculada ao período.';
          return `${r.gerados || 0} lançamento(s) novo(s), ${r.corrigidos || 0} corrigido(s). Pró-labore bruto ${formatMoeda(r.valorDocumentado || 0)}; patronal documentado ${formatMoeda(patronais.reduce((s, m) => s + m.patronal.valor, 0))}.${pendentes ? ` ${pendentes} mês(es) com patronal pendente de documento.` : ''} Sem baixa de pagamento.`;
        }
        if (r.periodo === 'ano') {
          return `Auditoria ${ano}: ${r.documentosValidos ?? 0} documento(s) válido(s), ${r.gerados ?? 0} lançamento(s), ${formatMoeda(r.valorDocumentado || 0)}.`;
        }
        if (fonte === 'completa') {
          const avisos = (r.etapas || []).filter((item) => item.motivo).map((item) => item.motivo);
          return `Auditoria completa: ${r.gerados ?? 0} lançamento(s), ${formatMoeda(r.valorDocumentado || 0)}${avisos.length ? ` · ${avisos.join(' ')}` : ''}`;
        }
        if (fonte === 'pgdas' || fonte === 'das_guia') {
          const origem = fonte === 'pgdas' ? 'PGDAS local' : 'guia da Auditoria';
          return r.motivo || `DAS da ${origem}: ${r.gerados ?? 0} lançamento(s), ${formatMoeda(r.valor || 0)}.`;
        }
        return r.motivo || `${r.documentosValidos ?? r.registros ?? 0} documento(s), ${r.gerados ?? 0} lançamento(s), ${formatMoeda(r.valorDocumentado || r.valor || 0)}.`;
      }
    );
  };

  const handleFluxoDocumental = (periodo = 'mes') => runAcao(
    `integ-documental-${periodo}`,
    () => contabilService.executarContabilidadeFluxoDocumental(Number(empresaId), {
      ano: Number(ano),
      mes: periodo === 'ano' ? 'todos' : mesOperacao,
    }),
    (r) => `Fluxo documental concluído: ${r.gerados ?? 0} lançamento(s) novo(s) e ${r.corrigidos ?? 0} correção(ões) auditável(is).`
  );

  const handleImportDasEstimado = (periodo = 'mes') => runAcao(
    periodo === 'ano' ? 'integ-das-est-ano' : 'integ-das-est',
    () => contabilService.importarContabilidadeDasEstimado(
      Number(empresaId),
      { ano: Number(ano), mes: periodo === 'ano' ? 'todos' : mesOperacao }
    ),
    (r) => {
      const usaBaseDemo = r.fontesBase?.includes('demo')
        || r.porMes?.some((item) => item?.fontesBase?.includes('demo'));
      const base = usaBaseDemo
        ? 'Simulação local da demonstração'
        : 'Estimativa XML + SIEG';
      return `${base} concluída: ${r.documentosConsiderados ?? 0} documento(s), ${r.duplicidadesContidas ?? 0} duplicidade(s) contida(s), ${formatMoeda(r.dasEstimado || 0)} de DAS estimado · ${r.gerados ?? 0} provisão(ões).${r.motivo ? ` ${r.motivo}` : ''}`;
    }
  );

  const handleImportFiscal = () => runAcao(
    'integ-fiscal-lp',
    () => contabilService.importarContabilidadeFiscal(
      Number(empresaId),
      { ano: Number(ano), mes: integModo === 'ano' ? 'todos' : mesOperacao }
    ),
    (r) => r.motivo || `Apuração do Lucro Presumido: ${r.gerados ?? 0} novo(s), ${r.substituidos ?? 0} corrigido(s), ${r.estornados ?? 0} estornado(s), ${r.ignorados ?? 0} já existente(s).`
  );

  const handleImportProlaboreConfigurado = (periodo = 'mes') => runAcao(
    periodo === 'ano' ? 'integ-prolabore-config-ano' : 'integ-prolabore-config',
    () => contabilService.importarContabilidadeProlaboreConfigurado(
      Number(empresaId),
      { ano: Number(ano), mes: periodo === 'ano' ? 'todos' : mesOperacao }
    ),
    (r) => `Pró-labore de Configurações: ${r.gerados ?? 0} provisão(ões), ${formatMoeda(r.valor || 0)}.${r.motivo ? ` ${r.motivo}` : ''}`
  );

  const abrirDespesaFixa = () => {
    setDespesaFixaForm({
      nome: '',
      valor: '',
      referencialDespesa: '4.02.02.04.19',
      inicioCompetencia: `${ano}-${String(mesOperacao).padStart(2, '0')}`,
      fimCompetencia: '',
      diaVencimento: '',
    });
    setDespesaFixaModal(true);
  };

  const salvarDespesaFixa = async () => {
    setAcaoBusy('despesa-fixa-cadastrar');
    try {
      await contabilService.cadastrarContabilidadeDespesaFixa(Number(empresaId), despesaFixaForm);
      setDespesaFixaModal(false);
      notificarToast('Despesa fixa cadastrada. A provisão já está disponível no card.', 'sucesso');
      await carregarDados({ force: true, showLoader: false });
    } catch (err) {
      notificarToast(err.message || 'Não foi possível cadastrar a despesa fixa.', 'erro');
    } finally {
      setAcaoBusy(null);
    }
  };

  const handleProvisionarDespesaFixa = (item) => runAcao(
    `despesa-fixa-${item.chave}-${item.competencia}`,
    () => contabilService.provisionarContabilidadeDespesaFixa(Number(empresaId), {
      ano: Number(item.competencia.slice(0, 4)),
      mes: Number(item.competencia.slice(4, 6)),
      chave: item.chave,
    }),
    (r) => r.criado
      ? `Provisão de ${formatMoeda(r.valor)} criada. O pagamento permanece pendente.`
      : r.atualizado
        ? `Provisão atualizada para ${formatMoeda(r.valor)}.`
        : 'A provisão já estava correta.'
  );

  const handleConciliar = () => runAcao(
    'conciliacao',
    () => contabilService.conciliarContabilidade(Number(empresaId), { ano: Number(ano), mes: mesOperacao }),
    (r) => `Conciliados ${r.conciliados} movimento(s) em ${MESES_CURTOS[mesOperacao - 1]}/${ano}.`
  );

  // Inclui também as contas oficiais ainda não materializadas. Ao escolhê-las,
  // o seletor abre a conta SPED na empresa e recebe o id real para o lançamento.
  const contasSelecionaveis = planoContas.filter((c) => c.analitica);
  const idsContaBanco = new Set(
    contasBanco.flatMap((c) => [c.conta_plano_id, c.contaPlanoId].filter(Boolean).map(Number))
  );
  const contasClassificacao = contasSelecionaveis.filter((c) => !isContaBancoPlano(c, idsContaBanco));

  /**
   * Sai do seletor sem perder o contexto: abre o cadastro global do plano e
   * leva junto o texto que o contador já digitou. A conta pai continua sendo
   * uma decisão explícita — não presumimos o grupo contábil de uma conta nova.
   */
  const abrirCadastroContaPeloSeletor = useCallback(({ termo = '' } = {}) => {
    const descricao = String(termo || '').trim();
    navegarView('plano-contas');
    setPlanoBusca('');
    setPlanoErro('');
    setShowContaForm(true);
    setContaForm((atual) => ({ ...atual, descricao }));
    notificarToast(
      descricao
        ? `Nome “${descricao}” preenchido. Escolha a conta SPED pai e salve.`
        : 'Escolha a conta SPED pai e informe o nome da nova subconta.',
      'sucesso'
    );
  }, []);

  // Trocou empresa/período: o que estava aberto não vale mais.
  useEffect(() => {
    setOrigemAbertaId(null);
    setOrigemPorLanc({});
    setOrigemErro('');
    setModuloFiltro('todos');
  }, [empresaId, ano, mesOperacao, lancVerTodos]);

  /** Busca livre sobre descrição, conta sugerida e valor do movimento. */
  const filtrarMovimentos = useCallback((lista, termo) => {
    const t = String(termo || '').trim().toLowerCase();
    if (!t) return lista;
    return lista.filter((m) => {
      const campos = [
        m.descricaoSimples, m.descricao, m.motivo,
        m.debito, m.credito, m.contaSugerida,
        m.valor != null ? String(m.valor) : '',
        m.valor != null ? formatMoeda(m.valor) : '',
      ];
      return campos.some((c) => String(c || '').toLowerCase().includes(t));
    });
  }, []);

  // Sugestões e pendentes podem vir nas duas respostas da API. O Map mantém
  // uma linha por movimento e prefere a versão rica da sugestão, com conta,
  // confiança e motivo prontos para edição.
  const itensRevisaoTodos = useMemo(() => {
    const porId = new Map();
    movimentos
      .filter((m) => m.status === 'pendente' || m.status === 'sugerido')
      .forEach((m) => porId.set(Number(m.id), m));
    sugestoes.forEach((m) => porId.set(Number(m.id), m));
    return [...porId.values()];
  }, [movimentos, sugestoes]);

  const itensRevisao = useMemo(
    () => filtrarMovimentos(itensRevisaoTodos, buscaRevisao),
    [itensRevisaoTodos, buscaRevisao, filtrarMovimentos]
  );

  const resumoRevisao = useMemo(() => {
    const idsSugeridos = new Set(sugestoes.map((m) => Number(m.id)));
    return itensRevisaoTodos.reduce((acc, m) => {
      if (idsSugeridos.has(Number(m.id))) acc.sugeridos += 1;
      else acc.semConta += 1;
      return acc;
    }, { sugeridos: 0, semConta: 0 });
  }, [itensRevisaoTodos, sugestoes]);
  /** Índice do plano por id — evita varredura linear por linha renderizada. */
  const planoPorId = useMemo(
    () => new Map((planoContas || []).filter((c) => c.id != null).map((c) => [Number(c.id), c])),
    [planoContas]
  );

  const movConciliacaoVisiveis = useMemo(
    () => filtrarMovimentos(movimentos, buscaConciliacao),
    [movimentos, buscaConciliacao, filtrarMovimentos]
  );

  /**
   * A seleção pertence ao bloco que está sendo revisado. Sem esse recorte, o
   * checkbox global misturava pré-classificados, dúvidas e pendentes e fazia
   * uma única confirmação parecer uma operação sobre o extrato inteiro.
   */
  const barraLoteExtrato = (loteChave, { idsDoBloco, idsVisiveis }) => {
    const idsBloco = new Set(idsDoBloco.map(Number));
    const selecionados = extratoSelecionados.filter((id) => idsBloco.has(Number(id)));
    const selecionadosSet = new Set(selecionados.map(Number));
    const todosVisiveisMarcados = idsVisiveis.length > 0
      && idsVisiveis.every((id) => selecionadosSet.has(Number(id)));
    const contaId = contaLotePorBloco[loteChave] || '';

    const alternarVisiveis = (marcado) => {
      const idsPagina = new Set(idsVisiveis.map(Number));
      setExtratoSelecionados((atual) => {
        const proximo = new Set(atual.map(Number));
        idsPagina.forEach((id) => (marcado ? proximo.add(id) : proximo.delete(id)));
        return [...proximo];
      });
    };

    return (
      <div className={`ctb-extrato-lote${selecionados.length ? ' ctb-extrato-lote--ativo' : ''}`}>
        <label className="ctb-extrato-lote__marcar">
          <input
            type="checkbox"
            checked={todosVisiveisMarcados}
            onChange={(e) => alternarVisiveis(e.target.checked)}
          />
          Selecionar os {idsVisiveis.length} exibidos
        </label>
        {selecionados.length > 0 ? (
          <>
            <strong>{selecionados.length} selecionado(s) neste grupo</strong>
            <span className="ctb-extrato-lote__explica">
              Confirme as contas atuais ou escolha uma conta única para todo o lote.
            </span>
            <div className="ctb-extrato-lote__conta">
              <SeletorConta
                valor={contaId}
                contas={contasClassificacao}
                contaPorId={planoPorId}
                placeholder="Trocar a conta de todo o lote (opcional)…"
                onChange={(valor) => setContaLotePorBloco((atual) => ({ ...atual, [loteChave]: valor }))}
                onCriarConta={abrirCadastroContaPeloSeletor}
                onAtivarContaSped={materializarContaSped}
              />
            </div>
            <button
              type="button"
              className="fis-btn fis-btn--sm fis-btn--primary"
              disabled={loteBusy}
              onClick={() => executarLoteExtrato(contaId ? 'aplicar-confirmar' : 'confirmar', {
                movimentoIds: selecionados,
                contaId,
                loteChave,
              })}
            >
              {contaId ? 'Trocar conta e confirmar' : 'Confirmar selecionados'}
            </button>
            <button
              type="button"
              className="fis-btn fis-btn--sm fis-btn--ghost"
              disabled={loteBusy}
              onClick={() => {
                const retirar = new Set(selecionados.map(Number));
                setExtratoSelecionados((atual) => atual.filter((id) => !retirar.has(Number(id))));
              }}
            >
              Limpar seleção
            </button>
          </>
        ) : (
          <span className="ctb-extrato-lote__vazio">Marque somente as linhas que deseja revisar em lote.</span>
        )}
      </div>
    );
  };

  /**
   * Cartão editável do Importador — «Sugeridos» e «A confirmar».
   *
   * Os dois blocos são o mesmo gesto: olhar a linha do banco, escolher a conta
   * da contrapartida e confirmar. Um já vem com palpite, o outro não. Uma
   * função só garante que a linha tenha a mesma altura e o mesmo alinhamento
   * nos dois — antes cada bloco tinha o seu grid e os cartões não batiam.
   */
  const cardExtratoEditavel = (m) => {
    const ed = sugestaoEdits[m.id] || {};
    const lados = resolverLadosSugestao(m, ed, planoPorId, idsContaBanco);
    const banco = lados?.banco ? labelContaAnalitica(lados.banco) : null;
    const semNota = String(m.motivo || '').toLowerCase().includes('sem nota');
    const editar = (campo, v) => setSugestaoEdits({
      ...sugestaoEdits,
      [m.id]: { ...ed, [campo]: v },
    });
    const selecionado = extratoSelecionados.includes(Number(m.id));
    const debitoConta = lados?.banco && lados.classificacaoField === 'contaCreditoId'
      ? lados.banco : lados?.classificacao;
    const creditoConta = lados?.banco && lados.classificacaoField === 'contaDebitoId'
      ? lados.banco : lados?.classificacao;
    const celulaConta = (field, conta, fixa) => (
      <span className="ctb-card__editor">
        {fixa ? (
          <ContaCard nome={conta?.descricao} codigo={conta?.codigo} />
        ) : (
          <SeletorConta
            valor={ed[field] || String(conta?.id || '')}
            contas={contasClassificacao}
            contaPorId={planoPorId}
            placeholder={field === 'contaDebitoId' ? 'Débito…' : 'Crédito…'}
            onChange={(v) => editar(field, v)}
            onCriarConta={abrirCadastroContaPeloSeletor}
            onAtivarContaSped={materializarContaSped}
          />
        )}
      </span>
    );
    return (
      <CardLancamento
        key={m.id}
        data={(
          <span className="ctb-extrato-selecao-data">
            <input
              type="checkbox"
              checked={selecionado}
              aria-label={`Selecionar movimento ${m.id}`}
              onChange={(e) => alternarExtratoSelecionado(m.id, e.target.checked)}
            />
            {formatDataBadge(m.data)}
          </span>
        )}
        dataTitulo={String(m.data).slice(0, 10)}
        titulo={m.descricaoSimples || m.descricao}
        subtitulo={banco ? <span className="ctb-card__sub-nome">{banco}</span> : null}
        selo={semNota ? <span className="ctb-selo ctb-selo--alerta">sem nota</span> : null}
        colunas={[
          <Fragment key="debito">{celulaConta('contaDebitoId', debitoConta, lados?.classificacaoField === 'contaCreditoId')}</Fragment>,
          <Fragment key="credito">{celulaConta('contaCreditoId', creditoConta, lados?.classificacaoField === 'contaDebitoId')}</Fragment>,
          // O motivo é nota de rodapé, não parágrafo: duas linhas e reticências,
          // texto inteiro no `title`. Solto, ele esticava o cartão para cinco.
          <span key="motivo" className="ctb-card__motivo" title={m.motivo || undefined}>
            <span className={`ctb-sugestao-motivo${semNota ? ' ctb-sugestao-motivo--warn' : ''}`}>
              {m.motivo || 'Conferir'}
            </span>
            {m.confianca != null && (
              <span className={`ctb-conf ctb-conf--${confiancaFaixa(m.confianca)}`}>{m.confianca}%</span>
            )}
          </span>,
        ]}
        valor={formatMoeda(m.valor)}
        natureza={m.tipo === 'C' ? 'entrada' : 'saida'}
        clicavel={false}
        gridColunas={COLUNAS_EXTRATO}
        acao={(
          <button
            type="button"
            className="fis-btn fis-btn--sm"
            disabled={extratoBusy}
            onClick={() => handleConfirmarSugestao(m.id)}
          >
            Confirmar
          </button>
        )}
      />
    );
  };

  const lancamentosVisiveis = useMemo(
    () => (moduloFiltro === 'todos' ? lancamentos : lancamentos.filter((l) => l.modulo === moduloFiltro)),
    [lancamentos, moduloFiltro]
  );
  const pendenciasPagamento = useMemo(
    () => lancamentos.filter((l) => l.pagavel && !l.pago),
    [lancamentos]
  );

  /** Abre/fecha a auditoria da linha; busca uma vez e reaproveita. */
  const alternarOrigemLancamento = useCallback(async (lancamentoId) => {
    if (origemAbertaId === lancamentoId) {
      setOrigemAbertaId(null);
      return;
    }
    setOrigemAbertaId(lancamentoId);
    setOrigemErro('');
    if (origemPorLanc[lancamentoId]) return;
    setOrigemCarregandoId(lancamentoId);
    try {
      const data = await contabilService.getContabilidadeLancamentoOrigem(Number(empresaId), lancamentoId);
      setOrigemPorLanc((prev) => ({ ...prev, [lancamentoId]: data }));
    } catch (err) {
      setOrigemErro(err?.message || 'Não foi possível carregar a origem deste lançamento.');
    } finally {
      setOrigemCarregandoId(null);
    }
  }, [empresaId, origemAbertaId, origemPorLanc]);

  const iniciarEdicaoLancamento = (l) => {
    setOrigemAbertaId(null);
    setEditingLancId(l.id);
    setShowLancForm(false);
    setLancEditForm({
      data: String(l.data).slice(0, 10),
      historico: l.historico || '',
      valor: String(l.valor ?? ''),
      contaDebitoId: l.contaDebitoId ? String(l.contaDebitoId) : '',
      contaCreditoId: l.contaCreditoId ? String(l.contaCreditoId) : '',
    });
  };

  const cancelarEdicaoLancamento = () => {
    setEditingLancId(null);
    setLancEditForm({ data: '', historico: '', valor: '', contaDebitoId: '', contaCreditoId: '' });
  };

  const handleSalvarLancamentoEditado = async () => {
    const valor = Number(String(lancEditForm.valor).replace(',', '.'));
    if (!editingLancId || !lancEditForm.data || !lancEditForm.historico || !valor) {
      notificarToast('Preencha data, histórico e valor.', 'erro');
      return;
    }
    const debId = Number(lancEditForm.contaDebitoId);
    const credId = Number(lancEditForm.contaCreditoId);
    if (!debId || !credId) {
      notificarToast('Selecione contas de débito e crédito.', 'erro');
      return;
    }
    await runAcao(
      'lancamento',
      () => contabilService.atualizarContabilidadeLancamento(Number(empresaId), editingLancId, {
        data: lancEditForm.data,
        historico: lancEditForm.historico,
        partidas: [
          { contaId: debId, debito: valor, credito: 0 },
          { contaId: credId, debito: 0, credito: valor },
        ],
      }),
      () => {
        cancelarEdicaoLancamento();
        return 'Lançamento atualizado.';
      }
    );
  };

  const abrirPagamento = (lancamento = null, todos = false) => {
    const primeiraConta = contasBanco[0]?.id ? String(contasBanco[0].id) : '';
    setPagamentoForm({
      data: hojeIsoLocal(),
      modo: primeiraConta ? 'banco' : 'a_conciliar',
      contaBancariaId: primeiraConta,
      bancoNome: '',
      codigoContabil: '',
    });
    setPagamentoModal({ lancamento, todos });
  };

  const confirmarPagamento = async () => {
    if (!pagamentoModal || !pagamentoForm.data) {
      notificarToast('Informe a data do pagamento.', 'erro');
      return;
    }
    const pagamentoAtual = pagamentoModal;
    let contaBancariaId = pagamentoForm.contaBancariaId;
    try {
      setAcaoBusy('pagamento');
      if (pagamentoForm.modo === 'criar_banco') {
        if (!pagamentoForm.bancoNome.trim()) {
          throw new Error('Informe o nome do banco.');
        }
        const criada = await contabilService.criarContabilidadeContaBanco(Number(empresaId), {
          bancoNome: pagamentoForm.bancoNome.trim(),
          descricao: 'Criada no pagamento contábil',
        });
        contaBancariaId = criada?.id;
        if (!contaBancariaId) throw new Error('A conta bancária não pôde ser criada.');
      }
      const payload = {
        data: pagamentoForm.data,
        contaBancariaId: pagamentoForm.modo === 'a_conciliar' ? null : Number(contaBancariaId),
        origemRecursos: pagamentoForm.modo === 'a_conciliar' ? 'a_conciliar' : 'banco',
      };
      const resultado = pagamentoAtual.todos
        ? await contabilService.pagarTodosContabilidadeLancamentos(Number(empresaId), {
          ...payload, ano: Number(ano), mes: Number(mesOperacao),
        })
        : await contabilService.pagarContabilidadeLancamento(
          Number(empresaId), pagamentoAtual.lancamento.id, payload
        );
      setPagamentoModal(null);
      await carregarDados({ force: true });
      if (pagamentoAtual.todos) {
        setOrigemPorLanc({});
        setOrigemAbertaId(null);
      } else {
        const lancamentoId = pagamentoAtual.lancamento.id;
        const detalheAtualizado = await contabilService.getContabilidadeLancamentoOrigem(
          Number(empresaId), lancamentoId
        );
        setOrigemPorLanc((prev) => ({ ...prev, [lancamentoId]: detalheAtualizado }));
      }
      notificarToast(
        pagamentoAtual.todos
          ? `${Number(resultado?.pagos || 0)} obrigação(ões) paga(s) · ${formatMoeda(resultado?.valor || 0)}.`
          : `Pagamento registrado · ${formatMoeda(resultado?.valor || pagamentoAtual.lancamento.valorPagar || 0)}.`
      );
    } catch (err) {
      notificarToast(err.message || 'Não foi possível registrar o pagamento.', 'erro');
    } finally {
      setAcaoBusy(null);
    }
  };

  /**
   * Abre no plano da empresa uma conta que o referencial prevê e que ainda
   * não existe aqui. Não é "criar conta nova": é materializar a vaga, com o
   * código e o nome que o SPED já define — por isso não pede formulário.
   */
  const materializarContaSped = useCallback(async (conta) => {
    if (!conta?.disponivel || !conta?.codigo) return conta?.id || null;
    try {
      const resposta = await contabilService.criarSubcontaPlano(Number(empresaId), {
        referencialCodigo: conta.codigo,
        descricao: conta.descricao,
        abrirReferencial: true,
      });
      const criada = resposta?.conta || resposta;
      if (!criada?.id) throw new Error('A conta SPED foi aberta, mas não retornou um identificador.');
      // Atualiza imediatamente o seletor; o refresh em seguida reconcilia a
      // árvore inteira sem obrigar o contador a repetir o clique.
      setPlanoContas((atuais) => atuais.map((item) => (
        String(item.codigo) === String(criada.codigo)
          ? { ...item, ...criada, disponivel: false }
          : item
      )));
      bump();
      return String(criada.id);
    } catch (err) {
      const mensagem = err?.message || `Não foi possível abrir a conta SPED ${conta.codigo}.`;
      setPlanoErro(mensagem);
      notificarToast(mensagem, 'erro');
      return null;
    }
  }, [empresaId, bump]);

  const abrirContaDisponivel = useCallback(async (conta) => {
    setPlanoMenu(null);
    setPlanoErro('');
    setAcaoBusy('plano');
    const id = await materializarContaSped(conta);
    if (id) {
      notificarToast(`Conta SPED ${conta.codigo} aberta no plano da empresa.`, 'sucesso');
    }
    setAcaoBusy(null);
  }, [materializarContaSped]);

  const iniciarEdicaoPlano = (c) => {
    setPlanoMenu(null);
    setPlanoNovaLinha(null);
    setPlanoErro('');
    setPlanoEditId(c.id);
    setPlanoEditNome(c.descricao || c.nome || '');
  };

  const cancelarEdicaoPlano = () => {
    setPlanoEditId(null);
    setPlanoEditNome('');
  };

  const handleSalvarPlanoNome = async () => {
    if (!planoEditId || !planoEditNome.trim()) {
      notificarToast('Informe o nome da subconta.', 'erro');
      return;
    }
    await runAcao(
      'plano',
      () => contabilService.renomearContaPlano(Number(empresaId), planoEditId, planoEditNome.trim()),
      () => {
        cancelarEdicaoPlano();
        return 'Nome da conta atualizado.';
      }
    );
  };

  /* ---------- Plano de contas: filtro, paginação e ações na linha ---------- */

  /** Contagem por grupo — alimenta o número dentro de cada chip. */
  const planoContagemGrupo = useMemo(() => {
    const acc = { todos: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const c of planoContas || []) {
      if (c.ativo === false) continue;
      acc.todos += 1;
      const g = String(c.codigo || '').charAt(0);
      if (acc[g] !== undefined) acc[g] += 1;
    }
    return acc;
  }, [planoContas]);

  const planoFiltrado = useMemo(() => {
    const termo = planoBusca.trim().toLowerCase();
    return (planoContas || []).filter((c) => {
      if (c.ativo === false) return false;
      if (planoGrupo !== 'todos' && String(c.codigo || '').charAt(0) !== planoGrupo) return false;
      if (!termo) return true;
      return `${c.codigo || ''} ${c.descricao || c.nome || ''}`.toLowerCase().includes(termo);
    });
  }, [planoContas, planoGrupo, planoBusca]);

  // Só pagina quando realmente precisa: abaixo do limite a árvore inteira
  // rende de uma vez e o contador não aparece.
  const planoPagina = planoFiltrado.length > PLANO_LIMITE_ARVORE;
  const planoVisivel = planoPagina ? planoFiltrado.slice(0, planoLimite) : planoFiltrado;

  /**
   * Grupos analíticos oficiais do SPED disponíveis para vincular uma subconta.
   * Extensões da empresa não entram aqui: elas apontam para um destes grupos.
   */
  const planoReferenciaisSped = useMemo(() => {
    const unicos = new Map();
    for (const conta of planoContas || []) {
      if (!conta.analitica || conta.origem !== 'referencial') continue;
      const codigo = String(conta.referencialCodigo || conta.codigo || '').trim();
      if (!codigo || unicos.has(codigo)) continue;
      unicos.set(codigo, {
        codigo,
        descricao: conta.descricao || conta.nome || codigo,
        tipo: conta.tipo || 'D',
        id: conta.id ?? null,
        nivel: Number(conta.nivel) || codigo.split('.').length,
      });
    }
    return [...unicos.values()].sort((a, b) => (
      a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true })
    ));
  }, [planoContas]);

  // Trocar filtro/busca/empresa volta ao primeiro lote — senão o usuário
  // filtra 3 contas e continua vendo o rodapé de "carregar mais".
  useEffect(() => {
    setPlanoLimite(PLANO_PAGINA);
  }, [planoGrupo, planoBusca, empresaId]);

  /**
   * Sugestão local de código: é só um preview para a linha abrir na hora,
   * sem esperar a rede. O código que vale é o que o backend devolver.
   */
  const sugerirCodigoLocalPlano = useCallback((conta) => {
    const base = String(conta.codigo || '');
    if (!base) return String(conta.codigo || '');
    const prefixo = `${base}.`;
    let maior = 0;
    for (const c of planoContas || []) {
      const cod = String(c.codigo || '');
      if (!cod.startsWith(prefixo)) continue;
      const resto = cod.slice(prefixo.length);
      if (resto.includes('.')) continue; // só filhos diretos
      const n = Number(resto);
      if (Number.isFinite(n) && n > maior) maior = n;
    }
    return `${prefixo}${String(maior + 1).padStart(2, '0')}`;
  }, [planoContas]);

  const fecharNovaLinhaPlano = useCallback(() => {
    planoNovaTokenRef.current += 1;
    setPlanoNovaLinha(null);
    setPlanoNovaForm({ codigo: '', descricao: '', tipo: 'D', referencialCodigo: '' });
    setPlanoErro('');
  }, []);

  /** Abre a linha de criação logo abaixo da conta clicada. */
  const abrirNovaLinhaPlano = useCallback(async (conta) => {
    setPlanoMenu(null);
    setPlanoEditId(null);
    setPlanoErro('');
    const token = planoNovaTokenRef.current + 1;
    planoNovaTokenRef.current = token;

    const paiCodigo = String(conta.codigo || '');
    const pai = conta;
    const nivelBase = Number(conta.nivel) || String(conta.codigo || '').split('.').length;
    const referencialCodigo = String(
      conta.referencialCodigo || conta.referencial_codigo || conta.codigo || ''
    ).trim();

    setPlanoNovaLinha({
      ancoraId: conta.id,
      ancoraCodigo: conta.codigo,
      posicao: 'sub',
      paiId: pai?.id ?? null,
      paiCodigo: paiCodigo || null,
      nivel: nivelBase + 1,
      referencialCodigo,
    });
    setPlanoNovaForm({
      codigo: sugerirCodigoLocalPlano(conta),
      descricao: '',
      tipo: conta.tipo || 'D',
      referencialCodigo,
    });

    try {
      const r = await contabilService.sugerirCodigoPlano(Number(empresaId), {
        paiId: pai?.id,
        paiCodigo: paiCodigo || undefined,
        posicao: 'sub',
        referencialCodigo,
      });
      const oficial = r?.codigo || r?.sugestao || r?.conta?.codigo;
      // Só aplica se a linha ainda for a mesma — resposta atrasada de uma
      // linha já fechada não pode sobrescrever a atual.
      if (oficial && planoNovaTokenRef.current === token) {
        setPlanoNovaForm((f) => ({ ...f, codigo: String(oficial) }));
      }
    } catch {
      /* rota ainda não publicada: fica a sugestão local, sem quebrar a tela */
    }
  }, [empresaId, planoContas, sugerirCodigoLocalPlano]);

  /** Troca o vínculo SPED e pede ao backend o próximo código dessa faixa. */
  const alterarReferencialNovaConta = useCallback(async (referencialCodigo) => {
    const ref = planoReferenciaisSped.find((item) => item.codigo === referencialCodigo);
    if (!ref) return;

    const token = planoNovaTokenRef.current + 1;
    planoNovaTokenRef.current = token;
    setPlanoErro('');
    setPlanoNovaLinha((linha) => ({
      ...linha,
      paiId: ref.id,
      paiCodigo: ref.codigo,
      nivel: ref.nivel + 1,
      referencialCodigo: ref.codigo,
    }));
    setPlanoNovaForm((form) => ({
      ...form,
      codigo: `${ref.codigo}.0001`,
      tipo: ref.tipo,
      referencialCodigo: ref.codigo,
    }));

    try {
      const r = await contabilService.sugerirCodigoPlano(Number(empresaId), {
        paiId: ref.id,
        paiCodigo: ref.codigo,
        posicao: 'sub',
        referencialCodigo: ref.codigo,
      });
      const oficial = r?.codigo || r?.sugestao || r?.conta?.codigo;
      if (oficial && planoNovaTokenRef.current === token) {
        setPlanoNovaForm((form) => ({ ...form, codigo: String(oficial) }));
      }
    } catch {
      /* mantém a sugestão local; o backend valida novamente ao salvar */
    }
  }, [empresaId, planoReferenciaisSped]);

  const salvarNovaContaPlano = useCallback(async () => {
    const descricao = planoNovaForm.descricao.trim();
    if (!descricao) {
      setPlanoErro('Informe a descrição da nova conta.');
      return;
    }
    const referencialCodigo = String(
      planoNovaForm.referencialCodigo || planoNovaLinha?.referencialCodigo || ''
    ).trim();
    if (!referencialCodigo) {
      setPlanoErro('Selecione o grupo referencial do SPED.');
      return;
    }
    setPlanoErro('');
    const linha = planoNovaLinha;
    await runAcao(
      'plano-nova',
      () => contabilService.criarSubcontaPlano(Number(empresaId), {
        paiId: linha?.paiId ?? undefined,
        paiCodigo: linha?.paiCodigo ?? undefined,
        referencialCodigo,
        posicao: linha?.posicao,
        codigo: planoNovaForm.codigo,
        descricao,
        tipo: planoNovaForm.tipo,
      }),
      (r) => {
        const novoId = r?.conta?.id ?? r?.id;
        if (novoId) setPlanoCriadasIds((ids) => [...ids, Number(novoId)]);
        fecharNovaLinhaPlano();
        return `Conta "${descricao}" criada.`;
      }
    );
  }, [empresaId, planoNovaForm, planoNovaLinha, fecharNovaLinhaPlano]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleInativarContaPlano = useCallback(async (conta) => {
    setPlanoMenu(null);
    if (!conta || conta.origem === 'referencial') return;
    await runAcao(
      'plano',
      () => contabilService.inativarContaPlano(Number(empresaId), conta.id),
      `Conta ${conta.codigo} inativada.`
    );
  }, [empresaId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Manda o usuário para a aba de lançamentos já filtrada pelo código. */
  const verLancamentosDaConta = useCallback((conta) => {
    setPlanoMenu(null);
    setLancBusca(String(conta.codigo || ''));
    navegarView('lancamentos');
  }, []);

  // Menu de contexto fecha ao clicar fora, rolar ou apertar Esc.
  useEffect(() => {
    if (!planoMenu) return undefined;
    const fechar = () => setPlanoMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') setPlanoMenu(null); };
    // setTimeout(0): sem isso o próprio contextmenu que abriu o menu ainda
    // está subindo pela árvore e fecharia o menu no mesmo gesto.
    const t = setTimeout(() => {
      window.addEventListener('mousedown', fechar);
      window.addEventListener('contextmenu', fechar);
      window.addEventListener('scroll', fechar, true);
    }, 0);
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousedown', fechar);
      window.removeEventListener('contextmenu', fechar);
      window.removeEventListener('scroll', fechar, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [planoMenu]);

  // Trocar de aba/empresa não pode deixar menu ou linha inline pendurados.
  useEffect(() => {
    setPlanoMenu(null);
    setPlanoNovaLinha(null);
    setPlanoErro('');
  }, [view, empresaId]);

  const handleSalvarLancamento = async () => {
    const valor = Number(String(lancForm.valor).replace(',', '.'));
    if (!lancForm.data || !lancForm.historico || !valor) {
      notificarToast('Preencha data, histórico e valor.', 'erro');
      return;
    }
    const deb = planoPorId.get(Number(lancForm.contaDebitoId));
    const cred = planoPorId.get(Number(lancForm.contaCreditoId));
    if (!deb || !cred) {
      notificarToast('Selecione contas analíticas válidas.', 'erro');
      return;
    }
    await runAcao(
      'lancamento',
      () => contabilService.criarContabilidadeLancamento(Number(empresaId), {
        data: lancForm.data,
        historico: lancForm.historico,
        partidas: [
          { contaId: deb.id, debito: valor, credito: 0 },
          { contaId: cred.id, debito: 0, credito: valor },
        ],
      }),
      () => {
        setShowLancForm(false);
        setLancForm({ data: '', historico: '', valor: '', contaDebitoId: '', contaCreditoId: '' });
        return 'Lançamento salvo.';
      }
    );
  };

  const handleCriarConta = async () => {
    if (!contaForm.descricao) {
      notificarToast('Informe o nome da subconta.', 'erro');
      return;
    }
    await runAcao(
      'plano',
      () => contabilService.criarContabilidadeContaPlano(Number(empresaId), {
        referencialCodigo: contaForm.referencialCodigo,
        descricao: contaForm.descricao,
      }),
      () => {
        setShowContaForm(false);
        setContaForm({ referencialCodigo: '4.02.02.01.19', descricao: '' });
        return `Subconta "${contaForm.descricao}" criada.`;
      }
    );
  };

  const executarLimparDados = async () => {
    setLimparModalStep(null);
    await runAcao(
      'limpar',
      () => contabilService.limparContabilidadeDados(Number(empresaId), {
        escopo: limparEscopo,
        ano: Number(ano),
        mes: mesOperacao,
        reinicializarPlano: limparEscopo === 'todos' && limparReiniciarPlano,
      }),
      (r) => r?.mensagem || 'Dados contábeis removidos.'
    );
  };

  const handleLimparDados = () => {
    if (!empresaId) return;
    setLimparEscopo('mes');
    setLimparReiniciarPlano(false);
    setLimparModalStep(1);
  };

  const executarLimparOfx = async () => {
    setLimparOfxModal(false);
    await runAcao(
      'limpar-ofx',
      () => contabilService.limparContabilidadeExtratoOfx(Number(empresaId), {
        escopo: limparOfxEscopo,
        ano: Number(ano),
        mes: mesOperacao,
      }),
      (r) => r?.mensagem || 'OFX removido.'
    );
  };

  const handleLimparOfx = () => {
    if (!empresaId) return;
    setLimparOfxEscopo('ano');
    setLimparOfxModal(true);
  };

  if (!embedded && !user) {
    return <LoginPrompt />;
  }

  const selRowEmbedded = embedded && cartao ? {
    empresaId: cartao.empresa_id,
    nomeFantasia: cartao.nome_fantasia,
    razaoSocial: cartao.razao_social,
    cnpj: cartao.cnpj,
    municipio: cartao.municipio,
    uf: cartao.uf,
    regime: cartao.regime_tributario,
    pendencias: hubEnrich?.pendencias ?? 0,
    mesesStatus: hubEnrich?.mesesStatus || [],
  } : null;

  const selRow = embedded
    ? selRowEmbedded
    : railLinhas.find((r) => String(r.empresaId) === String(empresaId));
  const nomeSel =
    selRow?.nomeFantasia || selRow?.razaoSocial || empresaSel?.nome_fantasia || empresaSel?.razao_social || 'Empresa';
  const cnpjSel = selRow?.cnpj || empresaSel?.cnpj || '';
  const municipioSel = selRow?.municipio
    ? `${selRow.municipio}${selRow.uf ? `/${selRow.uf}` : ''}`
    : '';
  const regimeSel = labelRegime(selRow?.regime || empresaSel?.regime_tributario);

  const fechadoAte = (() => {
    if (!pipeline?.meses) return null;
    let ultimo = null;
    for (const m of pipeline.meses) {
      if (m.etapas?.includes('fechar')) ultimo = m.mes;
    }
    return ultimo;
  })();

  const ultimosLanc = lancamentos.slice(0, 10);
  const pendentesExtrato = extratoResumo?.totalPendentes ?? movimentos.filter((m) => m.status === 'pendente').length;
  const sugeridosExtrato = extratoResumo?.totalSugeridos ?? sugestoes.length;
  const classificadosExtrato = extratoResumo?.totalClassificados ?? movimentos.filter((m) => m.status === 'classificado').length;
  const conciliadosExtrato = extratoResumo?.totalConciliados ?? 0;
  const temExtratoPendente = pendentesExtrato > 0 || classificadosExtrato > 0;
  const extratoEmDia = !temExtratoPendente && conciliadosExtrato > 0;
  const classifRodando = !!classifJob?.rodando;
  // Progresso real, sempre — o 96% chumbado da fase de IA sumiu junto com a IA
  // automática: barra parada num número inventado não é progresso.
  const classifPct = (() => {
    if (!classifJob) return 0;
    if (!classifJob.total) return classifRodando ? 8 : 100;
    return Math.min(100, Math.round((classifJob.feitos / classifJob.total) * 100));
  })();
  // Só enquanto roda ou quando deu erro. Terminar bem não merece caixa: o
  // resultado já está nos contadores e nos três blocos logo abaixo.
  const classifVisivel = !!classifJob && (classifRodando || classifJob.fase === 'erro');
  const dreTotaisVisao = visaoDre?.totais || {};
  const receitaBrutaVisao = Number(dreTotaisVisao.receitaBruta || 0);
  const despesasVisao = Number(dreTotaisVisao.totalDespesas || 0)
    + Number(dreTotaisVisao.totalCustos || 0)
    + Number(dreTotaisVisao.totalDeducoes || 0);
  const resultadoVisao = Number(dreTotaisVisao.resultadoLiquido || 0);
  const etapaMesVisao = mesPipeline(pipeline, mesOperacao);
  const fechadoMesVisao = etapaMesVisao.etapas?.includes('fechar');
  const proximaAcaoVisao = (() => {
    if (pendentesExtrato > 0 || sugeridosExtrato > 0) {
      return {
        titulo: 'Revisar movimentos do extrato',
        detalhe: `${pendentesExtrato + sugeridosExtrato} movimento(s) ainda precisam de classificação ou confirmação.`,
        label: 'Abrir importador de extrato',
        onClick: () => navegarView('extratos'),
      };
    }
    if (!fechadoMesVisao && lancamentos.length > 0) {
      return {
        titulo: `Fechar ${MESES_CURTOS[mesOperacao - 1]}/${ano}`,
        detalhe: 'Lançamentos e conciliação estão disponíveis; confira os relatórios antes do fechamento.',
        label: 'Conferir relatórios',
        onClick: () => navegarView('relatorios'),
      };
    }
    if (lancamentos.length === 0) {
      return {
        titulo: 'Iniciar integração contábil',
        detalhe: 'Importe notas, provisões e extrato para formar os demonstrativos.',
        label: 'Abrir integrações',
        onClick: () => navegarView('integracoes'),
      };
    }
    return {
      titulo: 'Competência em dia',
      detalhe: 'Acompanhe os demonstrativos e avance para a próxima competência.',
      label: 'Abrir relatórios',
      onClick: () => navegarView('relatorios'),
    };
  })();

  const anosFiltro = useMemo(() => {
    const extras = [ano, ...(importOfx.anos || [])];
    for (const m of extratoResumo?.meses || []) {
      const y = Number(String(m.competencia).slice(0, 4));
      if (y) extras.push(y);
    }
    return montarAnosFiltro(extras);
  }, [ano, importOfx.anos, extratoResumo]);

  const importOfxDoneText = (() => {
    if (importOfx.status !== 'done') return '';
    const periodo = importOfx.periodoLabel ? ` · ${importOfx.periodoLabel}` : '';
    if (importOfx.inseridos > 0) {
      const dup = importOfx.duplicados > 0 ? ` · ${importOfx.duplicados} repetidos` : '';
      const lanc = importOfx.lancamentosGerados > 0
        ? ` · ${importOfx.lancamentosGerados} lançamento(s)`
        : '';
      const sug = importOfx.totalSugeridos > 0
        ? ` · ${importOfx.totalSugeridos} a confirmar`
        : '';
      return `${importOfx.inseridos} movimento(s) novo(s)${dup}${lanc}${sug}${periodo}`;
    }
    if (importOfx.duplicados > 0) return `Arquivo já importado${periodo}`;
    return `Importação concluída${periodo}`;
  })();

  const processarLancDoneText = (() => {
    if (processarLanc.status !== 'done') return '';
    const parts = [];
    if (processarLanc.lancamentosGerados > 0) {
      parts.push(`${processarLanc.lancamentosGerados} automático(s)`);
    }
    if (processarLanc.totalSugeridos > 0) {
      parts.push(`${processarLanc.totalSugeridos} a confirmar`);
    }
    if (processarLanc.receitaSemNota > 0) {
      parts.push(`sem nota ${formatMoeda(processarLanc.receitaSemNota)}`);
    }
    if (!parts.length) return 'Nada novo para lançar';
    return parts.join(' · ');
  })();

  // Sub-abas na cápsula segmentada da Reforma (`.rt-seg` → `.ctb-seg`), não no
  // `<nav class="sn-tabs">` de antes. Dois motivos: o `sn-tabs--hub-scroll`
  // tinha `overflow-x: auto` e o trilho da barra de rolagem desenhava uma
  // segunda linha sob as abas, com a largura do nav — a «linha sobrando»; e o
  // `.sn-tab` não tem contorno, então cada aba lia como texto solto, diferente
  // da pílula fechada que o Faturamento e a Reforma usam.
  const ctbTabsNav = (
    <CtbSeg
      nu
      aria="Módulos contabilidade"
      ativo={view}
      onEscolher={navegarView}
      itens={MENU.map((item) => ({
        id: item.id,
        label: (
          <>
            {item.label}
            {item.fase > 1 && <span className="sn-tab__badge">fase {item.fase}</span>}
          </>
        ),
      }))}
    />
  );

  const stripLeading = useMemo(
    () => (embedded && empresaId ? ctbTabsNav : null),
    [embedded, empresaId, view],
  );

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId) return null;
    return (
      <>
        <HubStripPillSelect
          label="Mês"
          id="ctb-hub-mes"
          value={String(mesOperacao)}
          onChange={(e) => hubComp?.selecionarCompetencia({
            mes: Number(e.target.value),
            ano: Number(ano),
          })}
        >
          {MESES_CURTOS.map((nome, idx) => (
            <option key={nome} value={String(idx + 1)}>
              {nome}
            </option>
          ))}
        </HubStripPillSelect>
        <HubStripPillSelect
          label="Ano"
          id="ctb-hub-ano"
          value={ano}
          onChange={(e) => hubComp?.selecionarCompetencia({
            mes: mesOperacao,
            ano: Number(e.target.value),
          })}
        >
          {anosFiltro.map((a) => (
            <option key={a} value={String(a)}>
              {a}
            </option>
          ))}
        </HubStripPillSelect>
        <HubStripChipButton
          disabled={acaoBusy === 'limpar-ofx'}
          onClick={handleLimparOfx}
          title="Remove somente o extrato importado (OFX ou planilha), sem apagar faturamento nem impostos."
        >
          {labelBtn('limpar-ofx', 'Limpar extrato')}
        </HubStripChipButton>
        <HubStripChipButton
          disabled={acaoBusy === 'limpar'}
          onClick={handleLimparDados}
          title="Limpar lançamentos e extratos para reteste"
        >
          {labelBtn('limpar', 'Limpar dados')}
        </HubStripChipButton>
      </>
    );
  }, [
    embedded,
    empresaId,
    mesOperacao,
    ano,
    anosFiltro,
    hubComp?.selecionarCompetencia,
    acaoBusy,
    handleLimparDados,
    handleLimparOfx,
    labelBtn,
  ]);

  useRegisterHubModuleStrip(embedded && !!empresaId, stripLeading, stripTrailing);

  const modais = (
    <>
      <ConfirmModal
        open={limparModalStep === 1}
        title="Limpar dados contábeis"
        message="Escolha exatamente quais períodos serão removidos desta empresa."
        detail="A limpeza inclui lançamentos, partidas, extratos, títulos, estoque/CMV e fechamentos do alcance escolhido. Esta ação não pode ser desfeita."
        confirmLabel={limparEscopo === 'mes'
          ? `Limpar ${MESES_CURTOS[mesOperacao - 1]}/${ano}`
          : limparEscopo === 'ano' ? `Limpar ano ${ano}` : 'Limpar todos os períodos'}
        cancelLabel="Cancelar"
        variant="danger"
        loading={acaoBusy === 'limpar'}
        onConfirm={executarLimparDados}
        onCancel={() => setLimparModalStep(null)}
      >
        <label className="ctb-limpar-campo">
          <span>Período a remover</span>
          <select
            className="fis-input fis-input--sm"
            value={limparEscopo}
            onChange={(e) => {
              const escopo = e.target.value;
              setLimparEscopo(escopo);
              if (escopo !== 'todos') setLimparReiniciarPlano(false);
            }}
          >
            <option value="mes">Somente {MESES_CURTOS[mesOperacao - 1]}/{ano}</option>
            <option value="ano">Todo o ano de {ano}</option>
            <option value="todos">Todos os períodos</option>
          </select>
          <small>{limparEscopo === 'mes'
            ? 'Remove apenas a competência selecionada.'
            : limparEscopo === 'ano'
              ? 'Remove janeiro a dezembro deste ano.'
              : 'Remove todo o histórico contábil da empresa.'}</small>
        </label>
        {limparEscopo === 'todos' && (
          <label className="ctb-limpar-plano">
            <input
              type="checkbox"
              checked={limparReiniciarPlano}
              onChange={(e) => setLimparReiniciarPlano(e.target.checked)}
            />
            <span><strong>Reinicializar também o plano SPED</strong><small>Remove contas personalizadas e regras de classificação; contas bancárias são mantidas.</small></span>
          </label>
        )}
      </ConfirmModal>

      <ConfirmModal
        open={limparOfxModal}
        title="Limpar extrato"
        message="Remove só o extrato bancário importado — não apaga faturamento, impostos nem folha."
        detail="Saem os movimentos do extrato e os lançamentos gerados a partir deles. Baixas de título ligadas ao extrato voltam a aberto. Esta ação não pode ser desfeita."
        confirmLabel={limparOfxEscopo === 'mes'
          ? `Limpar extrato de ${MESES_CURTOS[mesOperacao - 1]}/${ano}`
          : limparOfxEscopo === 'ano' ? `Limpar extrato de ${ano}` : 'Limpar todos os extratos'}
        cancelLabel="Cancelar"
        variant="danger"
        loading={acaoBusy === 'limpar-ofx'}
        onConfirm={executarLimparOfx}
        onCancel={() => setLimparOfxModal(false)}
      >
        <label className="ctb-limpar-campo">
          <span>Período do extrato a remover</span>
          <select
            className="fis-input fis-input--sm"
            value={limparOfxEscopo}
            onChange={(e) => setLimparOfxEscopo(e.target.value)}
          >
            <option value="mes">Somente {MESES_CURTOS[mesOperacao - 1]}/{ano}</option>
            <option value="ano">Todo o ano de {ano}</option>
            <option value="todos">Todos os extratos da empresa</option>
          </select>
          <small>{limparOfxEscopo === 'mes'
            ? 'Remove o extrato só da competência selecionada.'
            : limparOfxEscopo === 'ano'
              ? 'Remove os extratos de janeiro a dezembro deste ano.'
              : 'Remove todos os movimentos de extrato, em qualquer ano.'}</small>
        </label>
      </ConfirmModal>

      <ConfirmModal
        open={despesaFixaModal}
        title="Nova despesa fixa"
        message="Cadastre uma despesa recorrente para aparecer mensalmente nas Integrações."
        detail="Ao lançar, o sistema cria a provisão em despesa contra obrigação a pagar. O pagamento continua separado na aba Lançamentos."
        confirmLabel="Cadastrar despesa"
        loading={acaoBusy === 'despesa-fixa-cadastrar'}
        onConfirm={salvarDespesaFixa}
        onCancel={() => setDespesaFixaModal(false)}
      >
        <div className="ctb-despesa-fixa-form">
          <label>
            <span>Nome da despesa</span>
            <input
              className="fis-input fis-input--sm"
              value={despesaFixaForm.nome}
              maxLength={120}
              placeholder="Ex.: aluguel do escritório"
              onChange={(e) => setDespesaFixaForm((atual) => ({ ...atual, nome: e.target.value }))}
            />
          </label>
          <label>
            <span>Valor mensal</span>
            <input
              className="fis-input fis-input--sm"
              inputMode="decimal"
              value={despesaFixaForm.valor}
              placeholder="0,00"
              onChange={(e) => setDespesaFixaForm((atual) => ({ ...atual, valor: e.target.value }))}
            />
          </label>
          <label>
            <span>Classificação contábil</span>
            <select
              className="fis-input fis-input--sm"
              value={despesaFixaForm.referencialDespesa}
              onChange={(e) => setDespesaFixaForm((atual) => ({ ...atual, referencialDespesa: e.target.value }))}
            >
              <option value="4.02.02.04.19">Outras despesas administrativas</option>
              <option value="4.02.02.04.03">Serviços prestados por pessoa jurídica</option>
              <option value="4.02.02.02.01">Aluguel</option>
              <option value="4.02.02.04.01">Água, energia e consumo</option>
            </select>
          </label>
          <label>
            <span>Início</span>
            <input
              type="month"
              className="fis-input fis-input--sm"
              value={despesaFixaForm.inicioCompetencia}
              onChange={(e) => setDespesaFixaForm((atual) => ({ ...atual, inicioCompetencia: e.target.value }))}
            />
          </label>
          <label>
            <span>Fim (opcional)</span>
            <input
              type="month"
              className="fis-input fis-input--sm"
              value={despesaFixaForm.fimCompetencia}
              onChange={(e) => setDespesaFixaForm((atual) => ({ ...atual, fimCompetencia: e.target.value }))}
            />
          </label>
          <label>
            <span>Dia de vencimento (opcional)</span>
            <input
              type="number"
              min="1"
              max="31"
              className="fis-input fis-input--sm"
              value={despesaFixaForm.diaVencimento}
              placeholder="20"
              onChange={(e) => setDespesaFixaForm((atual) => ({ ...atual, diaVencimento: e.target.value }))}
            />
          </label>
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(pagamentoModal)}
        title={pagamentoModal?.todos ? 'Pagar todas as obrigações' : 'Registrar pagamento'}
        message={pagamentoModal?.todos
          ? `Serão baixadas somente as obrigações pendentes de ${MESES_CURTOS[mesOperacao - 1]}/${ano}. Notas fiscais ficam fora.`
          : pagamentoModal?.lancamento?.historico}
        detail="A provisão original permanece na competência. Esta ação cria a baixa na data informada e impede pagamento duplicado."
        confirmLabel={pagamentoModal?.todos ? 'Pagar pendências' : 'Registrar pagamento'}
        loading={acaoBusy === 'pagamento'}
        onConfirm={confirmarPagamento}
        onCancel={() => setPagamentoModal(null)}
      >
        <div className="ctb-pagamento-form">
          <label>
            <span>Data do pagamento</span>
            <input
              type="date"
              className="fis-input fis-input--sm"
              value={pagamentoForm.data}
              onChange={(e) => setPagamentoForm({ ...pagamentoForm, data: e.target.value })}
            />
          </label>
          <label>
            <span>Origem do pagamento</span>
            <select
              className="fis-input fis-input--sm"
              value={pagamentoForm.modo === 'banco' ? `banco:${pagamentoForm.contaBancariaId}` : pagamentoForm.modo}
              onChange={async (e) => {
                const valor = e.target.value;
                if (valor.startsWith('banco:')) {
                  setPagamentoForm({ ...pagamentoForm, modo: 'banco', contaBancariaId: valor.slice(6) });
                } else if (valor === 'criar_banco') {
                  setPagamentoForm({ ...pagamentoForm, modo: valor, contaBancariaId: '', codigoContabil: '' });
                  try {
                    const sugestao = await contabilService.sugerirCodigoPlano(Number(empresaId), {
                      referencialCodigo: '1.01.01.02.01',
                    });
                    setPagamentoForm((atual) => atual.modo === 'criar_banco'
                      ? { ...atual, codigoContabil: sugestao?.codigo || '' }
                      : atual);
                  } catch {
                    // O backend calcula novamente ao salvar; a prévia não bloqueia a baixa.
                  }
                } else {
                  setPagamentoForm({ ...pagamentoForm, modo: valor, contaBancariaId: '' });
                }
              }}
            >
              {contasBanco.map((conta) => (
                <option key={conta.id} value={`banco:${conta.id}`}>
                  {conta.banco || conta.descricao || 'Banco'} · {[conta.agencia, conta.conta].filter(Boolean).join(' / ') || 'conta cadastrada'}
                </option>
              ))}
              <option value="a_conciliar">Sem OFX / banco não informado</option>
              <option value="criar_banco">+ Criar conta bancária</option>
            </select>
            {pagamentoForm.modo === 'a_conciliar' && (
              <small className="ctb-pagamento-form__ajuda">
                Registra em conta provisória até a conciliação do OFX.
              </small>
            )}
          </label>
          {pagamentoForm.modo === 'criar_banco' && (
            <div className="ctb-pagamento-form__banco">
              <label>
                <span>Banco</span>
                <input className="fis-input fis-input--sm" placeholder="Ex.: Itaú" value={pagamentoForm.bancoNome} onChange={(e) => setPagamentoForm({ ...pagamentoForm, bancoNome: e.target.value })} />
              </label>
              <label>
                <span>Conta contábil</span>
                <input className="fis-input fis-input--sm" value={pagamentoForm.codigoContabil || 'Calculando…'} readOnly aria-readonly="true" />
                <small className="ctb-pagamento-form__ajuda">Próximo código do plano, reservado automaticamente ao salvar.</small>
              </label>
            </div>
          )}
        </div>
      </ConfirmModal>
    </>
  );

  // No Hub, a competência canônica muda um render antes do estado local. Usá-la
  // aqui faz os dados antigos sumirem no mesmo clique, sem esperar um useEffect.
  const mesIntegracaoSelecionado = embedded && hubComp?.mesAtivo
    ? Number(hubComp.mesAtivo)
    : mesOperacao;
  const anoIntegracaoSelecionado = embedded && hubComp?.railAno
    ? Number(hubComp.railAno)
    : Number(ano);
  const chaveIntegracaoAtual = `${Number(empresaId)}|${anoIntegracaoSelecionado}|${mesIntegracaoSelecionado}`;
  const consultaIntegracaoAtual = integracaoConsulta.chave === chaveIntegracaoAtual
    ? integracaoConsulta
    : { chave: chaveIntegracaoAtual, carregando: false, erro: '' };
  const integracaoTemRespostaAtual = !!integracaoStatus
    && integracaoStatusChave === chaveIntegracaoAtual;
  const integracaoCarregandoTela = view === 'integracoes'
    && (!integracaoTemRespostaAtual || consultaIntegracaoAtual.carregando);
  const integracaoErroTela = view === 'integracoes' ? consultaIntegracaoAtual.erro : '';
  const carregandoTela = loadingCentro || integracaoCarregandoTela;

  const conteudoViews = integracaoErroTela ? (
    <div className="ui-loading-centro" role="alert">
      <div className="ui-loading-centro__inner">
        <p className="ui-loading-centro__text">Não foi possível carregar as integrações.</p>
        <button
          type="button"
          className="fis-btn fis-btn--sm"
          onClick={() => carregarDados({ force: true })}
        >
          Tentar novamente
        </button>
      </div>
    </div>
  ) : carregandoTela ? (
    <HubLoadingCentro text={view === 'integracoes' ? 'Carregando integrações…' : 'Carregando dados…'} />
  ) : (
    <div className="ctb-view-active">

              {view === 'visao' && (
                <CtbViewPanel className="sn-panel" chrome={(
                  <>
                  <CtbSubHeader
                    grupos={[
                      {
                        rotulo: 'Pipeline',
                        conteudo: <SubHeaderInfo>{`${MESES_CURTOS[mesOperacao - 1]}/${ano}`}</SubHeaderInfo>,
                      },
                      {
                        conteudo: (
                          <>
                            <button
                              type="button"
                              className="fis-btn fis-btn--sm"
                              disabled={acaoBusy !== null || fluxoProgresso?.rodando}
                              onClick={handleFluxoStream}
                            >
                              {fluxoProgresso?.rodando ? 'Executando…' : 'Executar fluxo'}
                            </button>
                            <button type="button" className="fis-btn fis-btn--sm" onClick={() => navegarView('integracoes')}>
                              Integrações
                            </button>
                          </>
                        ),
                      },
                    ]}
                    acao={(
                      <>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary"
                          disabled={acaoBusy !== null || fluxoProgresso?.rodando}
                          onClick={handleFecharMes}
                        >
                          {labelBtn('visao-fechar', `Fechar ${MESES_CURTOS[mesOperacao - 1]}/${ano}`)}
                        </button>
                      </>
                    )}
                  />

                  {fluxoProgresso && (
                    <div className={`ctb-fluxo${fluxoProgresso.erro ? ' ctb-fluxo--erro' : ''}`}>
                      <div className="ctb-fluxo__head">
                        <span className="ctb-fluxo__titulo">
                          {fluxoProgresso.erro
                            ? 'Fluxo interrompido'
                            : fluxoProgresso.rodando
                            ? 'Executando fluxo'
                            : 'Fluxo concluído'}
                        </span>
                        <span className="ctb-fluxo__contador">
                          {fluxoProgresso.indice}/{fluxoProgresso.total || '—'}
                        </span>
                        {!fluxoProgresso.rodando && (
                          <button
                            type="button"
                            className="ctb-fluxo__fechar"
                            onClick={() => setFluxoProgresso(null)}
                            title="Fechar log"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                      <div
                        className="ctb-fluxo__barra"
                        role="progressbar"
                        aria-valuenow={fluxoProgresso.indice}
                        aria-valuemin={0}
                        aria-valuemax={fluxoProgresso.total || 7}
                      >
                        <span
                          className="ctb-fluxo__barra-fill"
                          style={{
                            width: `${fluxoProgresso.total
                              ? Math.round((fluxoProgresso.indice / fluxoProgresso.total) * 100)
                              : 0}%`,
                          }}
                        />
                      </div>
                      <ol className="ctb-fluxo__passos">
                        {(fluxoProgresso.passos || []).map((p, i) => {
                          const rodando = fluxoProgresso.rodando
                            && p.status === 'pendente'
                            && i === fluxoProgresso.indice;
                          return (
                            <li
                              key={p.passo}
                              className={`ctb-fluxo__passo ctb-fluxo__passo--${rodando ? 'rodando' : p.status}`}
                            >
                              <span className="ctb-fluxo__marca" aria-hidden="true">
                                {p.status === 'ok' ? '✓' : rodando ? '•' : '○'}
                              </span>
                              <span className="ctb-fluxo__rotulo">{p.rotulo}</span>
                              {p.resumo && <span className="ctb-fluxo__resumo">{p.resumo}</span>}
                            </li>
                          );
                        })}
                      </ol>
                      {fluxoProgresso.erro && <p className="ctb-fluxo__erro">{fluxoProgresso.erro}</p>}
                    </div>
                  )}
                  </>
                )}>
                  {!embedded && mesCompetenciaChips(12)}

                  <div className="ctb-visao-resumo">
                    <div>
                      <span className="ctb-visao-resumo__eyebrow">Resumo executivo · {MESES_CURTOS[mesOperacao - 1]}/{ano}</span>
                      <strong className="ctb-visao-resumo__titulo">{proximaAcaoVisao.titulo}</strong>
                      <p className="ctb-visao-resumo__texto">{proximaAcaoVisao.detalhe}</p>
                    </div>
                    <button type="button" className="fis-btn fis-btn--sm fis-btn--primary" onClick={proximaAcaoVisao.onClick}>
                      {proximaAcaoVisao.label}
                    </button>
                  </div>

                  <div className="ctb-kpi-row ctb-kpi-row--executivo">
                    <div className="ctb-kpi ctb-kpi--receita">
                      <div className="ctb-kpi__label">Receita bruta</div>
                      <div className="ctb-kpi__valor">{formatMoeda(receitaBrutaVisao)}</div>
                    </div>
                    <div className="ctb-kpi ctb-kpi--despesa">
                      <div className="ctb-kpi__label">Custos, deduções e despesas</div>
                      <div className="ctb-kpi__valor">{formatMoeda(despesasVisao)}</div>
                    </div>
                    <div className={`ctb-kpi ${resultadoVisao < 0 ? 'ctb-kpi--negativo' : 'ctb-kpi--resultado'}`}>
                      <div className="ctb-kpi__label">Resultado líquido</div>
                      <div className="ctb-kpi__valor">{formatMoeda(resultadoVisao)}</div>
                    </div>
                    <div className="ctb-kpi">
                      <div className="ctb-kpi__label">Lançamentos</div>
                      <div className="ctb-kpi__valor">{lancamentos.length}</div>
                      <div className="ctb-kpi__meta">{fechadoMesVisao ? 'Competência fechada' : 'Competência aberta'}</div>
                    </div>
                    <div className="ctb-kpi">
                      <div className="ctb-kpi__label">Pendências</div>
                      <div className="ctb-kpi__valor">{pendentesExtrato + sugeridosExtrato}</div>
                      <div className="ctb-kpi__meta">OFX para revisar</div>
                    </div>
                  </div>

                  {embedded && (
                    <>
                      <h3 className="ctb-section-title">Etapa do mês</h3>
                      <div className="ctb-pipeline-focus">
                        <div className="ctb-pipeline-focus__top">
                          <strong className="ctb-pipeline-focus__mes">{MESES_CURTOS[mesOperacao - 1]}</strong>
                          <div className="ctb-pipeline__etapas">
                            {PIPELINE_ETAPAS.map((et) => {
                              const st = mesPipeline(pipeline, mesOperacao);
                              const ok = st.etapas?.includes(et.id);
                              return (
                                <span
                                  key={et.id}
                                  className={`ctb-etapa${ok ? ' ctb-etapa--ok' : ' ctb-etapa--pend'}`}
                                >
                                  {ok ? '✓' : '○'} {et.label}
                                </span>
                              );
                            })}
                          </div>
                          {mesPipeline(pipeline, mesOperacao).fechadoEm && (
                            <span className="fis-tag fis-tag--ok" style={{ fontSize: '0.68rem' }}>
                              Fechado {mesPipeline(pipeline, mesOperacao).fechadoEm}
                            </span>
                          )}
                        </div>
                      </div>
                      <h3 className="ctb-section-title">Ano {ano} — visão rápida</h3>
                      <div className="ctb-year-grid" role="group" aria-label={`Meses de ${ano}`}>
                        {Array.from({ length: 12 }, (_, i) => {
                          const mes = i + 1;
                          const st = mesPipeline(pipeline, mes);
                          const fechado = st.etapas?.includes('fechar');
                          const ehSel = mes === mesOperacao;
                          return (
                            <button
                              key={mes}
                              type="button"
                              className={`ctb-year-cell${ehSel ? ' ctb-year-cell--on' : ''}${fechado ? ' ctb-year-cell--ok' : ''}`}
                              onClick={() => setMesOperacao(mes)}
                              aria-pressed={ehSel}
                              title={`${MESES_CURTOS[mes - 1]}/${ano}`}
                            >
                              <span>{MESES_CURTOS[mes - 1]}</span>
                              <span className="ctb-year-cell__dot" aria-hidden />
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  <h3 className="ctb-section-title">
                    {embedded ? 'Últimos lançamentos' : `Pipeline mensal (${ano})`}
                  </h3>
                  {!embedded && (
                  <div className="ctb-pipeline">
                    {Array.from({ length: 12 }, (_, i) => {
                      const mes = i + 1;
                      const st = mesPipeline(pipeline, mes);
                      const ehSel = mes === mesOperacao;
                      return (
                        <div
                          key={mes}
                          className={`ctb-pipeline__mes${ehSel ? ' ctb-pipeline__mes--ref' : ''}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => setMesOperacao(mes)}
                          onKeyDown={(e) => { if (e.key === 'Enter') setMesOperacao(mes); }}
                          style={{ cursor: 'pointer' }}
                        >
                          <strong style={{ minWidth: 36 }}>{MESES_CURTOS[mes - 1]}</strong>
                          <div className="ctb-pipeline__etapas">
                            {PIPELINE_ETAPAS.map((et) => {
                              const ok = st.etapas?.includes(et.id);
                              return (
                                <span
                                  key={et.id}
                                  className={`ctb-etapa${ok ? ' ctb-etapa--ok' : ' ctb-etapa--pend'}`}
                                >
                                  {ok ? '✓' : '○'} {et.label}
                                </span>
                              );
                            })}
                          </div>
                          {st.fechadoEm && (
                            <span className="fis-tag fis-tag--ok" style={{ fontSize: '0.68rem' }}>
                              Fechado {st.fechadoEm}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  )}

                  {!embedded && (
                    <h3 className="fis-subtitle" style={{ margin: '16px 0 8px' }}>
                      Últimos lançamentos
                    </h3>
                  )}
                  {ultimosLanc.length === 0 ? (
                    <p className="fis-empty">Nenhum lançamento — importe extrato ou lance manualmente.</p>
                  ) : (
                    <div className="ctb-cards">
                      <CabecalhoCards colunas={['Data', 'Descrição', 'Débito', 'Crédito', 'Valor', '']} />
                      {ultimosLanc.map((l) => (
                        <CardLancamento
                          key={l.id}
                          data={formatDataBadge(l.data)}
                          dataTitulo={String(l.data).slice(0, 10)}
                          titulo={l.descricaoSimples || l.historico}
                          subtitulo={<SubProcedencia procedencia={l.procedencia} formatDoc={formatDoc} />}
                          colunas={[
                            <Fragment key="d">{contasPartidaLancamento(l, 'debito')}</Fragment>,
                            <Fragment key="c">{contasPartidaLancamento(l, 'credito')}</Fragment>,
                          ]}
                          valor={formatMoeda(l.valor)}
                          natureza={naturezaLancamento(l)}
                          aberto={origemAbertaId === l.id}
                          onToggle={() => alternarOrigemLancamento(l.id)}
                          gridColunas={COLUNAS_VISAO}
                        >
                          <LancamentoOrigemPanel
                            dados={origemPorLanc[l.id]}
                            carregando={origemCarregandoId === l.id}
                            erro={origemErro}
                          />
                        </CardLancamento>
                      ))}
                    </div>
                  )}
                </CtbViewPanel>
              )}

              {view === 'integracoes' && (() => {
                const ehAno = integModo === 'ano';
                const fat = ehAno ? integracaoStatus?.anoInteiro?.faturamento : integracaoStatus?.faturamento;
                const entradas = ehAno ? integracaoStatus?.anoInteiro?.entradas : integracaoStatus?.entradas;
                const fatRazao = ehAno
                  ? (integracaoStatus?.anoInteiro?.faturamento?.lancamentosGerados ?? 0) > 0
                  : (integracaoStatus?.faturamento?.lancamentosGerados ?? 0) > 0;
                const entradasRazao = ehAno
                  ? (integracaoStatus?.anoInteiro?.entradas?.lancamentosGerados ?? 0) > 0
                  : (integracaoStatus?.entradas?.lancamentosGerados ?? 0) > 0;
                return (
                <CtbViewPanel className="sn-panel ctb-panel ctb-panel--integracoes" chrome={(
                  <>
                  <header className="ctb-integ-header">
                    <div className="ctb-integ-header__identity">
                      <h2 className="sn-panel__title ctb-panel__title">Integrações</h2>
                      <span className="ctb-integ-header__periodo">
                        {integModo === 'ano'
                          ? `Jan–Dez/${ano}`
                          : `${MESES_CURTOS[mesOperacao - 1]}/${ano}`}
                      </span>
                      <span className="ctb-integ-header__regime">
                        {integracaoStatus?.regimeLabel || regimeSel}
                      </span>
                    </div>
                    <div className="ctb-integ-modo__btns">
                      <button
                        type="button"
                        className={`fis-btn fis-btn--sm${integModo === 'mes' ? '' : ' fis-btn--ghost'}`}
                        disabled={acaoBusy !== null}
                        onClick={() => { setIntegModo('mes'); carregarDados({ force: true, showLoader: true }); }}
                      >
                        Um mês
                      </button>
                      <button
                        type="button"
                        className={`fis-btn fis-btn--sm${integModo === 'ano' ? '' : ' fis-btn--ghost'}`}
                        disabled={acaoBusy !== null}
                        onClick={() => { setIntegModo('ano'); carregarDados({ force: true, showLoader: true }); }}
                      >
                        Ano inteiro ({ano})
                      </button>
                      <button type="button" className="fis-btn fis-btn--sm fis-btn--ghost"
                        disabled={loadingCentro || acaoBusy !== null}
                        onClick={() => carregarDados({ force: true, showLoader: true })}>
                        Atualizar integrações
                      </button>
                    </div>
                  </header>

                  {integModo === 'mes' && !embedded && mesCompetenciaChips(12)}

                  <div className="ctb-integ-passos">
                    {[
                      { num: '1', sentido: 'tomada', tipo: 'entradas', titulo: 'Entradas — notas tomadas', dados: entradas, noRazao: entradasRazao },
                      { num: '2', sentido: 'emitida', tipo: 'receitas', titulo: 'Saídas — notas emitidas', dados: fat, noRazao: fatRazao },
                    ].map((grupo) => {
                      const linhas = [
                        { fonte: 'xml', chave: 'xml', label: 'XML' },
                        { fonte: 'sieg', chave: 'sieg', label: 'SIEG' },
                        { fonte: 'txt', chave: 'txt', label: 'TXT' },
                        { fonte: 'csv', chave: 'csv', label: 'CSV' },
                        { fonte: 'api', chave: 'api', label: 'API NFS-e' },
                        { fonte: 'manual', chave: 'manual', label: 'Manual' },
                        { fonte: 'pgdas', chave: 'pgdas', label: 'PGDAS-D' },
                        { fonte: 'nao_identificada', chave: 'naoIdentificada', label: 'Canal não registrado', destaque: true },
                        { fonte: 'todas', chave: 'todas', label: grupo.sentido === 'tomada' ? 'Todas as entradas' : 'Todas as saídas', total: true },
                      ].map((item) => {
                        const scope = scopeNotaFonte(grupo.sentido, item.fonte, integModo);
                        const resumo = grupo.dados?.fontes?.[item.chave];
                        const documentos = Number(resumo?.documentos || 0);
                        const valor = Number(resumo?.valor || 0);
                        const lancados = Math.min(documentos, Number(resumo?.lancados || 0));
                        const valorLancado = Math.min(valor, Number(resumo?.valorLancado || 0));
                        const saldo = Math.max(0, documentos - lancados);
                        const saldoValor = Math.max(0, valor - valorLancado);
                        const jaLancado = documentos > 0 && saldo === 0;
                        const parcial = lancados > 0 && saldo > 0;
                        return {
                          scope,
                          nome: item.label,
                          documentos,
                          valor,
                          lancados,
                          saldo,
                          saldoValor,
                          lancado: jaLancado,
                          total: item.total,
                          rodando: acaoBusy === scope,
                          destaque: item.destaque && documentos > 0,
                          situacao: jaLancado
                            ? `Lançado · ${lancados}/${documentos}`
                            : parcial
                              ? `Não lançado · saldo ${saldo}`
                              : item.fonte === 'nao_identificada' ? 'Não lançado · revisar origem' : 'Não lançado',
                          label: labelBtn(scope, jaLancado
                            ? 'Revalidar'
                            : parcial ? 'Lançar saldo' : item.fonte === 'todas' ? 'Lançar tudo' : 'Lançar'),
                          disabled: acaoBusy !== null || documentos === 0,
                          onClick: () => handleImportNotaFonte(grupo.sentido, item.fonte, integModo),
                        };
                      }).filter((item) => item.total || item.documentos > 0);
                      return (
                        <IntegracaoMatrizNotas
                          key={grupo.sentido}
                          num={grupo.num}
                          tipo={grupo.tipo}
                          titulo={grupo.titulo}
                          descricao={grupo.sentido === 'tomada'
                            ? 'Documentos recebidos: despesa/estoque e contas a pagar.'
                            : 'Documentos emitidos: receita e contas a receber.'}
                          total={`${grupo.dados?.notas || 0} documento(s) · ${formatMoeda(grupo.dados?.total || 0)}`}
                          linhas={linhas}
                        />
                      );
                    })}

                    {(() => {
                        const fiscalTipo = integracaoStatus?.fiscal?.tipo;
                        if (fiscalTipo === 'mit') {
                          const fiscal = ehAno ? integracaoStatus?.anoInteiro?.fiscal : integracaoStatus?.fiscal;
                          const impostos = fiscal?.impostosResumo || [];
                          const impostosLancados = impostos.filter((item) => item.lancado).length;
                          const apuracaoLancada = impostos.length > 0 && impostosLancados === impostos.length;
                          const valorApuracao = impostos.reduce((soma, item) => soma + Number(item.valor || 0), 0);
                          return <IntegracaoMatrizNotas
                            num="3"
                            tipo="das"
                            titulo="Impostos — Lucro Presumido"
                            descricao="Cada tributo devido na apuração local aparece separado e informa se a provisão contábil já foi lançada."
                            fonte="Apuração local/MIT já salvo na plataforma, sem consulta externa."
                            total={`${impostos.length} tributo(s) devido(s)`}
                            linhas={[...impostos.map((item) => {
                              const lancado = !!item.lancado;
                              return {
                                scope: `integ-lp-${item.origem}-${item.competencia}`,
                                nome: `${item.imposto} · ${item.competencia?.slice(4, 6)}/${item.competencia?.slice(0, 4)} · ${['IRPJ', 'CSLL'].includes(item.imposto) ? 'trimestral' : 'mensal'}`,
                                documentos: 1,
                                valor: item.valor || 0,
                                lancado,
                                destacarValor: false,
                                rodando: false,
                                situacao: lancado ? 'Lançado · apuração local' : 'Não lançado · apuração local',
                                label: 'Incluído no total',
                                disabled: true,
                              };
                            }), {
                              scope: 'integ-fiscal-lp',
                              nome: 'Total da apuração',
                              documentos: impostos.length,
                              valor: valorApuracao,
                              lancado: apuracaoLancada,
                              total: true,
                              rodando: acaoBusy === 'integ-fiscal-lp',
                              situacao: impostos.length === 0 ? 'Sem imposto devido na fonte disponível' : apuracaoLancada
                                ? `Lançado · ${impostosLancados}/${impostos.length} tributos`
                                : `Não lançado · ${impostos.length - impostosLancados} pendente(s)`,
                              label: labelBtn('integ-fiscal-lp', apuracaoLancada ? 'Revalidar apuração' : 'Lançar apuração'),
                              disabled: acaoBusy !== null || !(ehAno ? fiscal?.competencias > 0 : fiscal?.apuracaoLp),
                              onClick: handleImportFiscal,
                            }]}
                          />;
                        }
                        const scopeEstimativa = integModo === 'ano' ? 'integ-das-est-ano' : 'integ-das-est';
                        const scopePgdas = scopeAuditoriaFonte('pgdas', integModo);
                        const scopeGuiaManual = scopeAuditoriaFonte('das_guia', integModo);
                        const scopeParcelamentos = scopeAuditoriaFonte('parcelamentos', integModo);
                        const fiscalAno = integracaoStatus?.anoInteiro?.fiscal;
                        const estimativaDas = ehAno ? fiscalAno?.estimativaDas : integracaoStatus?.fiscal?.estimativaDas;
                        const pgdasBase = ehAno ? null : integracaoStatus?.fiscal?.pgdasBase;
                        const guiaManual = ehAno ? null : integracaoStatus?.fiscal?.guiaManual;
                        const parcelamentos = ehAno ? null : integracaoStatus?.fiscal?.parcelamentos;
                        const fiscalPorOrigem = ehAno
                          ? (fiscalAno?.lancamentosPorOrigem || {})
                          : (integracaoStatus?.fiscal?.lancamentosPorOrigem || {});
                        const estimativaLancada = ehAno
                          ? (estimativaDas?.competencias > 0
                            && estimativaDas?.competenciasLancadas >= estimativaDas?.competencias)
                          : estimativaDas?.lancamentosGerados > 0;
                        const competenciasPendentes = ehAno
                          ? Math.max(0, Number(estimativaDas?.competencias || 0) - Number(estimativaDas?.competenciasLancadas || 0))
                          : 0;
                        return <IntegracaoMatrizNotas
                          num="3"
                          tipo="das"
                          titulo="Impostos — DAS e parcelamentos"
                          descricao="Projeção, PGDAS, guia enviada e parcelamentos ficam separados."
                          total={ehAno ? `${integracaoStatus?.anoInteiro?.fiscal?.competencias || 0} competência(s) documentada(s)` : '3 fontes de DAS + parcelamentos'}
                          linhas={[
                          {
                            scope: scopeEstimativa,
                            nome: 'DAS calculado pelo sistema · XML + SIEG',
                            documentos: estimativaDas?.documentos || 0,
                            valor: estimativaDas?.valor || 0,
                            lancado: estimativaLancada,
                            rodando: acaoBusy === scopeEstimativa,
                            situacao: estimativaLancada
                              ? 'Lançado · estimativa'
                              : ehAno && estimativaDas?.competenciasLancadas > 0
                                ? `Não lançado · ${competenciasPendentes} competência(s) pendente(s)`
                                : 'Não lançado · estimativa',
                            label: labelBtn(scopeEstimativa, estimativaLancada ? 'Revalidar' : 'Lançar estimativa'),
                            disabled: acaoBusy !== null || !(estimativaDas?.documentos > 0),
                            onClick: () => handleImportDasEstimado(integModo),
                          },
                          {
                            scope: scopePgdas,
                            nome: 'DAS da base · PGDAS local',
                            documentos: pgdasBase?.disponivel ? 1 : 0,
                            valor: pgdasBase?.valor || 0,
                            lancado: fiscalPorOrigem.pgdas > 0,
                            rodando: acaoBusy === scopePgdas,
                            situacao: fiscalPorOrigem.pgdas > 0 ? 'Lançado · PGDAS' : 'Não lançado',
                            label: labelBtn(scopePgdas, fiscalPorOrigem.pgdas > 0 ? 'Revalidar' : 'Lançar DAS'),
                            disabled: acaoBusy !== null || (!ehAno && !pgdasBase?.disponivel),
                            onClick: () => handleImportAuditoria('pgdas', integModo),
                          },
                          {
                            scope: scopeGuiaManual,
                            nome: 'Guia DAS enviada · Auditoria manual',
                            documentos: guiaManual?.disponivel ? 1 : 0,
                            valor: guiaManual?.valor || 0,
                            lancado: fiscalPorOrigem.guiaManual > 0,
                            destacarValor: !pgdasBase?.disponivel,
                            rodando: acaoBusy === scopeGuiaManual,
                            situacao: guiaManual?.disponivel
                              ? (pgdasBase?.disponivel
                                ? 'Não lançado · PGDAS prevalece'
                                : fiscalPorOrigem.guiaManual > 0 ? 'Lançado · guia manual' : 'Não lançado')
                              : 'Não localizada',
                            label: pgdasBase?.disponivel
                              ? 'Coberta pelo PGDAS'
                              : labelBtn(scopeGuiaManual, fiscalPorOrigem.guiaManual > 0 ? 'Revalidar' : 'Lançar DAS'),
                            disabled: acaoBusy !== null || !!pgdasBase?.disponivel || (!ehAno && !guiaManual?.disponivel),
                            onClick: () => handleImportAuditoria('das_guia', integModo),
                          },
                          {
                            scope: scopeParcelamentos,
                            nome: 'Guias de parcelamentos',
                            documentos: parcelamentos?.documentosValidos || 0,
                            valor: parcelamentos?.valorDocumentado || 0,
                            lancado: false,
                            destacarValor: false,
                            rodando: acaoBusy === scopeParcelamentos,
                            situacao: 'Não lançado · exige conferir composição',
                            label: labelBtn(scopeParcelamentos, 'Conferir'),
                            disabled: acaoBusy !== null || (!ehAno && !(parcelamentos?.documentosValidos > 0)),
                            onClick: () => handleImportAuditoria('parcelamentos', integModo),
                          },
                        ]} />;
                      })()}

                    {(() => {
                        const scopeConfigurado = integModo === 'ano' ? 'integ-prolabore-config-ano' : 'integ-prolabore-config';
                        const scopeAuditoria = scopeAuditoriaFonte('prolabore', integModo);
                        const configurado = ehAno ? integracaoStatus?.anoInteiro?.prolaboreConfigurado : integracaoStatus?.prolabore?.configurado;
                        const documentado = ehAno ? integracaoStatus?.anoInteiro?.prolabore : integracaoStatus?.prolabore?.documentado;
                        const configuradosPl = Number(configurado?.registros || 0);
                        const lancadosConfig = Number(configurado?.lancamentosGerados || 0);
                        const completoConfig = ehAno
                          ? Number(configurado?.competencias || 0) > 0 && lancadosConfig >= Number(configurado?.competencias || 0)
                          : configuradosPl > 0 && lancadosConfig > 0;
                        const documentosPl = Number(documentado?.documentosValidos || 0);
                        const lancadosPl = Number(documentado?.lancamentosGerados || 0);
                        const completoPl = documentosPl > 0 && lancadosPl === documentosPl;
                        const composicao = documentado?.composicao || [];
                        const patronalPendente = composicao.some(r => !r.patronal?.documentado || !r.patronal?.lancado);
                        const temPatronal = composicao.some(r => r.patronal?.documentado);
                        return <IntegracaoMatrizNotas
                          num="4"
                          tipo="prolabore"
                          titulo="Folha — pró-labore"
                          descricao="Valor cadastrado e folha documentada ficam em linhas separadas."
                          total="2 fontes de pró-labore"
                          linhas={[
                          {
                            scope: scopeConfigurado,
                            nome: 'Pró-labore · Configurações',
                            mostrarSituacaoVazia: true,
                            documentos: configuradosPl,
                            valor: configurado?.valor || 0,
                            lancado: completoConfig,
                            rodando: acaoBusy === scopeConfigurado,
                            situacao: completoConfig ? 'Lançado · configurações' : configuradosPl ? 'Não lançado' : 'Não cadastrado',
                            label: labelBtn(scopeConfigurado, completoConfig ? 'Revalidar' : 'Lançar'),
                            disabled: acaoBusy !== null || configuradosPl === 0,
                            onClick: () => handleImportProlaboreConfigurado(integModo),
                          },
                          {
                            scope: scopeAuditoria,
                            nome: 'Pró-labore documentado · Auditoria/eSocial',
                            mostrarSituacaoVazia: true,
                            documentos: documentosPl,
                            valor: documentado?.valor || 0,
                            lancado: completoPl && !patronalPendente,
                            rodando: acaoBusy === scopeAuditoria,
                            situacao: documentosPl ? (completoPl ? 'Lançado · documentado' : 'Não lançado') : 'Sem documento vinculado',
                            label: labelBtn(scopeAuditoria, completoPl && !patronalPendente ? 'Revalidar' : 'Lançar folha'),
                            disabled: acaoBusy !== null || (documentosPl === 0 && !temPatronal),
                            onClick: () => handleImportAuditoria('prolabore', integModo),
                          },
                          ...composicao.filter(r => r.patronal?.documentado).map(r => {
                            const periodo = `${r.competencia.slice(4)}/${r.competencia.slice(0, 4)}`;
                            return { scope: `${scopeAuditoria}-${r.competencia}-patronal`, nome: `${periodo} · INSS patronal · S-5011`,
                              documentos: 1, valor: r.patronal.valor ?? 0,
                              mostrarSituacaoVazia: true, lancado: !!r.patronal.lancado,
                              situacao: r.patronal.lancado ? 'Lançado · documentado' : 'Não lançado',
                              label: 'Na folha', disabled: true };
                          }),
                        ]} />;
                      })()}

                    {(() => {
                      const despesas = ehAno
                        ? integracaoStatus?.anoInteiro?.despesasFixas
                        : integracaoStatus?.despesasFixas;
                      const itens = despesas?.itens || [];
                      return <IntegracaoMatrizNotas
                        num="5"
                        tipo="despesas"
                        titulo="Despesas fixas"
                        descricao="Honorários do CPS e demais despesas recorrentes."
                        total={`${despesas?.documentos || 0} provisão(ões) · ${formatMoeda(despesas?.valor || 0)}`}
                        acaoHeader={(
                          <button
                            type="button"
                            className="fis-btn fis-btn--xs fis-btn--ghost"
                            disabled={acaoBusy !== null}
                            onClick={abrirDespesaFixa}
                          >
                            + Nova despesa fixa
                          </button>
                        )}
                        linhas={itens.map((item) => {
                          const scope = `despesa-fixa-${item.chave}-${item.competencia}`;
                          const periodo = `${item.competencia.slice(4, 6)}/${item.competencia.slice(0, 4)}`;
                          return {
                            scope,
                            nome: `${item.nome}${ehAno ? ` · ${periodo}` : ''}`,
                            documentos: item.configurado ? 1 : 0,
                            valor: item.valor || 0,
                            valorAusente: !item.configurado,
                            mostrarSituacaoVazia: true,
                            lancado: !!item.lancado,
                            rodando: acaoBusy === scope,
                            situacao: !item.configurado
                              ? item.motivo
                              : item.lancado ? 'Lançado · provisão a pagar' : 'Não lançado · provisão pendente',
                            label: labelBtn(scope, item.lancado ? 'Revalidar' : 'Lançar provisão'),
                            disabled: acaoBusy !== null || !item.configurado,
                            onClick: () => handleProvisionarDespesaFixa(item),
                          };
                        })}
                      />;
                    })()}
                  </div>

                  <div className="ctb-integ-rodape">
                    <button type="button" className="fis-btn fis-btn--sm" onClick={() => navegarView('extratos')}>
                      Próximo: Importar extrato →
                    </button>
                    <button
                      type="button"
                      className="fis-btn fis-btn--sm fis-btn--primary"
                      disabled={acaoBusy !== null}
                      onClick={() => handleFluxoDocumental(integModo)}
                    >
                      {labelBtn(`integ-documental-${integModo}`, `Fluxo documental completo — ${labelPeriodoIntegracao}`)}
                    </button>
                  </div>
                  </>
                )}>
                  <ol className="ctb-integ-guia">
                    <li><strong>Integrações</strong> (esta aba) — entradas, saídas e auditoria documental → razão.</li>
                    <li><strong>Importador de extrato</strong> — OFX ou planilha Asaas → classificar → lançar.</li>
                    <li><strong>Conciliação</strong> — cruzar banco com tributos pagos.</li>
                    <li><strong>Relatórios</strong> — DRE, balancete, razão.</li>
                  </ol>
                </CtbViewPanel>
                );
              })()}

              {view === 'extratos' && (
                <CtbViewPanel className="sn-panel ctb-panel ctb-panel--extratos" chrome={(
                  <>
                  {/* Faixa única: título, números e ações na mesma
                      linha. Os cartões grandes ocupavam meia tela e roubavam
                      espaço do que importa, que é a fila «A confirmar». */}
                  <CtbSubHeader
                    grupos={[
                      {
                        rotulo: 'Extrato',
                        conteudo: <SubHeaderInfo>{ano}</SubHeaderInfo>,
                      },
                      {
                        conteudo: (
                          <div className="ctb-mini-stats" role="status" aria-label="Resumo do extrato">
                            <span className="ctb-mini-stat" title="Já viraram lançamento no razão">
                              <b>{conciliadosExtrato}</b> no razão
                            </span>
                            <span className="ctb-mini-stat ctb-mini-stat--ok" title="Confiança alta — prontos para gerar lançamento">
                              <b>{classificadosExtrato}</b> prontos
                            </span>
                            <span
                              className={`ctb-mini-stat${sugeridosExtrato > 0 ? ' ctb-mini-stat--alerta' : ''}`}
                              title="Precisam da sua confirmação antes de virar lançamento"
                            >
                              <b>{sugeridosExtrato}</b> a confirmar
                            </span>
                            {pendentesExtrato > 0 && (
                              <span className="ctb-mini-stat" title="Ainda sem conta sugerida">
                                <b>{pendentesExtrato}</b> sem classificar
                              </span>
                            )}
                          </div>
                        ),
                      },
                      {
                        conteudo: (
                          <>
                            <ExtratoActionButton
                              idleLabel="1 · Importar extrato"
                              busyPhase={importOfx.phase}
                              busy={importOfx.status === 'loading'}
                              progress={importOfx.progress}
                              done={importOfx.status === 'done'}
                              doneText={importOfxDoneText}
                              disabled={extratoBusy && importOfx.status !== 'loading'}
                              onClick={() => abrirImportOfx(null)}
                            />
                            {pendentesExtrato > 0 && sugestoes.length === 0 && classificadosExtrato === 0 && !classifRodando && (
                              <button
                                type="button"
                                className="fis-btn fis-btn--sm"
                                onClick={iniciarClassificacaoLive}
                                title="Classifica os pendentes ao vivo, mostrando cada conta em tempo real"
                              >
                                2 · Classificar automaticamente ({pendentesExtrato})
                              </button>
                            )}
                          </>
                        ),
                      },
                    ]}
                    acao={(
                      <ExtratoActionButton
                        idleLabel={`3 · Gerar lançamentos (${classificadosExtrato})`}
                        busyPhase={processarLanc.phase}
                        busy={processarLanc.status === 'loading'}
                        progress={processarLanc.progress}
                        done={processarLanc.status === 'done'}
                        doneText={processarLancDoneText}
                        disabled={(extratoBusy && processarLanc.status !== 'loading') || extratoEmDia}
                        primary
                        onClick={handleProcessarPendentes}
                      />
                    )}
                  />

                  {/* A faixa verde «Importado …» saiu: repetia, numa
                      caixa colorida de largura inteira, o que o próprio botão
                      de import já diz ao terminar e o que os contadores da
                      faixa acima mostram. Enquanto lê o arquivo, o estado vive
                      no botão. */}

                  {extratoResumo?.meses?.length > 0 && (
                    <div className="ctb-extrato-meses">
                      {extratoResumo.meses.map((m) => {
                        const [, mm] = m.competencia.split('-');
                        const label = MESES_CURTOS[Number(mm) - 1] || m.competencia;
                        const ativo = extratoMesFiltro === String(Number(mm));
                        return (
                          <button
                            key={m.competencia}
                            type="button"
                            className={`ctb-extrato-mes-chip${ativo ? ' ctb-extrato-mes-chip--ativo' : ''}`}
                            onClick={() => setExtratoMesFiltro(String(Number(mm)))}
                            title={`${m.conciliado} lançados · ${m.pendente} pendentes`}
                          >
                            {label} ({m.total})
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className={`ctb-extrato-mes-chip${extratoMesFiltro === 'todos' ? ' ctb-extrato-mes-chip--ativo' : ''}`}
                        onClick={() => setExtratoMesFiltro('todos')}
                      >
                        Todos
                      </button>
                    </div>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".ofx,.OFX,.xlsx,.XLSX,.xls,.XLS,.csv,.CSV"
                    style={{ display: 'none' }}
                    onChange={handleImportOfx}
                  />

                  {extratoEmDia && processarLanc.status === 'idle' && importOfx.status === 'idle' && !classifVisivel && (
                    <p className="ctb-extrato-bar__hint">{conciliadosExtrato} no razão — nada pendente.</p>
                  )}

                  {/* Progresso em uma linha. O cartão anterior tinha
                      título, contador, botão, trilho e dois chips — meia tela
                      para dizer «estou classificando». Agora é trilho fino e
                      um número; o resultado aparece nos blocos abaixo. */}
                  {classifVisivel && (
                    <div
                      className={`ctb-classif-linha${classifJob.fase === 'erro' ? ' ctb-classif-linha--err' : ''}`}
                      role="status"
                    >
                      <span className="ctb-classif-linha__txt">
                        {classifJob.fase === 'erro'
                          ? (classifJob.erro || 'Falha na classificação.')
                          : `Classificando ${classifJob.feitos}/${classifJob.total || '—'}`}
                      </span>
                      {classifRodando && (
                        <>
                          <span className="ctb-classif-linha__track" aria-hidden>
                            <span className="ctb-classif-linha__bar" style={{ width: `${classifPct}%` }} />
                          </span>
                          <button type="button" className="fis-btn fis-btn--sm" onClick={handlePararClassif}>
                            Parar
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  </>
                )}>
                  {itensRevisaoTodos.length > 0 && (
                    <BlocoExtrato
                      titulo="Revisar classificação"
                      tom="confirmar"
                      contagem={itensRevisao.length === itensRevisaoTodos.length
                        ? itensRevisaoTodos.length
                        : `${itensRevisao.length}/${itensRevisaoTodos.length}`}
                      hint={`${resumoRevisao.sugeridos} com sugestão do sistema · ${resumoRevisao.semConta} ainda sem conta. Confirmar uma sugestão não cria o lançamento; isso acontece somente no passo 3.`}
                      busca={buscaRevisao}
                      onBusca={setBuscaRevisao}
                      acao={sugestoes.length > 0 ? (
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary"
                          disabled={extratoBusy || loteBusy}
                          onClick={handleConfirmarTodasSugestoes}
                          title="Aceita somente as contas propostas pelo sistema. Os itens sem sugestão continuam nesta fila."
                        >
                          Usar todas as sugestões ({sugestoes.length})
                        </button>
                      ) : (!classifRodando && pendentesExtrato > 0 && classificadosExtrato === 0 ? (
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary"
                          disabled={extratoBusy}
                          onClick={iniciarClassificacaoLive}
                        >
                          2 · Classificar automaticamente ({pendentesExtrato})
                        </button>
                      ) : null)}
                      renderLote={(contexto) => barraLoteExtrato('revisao', contexto)}
                      itens={itensRevisao}
                      modo="cards"
                      gridColunas={COLUNAS_EXTRATO}
                      colunas={['Sel. · data', 'Histórico', 'Débito', 'Crédito', 'Motivo', 'Valor', '']}
                      renderLinha={cardExtratoEditavel}
                    />
                  )}

                  {itensRevisaoTodos.length === 0 && classificadosExtrato > 0 && (
                    <section className="ctb-extrato-proxima" aria-label="Próxima etapa do fluxo do extrato">
                      <div className="ctb-extrato-proxima__texto">
                        <span className="ctb-extrato-proxima__rotulo">Próxima etapa</span>
                        <h3>Classificação concluída</h3>
                        <p>
                          {classificadosExtrato} movimento(s) estão confirmados. Agora envie as partidas para o razão.
                        </p>
                      </div>
                      <ol className="ctb-extrato-fluxo" aria-label="Etapas do processamento do OFX">
                        <li className="ctb-extrato-fluxo__passo ctb-extrato-fluxo__passo--feito">
                          <span>✓</span><b>1</b> Importar extrato
                        </li>
                        <li className="ctb-extrato-fluxo__passo ctb-extrato-fluxo__passo--feito">
                          <span>✓</span><b>2</b> Classificar
                        </li>
                        <li className="ctb-extrato-fluxo__passo ctb-extrato-fluxo__passo--atual">
                          <span>→</span><b>3</b> Gerar lançamentos
                        </li>
                      </ol>
                      <ExtratoActionButton
                        idleLabel={`3 · Gerar lançamentos (${classificadosExtrato})`}
                        busyPhase={processarLanc.phase}
                        busy={processarLanc.status === 'loading'}
                        progress={processarLanc.progress}
                        done={processarLanc.status === 'done'}
                        doneText={processarLancDoneText}
                        disabled={(extratoBusy && processarLanc.status !== 'loading') || extratoEmDia}
                        primary
                        onClick={handleProcessarPendentes}
                      />
                    </section>
                  )}

                  {itensRevisaoTodos.length === 0 && classificadosExtrato === 0 && conciliadosExtrato > 0 && (
                    <section className="ctb-extrato-proxima ctb-extrato-proxima--concluida" aria-label="Fluxo do extrato concluído">
                      <div className="ctb-extrato-proxima__texto">
                        <span className="ctb-extrato-proxima__rotulo">Concluído com sucesso</span>
                        <h3>Extrato enviado ao razão</h3>
                        <p>
                          {conciliadosExtrato} movimento(s) foram transformados em lançamentos contábeis. Você pode conferi-los ou seguir para os demonstrativos.
                        </p>
                      </div>
                      <ol className="ctb-extrato-fluxo" aria-label="Etapas concluídas do processamento do OFX">
                        <li className="ctb-extrato-fluxo__passo ctb-extrato-fluxo__passo--feito">
                          <span>✓</span><b>1</b> Extrato importado
                        </li>
                        <li className="ctb-extrato-fluxo__passo ctb-extrato-fluxo__passo--feito">
                          <span>✓</span><b>2</b> Classificado
                        </li>
                        <li className="ctb-extrato-fluxo__passo ctb-extrato-fluxo__passo--feito">
                          <span>✓</span><b>3</b> No razão
                        </li>
                      </ol>
                      <div className="ctb-extrato-proxima__acoes">
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary"
                          onClick={() => navegarView('lancamentos')}
                        >
                          Ver lançamentos
                        </button>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm"
                          onClick={() => navegarView('relatorios')}
                        >
                          Abrir relatórios
                        </button>
                      </div>
                    </section>
                  )}
                </CtbViewPanel>
              )}

              {view === 'lancamentos' && (
                <CtbViewPanel className="sn-panel ctb-panel ctb-lancamentos" chrome={(
                  <>
                    <CtbSubHeader
                      grupos={[
                        {
                          rotulo: 'Período',
                          conteudo: (
                            <CtbSeg
                              itens={[
                                { id: 'mes', label: `${MESES_CURTOS[mesOperacao - 1]}/${ano}` },
                                { id: 'ano', label: `Ano ${ano}` },
                              ]}
                              ativo={lancVerTodos ? 'ano' : 'mes'}
                              onEscolher={(id) => setLancVerTodos(id === 'ano')}
                              aria="Período dos lançamentos"
                            />
                          ),
                        },
                        modulosLanc.length > 0 && {
                          rotulo: 'Origem',
                          conteudo: (
                            <CtbSeg
                              itens={[
                                { id: 'todos', label: 'Todos', n: lancamentos.length },
                                ...modulosLanc.map((m) => ({ id: m.id, label: m.rotulo, n: m.total })),
                              ]}
                              ativo={moduloFiltro}
                              onEscolher={setModuloFiltro}
                              aria="Filtrar lançamentos por origem"
                              nu
                            />
                          ),
                        },
                      ]}
                      acao={(
                        <>
                          <button
                            type="button"
                            className="fis-btn fis-btn--sm"
                            disabled={lancVerTodos || pendenciasPagamento.length === 0 || acaoBusy !== null}
                            title={lancVerTodos ? 'Selecione um mês para pagar obrigações em lote.' : undefined}
                            onClick={() => abrirPagamento(null, true)}
                          >
                            Pagar todos{pendenciasPagamento.length ? ` (${pendenciasPagamento.length})` : ''}
                          </button>
                          <button
                            type="button"
                            className="fis-btn fis-btn--sm fis-btn--primary"
                            onClick={() => {
                              cancelarEdicaoLancamento();
                              setShowLancForm((v) => !v);
                            }}
                          >
                            {showLancForm ? 'Cancelar' : '+ Novo'}
                          </button>
                        </>
                      )}
                    />
                    {showLancForm && (
                      <section className="ctb-lanc-form ctb-lanc-form--novo">
                        <header className="ctb-lanc-form__head">
                          <span className="ctb-lanc-form__icone" aria-hidden="true">+</span>
                          <span><strong>Novo lançamento</strong><small>Informe a partida dobrada completa</small></span>
                        </header>
                        <div className="ctb-lanc-form__grid">
                          <label className="ctb-lanc-form__campo ctb-lanc-form__campo--data">
                            <span>Data</span>
                            <input type="date" className="fis-input fis-input--sm" value={lancForm.data} onChange={(e) => setLancForm({ ...lancForm, data: e.target.value })} />
                          </label>
                          <label className="ctb-lanc-form__campo ctb-lanc-form__campo--historico">
                            <span>Histórico</span>
                            <input type="text" className="fis-input fis-input--sm" value={lancForm.historico} onChange={(e) => setLancForm({ ...lancForm, historico: e.target.value })} />
                          </label>
                          <label className="ctb-lanc-form__campo ctb-lanc-form__campo--valor">
                            <span>Valor</span>
                            <input type="text" className="fis-input fis-input--sm" placeholder="0,00" value={lancForm.valor} onChange={(e) => setLancForm({ ...lancForm, valor: e.target.value })} />
                          </label>
                          <label className="ctb-lanc-form__campo ctb-lanc-form__campo--debito">
                            <span>Débito</span>
                            <SeletorConta
                              valor={lancForm.contaDebitoId}
                              contas={contasSelecionaveis}
                              contaPorId={planoPorId}
                              placeholder="Selecionar conta de débito"
                              onChange={(id) => setLancForm({ ...lancForm, contaDebitoId: id })}
                              onCriarConta={abrirCadastroContaPeloSeletor}
                              onAtivarContaSped={materializarContaSped}
                            />
                          </label>
                          <label className="ctb-lanc-form__campo ctb-lanc-form__campo--credito">
                            <span>Crédito</span>
                            <SeletorConta
                              valor={lancForm.contaCreditoId}
                              contas={contasSelecionaveis}
                              contaPorId={planoPorId}
                              placeholder="Selecionar conta de crédito"
                              onChange={(id) => setLancForm({ ...lancForm, contaCreditoId: id })}
                              onCriarConta={abrirCadastroContaPeloSeletor}
                              onAtivarContaSped={materializarContaSped}
                            />
                          </label>
                        </div>
                        <footer className="ctb-lanc-form__footer">
                          <span>Débito e crédito devem ter o mesmo valor.</span>
                          <div className="ctb-lanc-form__acoes">
                            <button type="button" className="fis-btn fis-btn--sm fis-btn--ghost" onClick={() => setShowLancForm(false)}>Cancelar</button>
                          <button
                            type="button"
                            className="fis-btn fis-btn--sm"
                            disabled={acaoBusy === 'lancamento'}
                            onClick={handleSalvarLancamento}
                          >
                            {labelBtn('lancamento', 'Salvar lançamento')}
                          </button>
                          </div>
                        </footer>
                      </section>
                    )}
                  </>
                )} bodyClassName="ctb-view-panel__body--table ctb-lancamentos__body">
                  {/* Mesmo bloco do extrato: altura fixa, rolagem
                      própria e paginação de 50. O razão de um ano passa de mil
                      linhas — e cada linha aqui monta até 3 <tr>. */}
                  <BlocoExtrato
                    titulo="Razão do período"
                    tom="neutro"
                    className="ctb-lancamentos__razao"
                    contagem={lancamentosVisiveis.length === lancamentos.length
                      ? lancamentos.length
                      : `${lancamentosVisiveis.length}/${lancamentos.length}`}
                    busca={lancBusca}
                    onBusca={setLancBusca}
                    itens={lancamentosVisiveis}
                    sentidoDe={(l) => (naturezaLancamento(l) === 'entrada' ? 'C' : 'D')}
                    modo="cards"
                    gridColunas={COLUNAS_LANC}
                    colunas={['Data', 'Descrição', 'Débito', 'Crédito', 'Valor', '']}
                    renderLinha={((l) => {
                          const natureza = naturezaLancamento(l);
                          if (editingLancId === l.id) {
                            return (
                              <article key={l.id} className="ctb-lanc-form ctb-lanc-form--editar">
                                <header className="ctb-lanc-form__head">
                                  <span className="ctb-lanc-form__icone" aria-hidden="true">✎</span>
                                  <span><strong>Editar lançamento</strong><small>Revise o histórico e as duas contas da partida</small></span>
                                </header>
                                <div className="ctb-lanc-form__grid">
                                  <label className="ctb-lanc-form__campo ctb-lanc-form__campo--data">
                                    <span>Data</span>
                                    <input
                                      type="date"
                                      className="fis-input fis-input--sm"
                                      value={lancEditForm.data}
                                      onChange={(e) => setLancEditForm({ ...lancEditForm, data: e.target.value })}
                                    />
                                  </label>
                                  <label className="ctb-lanc-form__campo ctb-lanc-form__campo--historico">
                                    <span>Histórico</span>
                                    <input
                                      className="fis-input fis-input--sm"
                                      value={lancEditForm.historico}
                                      onChange={(e) => setLancEditForm({ ...lancEditForm, historico: e.target.value })}
                                    />
                                  </label>
                                  <label className="ctb-lanc-form__campo ctb-lanc-form__campo--valor">
                                    <span>Valor</span>
                                    <input
                                      className="fis-input fis-input--sm"
                                      value={lancEditForm.valor}
                                      onChange={(e) => setLancEditForm({ ...lancEditForm, valor: e.target.value })}
                                    />
                                  </label>
                                  <label className="ctb-lanc-form__campo ctb-lanc-form__campo--debito">
                                    <span>Débito</span>
                                    <SeletorConta
                                      valor={lancEditForm.contaDebitoId}
                                      contas={contasSelecionaveis}
                                      contaPorId={planoPorId}
                                      placeholder="Selecionar conta de débito"
                                      onChange={(id) => setLancEditForm({ ...lancEditForm, contaDebitoId: id })}
                                      onCriarConta={abrirCadastroContaPeloSeletor}
                                      onAtivarContaSped={materializarContaSped}
                                    />
                                  </label>
                                  <label className="ctb-lanc-form__campo ctb-lanc-form__campo--credito">
                                    <span>Crédito</span>
                                    <SeletorConta
                                      valor={lancEditForm.contaCreditoId}
                                      contas={contasSelecionaveis}
                                      contaPorId={planoPorId}
                                      placeholder="Selecionar conta de crédito"
                                      onChange={(id) => setLancEditForm({ ...lancEditForm, contaCreditoId: id })}
                                      onCriarConta={abrirCadastroContaPeloSeletor}
                                      onAtivarContaSped={materializarContaSped}
                                    />
                                  </label>
                                </div>
                                <footer className="ctb-lanc-form__footer">
                                  <span>Esta alteração gera uma nova versão auditável do lançamento.</span>
                                  <div className="ctb-lanc-form__acoes">
                                    <button type="button" className="fis-btn fis-btn--sm fis-btn--ghost" onClick={cancelarEdicaoLancamento}>Cancelar</button>
                                    <button
                                      type="button"
                                      className="fis-btn fis-btn--sm"
                                      disabled={acaoBusy === 'lancamento'}
                                      onClick={handleSalvarLancamentoEditado}
                                    >
                                      Salvar alteração
                                    </button>
                                  </div>
                                </footer>
                              </article>
                            );
                          }
                          return (
                            <CardLancamento
                              key={l.id}
                              data={formatDataBadge(l.data)}
                              dataTitulo={String(l.data).slice(0, 10)}
                              titulo={l.descricaoSimples || l.historico}
                              subtitulo={<SubProcedencia procedencia={l.procedencia} formatDoc={formatDoc} />}
                              colunas={[
                                <Fragment key="d">{contasPartidaLancamento(l, 'debito')}</Fragment>,
                                <Fragment key="c">{contasPartidaLancamento(l, 'credito')}</Fragment>,
                              ]}
                              valor={formatMoeda(l.valor)}
                              natureza={natureza}
                              aberto={origemAbertaId === l.id}
                              onToggle={() => alternarOrigemLancamento(l.id)}
                              gridColunas={COLUNAS_LANC}
                              acao={(
                                <span className="ctb-lancamento-acoes">
                                  {l.pagavel && (
                                    <button
                                      type="button"
                                      className="fis-btn fis-btn--sm"
                                      disabled={l.pago || acaoBusy !== null}
                                      title={l.pago && l.dataPagamento ? `Pago em ${formatDataBr(l.dataPagamento)}` : undefined}
                                      onClick={() => abrirPagamento(l, false)}
                                    >
                                      {l.pago ? 'Pago' : 'Pagar'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="fis-btn fis-btn--sm"
                                    onClick={() => iniciarEdicaoLancamento(l)}
                                  >
                                    Editar
                                  </button>
                                </span>
                              )}
                            >
                              <LancamentoOrigemPanel
                                dados={origemPorLanc[l.id]}
                                carregando={origemCarregandoId === l.id}
                                erro={origemErro}
                              />
                            </CardLancamento>
                          );
                        })}
                  />
                </CtbViewPanel>
              )}

              {view === 'conciliacao' && (
                <CtbViewPanel className="sn-panel ctb-panel" chrome={(
                  <>
                  <CtbSubHeader
                    grupos={[
                      {
                        rotulo: 'Conciliação',
                        conteudo: <SubHeaderInfo>{`${MESES_CURTOS[mesOperacao - 1]}/${ano}`}</SubHeaderInfo>,
                      },
                      {
                        conteudo: (
                          <SubHeaderInfo>
                            Movimento lançado vira conciliado; pagamento à Receita cruza com DAS/MIT do mês.
                          </SubHeaderInfo>
                        ),
                      },
                    ]}
                    acao={(
                      <>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary"
                          disabled={acaoBusy !== null}
                          onClick={handleConciliar}
                        >
                          {labelBtn('conciliacao', 'Conciliação automática')}
                        </button>
                      </>
                    )}
                  />
                  {!embedded && mesCompetenciaChips(12)}
                  </>
                )} bodyClassName="ctb-view-panel__body--table">
                  {/* Mesmo bloco do extrato e do razão: um OFX de ano inteiro
                      traz milhares de movimentos e a lista era renderizada inteira. */}
                  <BlocoExtrato
                    titulo="Movimentos do período"
                    tom="neutro"
                    contagem={movConciliacaoVisiveis.length === movimentos.length
                      ? movimentos.length
                      : `${movConciliacaoVisiveis.length}/${movimentos.length}`}
                    busca={buscaConciliacao}
                    onBusca={setBuscaConciliacao}
                    itens={movConciliacaoVisiveis}
                    cabecalho={(
                      <tr>
                        <th>Data</th>
                        <th>Descrição</th>
                        <th className="ctb-col-num">Valor</th>
                        <th>Status</th>
                      </tr>
                    )}
                    renderLinha={((m) => (
                      <tr key={m.id}>
                        <td><span className="ctb-date-badge">{formatDataBadge(m.data)}</span></td>
                        <td><span className="ctb-mov-hist" title={m.descricao}>{m.descricaoSimples || m.descricao}</span></td>
                        <td className={`ctb-col-num ctb-mov-valor ctb-mov-valor--${m.tipo === 'C' ? 'entrada' : 'saida'}`}>
                          {formatMoeda(m.valor)}
                        </td>
                        <td><span className={`ctb-mov-status ctb-mov-status--${m.status}`}>{m.status}</span></td>
                      </tr>
                    ))}
                  />
                </CtbViewPanel>
              )}

              {view === 'relatorios' && (
                <RelatoriosPanel
                  empresaId={empresaId}
                  ano={ano}
                  mesOperacao={mesOperacao}
                  planoContas={planoContas}
                />
              )}

              {view === 'plano-contas' && (
                <CtbViewPanel className="sn-panel ctb-panel" chrome={(
                  <>
                  {/* Barra de uma linha: título + contagem, chips de grupo, busca e ação.
                      Tudo o que era header solto virou esta faixa única. */}
                  <CtbSubHeader
                    grupos={[
                      {
                        rotulo: 'Plano',
                        conteudo: (
                          <SubHeaderInfo>
                            {planoFiltrado.length === planoContagemGrupo.todos
                              ? `${planoContagemGrupo.todos} contas`
                              : `${planoFiltrado.length} de ${planoContagemGrupo.todos} contas`}
                          </SubHeaderInfo>
                        ),
                      },
                      {
                        rotulo: 'Grupo',
                        conteudo: (
                          <div className="ctb-modulo-chips ctb-modulo-chips--inline">
                            {PLANO_GRUPOS.map((g) => (
                              <button
                                key={g.id}
                                type="button"
                                className={`ctb-modulo-chip${planoGrupo === g.id ? ' ctb-modulo-chip--ativo' : ''}`}
                                onClick={() => setPlanoGrupo(g.id)}
                              >
                                {g.label}
                                <span className="ctb-modulo-chip__n">{planoContagemGrupo[g.id] ?? 0}</span>
                              </button>
                            ))}
                          </div>
                        ),
                      },
                      {
                        conteudo: (
                          <input
                            className="fis-input fis-input--sm"
                            placeholder="Buscar código ou nome…"
                            value={planoBusca}
                            onChange={(e) => setPlanoBusca(e.target.value)}
                          />
                        ),
                      },
                    ]}
                    acao={(
                      <>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--primary"
                          onClick={() => setShowContaForm((v) => !v)}
                        >
                          {showContaForm ? 'Cancelar' : '+ Nova conta'}
                        </button>
                      </>
                    )}
                  />
                  <p className="ctb-plano-aviso">
                    <strong>Plano referencial SPED P150</strong> — as contas do referencial têm estrutura fixa;
                    subcontas por cliente/fornecedor podem ser criadas, renomeadas e inativadas.
                    <span className="ctb-plano-aviso-hint">
                      Passe o mouse na linha para as ações, ou clique com o botão direito para o menu completo.
                    </span>
                  </p>
                  {showContaForm && (
                    <div className="fis-card ctb-plano-form">
                      <label>
                        Conta SPED pai (referencial)
                        <select className="fis-input" value={contaForm.referencialCodigo} onChange={(e) => setContaForm({ ...contaForm, referencialCodigo: e.target.value })}>
                          <option value="1.01.01.02.01">1.01.01.02.01 — Bancos Conta Movimento</option>
                          <option value="3.01.01.02">3.01.01.02 — Receita de Prestação de Serviços</option>
                          <option value="4.02.02.05.01">4.02.02.05.01 — Outras Despesas Operacionais (software)</option>
                          <option value="4.02.02.04.19">4.02.02.04.19 — Outras Despesas Gerais</option>
                          <option value="4.02.02.02.01">4.02.02.02.01 — Aluguéis</option>
                          <option value="4.02.02.04.02">4.02.02.04.02 — Veículos e Transporte</option>
                        </select>
                      </label>
                      <label>
                        Nome da subconta (cliente)
                        <input className="fis-input" value={contaForm.descricao} onChange={(e) => setContaForm({ ...contaForm, descricao: e.target.value })} placeholder="Ex.: Restaurante XYZ" />
                      </label>
                      <div className="ctb-extrato-bar" style={{ padding: 0, border: 'none', background: 'transparent' }}>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm"
                          disabled={acaoBusy === 'plano'}
                          onClick={handleCriarConta}
                        >
                          {labelBtn('plano', 'Salvar subconta')}
                        </button>
                      </div>
                    </div>
                  )}
                  </>
                )} bodyClassName="ctb-view-panel__body--table">
                  <table className="ctb-lanc-table ctb-plano-table ctb-arv-table">
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th>Conta</th>
                        <th>Tipo</th>
                        <th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {planoVisivel.length === 0 && (
                        <tr className="ctb-arv-vazio">
                          <td colSpan={4}>Nenhuma conta encontrada com esse filtro.</td>
                        </tr>
                      )}
                      {planoVisivel.map((c) => {
                        const grupo = String(c.codigo || '').charAt(0);
                        // `nivel` vem do backend; o fallback pelo código cobre conta legada sem nível.
                        const nivel = Number(c.nivel) || String(c.codigo || '').split('.').length;
                        const fixa = c.origem === 'referencial';
                        const contaBaseSped = fixa && c.analitica && !c.disponivel;
                        const subcontaEmpresa = c.origem === 'extensao' && c.analitica;
                        const referencialConta = String(c.referencialCodigo || c.referencial_codigo || '');
                        const contaBancariaFolha = subcontaEmpresa
                          && referencialConta === '1.01.01.02.01';
                        const desc = c.descricao || c.nome || '';
                        // Vaga tem `id: null`, e `planoEditId` também começa null —
                        // sem o guard, `null === null` marcava TODA vaga como em edição
                        // e a linha aparecia com input vazio no lugar do nome sugerido.
                        const editando = c.id != null && planoEditId === c.id;
                        const comNovaLinha = planoNovaLinha?.ancoraId === c.id;
                        const ehNova = planoCriadasIds.includes(Number(c.id));
                        const aClassificar = /a\s*classificar/i.test(desc);
                        const tituloFixa = 'Conta do plano referencial SPED — estrutura fixa: não pode ser renomeada nem inativada.';
                        return (
                          <Fragment key={c.id ?? c.codigo}>
                            <tr
                              className={[
                                'ctb-arv-row',
                                c.analitica ? 'ctb-arv-row--anal' : 'ctb-arv-row--sint',
                                `ctb-arv-row--nivel-${Math.min(Math.max(nivel, 1), 6)}`,
                                // Vaga do referencial: existe no catálogo, ainda não
                                // foi aberta nesta empresa. É onde o usuário PODE criar.
                                c.disponivel ? 'ctb-arv-row--vaga' : '',
                                contaBaseSped ? 'ctb-arv-row--sped-base' : '',
                                subcontaEmpresa ? 'ctb-arv-row--subconta' : '',
                                // Grupo de 1º/2º nível abre bloco: ganha respiro acima.
                                (Number(c.nivel) || String(c.codigo || '').split('.').length) <= 2
                                  && !c.analitica ? 'ctb-arv-row--grupo' : '',
                                fixa ? 'ctb-arv-row--fixa' : '',
                                editando ? 'ctb-plano-row--editing' : '',
                                comNovaLinha ? 'ctb-arv-row--ancora' : '',
                              ].filter(Boolean).join(' ')}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                // Clampa na viewport para o menu nunca nascer cortado na borda.
                                const LARG = 232;
                                const ALT = 250;
                                const x = Math.min(e.clientX, window.innerWidth - LARG - 8);
                                const y = Math.min(e.clientY, window.innerHeight - ALT - 8);
                                setPlanoMenu({ conta: c, x: Math.max(8, x), y: Math.max(8, y) });
                              }}
                            >
                              <td className={`ctb-plano-codigo ctb-arv-codigo ctb-arv-codigo--g${grupo}`}>{c.codigo}</td>
                              <td
                                className="ctb-arv-conta"
                                style={{ paddingLeft: 10 + Math.max(0, nivel - 1) * 16 }}
                              >
                                {editando ? (
                                  <div className="ctb-plano-edit-wrap">
                                    <input
                                      className="fis-input fis-input--table ctb-plano-edit-input"
                                      value={planoEditNome}
                                      onChange={(e) => setPlanoEditNome(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') handleSalvarPlanoNome();
                                        if (e.key === 'Escape') cancelarEdicaoPlano();
                                      }}
                                      autoFocus
                                    />
                                    <button
                                      type="button"
                                      className="ctb-plano-edit-icon"
                                      title="Salvar"
                                      disabled={acaoBusy === 'plano'}
                                      onClick={handleSalvarPlanoNome}
                                    >
                                      ✓
                                    </button>
                                    <button
                                      type="button"
                                      className="ctb-plano-edit-icon ctb-plano-edit-icon--cancel"
                                      title="Cancelar"
                                      onClick={cancelarEdicaoPlano}
                                    >
                                      ✕
                                    </button>
                                  </div>
                                ) : (
                                  <span className="ctb-arv-nome-wrap">
                                    {contaBaseSped && (
                                      <span
                                        className="ctb-arv-sped-mark"
                                        title="Conta-base do plano referencial SPED"
                                        aria-label="Conta-base SPED"
                                      >
                                        S
                                      </span>
                                    )}
                                    {subcontaEmpresa && (
                                      <span className="ctb-arv-ramo" aria-hidden="true">↳</span>
                                    )}
                                    <button
                                      type="button"
                                      className={`ctb-plano-nome${fixa ? '' : ' ctb-plano-nome--editavel'}`}
                                      disabled={fixa}
                                      onClick={() => !fixa && iniciarEdicaoPlano(c)}
                                      title={fixa ? tituloFixa : 'Clique para renomear'}
                                    >
                                      {desc}
                                    </button>
                                    {ehNova && <span className="ctb-arv-selo ctb-arv-selo--novo">novo</span>}
                                    {aClassificar && (
                                      <span className="ctb-arv-selo ctb-arv-selo--classificar">a classificar</span>
                                    )}
                                  </span>
                                )}
                              </td>
                              <td>
                                <span
                                  className={`ctb-plano-badge ${c.disponivel
                                    ? 'ctb-plano-badge--vaga'
                                    : contaBaseSped
                                      ? 'ctb-plano-badge--sped'
                                      : subcontaEmpresa
                                        ? 'ctb-plano-badge--subconta'
                                        : (c.analitica ? 'ctb-plano-badge--anal' : 'ctb-plano-badge--sint')}`}
                                  title={c.disponivel
                                    ? `Prevista no referencial SPED e ainda não aberta nesta empresa — clique em «criar conta» para abrir`
                                    : contaBaseSped
                                      ? `Conta-base do referencial SPED (${labelTipoPlano(c.tipo)}) — organiza o vínculo e recebe subcontas`
                                      : subcontaEmpresa
                                        ? `Subconta analítica da empresa (${labelTipoPlano(c.tipo)}) — recebe lançamento`
                                        : c.analitica
                                          ? `Analítica (${labelTipoPlano(c.tipo)}) — recebe lançamento e subconta`
                                          : `Sintética (${labelTipoPlano(c.tipo)}) — só totaliza; não recebe lançamento`}
                                >
                                  {c.disponivel
                                    ? 'disponível'
                                    : contaBaseSped
                                      ? 'conta-base SPED'
                                      : subcontaEmpresa
                                        ? 'subconta'
                                        : (c.analitica ? 'analítica' : 'sintética')}
                                  <span className="ctb-plano-badge__tipo">{labelTipoPlano(c.tipo)}</span>
                                </span>
                              </td>
                              <td className="ctb-arv-acoes-cell">
                                <div className="ctb-arv-acoes">
                                  {c.disponivel ? (
                                    <button
                                      type="button"
                                      className="ctb-arv-acao ctb-arv-acao--criar"
                                      disabled={acaoBusy === 'plano'}
                                      title={`Abrir ${c.codigo} — ${c.descricao} no plano desta empresa`}
                                      onClick={() => abrirContaDisponivel(c)}
                                    >
                                      + criar conta
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="ctb-arv-acao"
                                      disabled={!c.analitica || contaBancariaFolha}
                                      title={contaBancariaFolha
                                        ? 'Crie outro banco diretamente em Bancos Conta Movimento'
                                        : c.analitica
                                          ? 'Adicionar subconta dentro desta conta'
                                        : 'Conta sintética só totaliza — subconta nasce dentro de conta analítica'}
                                      onClick={() => abrirNovaLinhaPlano(c)}
                                    >
                                      + sub
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="ctb-arv-acao"
                                    title={fixa ? tituloFixa : 'Renomear'}
                                    disabled={fixa}
                                    onClick={() => iniciarEdicaoPlano(c)}
                                  >
                                    ✎
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {comNovaLinha && (
                              <tr className="ctb-arv-nova">
                                <td colSpan={4}>
                                  <div
                                    className="ctb-arv-nova__form"
                                    style={{ paddingLeft: Math.max(0, (planoNovaLinha.nivel || 1) - 1) * 16 }}
                                  >
                                    <span className="ctb-arv-nova__cod">
                                      <span className="ctb-arv-nova__label">Código</span>
                                      <span className="ctb-arv-nova__cod-linha">
                                        {planoNovaForm.codigo || '—'}
                                        <span className="ctb-arv-nova__auto">automático</span>
                                      </span>
                                    </span>
                                    <label className="ctb-arv-nova__campo ctb-arv-nova__campo--nome">
                                      <span>Nome da conta</span>
                                      <input
                                        className="fis-input fis-input--table ctb-arv-nova__input"
                                        placeholder="Ex.: BTG Pactual"
                                        value={planoNovaForm.descricao}
                                        autoFocus
                                        onChange={(e) => setPlanoNovaForm((f) => ({ ...f, descricao: e.target.value }))}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') { e.preventDefault(); salvarNovaContaPlano(); }
                                          if (e.key === 'Escape') { e.preventDefault(); fecharNovaLinhaPlano(); }
                                        }}
                                      />
                                    </label>
                                    <label className="ctb-arv-nova__sped">
                                      <span>Grupo SPED</span>
                                      <select
                                        className="fis-input fis-input--table ctb-arv-nova__select ctb-arv-nova__select--sped"
                                        value={planoNovaForm.referencialCodigo}
                                        onChange={(e) => alterarReferencialNovaConta(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === 'Escape') fecharNovaLinhaPlano(); }}
                                        title="Conta analítica do plano referencial SPED vinculada à nova conta"
                                      >
                                        <option value="" disabled>Selecione o grupo SPED</option>
                                        {planoReferenciaisSped.map((ref) => (
                                          <option key={ref.codigo} value={ref.codigo}>
                                            {ref.codigo} — {ref.descricao}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                    <label className="ctb-arv-nova__campo ctb-arv-nova__campo--tipo">
                                      <span>Natureza</span>
                                      <select
                                        className="fis-input fis-input--table ctb-arv-nova__select"
                                        value={planoNovaForm.tipo}
                                        onChange={(e) => setPlanoNovaForm((f) => ({ ...f, tipo: e.target.value }))}
                                        onKeyDown={(e) => { if (e.key === 'Escape') fecharNovaLinhaPlano(); }}
                                      >
                                        {PLANO_TIPOS.map((t) => (
                                          <option key={t.v} value={t.v}>{t.label}</option>
                                        ))}
                                      </select>
                                    </label>
                                    <div className="ctb-arv-nova__acoes">
                                      <button
                                        type="button"
                                        className="fis-btn fis-btn--sm fis-btn--ghost"
                                        onClick={fecharNovaLinhaPlano}
                                      >
                                        Cancelar
                                      </button>
                                      <button
                                        type="button"
                                        className="fis-btn fis-btn--sm"
                                        disabled={acaoBusy === 'plano-nova'}
                                        onClick={salvarNovaContaPlano}
                                      >
                                        {labelBtn('plano-nova', 'Salvar')}
                                      </button>
                                    </div>
                                    {planoErro && <span className="ctb-arv-erro">{planoErro}</span>}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}

                      {planoPagina && planoVisivel.length < planoFiltrado.length && (
                        <tr className="ctb-arv-mais">
                          <td colSpan={4}>
                            <button
                              type="button"
                              className="fis-btn fis-btn--sm fis-btn--ghost"
                              onClick={() => setPlanoLimite((n) => n + PLANO_PAGINA)}
                            >
                              Carregar mais {Math.min(PLANO_PAGINA, planoFiltrado.length - planoVisivel.length)} contas
                            </button>
                            <span className="ctb-arv-mais__info">
                              mostrando {planoVisivel.length} de {planoFiltrado.length}
                            </span>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {planoMenu && (
                    <div
                      className="ctb-arv-menu"
                      role="menu"
                      style={{ top: planoMenu.y, left: planoMenu.x }}
                      // stopPropagation: o listener global de mousedown fecha o menu;
                      // sem isso o botão sumia antes do click completar.
                      onMouseDown={(e) => e.stopPropagation()}
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <button
                        type="button"
                        className="ctb-arv-menu__item"
                        onClick={() => abrirNovaLinhaPlano(planoMenu.conta)}
                      >
                        + Adicionar subconta
                      </button>
                      <button
                        type="button"
                        className="ctb-arv-menu__item"
                        disabled={planoMenu.conta.origem === 'referencial'}
                        title={planoMenu.conta.origem === 'referencial'
                          ? 'Conta do plano referencial SPED — nome fixo.'
                          : undefined}
                        onClick={() => iniciarEdicaoPlano(planoMenu.conta)}
                      >
                        ✎ Renomear
                      </button>
                      <div className="ctb-arv-menu__sep" />
                      <button
                        type="button"
                        className="ctb-arv-menu__item"
                        onClick={() => verLancamentosDaConta(planoMenu.conta)}
                      >
                        Ver lançamentos desta conta
                      </button>
                      <button
                        type="button"
                        className="ctb-arv-menu__item ctb-arv-menu__item--perigo"
                        disabled={planoMenu.conta.origem === 'referencial'}
                        title={planoMenu.conta.origem === 'referencial'
                          ? 'Conta do plano referencial SPED — não pode ser inativada.'
                          : undefined}
                        onClick={() => handleInativarContaPlano(planoMenu.conta)}
                      >
                        Inativar
                      </button>
                    </div>
                  )}
                </CtbViewPanel>
              )}

              {view === 'sped' && (
                <CtbViewPanel className="sn-panel" chrome={(
                  <h2 className="sn-panel__title">SPED Contábil <span className="sn-tab__badge">fase 3</span></h2>
                )}>
                  <p className="fis-empty">ECD e ECF — após razão mensal confiável.</p>
                </CtbViewPanel>
              )}
    </div>
  );

  const pageBody = (
    <>
      {modais}
      {!embedded && (
        <header className="fis-header">
          <h1 className="fis-title">Contabilidade</h1>
        </header>
      )}

      <div className={embedded ? 'ctb-hub-layout' : 'ctr-split ctb-page-split'}>
        {!embedded && (
          <ContabilidadeRail
            ano={ano}
            selectedId={empresaId}
            onSelect={selecionarEmpresa}
            onData={handleRailData}
          />
        )}

        <section className={`ctr-work ctb-work-panel${embedded ? ' ctb-work-panel--hub' : ''}${!empresaId && !embedded ? ' ctb-work-panel--empty' : ''}`}>
          {!embedded && !empresaId && (
            <div className="ctr-vazio">
              <strong>Selecione uma empresa na carteira</strong>
              Clique numa empresa ao lado para abrir o razão contábil — pipeline mensal,
              extratos, lançamentos e demonstrativos. As bolinhas mostram o fechamento de cada mês.
            </div>
          )}

          {empresaId && (
            <>
              {embedded ? (
                <div className="ctb-hub-body ui-scroll-y">
                  <div className={`ctb-work-area${carregandoTela ? ' ctb-work-area--loading' : ''} ctb-work-area--hub`}>
                    {conteudoViews}
                  </div>
                </div>
              ) : (
                <>
                  <div className="ctb-work-chrome">
                    <div className="ctr-work__head">
                      <div>
                        <h2 className="ctr-work__nome">{nomeSel}</h2>
                        <p className="ctr-work__meta">
                          {cnpjSel ? `${formatCnpj(cnpjSel)} · ` : ''}
                          {municipioSel ? `${municipioSel} · ` : ''}
                          {regimeSel}
                        </p>
                      </div>
                      <div className="ctr-work__acoes">
                        <label className="ctr-ano">
                          Ano
                          <select value={ano} onChange={(e) => setAno(e.target.value)}>
                            {anosFiltro.map((a) => (
                              <option key={a} value={String(a)}>
                                {a}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--ghost"
                          disabled={acaoBusy === 'limpar-ofx'}
                          onClick={handleLimparOfx}
                          title="Remove só o OFX importado (movimentos e lançamentos do extrato)"
                        >
                          {labelBtn('limpar-ofx', 'Limpar OFX')}
                        </button>
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--ghost"
                          disabled={acaoBusy === 'limpar'}
                          onClick={handleLimparDados}
                          title="Limpar lançamentos e extratos para reteste"
                        >
                          {labelBtn('limpar', 'Limpar dados')}
                        </button>
                      </div>
                    </div>
                    {ctbTabsNav}
                  </div>
                  <div className={`ctb-work-area${carregandoTela ? ' ctb-work-area--loading' : ''}`}>
                    {conteudoViews}
                  </div>
                </>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );

  if (embedded) {
    return <div className="ctb-page ctb-page--hub">{pageBody}</div>;
  }

  return (
    <div className="fis-page ctb-page fis-page--wide">
      {pageBody}
    </div>
  );
}

export default ContabilidadePanel;
