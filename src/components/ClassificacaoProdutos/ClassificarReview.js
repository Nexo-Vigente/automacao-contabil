'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { classifFetch } from './classifApi';
import ClassificarAvisoModal, {
  AvisoResponsabilidadeConteudo,
  IconAlertaOutline,
} from './ClassificarAvisoModal';
import CelulaEditavel from './ClassificarCelula';
import ClassificarLotesMenu, {
  excluirLoteApi,
  salvarTituloLote,
} from './ClassificarLotesMenu';
import '@/components/BaseNcm/BaseNcmTable.css';
import './Classificar.css';

async function baixarExport(path, nomeFallback) {
  const res = await classifFetch(path);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename\*?=(?:UTF-8'')?["']?([^"';]+)/i.exec(cd);
  const nome = m ? decodeURIComponent(m[1].trim()) : nomeFallback;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}

/** Colunas da prévia = o que veio do cliente (planilha). */
const COLS_PREVIA = [
  { key: '_idx', label: '#', className: 'ncm-table__col-code' },
  { key: 'ncmFmt', label: 'NCM', className: 'ncm-table__col-ncm' },
  { key: 'descricao', label: 'Produto', className: 'ncm-table__col-desc' },
  { key: 'codigoItem', label: 'Código', className: 'ncm-table__col-code' },
];

/**
 * De-para: cabeçalho do NCM edita e aplica a todos;
 * linha do produto = exceção.
 */
const COLS_CLASSIFICADO = [
  { key: '_feito', label: '', className: 'classificar__col-feito' },
  { key: '_idx', label: '#', className: 'ncm-table__col-code' },
  { key: 'descricao', label: 'Produto (cliente)', className: 'ncm-table__col-desc' },
  { key: 'codigoItem', label: 'Código', className: 'ncm-table__col-code' },
  { key: '_ncmVeio', label: 'NCM veio', className: 'ncm-table__col-ncm classificar__col-veio' },
  { key: '_seta', label: '', className: 'ncm-table__col-code classificar__col-seta' },
  { key: 'ncmFmt', label: 'NCM', className: 'ncm-table__col-ncm classificar__col-depois', editavel: true, campo: 'ncm' },
  { key: 'descricaoOficial', label: 'Descrição oficial TEC', className: 'ncm-table__col-desc classificar__col-depois classificar__tec-cadeia' },
  { key: 'cstIcms', label: 'CST ICMS', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cstIcms' },
  { key: 'cstPis', label: 'CST PIS', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cstPis' },
  { key: 'cstCofins', label: 'CST COFINS', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cstCofins' },
  { key: 'cfop', label: 'CFOP', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cfop' },
  { key: 'cest', label: 'CEST', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cest' },
  { key: 'cBenef', label: 'cBenef', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cBenef' },
  { key: 'cstReforma', label: 'CST Reforma', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cstReforma' },
  { key: 'cClassTrib', label: 'cClassTrib', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cClassTrib' },
  { key: 'ibs', label: 'IBS', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'ibs' },
  { key: 'cbs', label: 'CBS', className: 'ncm-table__col-code classificar__col-depois', editavel: true, campo: 'cbs' },
  { key: 'alerta', label: 'Alerta', className: 'ncm-table__col-auditoria' },
];

const CAMPOS_GRUPO = [
  'ncm',
  'cstIcms',
  'cstPis',
  'cstCofins',
  'cfop',
  'cest',
  'cBenef',
  'cstReforma',
  'cClassTrib',
  'ibs',
  'cbs',
];

const MANUAL_COLUNA = {
  ncm: 'ncm',
  cstIcms: 'cst_icms',
  cstPis: 'cst_pis',
  cstCofins: 'cst_cofins',
  cfop: 'cfop',
  cest: 'cest',
  cBenef: 'c_benef',
  cstReforma: 'cst_reforma',
  cClassTrib: 'c_class_trib',
  ibs: 'ibs',
  cbs: 'cbs',
};

function cell(value) {
  if (value === null || value === undefined || value === '') return '—';
  return value;
}

function fmtNcmDigits(raw) {
  const d = String(raw || '')
    .replace(/\D/g, '')
    .slice(0, 8);
  if (d.length !== 8 || d === '00000000') return '';
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`;
}

function ncmVeioDaLinha(row) {
  return fmtNcmDigits(row.ncmBruto) || '—';
}

/** Agrupa pelo NCM que VEIO — trocar NCM atual não move a linha. */
function chaveGrupoLinha(row) {
  const d = digitosNcm(row.ncmBruto);
  if (d.length === 8 && d !== '00000000') return d;
  return 'sem-ncm';
}

function fmtChaveGrupo(chave) {
  if (chave === 'sem-ncm') return 'sem NCM';
  return fmtNcmDigits(chave) || chave;
}

function linhaFeita(row) {
  if (!String(row.ncm || '').trim()) return false;
  return row.status === 'confirmado' || !!(row.manual && row.manual.ncmValidado);
}

function matchRow(row, q) {
  const raw = q.trim().toLowerCase();
  if (!raw) return true;
  const digits = raw.replace(/\D/g, '');
  const hay = [row.descricao, row.ncmFmt, row.ncm, row.codigoItem, row.alerta, ncmVeioDaLinha(row)]
    .map((v) => String(v || '').toLowerCase())
    .join(' ');
  if (hay.includes(raw)) return true;
  if (digits.length >= 2 && String(row.ncm || '').includes(digits)) return true;
  return false;
}

function valorCelula(colKey, row, seq) {
  if (colKey === '_idx') return seq;
  if (colKey === '_seta') return '→';
  if (colKey === '_ncmVeio') return ncmVeioDaLinha(row);
  if (colKey === 'ncmFmt') return cell(row.ncmFmt || row.ncm);
  return cell(row[colKey]);
}

function valorEditavel(campo, row) {
  if (campo === 'ncm') return row.ncmFmt || row.ncm || '';
  return row[campo] ?? '';
}

/**
 * Sugestão da linha — só CEST.
 * NCM: sem sugestão automática; o usuário escolhe no ▾ / base.
 */
function digitosNcm(v) {
  return String(v || '').replace(/\D/g, '').slice(0, 8);
}

function sugestaoDaLinha(row, campo) {
  if (campo === 'cest') {
    const candidatos = Array.isArray(row.cestCandidatos) ? row.cestCandidatos : [];
    const cest = String(row.cestSugerido || '');
    if (!cest && !candidatos.length) return null;
    return {
      tipo: 'cest',
      valor: cest,
      fmt: row.cestSugeridoFmt || cest,
      score: row.cestSugestaoScore || 0,
      por: Array.isArray(row.cestSugestaoPor) ? row.cestSugestaoPor : [],
      candidatos: candidatos.map((c) => ({
        valor: String(c.cest || ''),
        fmt: c.cestFmt || String(c.cest || ''),
        descricao: c.descricao || '',
      })),
    };
  }
  return null;
}

function foiManual(row, campo) {
  const col = MANUAL_COLUNA[campo];
  return !!(row.manual && (row.manual[campo] || (col && row.manual[col])));
}

/** Valores do cabeçalho: se todos iguais, mostra; senão "vários". */
function resumoGrupo(itens) {
  const out = {};
  for (const campo of CAMPOS_GRUPO) {
    const vals = itens.map((r) => String(valorEditavel(campo, r) ?? '').trim());
    const uniq = [...new Set(vals)];
    if (uniq.length === 1) {
      out[campo] = { valor: uniq[0], misto: false, manual: itens.every((r) => foiManual(r, campo)) };
    } else {
      out[campo] = { valor: '', misto: true, manual: false };
    }
  }
  const desc = itens.map((r) => String(r.descricaoOficial || '').trim());
  const descUniq = [...new Set(desc)];
  out.descricaoOficial =
    descUniq.length === 1 ? descUniq[0] : descUniq.length ? 'vários' : '';
  return out;
}

export default function ClassificarReview({
  loteId,
  lotes = [],
  onVoltar,
  onTrocarLote,
  onLoteExcluido,
  onLotesMudaram,
}) {
  const [rows, setRows] = useState([]);
  const [lote, setLote] = useState(null);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [classificando, setClassificando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [recolhidos, setRecolhidos] = useState(() => new Set());
  const [avisoInfo, setAvisoInfo] = useState(false);
  const [avisoClassificar, setAvisoClassificar] = useState(false);
  const [modalNome, setModalNome] = useState(false);
  const [nomeDraft, setNomeDraft] = useState('');
  const pendenteAcaoRef = useRef(null);

  const classificado = !!(lote?.meta?.classificado || (stats?.classificados || 0) > 0);

  const load = useCallback(
    async ({ soft } = {}) => {
      try {
        if (!soft) setLoading(true);
        const res = await classifFetch(`/${loteId}/itens`, { cache: 'no-store' });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        const data = await res.json();
        setRows(data.rows || []);
        setStats(data.stats);
        setLote(data.lote);
        setError('');
      } catch (e) {
        setError(e.message || 'Falha ao carregar lote');
      } finally {
        if (!soft) setLoading(false);
      }
    },
    [loteId]
  );

  useEffect(() => {
    load();
  }, [load]);

  function sugerirNomePlanilha() {
    const arq = String(lote?.nomeArquivo || 'Planilha').replace(/\.[^.]+$/i, '');
    return arq.slice(0, 100) || 'Planilha';
  }

  /**
   * Toda edição grava no banco. Se o lote ainda não tem título amigável,
   * pede o nome antes (o usuário controla as versões).
   */
  async function comNomeObrigatorio(acao) {
    if (lote?.titulo) {
      await acao();
      return;
    }
    pendenteAcaoRef.current = acao;
    setNomeDraft(sugerirNomePlanilha());
    setModalNome(true);
  }

  async function confirmarNomePlanilha() {
    const titulo = String(nomeDraft || '').trim();
    if (!titulo) {
      setError('Digite um nome para a planilha');
      return;
    }
    setSalvando(true);
    setError('');
    try {
      const atualizado = await salvarTituloLote(loteId, titulo);
      setLote((prev) => (prev ? { ...prev, ...atualizado } : atualizado));
      setModalNome(false);
      onLotesMudaram?.();
      const acao = pendenteAcaoRef.current;
      pendenteAcaoRef.current = null;
      if (acao) await acao();
    } catch (e) {
      setError(e.message || 'Falha ao nomear planilha');
    } finally {
      setSalvando(false);
    }
  }

  async function classificarAutomatico() {
    setClassificando(true);
    setError('');
    try {
      const res = await classifFetch(`/${loteId}/classificar-automatico`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await load();
      onLotesMudaram?.();
    } catch (e) {
      setError(e.message || 'Falha ao classificar');
    } finally {
      setClassificando(false);
    }
  }

  /** Cabeçalho do NCM → aplica a todos do grupo (sem perguntar). */
  async function salvarCampoGrupo(chaveNcm, campo, valorNovo) {
    await comNomeObrigatorio(() => executarSalvarGrupo(chaveNcm, campo, valorNovo));
  }

  async function executarSalvarGrupo(chaveNcm, campo, valorNovo) {
    const ncmGrupo = chaveNcm === 'sem-ncm' ? '' : chaveNcm;
    setSalvando(true);
    setError('');
    try {
      const body =
        campo === 'ncm'
          ? { ncm: valorNovo }
          : { campos: { [campo]: valorNovo } };
      const res = await classifFetch(`/${loteId}/grupo/${encodeURIComponent(ncmGrupo || 'sem')}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await load({ soft: true });
    } catch (e) {
      setError(e.message || 'Falha ao salvar grupo');
    } finally {
      setSalvando(false);
    }
  }

  /** Linha do produto → só aquela (exceção). */
  async function salvarCampoItem(row, campo, valorNovo) {
    await comNomeObrigatorio(() => executarSalvarItem(row, campo, valorNovo));
  }

  async function executarSalvarItem(row, campo, valorNovo) {
    setSalvando(true);
    setError('');
    try {
      let body;
      if (campo === 'ncm') {
        const limpo = String(valorNovo ?? '').trim();
        body = limpo
          ? { ncm: limpo, status: 'confirmado' }
          : { ncm: '', status: 'sem_ncm' };
      } else {
        body = { campos: { [campo]: valorNovo } };
      }
      const res = await classifFetch(`/${loteId}/item/${row.indice}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      await load({ soft: true });
    } catch (e) {
      setError(e.message || 'Falha ao salvar');
    } finally {
      setSalvando(false);
    }
  }

  const filtered = useMemo(() => rows.filter((r) => matchRow(r, q)), [rows, q]);
  const cols = classificado ? COLS_CLASSIFICADO : COLS_PREVIA;

  const linhasComGrupo = useMemo(() => {
    const out = [];
    let i = 0;
    while (i < filtered.length) {
      const chave = chaveGrupoLinha(filtered[i]);
      const ncmFmt = fmtChaveGrupo(chave);
      let j = i + 1;
      while (j < filtered.length) {
        if (chaveGrupoLinha(filtered[j]) !== chave) break;
        j += 1;
      }
      const itens = filtered.slice(i, j);
      const qtd = itens.length;
      const fechado = recolhidos.has(chave);
      out.push({
        tipo: 'grupo',
        key: `g-${chave}-${i}`,
        chave,
        ncmFmt,
        qtd,
        semNcm: chave === 'sem-ncm',
        fechado,
      });
      if (!fechado) {
        if (classificado) {
          out.push({
            tipo: 'editar-grupo',
            key: `e-${chave}-${i}`,
            chave,
            ncmFmt,
            qtd,
            resumo: resumoGrupo(itens),
          });
        }
        for (let k = 0; k < itens.length; k += 1) {
          out.push({
            tipo: 'item',
            key: `i-${itens[k].indice}`,
            row: itens[k],
            seq: i + k + 1,
          });
        }
      }
      i = j;
    }
    return out;
  }, [filtered, recolhidos, classificado]);

  function toggleGrupo(chave) {
    setRecolhidos((prev) => {
      const next = new Set(prev);
      if (next.has(chave)) next.delete(chave);
      else next.add(chave);
      return next;
    });
  }

  return (
    <section className="ncm-base">
      <header className="hub-module-head cp-hub-head">
        <button type="button" className="ui-btn-ghost" onClick={() => onVoltar?.()}>
          ← Novo upload
        </button>
        <ClassificarLotesMenu
          lotes={lotes}
          loteIdAtual={loteId}
          disabled={salvando || classificando}
          onSelecionar={(l) => {
            if (l?.id && l.id !== loteId) onTrocarLote?.(l);
          }}
          onExcluir={async (l) => {
            await excluirLoteApi(l.id);
            onLoteExcluido?.(l);
          }}
        />
        <div className="cp-hub-head__info">
          <span
            className="cp-hub-head__label"
            title={lote?.nomeArquivo || ''}
          >
            {lote?.titulo || 'Planilha'}
          </span>
          {stats?.total != null ? (
            <span className="cp-hub-head__meta">{stats.total} produtos</span>
          ) : null}
        </div>
        <div className="hub-module-head__actions cp-hub-head__actions">
          <input
            className="ui-input cp-hub-head__search"
            type="search"
            placeholder="Filtrar…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            disabled={!!error && !rows.length}
          />
          <button
            type="button"
            className="ui-btn-ghost cp-hub-head__aviso-btn"
            onClick={() => setAvisoInfo(true)}
            title="Responsabilidade e limites do módulo"
          >
            <IconAlertaOutline size={14} />
            Aviso
          </button>
          <button
            type="button"
            className="ui-btn-primary"
            disabled={classificando || loading || salvando || !rows.length}
            onClick={() => setAvisoClassificar(true)}
          >
            {classificando
              ? 'Classificando…'
              : classificado
                ? 'Classificar de novo'
                : 'Classificar automático'}
          </button>
          {classificado ? (
            <>
              <button
                type="button"
                className="ui-btn-ghost"
                title="Devolve no formato da planilha do cliente"
                onClick={() =>
                  baixarExport(`/${loteId}/export/cliente`, `classificacao-${loteId}-cliente.xlsx`).catch((e) =>
                    setError(e.message || 'Falha no export')
                  )
                }
              >
                Para cliente
              </button>
              <button
                type="button"
                className="ui-btn-ghost"
                title="Espelho do de-para (como na tela)"
                onClick={() =>
                  baixarExport(`/${loteId}/export/atual`, `classificacao-${loteId}-atual.xlsx`).catch((e) =>
                    setError(e.message || 'Falha no export')
                  )
                }
              >
                Planilha atual
              </button>
            </>
          ) : null}
        </div>
      </header>

      {error ? <p className="ncm-base__error">{error}</p> : null}
      {salvando ? <p className="ncm-base__meta ncm-base__meta--inline">Salvando…</p> : null}

      <div className="ncm-table-wrap ui-scroll-y ui-scroll-x">
        <table className={`ncm-table${classificado ? ' ncm-table--depara' : ''}`}>
          <thead>
            <tr>
              {cols.map((col) => (
                <th key={col.key} className={col.className}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={cols.length}>Carregando…</td>
              </tr>
            ) : linhasComGrupo.length === 0 ? (
              <tr>
                <td colSpan={cols.length}>Nenhum produto encontrado.</td>
              </tr>
            ) : (
              linhasComGrupo.map((linha) => {
                if (linha.tipo === 'grupo') {
                  return (
                    <tr
                      key={linha.key}
                      className={`classificar__sep-ncm${linha.semNcm ? ' classificar__sep-ncm--sem' : ''}${linha.fechado ? ' classificar__sep-ncm--fechado' : ''}`}
                      onClick={() => toggleGrupo(linha.chave)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleGrupo(linha.chave);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      aria-expanded={!linha.fechado}
                      title={linha.fechado ? 'Clique para expandir' : 'Clique para recolher'}
                    >
                      <td colSpan={cols.length}>
                        <span className="classificar__sep-seta" aria-hidden>
                          {linha.fechado ? '▸' : '▾'}
                        </span>
                        <strong>{linha.ncmFmt}</strong>
                        <span>
                          {' '}
                          · {linha.qtd} {linha.qtd === 1 ? 'produto' : 'produtos'} com este NCM veio
                        </span>
                      </td>
                    </tr>
                  );
                }

                if (linha.tipo === 'editar-grupo') {
                  return (
                    <tr key={linha.key} className="classificar__edit-grupo">
                      {cols.map((col) => {
                        if (col.key === '_feito') {
                          return <td key={col.key} className={col.className} />;
                        }
                        if (col.key === '_idx') {
                          return (
                            <td key={col.key} className={col.className}>
                              <span className="classificar__edit-grupo-mark" title="Edita o bloco inteiro">
                                ✎
                              </span>
                            </td>
                          );
                        }
                        if (col.key === 'descricao') {
                          return (
                            <td key={col.key} className={col.className}>
                              <span className="classificar__edit-grupo-label">
                                Aplicar a todos · {linha.qtd}{' '}
                                {linha.qtd === 1 ? 'produto' : 'produtos'}
                              </span>
                            </td>
                          );
                        }
                        if (col.key === 'codigoItem' || col.key === '_ncmVeio') {
                          return <td key={col.key} className={col.className} />;
                        }
                        if (col.key === '_seta') {
                          return (
                            <td key={col.key} className={col.className}>
                              →
                            </td>
                          );
                        }
                        if (col.key === 'descricaoOficial') {
                          return (
                            <td key={col.key} className={col.className} title="Cadeia TEC: capítulo › posição › … › item">
                              {cell(linha.resumo?.descricaoOficial)}
                            </td>
                          );
                        }
                        if (col.key === 'alerta') {
                          return (
                            <td key={col.key} className={col.className}>
                              <span className="classificar__sep-dica">bloco</span>
                            </td>
                          );
                        }
                        if (col.editavel) {
                          const info = linha.resumo?.[col.campo] || {
                            valor: '',
                            misto: false,
                            manual: false,
                          };
                          return (
                            <td
                              key={col.key}
                              className={`${col.className || ''} classificar__td-edit`}
                            >
                              <CelulaEditavel
                                valor={info.valor}
                                misto={info.misto}
                                marcado={info.manual}
                                campo={col.campo}
                                disabled={salvando}
                                title={`Editar ${col.label} para os ${linha.qtd} produtos deste NCM veio`}
                                onSalvar={(v) => salvarCampoGrupo(linha.chave, col.campo, v)}
                              />
                            </td>
                          );
                        }
                        return <td key={col.key} className={col.className} />;
                      })}
                    </tr>
                  );
                }

                const feita = linhaFeita(linha.row);
                return (
                  <tr
                    key={linha.key}
                    className={[
                      linha.row.alerta ? 'classificar__row--alerta' : '',
                      feita ? 'classificar__row--feito' : '',
                    ].filter(Boolean).join(' ') || undefined}
                  >
                    {cols.map((col) => {
                      const veio = ncmVeioDaLinha(linha.row);
                      const depois = fmtNcmDigits(linha.row.ncm) || linha.row.ncmFmt || '';
                      const ncmMudou =
                        col.key === 'ncmFmt' &&
                        veio !== '—' &&
                        depois &&
                        veio !== depois;
                      if (col.key === '_feito') {
                        return (
                          <td key={col.key} className={col.className}>
                            {feita ? (
                              <span className="classificar__feito-check" title="Validado">✓</span>
                            ) : null}
                          </td>
                        );
                      }
                      if (col.key === 'descricaoOficial' && classificado) {
                        return (
                          <td
                            key={col.key}
                            className={col.className}
                            title="Cadeia TEC do NCM (capítulo › … › item) — não é o nome do produto"
                          >
                            {valorCelula(col.key, linha.row, linha.seq)}
                          </td>
                        );
                      }
                      if (col.editavel && classificado) {
                        return (
                          <td
                            key={col.key}
                            className={`${col.className || ''}${ncmMudou ? ' classificar__ncm-mudou' : ''} classificar__td-edit`}
                          >
                            <CelulaEditavel
                              valor={valorEditavel(col.campo, linha.row)}
                              marcado={foiManual(linha.row, col.campo)}
                              campo={col.campo}
                              sugestao={sugestaoDaLinha(linha.row, col.campo)}
                              disabled={salvando}
                              title="Exceção: altera só este produto"
                              onSalvar={(v) => salvarCampoItem(linha.row, col.campo, v)}
                            />
                          </td>
                        );
                      }
                      return (
                        <td
                          key={col.key}
                          className={`${col.className || ''}${ncmMudou ? ' classificar__ncm-mudou' : ''}`}
                        >
                          {valorCelula(col.key, linha.row, linha.seq)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <footer className="ncm-base__foot">
        <span className="ncm-base__count">
          {filtered.length.toLocaleString('pt-BR')} linhas
          {q.trim() ? ` · filtro “${q.trim()}”` : ''}
          {classificado
            ? ' · ✓ na 1ª coluna = selecionou no ▾ · Sem NCM no menu desfaz'
            : ' · prévia'}
        </span>
      </footer>

      <ClassificarAvisoModal
        aberto={avisoInfo}
        titulo="Leia antes de classificar"
        confirmarLabel="Entendi"
        onConfirmar={() => setAvisoInfo(false)}
      >
        <AvisoResponsabilidadeConteudo />
      </ClassificarAvisoModal>

      <ClassificarAvisoModal
        aberto={avisoClassificar}
        titulo="Antes de classificar"
        confirmarLabel={
          classificado ? 'Entendi — classificar de novo' : 'Entendi — classificar'
        }
        cancelarLabel="Cancelar"
        onCancelar={() => setAvisoClassificar(false)}
        onConfirmar={() => {
          setAvisoClassificar(false);
          comNomeObrigatorio(() => classificarAutomatico());
        }}
      >
        <AvisoResponsabilidadeConteudo />
      </ClassificarAvisoModal>

      <ClassificarAvisoModal
        aberto={modalNome}
        titulo="Nomeie esta planilha"
        confirmarLabel="Salvar nome e continuar"
        cancelarLabel="Cancelar"
        autoFocusConfirm={false}
        onCancelar={() => {
          setModalNome(false);
          pendenteAcaoRef.current = null;
        }}
        onConfirmar={() => confirmarNomePlanilha()}
      >
        <p className="cp-modal__lead">
          Antes de gravar a classificação, dê um nome para você achar depois
          (ex.: março de 2026).
        </p>
        <label className="cp-nome-lote">
          <span>Nome da planilha</span>
          <input
            className="ui-input"
            type="text"
            maxLength={120}
            value={nomeDraft}
            autoFocus
            placeholder="Ex.: março de 2026"
            onChange={(e) => setNomeDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                confirmarNomePlanilha();
              }
            }}
          />
        </label>
        {lote?.nomeArquivo ? (
          <p className="cp-modal__sub">Arquivo: {lote.nomeArquivo}</p>
        ) : null}
      </ClassificarAvisoModal>
    </section>
  );
}
