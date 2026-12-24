'use client';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import contabilService from '@/services/contabilService';
import { nomeArquivoCompetencia, TIPOS } from '@/utils/nomeArquivoFiscal';

function baixarBlobArquivo(blob, nomeArquivo) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo || 'documento.pdf';
  a.click();
  URL.revokeObjectURL(url);
}
import {
  PGDAS_PASSOS,
  filtrarGruposAtividades,
  labelAtividade,
  sugerirIdAtividade,
  atividadeRequerValorFixo,
  atividadeSujeitaFatorR,
  montarTabelaTributos,
} from './pgdasAtividades';
import {
  PGDAS_DRAFT_VERSION,
  readPgdasDraft,
  writePgdasDraft,
  clearPgdasDraft,
  sanitizePrevia,
} from './pgdasDraftStorage';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import {
  FiscalToolbar,
  FiscalToolbarActions,
  FiscalToolbarExtra,
} from '@/components/Fiscal/FiscalToolbar';
import PgdasFolhaFooter from './PgdasFolhaFooter';
import PgdasConfirmarEnvioModal from '@/components/Fiscal/PgdasConfirmarEnvioModal';

// Análise de atividade por IA desativada temporariamente (07/07/2026) — preenchimento
// manual da atividade enquanto ajustamos o agente. Código mantido; basta voltar para `true`.
const IA_ATIVIDADE_HABILITADA = false;

const MESES = [
  { v: '01', l: 'Janeiro' },
  { v: '02', l: 'Fevereiro' },
  { v: '03', l: 'Março' },
  { v: '04', l: 'Abril' },
  { v: '05', l: 'Maio' },
  { v: '06', l: 'Junho' },
  { v: '07', l: 'Julho' },
  { v: '08', l: 'Agosto' },
  { v: '09', l: 'Setembro' },
  { v: '10', l: 'Outubro' },
  { v: '11', l: 'Novembro' },
  { v: '12', l: 'Dezembro' },
];

function formatMoeda(v) {
  if (v == null || v === '') return '—';
  const n = Number(String(v).replace(',', '.'));
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatPct(v, digits = 2) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return `${(n * 100).toFixed(digits).replace('.', ',')}%`;
}

function formatFaixaAte(v) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  if (n >= 4800000) return 'Acima de 4,8 mi';
  return `Até ${formatMoeda(n)}`;
}

function formatCnpj(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 14) return v || '—';
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function formatPaLabel(periodoApuracao) {
  if (!periodoApuracao || periodoApuracao.length !== 6) return '—';
  return `${periodoApuracao.slice(4, 6)}/${periodoApuracao.slice(0, 4)}`;
}

function formatCompetenciaLabel(competencia) {
  const c = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  if (c.length !== 6) return competencia || '—';
  return `${c.slice(4, 6)}/${c.slice(0, 4)}`;
}

function formatDataBr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('pt-BR');
}

function baixarPdfBase64(base64, nomeArquivo) {
  if (!base64) return;
  const a = document.createElement('a');
  a.href = `data:application/pdf;base64,${base64}`;
  a.download = nomeArquivo || 'documento-pgdas.pdf';
  a.click();
}

function parseMoedaInput(v) {
  if (v === '' || v == null) return 0;
  const s = String(v).trim();
  if (s.includes(',')) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isNaN(n) ? 0 : n;
  }
  const n = Number(s);
  return Number.isNaN(n) ? 0 : n;
}

function formatMoedaCampo(v) {
  const n = parseMoedaInput(v);
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function handleMoedaDigitos(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '0';
  return String(Number(digits) / 100);
}

function CampoMoeda({ value, onChange, id, disabled = false }) {
  return (
    <div className="sn-ecac-moeda">
      <span className="sn-ecac-moeda__prefix" aria-hidden>
        R$
      </span>
      <input
        id={id}
        className="sn-ecac-input sn-ecac-input--moeda"
        type="text"
        inputMode="decimal"
        value={formatMoedaCampo(value)}
        disabled={disabled}
        onChange={(e) => onChange(handleMoedaDigitos(e.target.value))}
      />
    </div>
  );
}

export default function PgdasDeclararPanel({
  empresaId,
  ano,
  onAnoChange,
  onErro,
  onSucesso,
  onTransmitido,
}) {
  const [passo, setPasso] = useState('pa');
  const [passosOk, setPassosOk] = useState([]);
  const [gruposAbertos, setGruposAbertos] = useState({});

  const [mes, setMes] = useState('01');
  const [carregandoPrep, setCarregandoPrep] = useState(false);
  const [carregandoPrev, setCarregandoPrev] = useState(false);
  const [carregandoTx, setCarregandoTx] = useState(false);
  const [carregandoPdf, setCarregandoPdf] = useState(false);
  const [carregandoGuia, setCarregandoGuia] = useState(false);
  const [prep, setPrep] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [transmitido, setTransmitido] = useState(null);

  const [tipoDeclaracao, setTipoDeclaracao] = useState(1);
  const [semAtividade, setSemAtividade] = useState(false);
  const [receitaInterno, setReceitaInterno] = useState('');
  const [receitaExterno, setReceitaExterno] = useState('');
  const [folhaSalario, setFolhaSalario] = useState('');
  const [atividadeId, setAtividadeId] = useState(null);
  const [receitaAtividade, setReceitaAtividade] = useState('');
  const [valorFixoIcms, setValorFixoIcms] = useState('');
  const [valorFixoIss, setValorFixoIss] = useState('');
  const [receitasBrutasAnteriores, setReceitasBrutasAnteriores] = useState(null);
  const [rbt12Resumo, setRbt12Resumo] = useState(null);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftSavedAt, setDraftSavedAt] = useState(null);
  const [confirmLimparRascunho, setConfirmLimparRascunho] = useState(false);
  const [carregandoAnaliseIa, setCarregandoAnaliseIa] = useState(false);
  const [carregandoAprovarIa, setCarregandoAprovarIa] = useState(false);
  const [sugestaoIa, setSugestaoIa] = useState(null);
  const [notasContextoIa, setNotasContextoIa] = useState([]);
  const [trilhaIa, setTrilhaIa] = useState([]);
  const [pacoteResumoIa, setPacoteResumoIa] = useState(null);
  const [atividadeAprovada, setAtividadeAprovada] = useState(false);
  const [confirmarEnvio, setConfirmarEnvio] = useState(false);
  const [folhaAnteriorLinhas, setFolhaAnteriorLinhas] = useState([]);
  const [folhaAnteriorMeta, setFolhaAnteriorMeta] = useState(null);
  const [folhaCarregando, setFolhaCarregando] = useState(false);
  const [folhaSalvando, setFolhaSalvando] = useState(false);
  const [folhaEmEdicao, setFolhaEmEdicao] = useState(true);
  const folhaRequestRef = useRef(0);
  const skipNextSaveRef = useRef(false);
  const draftPayloadRef = useRef(null);

  const periodoApuracao = useMemo(() => `${ano}${mes}`, [ano, mes]);

  const carregarReceitasBrutas = useCallback(async () => {
    if (!empresaId || periodoApuracao.length !== 6) {
      setReceitasBrutasAnteriores(null);
      setRbt12Resumo(null);
      return;
    }
    try {
      const data = await contabilService.getPgdasReceitasBrutas(empresaId, periodoApuracao);
      setReceitasBrutasAnteriores(data?.payload || null);
      setRbt12Resumo(data?.rbt12 ?? null);
    } catch {
      setReceitasBrutasAnteriores(null);
      setRbt12Resumo(null);
    }
  }, [empresaId, periodoApuracao]);

  const gruposAtividades = useMemo(
    () => filtrarGruposAtividades(prep?.anexosSimples),
    [prep?.anexosSimples]
  );

  const totalReceita = semAtividade
    ? 0
    : parseMoedaInput(receitaInterno) + parseMoedaInput(receitaExterno);

  const ehFatorR = !semAtividade && atividadeSujeitaFatorR(atividadeId);
  const folhaObrigatoriaTodasAtividades = Number(periodoApuracao) >= 202611;
  const exigeFolha12 = ehFatorR || folhaObrigatoriaTodasAtividades;
  const passosFluxo = useMemo(
    () => (exigeFolha12 ? PGDAS_PASSOS : PGDAS_PASSOS.filter((p) => p.id !== 'folha')),
    [exigeFolha12]
  );

  const carregarFolhaAnterior = useCallback(async () => {
    const requestId = ++folhaRequestRef.current;
    if (!empresaId || periodoApuracao.length !== 6) {
      setFolhaAnteriorLinhas([]);
      setFolhaAnteriorMeta(null);
      return;
    }
    setFolhaCarregando(true);
    setFolhaAnteriorLinhas([]);
    setFolhaAnteriorMeta(null);
    try {
      const data = await contabilService.getPgdasFolhaAnterior(empresaId, periodoApuracao);
      if (requestId !== folhaRequestRef.current) return;
      setFolhaAnteriorMeta(data || null);
      setFolhaEmEdicao(!data?.janelaSalva);
      setFolhaAnteriorLinhas(
        (data?.linhas || []).map((l) => ({
          pa: l.pa,
          label: l.label,
          valor: String(l.valor ?? 0),
          sugestao: l.sugestao,
          salvo: l.salvo,
          origem: l.origem,
          editado: false,
        }))
      );
    } catch {
      if (requestId !== folhaRequestRef.current) return;
      setFolhaAnteriorLinhas([]);
      setFolhaAnteriorMeta(null);
    } finally {
      if (requestId === folhaRequestRef.current) setFolhaCarregando(false);
    }
  }, [empresaId, periodoApuracao]);

  useEffect(() => {
    if (exigeFolha12) carregarFolhaAnterior();
  }, [exigeFolha12, carregarFolhaAnterior]);

  const folhasSalarioAnterioresPayload = () =>
    folhaAnteriorLinhas.map((l) => ({ pa: l.pa, valor: parseMoedaInput(l.valor) }));

  function atualizarFolhaLinha(pa, valor) {
    setFolhaAnteriorMeta((prev) => ({ ...prev, janelaSalva: false }));
    setFolhaAnteriorLinhas((prev) =>
      prev.map((l) => (l.pa === pa ? { ...l, valor, editado: true } : l))
    );
  }

  async function salvarFolhaAnterior() {
    if (!empresaId) return;
    setFolhaSalvando(true);
    onErro?.('');
    try {
      const payload = folhaAnteriorLinhas.map((l) => ({
        pa: l.pa,
        valor: parseMoedaInput(l.valor),
      }));
      const data = await contabilService.salvarPgdasFolhaAnterior(empresaId, payload, periodoApuracao);
      if (!data?.janelaSalva) {
        throw new Error('O servidor não confirmou o salvamento de todas as competências da folha.');
      }
      setFolhaAnteriorMeta(data || null);
      setFolhaEmEdicao(!data.janelaSalva);
      if (data?.linhas) {
        setFolhaAnteriorLinhas(
          data.linhas.map((l) => ({
            pa: l.pa,
            label: l.label,
            valor: String(l.valor ?? 0),
            sugestao: l.sugestao,
            salvo: l.salvo,
            origem: l.origem,
            editado: false,
          }))
        );
      }
      onSucesso?.('Folha salva no banco de dados.');
    } catch (e) {
      if (!e.notificadoGlobalmente) onErro?.(e.message || 'Erro ao salvar a folha.');
    } finally {
      setFolhaSalvando(false);
    }
  }

  const tabelaTributos = useMemo(
    () => montarTabelaTributos(previa?.valoresDevidos),
    [previa?.valoresDevidos]
  );

  const memoria = previa?.memoriaCalculo || null;

  const resetAposPa = useCallback(() => {
    setPassosOk([]);
    setPasso('pa');
    setPrevia(null);
    setTransmitido(null);
    setSemAtividade(false);
    setReceitaInterno('');
    setReceitaExterno('');
    setFolhaSalario('');
    setAtividadeId(null);
    setReceitaAtividade('');
    setValorFixoIcms('');
    setValorFixoIss('');
    setGruposAbertos({});
    setSugestaoIa(null);
    setNotasContextoIa([]);
    setTrilhaIa([]);
    setPacoteResumoIa(null);
    setAtividadeAprovada(false);
    setReceitasBrutasAnteriores(null);
    setRbt12Resumo(null);
  }, []);

  const resetCompleto = useCallback(() => {
    skipNextSaveRef.current = true;
    clearPgdasDraft(empresaId);
    setDraftSavedAt(null);
    setPrep(null);
    setMes('01');
    resetAposPa();
  }, [empresaId, resetAposPa]);

  const carregarPrep = useCallback(
    async (opts = {}) => {
      const { preserveForm = false } = opts;
      if (!empresaId || !periodoApuracao) return null;
      setCarregandoPrep(true);
      onErro?.('');
      try {
        const res = await contabilService.prepararPgdasDeclaracao(empresaId, periodoApuracao);
        setPrep(res);
        if (!preserveForm) {
          setTipoDeclaracao(res.tipoDeclaracao || 1);
          setReceitaInterno(String(res.receitaInternoSugerida ?? 0));
          setReceitaExterno(String(res.receitaExternoSugerida ?? 0));
        }
        return res;
      } catch (err) {
        if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao preparar declaração.');
        setPrep(null);
        return null;
      } finally {
        setCarregandoPrep(false);
      }
    },
    [empresaId, periodoApuracao, onErro]
  );

  useEffect(() => {
    setDraftLoaded(false);
  }, [empresaId, ano]);

  // "Já declarado" (detecção do backend) manda no tipo — evita rascunho velho mostrar "Original".
  useEffect(() => {
    if (prep?.jaDeclarado) setTipoDeclaracao(2);
  }, [prep?.jaDeclarado]);

  useEffect(() => {
    if (!empresaId || draftLoaded) return undefined;

    let cancelled = false;

    (async () => {
      const draft = readPgdasDraft(empresaId);
      if (draft && String(draft.ano) === String(ano)) {
        skipNextSaveRef.current = true;
        setMes(draft.mes || '01');
        setPasso(draft.passo || 'pa');
        setPassosOk(Array.isArray(draft.passosOk) ? draft.passosOk : []);
        setGruposAbertos(draft.gruposAbertos || {});
        setTipoDeclaracao(draft.tipoDeclaracao ?? 1);
        setSemAtividade(!!draft.semAtividade);
        setReceitaInterno(draft.receitaInterno ?? '');
        setReceitaExterno(draft.receitaExterno ?? '');
        setFolhaSalario(draft.folhaSalario ?? '');
        setAtividadeId(draft.atividadeId ?? null);
        setReceitaAtividade(draft.receitaAtividade ?? '');
        setValorFixoIcms(draft.valorFixoIcms ?? '');
        setValorFixoIss(draft.valorFixoIss ?? '');
        if (draft.previa) setPrevia(draft.previa);
        setDraftSavedAt(draft.savedAt || null);

        if (draft.passosOk?.includes('pa')) {
          const pa = `${draft.ano || ano}${draft.mes || '01'}`;
          if (pa.length === 6) {
            await contabilService
              .prepararPgdasDeclaracao(empresaId, pa)
              .then((res) => {
                if (!cancelled && res) setPrep(res);
              })
              .catch(() => {
                if (!cancelled) setPrep(null);
              });
          }
        }
      }

      if (!cancelled) setDraftLoaded(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [empresaId, ano, draftLoaded]);

  useEffect(() => {
    if (!draftLoaded || !empresaId) return undefined;
    if (transmitido) return undefined;

    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return undefined;
    }

    const hasProgress =
      passosOk.length > 0 ||
      !!previa ||
      receitaInterno !== '' ||
      receitaExterno !== '' ||
      folhaSalario !== '' ||
      atividadeId != null;

    if (!hasProgress) return undefined;

    const payload = {
      version: PGDAS_DRAFT_VERSION,
      savedAt: new Date().toISOString(),
      empresaId: String(empresaId),
      ano: String(ano),
      mes,
      periodoApuracao,
      passo,
      passosOk,
      gruposAbertos,
      tipoDeclaracao,
      semAtividade,
      receitaInterno,
      receitaExterno,
      folhaSalario,
      atividadeId,
      receitaAtividade,
      valorFixoIcms,
      valorFixoIss,
      previa: sanitizePrevia(previa),
    };
    draftPayloadRef.current = payload;

    const timer = setTimeout(() => {
      payload.savedAt = new Date().toISOString();
      writePgdasDraft(empresaId, payload);
      setDraftSavedAt(payload.savedAt);
    }, 450);

    return () => clearTimeout(timer);
  }, [
    draftLoaded,
    empresaId,
    ano,
    mes,
    periodoApuracao,
    passo,
    passosOk,
    gruposAbertos,
    tipoDeclaracao,
    semAtividade,
    receitaInterno,
    receitaExterno,
    folhaSalario,
    atividadeId,
    receitaAtividade,
    valorFixoIcms,
    valorFixoIss,
    previa,
    transmitido,
  ]);

  useEffect(() => {
    return () => {
      if (draftPayloadRef.current && empresaId && !transmitido) {
        writePgdasDraft(empresaId, draftPayloadRef.current);
      }
    };
  }, [empresaId, transmitido]);

  function marcarPasso(id) {
    setPassosOk((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }

  function irParaPasso(id) {
    const idx = passosFluxo.findIndex((p) => p.id === id);
    const idxAtual = passosFluxo.findIndex((p) => p.id === passo);
    if (idx <= idxAtual || passosOk.includes(id)) setPasso(id);
  }

  function alterarMes(novoMes) {
    setMes(novoMes);
    clearPgdasDraft(empresaId);
    setDraftSavedAt(null);
    resetAposPa();
  }

  /** Avança para o mês seguinte (dez → jan do ano+1) e limpa o formulário. */
  function declararNovoPeriodo() {
    const m = Number(mes) || 1;
    const proxMes = m >= 12 ? '01' : String(m + 1).padStart(2, '0');
    const proxAno = m >= 12 ? String(Number(ano) + 1) : String(ano);
    skipNextSaveRef.current = true;
    clearPgdasDraft(empresaId);
    setDraftSavedAt(null);
    setPrep(null);
    resetAposPa();
    setMes(proxMes);
    if (proxAno !== String(ano)) onAnoChange?.(proxAno);
    onErro?.('');
  }

  function limparRascunho() {
    setConfirmLimparRascunho(true);
  }

  function confirmarLimparRascunho() {
    setConfirmLimparRascunho(false);
    resetCompleto();
    onErro?.('');
  }

  function toggleGrupo(grupo) {
    setGruposAbertos((prev) => ({ ...prev, [grupo]: !prev[grupo] }));
  }

  async function salvarPa() {
    if (!mes) {
      onErro?.('Selecione o mês de apuração.');
      return;
    }
    const res = await carregarPrep();
    if (!res) return;
    await carregarReceitasBrutas();
    marcarPasso('pa');
    setPasso('rpa');
    onErro?.('');
  }

  async function salvarRpa() {
    if (!semAtividade && totalReceita <= 0) {
      onErro?.('Informe a receita bruta ou marque que não exerceu atividade.');
      return;
    }
    marcarPasso('rpa');
    onErro?.('');
    if (semAtividade) {
      setAtividadeId(null);
      setReceitaAtividade('');
      marcarPasso('atividades');
      if (folhaObrigatoriaTodasAtividades) {
        setPasso('folha');
        return;
      }
      marcarPasso('receitas');
      marcarPasso('valores-fixos');
      setPasso('resumo');
      await executarCalculo();
      return;
    }
    const sugerido = prep?.atividadeRecorrente
      ? prep?.idAtividadeSugerido
      : prep?.requerAnaliseIa
        ? null
        : prep?.idAtividadeSugerido || sugerirIdAtividade(prep?.anexosSimples);

    if (prep?.atividadeRecorrente) {
      setAtividadeAprovada(true);
      setSugestaoIa(null);
    } else {
      setAtividadeAprovada(false);
    }

    setAtividadeId(sugerido);
    const grupoSugerido = sugerido
      ? gruposAtividades.find((g) => g.opcoes.some((o) => o.id === sugerido))
      : null;
    if (grupoSugerido) {
      setGruposAbertos({ [grupoSugerido.grupo]: true });
    }
    setPasso('atividades');
  }

  async function analisarAtividadeComIa() {
    if (!empresaId || !periodoApuracao) return;
    setCarregandoAnaliseIa(true);
    onErro?.('');
    try {
      const res = await contabilService.analisarPgdasAtividade(empresaId, periodoApuracao);
      setSugestaoIa(res.sugestao);
      setNotasContextoIa(Array.isArray(res.notasDetalhadas) ? res.notasDetalhadas : []);
      setTrilhaIa(Array.isArray(res.trilha) ? res.trilha : []);
      setPacoteResumoIa(res.pacoteResumo || null);
      if (res.sugestao?.idAtividadePadrao) {
        setAtividadeId(res.sugestao.idAtividadePadrao);
        const grupo = gruposAtividades.find((g) =>
          g.opcoes.some((o) => o.id === res.sugestao.idAtividadePadrao)
        );
        if (grupo) setGruposAbertos({ [grupo.grupo]: true });
      }
    } catch (err) {
      if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao analisar atividade com IA.');
    } finally {
      setCarregandoAnaliseIa(false);
    }
  }

  async function aprovarSugestaoIa() {
    if (!sugestaoIa || !empresaId) return;
    setCarregandoAprovarIa(true);
    onErro?.('');
    try {
      const res = await contabilService.aprovarPgdasAtividade(
        empresaId,
        periodoApuracao,
        sugestaoIa
      );
      setAtividadeAprovada(true);
      setPrep((prev) => ({
        ...prev,
        perfilPgdas: res.perfil,
        atividadeRecorrente: true,
        requerAnaliseIa: false,
        idAtividadeSugerido: sugestaoIa.idAtividadePadrao,
        motivoAnalise: 'recorrencia',
        novosTomadores: [],
      }));
      onErro?.('');
    } catch (err) {
      if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao aprovar atividade.');
    } finally {
      setCarregandoAprovarIa(false);
    }
  }

  function motivoAnaliseLabel(motivo) {
    const map = {
      sem_notas: 'Não há notas xml/manual nesta competência — importe o faturamento ou analise com IA.',
      sem_perfil: 'Perfil PGDAS ainda não aprovado — analise as notas com IA e confirme.',
      perfil_sem_aprovacao_declaracao:
        'Perfil existente sem aprovação na declaração — confirme com IA usando as notas do mês.',
      novo_tomador: 'Novo tomador de serviços detectado — revise a atividade com IA.',
      novo_codigo_servico: 'Novo código de serviço nas notas — revise a atividade com IA.',
    };
    return map[motivo] || 'Análise de atividade recomendada para esta competência.';
  }

  function salvarAtividades() {
    if (!semAtividade && !atividadeId) {
      onErro?.('Selecione a atividade exercida no período.');
      return;
    }
    if (IA_ATIVIDADE_HABILITADA && !semAtividade && prep?.requerAnaliseIa && !atividadeAprovada) {
      onErro?.('Analise as notas com IA e clique em "Aprovar e salvar no perfil" antes de continuar.');
      return;
    }
    marcarPasso('atividades');
    onErro?.('');
    setReceitaAtividade(String(totalReceita));
    setPasso(exigeFolha12 ? 'folha' : 'receitas');
  }

  const quantidadeFolhaEsperada =
    Number(folhaAnteriorMeta?.quantidadeObrigatoria) ||
    (folhaObrigatoriaTodasAtividades ? 13 : 12);

  function avancarFolha() {
    if (
      folhaAnteriorLinhas.length !== quantidadeFolhaEsperada ||
      !folhaAnteriorMeta?.janelaSalva
    ) {
      onErro?.(`Confira e salve as ${quantidadeFolhaEsperada} competências da folha antes de continuar.`);
      return;
    }
    marcarPasso('folha');
    onErro?.('');
    setPasso('receitas');
  }

  async function executarCalculo() {
    setCarregandoPrev(true);
    setPrevia(null);
    try {
      const res = await contabilService.declararPgdas(empresaId, montarPayload(false));
      setPrevia(res);
      return res;
    } catch (err) {
      if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao calcular PGDAS.');
      return null;
    } finally {
      setCarregandoPrev(false);
    }
  }

  async function calcular() {
    if (!semAtividade && parseMoedaInput(receitaAtividade) <= 0) {
      onErro?.('Informe o valor da receita da atividade.');
      return;
    }
    if (!semAtividade && Math.abs(parseMoedaInput(receitaAtividade) - totalReceita) > 0.02) {
      onErro?.(
        `A receita da atividade (${formatMoeda(receitaAtividade)}) deve igualar o total do RPA (${formatMoeda(totalReceita)}).`
      );
      return;
    }
    // O Serpro exige a FS12 para atividades com Fator R e, em qualquer atividade,
    // para PA a partir de 11/2026. Barra antes da chamada paga se faltar a grade salva.
    if (exigeFolha12) {
      if (folhaAnteriorLinhas.length !== quantidadeFolhaEsperada) {
        onErro?.('Carregando as competências da folha. Aguarde um instante e tente de novo.');
        return;
      }
      if (!folhaAnteriorMeta?.janelaSalva) {
        onErro?.('Informe a folha dos 12 meses anteriores e clique "Salvar folha" antes de calcular. O Serpro recusa a declaração incompleta e cobra a chamada.');
        return;
      }
    }
    marcarPasso('receitas');
    onErro?.('');
    const res = await executarCalculo();
    if (!res) return;
    setPasso('valores-fixos');
  }

  async function salvarValoresFixos() {
    onErro?.('');
    const temFixo = parseMoedaInput(valorFixoIcms) > 0 || parseMoedaInput(valorFixoIss) > 0;
    if (temFixo) {
      const res = await executarCalculo();
      if (!res) return;
    }
    marcarPasso('valores-fixos');
    setPasso('resumo');
  }

  function montarPayload(indicadorTransmissao) {
    const valoresParaComparacao = previa?.valoresDevidos?.length
      ? previa.valoresDevidos.map((v) => ({
          codigoTributo: v.codigoTributo,
          valor: v.valor,
        }))
      : undefined;

    const atividadesReceita = semAtividade
      ? []
      : [
          {
            idAtividade: atividadeId,
            valor: parseMoedaInput(receitaAtividade),
          },
        ].filter((a) => a.valor > 0 && a.idAtividade);

    const vIcms = parseMoedaInput(valorFixoIcms);
    const vIss = parseMoedaInput(valorFixoIss);

    return {
      periodoApuracao,
      tipoDeclaracao: Number(tipoDeclaracao),
      semAtividade,
      receitaInterno: semAtividade ? 0 : parseMoedaInput(receitaInterno),
      receitaExterno: semAtividade ? 0 : parseMoedaInput(receitaExterno),
      folhaSalario: folhaSalario !== '' ? parseMoedaInput(folhaSalario) : 0,
      valorFixoIcms: vIcms > 0 ? vIcms : null,
      valorFixoIss: vIss > 0 ? vIss : null,
      atividadesReceita,
      indicadorTransmissao,
      indicadorComparacao: !!indicadorTransmissao,
      valoresParaComparacao: indicadorTransmissao ? valoresParaComparacao : undefined,
      receitasBrutasAnteriores:
        receitasBrutasAnteriores?.length === 12 ? receitasBrutasAnteriores : undefined,
      folhasSalarioAnteriores:
        exigeFolha12 && folhaAnteriorLinhas.length === quantidadeFolhaEsperada
          ? folhasSalarioAnterioresPayload()
          : undefined,
    };
  }

  async function gerarPdfResumo() {
    if (!empresaId || !previa) {
      onErro?.('Calcule a prévia antes de gerar o PDF.');
      return;
    }
    setCarregandoPdf(true);
    onErro?.('');
    try {
      const { blob, filename } = await contabilService.gerarPgdasPreviaPdf(empresaId, {
        periodoApuracao,
        tipoDeclaracao: Number(tipoDeclaracao),
        semAtividade,
        receitaInterno: semAtividade ? 0 : parseMoedaInput(receitaInterno),
        receitaExterno: semAtividade ? 0 : parseMoedaInput(receitaExterno),
        folhaSalario: folhaSalario !== '' ? parseMoedaInput(folhaSalario) : 0,
        atividadeId,
        atividadeLabel: atividadeId ? labelAtividade(atividadeId) : null,
        receitaAtividade: semAtividade ? 0 : parseMoedaInput(receitaAtividade),
        regimeApuracao: prep?.regimeApuracao || 'Competência',
        memoriaCalculo: previa.memoriaCalculo || memoria,
        valoresDevidos: previa.valoresDevidos || [],
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        filename ||
        nomeArquivoCompetencia(TIPOS.PGDAS_PREVIA, prep, periodoApuracao);
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao gerar PDF da prévia.');
    } finally {
      setCarregandoPdf(false);
    }
  }

  async function baixarGuiaDasTransmitida() {
    if (!empresaId || !periodoApuracao) return;
    setCarregandoGuia(true);
    onErro?.('');
    try {
      const pdfGuiaTransmitida =
        transmitido?.guiaDas?.pdf || transmitido?.guiaDas?.docArrecadacaoPdfB64 || null;
      if (pdfGuiaTransmitida) {
        baixarPdfBase64(
          pdfGuiaTransmitida,
          transmitido.guiaDas.nomeArquivo ||
            nomeArquivoCompetencia(TIPOS.PGDAS_GUIA, prep, periodoApuracao)
        );
        return;
      }
      const { blob, filename } = await contabilService.downloadPgdasGuia(empresaId, periodoApuracao);
      baixarBlobArquivo(
        blob,
        filename || nomeArquivoCompetencia(TIPOS.PGDAS_GUIA, prep, periodoApuracao)
      );
    } catch (err) {
      if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao baixar guia DAS.');
    } finally {
      setCarregandoGuia(false);
    }
  }

  const temGuiaParaBaixar =
    !!transmitido &&
    !transmitido.semAtividade &&
    ((transmitido.valoresDevidos || []).some((v) => Number(v.valor) > 0) ||
      Number(transmitido.auditoria?.totalDevido) > 0 ||
      !!transmitido.guiaDas?.pdf ||
      !!transmitido.numeroDas ||
      !!transmitido.auditoria?.numeroDas);

  const totalDevidoTransmitido = transmitido
    ? Number(transmitido.auditoria?.totalDevido) > 0
      ? Number(transmitido.auditoria.totalDevido)
      : (transmitido.valoresDevidos || []).reduce((s, v) => s + Number(v.valor || 0), 0)
    : 0;

  const numeroDasTransmitido =
    transmitido?.numeroDas || transmitido?.auditoria?.numeroDas || '';

  // Fluxo já-declarado: se a competência já foi transmitida, isto é uma RETIFICADORA.
  const ehRetificadora = !!prep?.jaDeclarado;
  const receitaTotalAtual = Number(receitaInterno || 0) + Number(receitaExterno || 0);
  const semMovimentoAtual =
    semAtividade || (receitaTotalAtual === 0 && !(previa?.valoresDevidos?.length));
  // Retificar uma "sem movimento" com outra "sem movimento" não muda nada → bloqueia (evita custo Serpro à toa).
  const retificacaoInutil =
    ehRetificadora && prep?.semMovimentoAnterior === true && semMovimentoAtual;
  const dataDeclAnterior = prep?.transmitidoEmAnterior
    ? new Date(prep.transmitidoEmAnterior).toLocaleDateString('pt-BR')
    : '';

  function abrirConfirmacaoEnvio() {
    if (!empresaId) return;
    if (!previa) {
      onErro?.('Calcule antes de transmitir.');
      return;
    }
    if (!semAtividade && !previa?.valoresDevidos?.length) {
      onErro?.('Calcule antes de transmitir.');
      return;
    }
    onErro?.('');
    setConfirmarEnvio(true);
  }

  async function transmitir() {
    if (!empresaId) return;
    if (!previa) {
      onErro?.('Calcule antes de transmitir.');
      return;
    }
    if (!semAtividade && !previa?.valoresDevidos?.length) {
      onErro?.('Calcule antes de transmitir.');
      return;
    }
    setCarregandoTx(true);
    onErro?.('');
    try {
      const res = await contabilService.declararPgdas(empresaId, montarPayload(true));
      setTransmitido(res);
      setConfirmarEnvio(false);
      clearPgdasDraft(empresaId);
      setDraftSavedAt(null);
      onTransmitido?.(res);
    } catch (err) {
      if (!err.notificadoGlobalmente) onErro?.(err.message || 'Erro ao transmitir PGDAS.');
    } finally {
      setCarregandoTx(false);
    }
  }

  const paSalvo = passosOk.includes('pa');
  const idxPasso = passosFluxo.findIndex((p) => p.id === passo);
  const folhaLinhasPendentes = folhaAnteriorLinhas.filter((l) => !l.salvo);
  const folhaLinhasVisiveis =
    folhaEmEdicao && !folhaAnteriorMeta?.janelaSalva && folhaLinhasPendentes.length
      ? folhaLinhasPendentes
      : folhaAnteriorLinhas;
  const temRascunho =
    !!draftSavedAt || passosOk.length > 0 || !!previa || receitaInterno !== '' || receitaExterno !== '';

  return (
    <div className="sn-ecac">
      <ConfirmModal
        open={confirmLimparRascunho}
        title="Limpar rascunho"
        message="Descartar o rascunho desta declaração?"
        detail="Os dados preenchidos serão apagados apenas deste navegador. Nada foi transmitido à Receita Federal."
        confirmLabel="Descartar rascunho"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={confirmarLimparRascunho}
        onCancel={() => setConfirmLimparRascunho(false)}
      />

      <PgdasConfirmarEnvioModal
        open={confirmarEnvio}
        empresa={{ razaoSocial: previa?.razaoSocial || prep?.razaoSocial, cnpj: previa?.cnpj || prep?.cnpj }}
        periodoLabel={formatPaLabel(periodoApuracao)}
        tipoDeclaracao={tipoDeclaracao}
        atividadeLabel={atividadeId ? labelAtividade(atividadeId) : ''}
        semAtividade={semAtividade}
        receitaInterno={parseMoedaInput(receitaInterno)}
        receitaExterno={parseMoedaInput(receitaExterno)}
        rbt12={memoria?.rbt12 ?? rbt12Resumo}
        mostrarFs12={exigeFolha12}
        fs12={folhaAnteriorLinhas
          .filter((l) => Number(l.pa) !== Number(periodoApuracao))
          .reduce((s, l) => s + parseMoedaInput(l.valor), 0)}
        memoria={memoria}
        tributos={tabelaTributos}
        enviando={carregandoTx}
        onConfirmar={transmitir}
        onCancelar={() => setConfirmarEnvio(false)}
      />

      <FiscalToolbar className="sn-view-toolbar">
        <span className="sn-view-toolbar__title">
          Declarar / Retificar
          {prep?.mock && <span className="fis-tag fis-tag--demo">mock</span>}
        </span>
        {draftSavedAt && !transmitido && (
          <FiscalToolbarExtra>
            <span
              className="sn-draft-badge"
              title={`Rascunho salvo em ${new Date(draftSavedAt).toLocaleString('pt-BR')}`}
            >
              Rascunho · {formatPaLabel(periodoApuracao)}
            </span>
          </FiscalToolbarExtra>
        )}
        <FiscalToolbarActions>
          <button
            className="fis-btn fis-btn--ghost"
            type="button"
            title="Limpa o formulário e abre o mês seguinte"
            onClick={declararNovoPeriodo}
          >
            Declarar novo período
          </button>
          {temRascunho && !transmitido && (
            <button
              className="fis-btn fis-btn--ghost"
              type="button"
              onClick={limparRascunho}
            >
              Limpar rascunho
            </button>
          )}
        </FiscalToolbarActions>
      </FiscalToolbar>

      {ehRetificadora && !transmitido && (
        <div
          className={`sn-ecac-aviso${retificacaoInutil ? ' sn-ecac-aviso--ok' : ' sn-ecac-aviso--warn'}`}
          role="status"
        >
          <span className={`ui-badge ${retificacaoInutil ? 'ui-badge--ok' : 'ui-badge--warn'}`}>
            {retificacaoInutil ? 'Já declarada' : 'Retificadora'}
          </span>
          <p className="sn-ecac-aviso__texto">
            {retificacaoInutil ? (
              <>
                {formatPaLabel(periodoApuracao)} já foi transmitido sem movimento
                {dataDeclAnterior ? ` em ${dataDeclAnterior}` : ''}
                {prep.numeroDeclaracaoAnterior ? ` (nº ${prep.numeroDeclaracaoAnterior})` : ''}.
                Continua sem movimento — não há o que corrigir.
              </>
            ) : (
              <>
                {formatPaLabel(periodoApuracao)} já foi declarado
                {dataDeclAnterior ? ` em ${dataDeclAnterior}` : ''}
                {prep.numeroDeclaracaoAnterior ? ` (nº ${prep.numeroDeclaracaoAnterior})` : ''}.
                Ao transmitir, a retificadora substitui a declaração anterior.
              </>
            )}
          </p>
        </div>
      )}

      <div className="sn-view-card">
      {paSalvo && prep && (
        <div className="sn-ecac-header">
          <div>
            <span className="sn-ecac-header__label">CNPJ da Matriz</span>
            <span className="sn-ecac-header__value">{formatCnpj(prep.cnpj)}</span>
          </div>
          <div>
            <span className="sn-ecac-header__label">Nome Empresarial</span>
            <span className="sn-ecac-header__value">{prep.razaoSocial}</span>
          </div>
          <div>
            <span className="sn-ecac-header__label">Início de Atividade</span>
            <span className="sn-ecac-header__value">{formatDataBr(prep.dataInicioAtividade)}</span>
          </div>
          <div>
            <span className="sn-ecac-header__label">Declaração</span>
            <span className="sn-ecac-header__value">
              {Number(tipoDeclaracao) === 2 ? 'Retificadora' : 'Original'}
            </span>
          </div>
          <div>
            <span className="sn-ecac-header__label">Período de Apuração</span>
            <span className="sn-ecac-header__value">{formatPaLabel(periodoApuracao)}</span>
          </div>
          <div>
            <span className="sn-ecac-header__label">Regime</span>
            <span className="sn-ecac-header__value">{prep.regimeApuracao || 'Competência'}</span>
          </div>
        </div>
      )}

      <nav className="sn-ecac-steps" aria-label="Passos PGDAS-D">
        {passosFluxo.map((p, i) => {
          const concluido = passosOk.includes(p.id);
          const ativo = passo === p.id;
          const clicavel = concluido || i <= idxPasso;
          return (
            <button
              key={p.id}
              type="button"
              className={`sn-ecac-step${ativo ? ' sn-ecac-step--ativo' : ''}${concluido ? ' sn-ecac-step--ok' : ''}`}
              disabled={!clicavel}
              onClick={() => irParaPasso(p.id)}
            >
              {p.label}
            </button>
          );
        })}
      </nav>

      <div className="sn-ecac-body">
        {passo === 'pa' && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Período de Apuração</h3>
            <div className="sn-ecac-fields-row">
              <div className="sn-ecac-field">
                <span>Período de Apuração:</span>
                <div className="sn-ecac-pa-row">
                  <select
                    className="sn-ecac-input sn-ecac-input--mes"
                    value={mes}
                    onChange={(e) => alterarMes(e.target.value)}
                    aria-label="Mês de apuração"
                  >
                    {MESES.map((m) => (
                      <option key={m.v} value={m.v}>
                        {m.l}
                      </option>
                    ))}
                  </select>
                  <span className="sn-ecac-pa-ano" aria-label="Ano de apuração">
                    / {ano}
                  </span>
                </div>
              </div>
              <label className="sn-ecac-field">
                <span>Tipo de declaração:</span>
                <select
                  className="sn-ecac-input"
                  value={tipoDeclaracao}
                  onChange={(e) => {
                    setTipoDeclaracao(Number(e.target.value));
                    resetAposPa();
                  }}
                >
                  <option value={1}>Original</option>
                  <option value={2}>Retificadora</option>
                </select>
              </label>
            </div>
            <p className="sn-wizard__hint">
              Competência: <strong>{formatPaLabel(periodoApuracao)}</strong>
            </p>
            <p className="sn-ecac-legal">
              As informações prestadas possuem caráter declaratório e constituem confissão de dívida
              nos termos da legislação do Simples Nacional.
            </p>
            <div className="sn-ecac-actions">
              <button
                className="sn-btn-salvar"
                type="button"
                onClick={salvarPa}
                disabled={carregandoPrep}
              >
                {carregandoPrep ? 'Salvando…' : 'Salvar'}
              </button>
            </div>
          </section>
        )}

        {passo === 'rpa' && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Receita Bruta Total do Período de Apuração</h3>
            <p className="sn-ecac-sub">Regime de Competência</p>
            <label className="sn-check">
              <input
                type="checkbox"
                checked={semAtividade}
                onChange={(e) => {
                  const marcado = e.target.checked;
                  setSemAtividade(marcado);
                  setPrevia(null);
                  setTransmitido(null);
                  onErro?.('');
                  if (marcado) {
                    setReceitaInterno('0');
                    setReceitaExterno('0');
                    setAtividadeId(null);
                    setReceitaAtividade('');
                  }
                }}
              />
              Não exerceu atividade no período
            </label>
            {!semAtividade && (
              <>
                <div className="sn-ecac-fields-row sn-ecac-fields-row--rpa">
                  <label className="sn-ecac-field">
                    <span>Receitas no mercado interno:</span>
                    <CampoMoeda
                      id="rpa-interno"
                      value={receitaInterno}
                      onChange={setReceitaInterno}
                    />
                  </label>
                  <label className="sn-ecac-field">
                    <span>Receitas no mercado externo:</span>
                    <CampoMoeda
                      id="rpa-externo"
                      value={receitaExterno}
                      onChange={setReceitaExterno}
                    />
                  </label>
                  <div className="sn-ecac-field sn-ecac-field--total">
                    <span>Total do período:</span>
                    <p className="sn-ecac-total-valor">{formatMoeda(totalReceita)}</p>
                    {prep?.qtdNotasFaturamento > 0 && (
                      <p className="sn-ecac-total-hint">
                        Notas no sistema: {formatMoeda(prep.receitaInternoSugerida)}
                        {prep.qtdNotasFaturamento > 1
                          ? ` (${prep.qtdNotasFaturamento} notas)`
                          : ' (1 nota)'}
                      </p>
                    )}
                  </div>
                </div>
              </>
            )}
            {prep?.jaDeclarado && (
              <p className="fis-subtitle sn-wizard__hint">
                Declaração existente neste PA
                {prep.numeroDeclaracaoAnterior ? ` (${prep.numeroDeclaracaoAnterior})` : ''}.
              </p>
            )}
            <button className="sn-btn-salvar" type="button" onClick={salvarRpa}>
              Salvar
            </button>
          </section>
        )}

        {passo === 'atividades' && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Atividades</h3>
            <p className="sn-ecac-sub">
              Selecione a atividade exercida no período
              {prep?.anexosSimples?.length > 0 && (
                <> (Anexos CNAE: {prep.anexosSimples.join(', ')})</>
              )}
              {prep?.qtdNotasCompetencia > 0 && (
                <> · {prep.qtdNotasCompetencia} nota(s) na competência</>
              )}
            </p>

            {prep?.atividadeRecorrente && atividadeId && (
              <p className="fis-subtitle sn-wizard__hint sn-ecac-sugestao sn-ecac-sugestao--ok">
                Perfil aprovado — mesmos tomadores e códigos de serviço. Atividade id {atividadeId}{' '}
                aplicada automaticamente.
              </p>
            )}

            {IA_ATIVIDADE_HABILITADA && prep?.requerAnaliseIa && !atividadeAprovada && (
              <div className="sn-ecac-ia-atividade">
                <p className="sn-ecac-ia-atividade__aviso">
                  {motivoAnaliseLabel(prep.motivoAnalise)}
                </p>
                {prep.novosTomadores?.length > 0 && (
                  <p className="sn-ecac-ia-atividade__tomadores">
                    <strong>Novo(s) tomador(es):</strong> {prep.novosTomadores.join(', ')}
                  </p>
                )}
                {prep.novosCodigosServico?.length > 0 && (
                  <p className="sn-ecac-ia-atividade__tomadores">
                    <strong>Novo(s) código(s) de serviço:</strong>{' '}
                    {prep.novosCodigosServico.join(', ')}
                  </p>
                )}
                <button
                  type="button"
                  className="fis-btn sn-ecac-ia-atividade__btn"
                  onClick={analisarAtividadeComIa}
                  disabled={carregandoAnaliseIa || carregandoAprovarIa}
                >
                  {carregandoAnaliseIa ? 'Agente PGDAS (4 etapas)…' : 'Analisar atividade com IA'}
                </button>
              </div>
            )}

            {IA_ATIVIDADE_HABILITADA && notasContextoIa.length > 0 && (
              <div className="sn-ecac-ia-notas">
                <p className="sn-ecac-ia-notas__titulo">
                  Dados completos enviados à IA ({notasContextoIa.length} nota
                  {notasContextoIa.length > 1 ? 's' : ''})
                </p>
                {notasContextoIa.map((n, idx) => (
                  <details key={n.id || idx} className="sn-ecac-ia-notas__item">
                    <summary>
                      NF {n.numeroNfse || '—'} — {n.tomadorNome || 'sem tomador'} —{' '}
                      {n.tomadorMunicipio || '?'}/{n.tomadorUf || '?'} — R${' '}
                      {Number(n.valorServico || 0).toLocaleString('pt-BR', {
                        minimumFractionDigits: 2,
                      })}{' '}
                      — código {n.codigoServico || '—'} — ISS retido{' '}
                      {n.issRetido ? 'SIM' : 'NÃO'}
                    </summary>
                    <ul className="sn-ecac-ia-notas__lista">
                      <li>
                        Prestador: {n.prestadorRazao || '—'} — {n.prestadorMunicipio || '—'}/
                        {n.prestadorUf || '—'}
                      </li>
                      <li>
                        Tomador endereço:{' '}
                        {[n.tomadorLogradouro, n.tomadorComplemento, n.tomadorBairro]
                          .filter(Boolean)
                          .join(' | ') || '—'}
                      </li>
                      <li>
                        Tomador CEP: {n.tomadorCep || '—'} | ISS R${' '}
                        {n.valorIss != null
                          ? Number(n.valorIss).toLocaleString('pt-BR', { minimumFractionDigits: 2 })
                          : '—'}{' '}
                        | alíquota {n.aliquotaIss ?? '—'}%
                      </li>
                      {n.indiciosLocalPrestacao?.length > 0 && (
                        <li>
                          Local execução:{' '}
                          {n.indiciosLocalPrestacao.map((i) => `${i.tipo}=${i.valor}`).join('; ')}
                        </li>
                      )}
                      {n.classificacaoPgdas?.lc116 && (
                        <li>
                          LC 116: {n.classificacaoPgdas.lc116} — item PGDAS {n.classificacaoPgdas.itemManualPgdas}{' '}
                          (ids {n.classificacaoPgdas.idsPermitidos})
                        </li>
                      )}
                      {n.descricaoServico && (
                        <li className="sn-ecac-ia-notas__discriminacao">{n.descricaoServico}</li>
                      )}
                    </ul>
                  </details>
                ))}
              </div>
            )}

            {IA_ATIVIDADE_HABILITADA && pacoteResumoIa && (
              <p className="sn-ecac-ia-pacote">
                Pacote de dados: {pacoteResumoIa.qtdNotas} nota(s), códigos{' '}
                {(pacoteResumoIa.codigosServico || []).join(', ') || '—'} — contexto enviado por etapas
                (~{Math.round((pacoteResumoIa.charsPacoteJson || 0) / 1000)}k chars no pacote completo).
              </p>
            )}

            {IA_ATIVIDADE_HABILITADA && trilhaIa.length > 0 && (
              <div className="sn-ecac-ia-trilha">
                <p className="sn-ecac-ia-trilha__titulo">Trilha do agente</p>
                <ol className="sn-ecac-ia-trilha__lista">
                  {trilhaIa.map((t) => (
                    <li key={t.etapa} className="sn-ecac-ia-trilha__item">
                      <strong>
                        {t.etapa}. {t.nome}
                      </strong>{' '}
                      <span className="sn-ecac-ia-trilha__fonte">({t.fonte})</span>
                      {t.etapa === 1 &&
                        t.analisesNotas?.map((a) => (
                          <div key={a.numeroNfse} className="sn-ecac-ia-trilha__det">
                            NF {a.numeroNfse}: LC {a.lc116 || '—'} → item Manual {a.itemManualCandidato || '—'}{' '}
                            (ids {a.idsPermitidos || '—'})
                          </div>
                        ))}
                      {t.etapa === 2 && t.resultado && (
                        <div className="sn-ecac-ia-trilha__det">
                          Item {t.resultado.item_manual_pgdas}: {t.resultado.subitem_descricao || '—'} — ids{' '}
                          {t.resultado.ids_permitidos || '—'}
                        </div>
                      )}
                      {t.etapa === 3 && t.resultado && (
                        <div className="sn-ecac-ia-trilha__det">
                          id {t.resultado.id_atividade_padrao} — confiança {t.resultado.confianca || '—'}
                        </div>
                      )}
                      {t.etapa === 4 && t.bloqueios?.length > 0 && (
                        <div className="sn-ecac-ia-trilha__bloqueio">{t.bloqueios.join(' ')}</div>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {IA_ATIVIDADE_HABILITADA && sugestaoIa && (
              <div className="sn-ecac-ia-sugestao">
                <div className="sn-ecac-ia-sugestao__head">
                  <strong>Sugestão IA — id {sugestaoIa.idAtividadePadrao}</strong>
                  <span className={`sn-ecac-ia-sugestao__conf sn-ecac-ia-sugestao__conf--${sugestaoIa.confianca || 'media'}`}>
                    {sugestaoIa.confianca || '—'}
                  </span>
                </div>
                <p className="sn-ecac-ia-sugestao__label">{sugestaoIa.labelAtividade}</p>
                <p className="sn-ecac-ia-sugestao__motivo">{sugestaoIa.motivo}</p>
                {sugestaoIa.baseLegal && (
                  <p className="sn-ecac-ia-sugestao__legal">
                    <strong>Base legal:</strong> {sugestaoIa.baseLegal}
                  </p>
                )}
                {sugestaoIa.instrucao && (
                  <p className="sn-ecac-ia-sugestao__instrucao">{sugestaoIa.instrucao}</p>
                )}
                {sugestaoIa.alertas?.length > 0 && (
                  <ul className="sn-ecac-ia-sugestao__alertas">
                    {sugestaoIa.alertas.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                )}
                {sugestaoIa.bloqueios?.length > 0 && (
                  <div className="sn-ecac-ia-sugestao__bloqueio">
                    <strong>Aprovação bloqueada:</strong>
                    <ul>
                      {sugestaoIa.bloqueios.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!atividadeAprovada && (
                  <button
                    type="button"
                    className="sn-btn-salvar sn-ecac-ia-sugestao__aprovar"
                    onClick={aprovarSugestaoIa}
                    disabled={carregandoAprovarIa || sugestaoIa.bloqueioAprovacao}
                    title={
                      sugestaoIa.bloqueioAprovacao
                        ? 'Corrija a incoerência antes de aprovar'
                        : undefined
                    }
                  >
                    {carregandoAprovarIa ? 'Salvando…' : 'Aprovar e salvar no perfil'}
                  </button>
                )}
              </div>
            )}

            {atividadeId && !prep?.requerAnaliseIa && !prep?.atividadeRecorrente && (
              <p className="fis-subtitle sn-wizard__hint sn-ecac-sugestao">
                Sugestão automática conforme anexos do CNAE — confira antes de transmitir.
              </p>
            )}
            <div className="sn-ecac-atividades-tree">
              {gruposAtividades.map((g) => {
                const aberto = !!gruposAbertos[g.grupo];
                return (
                  <div key={g.grupo} className="sn-ecac-grupo">
                    <button
                      type="button"
                      className="sn-ecac-grupo__head"
                      onClick={() => toggleGrupo(g.grupo)}
                      aria-expanded={aberto}
                    >
                      <span className="sn-ecac-grupo__caret">{aberto ? '▼' : '▶'}</span>
                      <span>{g.grupo}</span>
                    </button>
                    {aberto && (
                      <ul className="sn-ecac-atividades">
                        {g.opcoes.map((o) => (
                          <li key={o.id}>
                            <label className="sn-ecac-atividade-item">
                              <input
                                type="radio"
                                name="pgdas-atividade"
                                checked={atividadeId === o.id}
                                onChange={() => {
                                  setAtividadeId(o.id);
                                  setPrevia(null);
                                  setTransmitido(null);
                                }}
                              />
                              <span>{o.descricao}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
            <button className="sn-btn-salvar" type="button" onClick={salvarAtividades}>
              Salvar
            </button>
          </section>
        )}

        {passo === 'folha' && exigeFolha12 && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Folha de salários</h3>
            <p className="sn-ecac-sub">
              Confira a FS12 e a competência atual exigida pelo Serpro. O sistema sugere os dados
              de pró-labore já registrados pelo fluxo do eSocial; complete manualmente salários,
              FGTS e encargos que não estiverem cadastrados. Mês sem folha fica R$ 0,00.
            </p>
            {folhaCarregando && (
              <p className="fis-subtitle sn-wizard__hint">
                Carregando as {quantidadeFolhaEsperada} competências…
              </p>
            )}
            <div className="sn-ecac-folha">
              {!folhaEmEdicao && folhaAnteriorMeta?.janelaSalva ? (
                <div className="sn-folha-salva">
                  <strong>Folha salva no banco de dados</strong>
                  <span>{quantidadeFolhaEsperada} competências confirmadas para esta apuração.</span>
                </div>
              ) : (
              <>
              {folhaLinhasVisiveis.length < folhaAnteriorLinhas.length && (
                <p className="sn-folha-pendente">
                  {folhaAnteriorLinhas.length - folhaLinhasVisiveis.length} competências já estão
                  salvas. Confirme somente {folhaLinhasVisiveis[0]?.label} para continuar.
                </p>
              )}
              <div className="sn-folha-grid">
                {folhaLinhasVisiveis.map((l) => {
                  const fonte = l.editado
                    ? 'Editado manualmente'
                    : l.origem === 'esocial'
                      ? 'Pró-labore transmitido (eSocial)'
                      : l.salvo
                        ? 'Salvo'
                      : l.sugestao != null
                        ? 'Pró-labore/eSocial'
                        : 'Preencher manualmente';
                  return (
                    <div className="sn-folha-field" key={l.pa}>
                      <span className="sn-folha-field__mes">{l.label}</span>
                      <CampoMoeda
                        id={`folha-${l.pa}`}
                        value={l.valor}
                        onChange={(v) => atualizarFolhaLinha(l.pa, v)}
                      />
                      <span className="sn-folha-field__fonte">{fonte}</span>
                    </div>
                  );
                })}
              </div>
              </>
              )}
              <PgdasFolhaFooter
                salva={!!folhaAnteriorMeta?.janelaSalva}
                salvando={folhaSalvando}
                bloqueado={carregandoTx || folhaCarregando}
                folhaCompleta={folhaAnteriorLinhas.length === quantidadeFolhaEsperada}
                editando={folhaEmEdicao}
                onSalvar={salvarFolhaAnterior}
                onEditar={() => setFolhaEmEdicao(true)}
                onAvancar={avancarFolha}
              />
            </div>
          </section>
        )}

        {passo === 'receitas' && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Receitas por Atividade</h3>
            <div className="sn-ecac-fields-row">
              <label className="sn-ecac-field">
                <span>Valor da receita da atividade:</span>
                <CampoMoeda
                  id="rec-atividade"
                  value={receitaAtividade}
                  onChange={setReceitaAtividade}
                />
              </label>
              {!exigeFolha12 && (
                <label className="sn-ecac-field">
                  <span>Folha do mês:</span>
                  <CampoMoeda
                    id="folha-mes"
                    value={folhaSalario || '0'}
                    onChange={setFolhaSalario}
                  />
                </label>
              )}
            </div>

            <div className="fis-actions sn-ecac-actions">
              <button
                className="fis-btn"
                type="button"
                onClick={calcular}
                disabled={carregandoPrev || carregandoTx}
              >
                {carregandoPrev ? 'Calculando…' : 'Calcular'}
              </button>
            </div>
          </section>
        )}

        {passo === 'valores-fixos' && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Valores Fixos</h3>
            <p className="sn-ecac-sub">
              Informe valores fixos de ICMS e/ou ISS, quando aplicável à atividade selecionada.
            </p>
            {atividadeRequerValorFixo(atividadeId) && (
              <p className="fis-subtitle sn-wizard__hint">
                A atividade selecionada pode exigir recolhimento de ISS em valor fixo no Município.
              </p>
            )}
            <div className="sn-ecac-fields-row">
              <label className="sn-ecac-field">
                <span>Valor fixo de ICMS:</span>
                <CampoMoeda
                  id="vf-icms"
                  value={valorFixoIcms || '0'}
                  onChange={setValorFixoIcms}
                />
              </label>
              <label className="sn-ecac-field">
                <span>Valor fixo de ISS:</span>
                <CampoMoeda
                  id="vf-iss"
                  value={valorFixoIss || '0'}
                  onChange={setValorFixoIss}
                />
              </label>
            </div>
            <button className="sn-btn-salvar" type="button" onClick={salvarValoresFixos}>
              Salvar
            </button>
          </section>
        )}

        {passo === 'resumo' && (
          <section className="sn-ecac-tela">
            <h3 className="sn-ecac-tela__title">&gt; Resumo da Declaração</h3>
            <div className="sn-ecac-resumo-layout">
              <div className="sn-ecac-resumo-section">
                <div className="sn-ecac-resumo sn-ecac-resumo--wide">
                <div className="sn-ecac-resumo__row">
                  <span>Período</span>
                  <strong>{formatPaLabel(periodoApuracao)}</strong>
                </div>
                <div className="sn-ecac-resumo__row">
                  <span>Receita bruta (RPA)</span>
                  <strong>{formatMoeda(totalReceita)}</strong>
                </div>
                {memoria && (
                  <>
                    <div className="sn-ecac-resumo__row">
                      <span>RBT12 (12 meses anteriores)</span>
                      <strong>
                        {formatMoeda(memoria.rbt12)}
                        {memoria.rbt12Projetado && (
                          <span className="sn-ecac-resumo__tag">projetado</span>
                        )}
                      </strong>
                    </div>
                    <div className="sn-ecac-resumo__row">
                      <span>Anexo / Faixa</span>
                      <strong>
                        Anexo {memoria.anexoEfetivo} · {memoria.faixa}ª faixa (
                        {formatFaixaAte(memoria.rbt12Ate)})
                      </strong>
                    </div>
                    <div className="sn-ecac-resumo__row">
                      <span>Alíquota nominal</span>
                      <strong>{formatPct(memoria.aliquotaNominal, 4)}</strong>
                    </div>
                    <div className="sn-ecac-resumo__row">
                      <span>Alíquota efetiva</span>
                      <strong>{formatPct(memoria.aliquotaEfetiva)}</strong>
                    </div>
                    {memoria.temFatorR && memoria.fatorR != null && (
                      <div className="sn-ecac-resumo__row">
                        <span>Fator R</span>
                        <strong>
                          {formatPct(memoria.fatorR, 1)}
                          {memoria.anexoEfetivo === 'III' && memoria.anexo === 'V'
                            ? ' · enquadrado no Anexo III'
                            : ''}
                        </strong>
                      </div>
                    )}
                  </>
                )}
                {!semAtividade && atividadeId && (
                  <div className="sn-ecac-resumo__row sn-ecac-resumo__row--block">
                    <span>Atividade</span>
                    <p className="sn-ecac-resumo__atividade">
                      {labelAtividade(atividadeId)}: {formatMoeda(receitaAtividade)}
                    </p>
                  </div>
                )}
                {parseMoedaInput(folhaSalario) > 0 && (
                  <div className="sn-ecac-resumo__row">
                    <span>Folha de salários</span>
                    <strong>{formatMoeda(folhaSalario)}</strong>
                  </div>
                )}
                </div>
              </div>

              {memoria && (
                <div className="sn-ecac-formula">
                  <h3 className="sn-ecac-tela__title">&gt; Memória de cálculo</h3>

                  <div className="sn-ecac-formula__block">
                    <p className="sn-ecac-formula__label">RBT12</p>
                    {memoria.rbt12Projetado ? (
                      <p className="sn-ecac-formula__text">
                        Empresa em início de atividade — projeção anualizada com base na receita
                        acumulada ÷ meses × 12 ={' '}
                        <strong>{formatMoeda(memoria.rbt12)}</strong>
                      </p>
                    ) : memoria.rbt12Fonte === 'serpro' ? (
                      <p className="sn-ecac-formula__text">
                        RBT12 informado pela Receita Federal ={' '}
                        <strong>{formatMoeda(memoria.rbt12)}</strong>
                      </p>
                    ) : (
                      <>
                        <p className="sn-ecac-formula__text">
                          Soma das receitas brutas dos 12 meses anteriores ao PA
                          {memoria.mesesFaturamento > 0 && (
                            <>
                              {' '}
                              ({memoria.mesesFaturamento}{' '}
                              {memoria.mesesFaturamento === 1 ? 'mês' : 'meses'} com faturamento)
                            </>
                          )}
                          :
                        </p>
                        {memoria.detalheRbt12?.length > 0 && (
                          <div className="sn-ecac-formula__rbt12-meses">
                            {memoria.detalheRbt12.map((item) => (
                              <div
                                key={item.competencia}
                                className={`sn-ecac-formula__mes${
                                  item.valor <= 0 ? ' sn-ecac-formula__mes--zero' : ''
                                }`}
                              >
                                <span>{formatCompetenciaLabel(item.competencia)}</span>
                                <strong>{formatMoeda(item.valor)}</strong>
                              </div>
                            ))}
                          </div>
                        )}
                        <p className="sn-ecac-formula__eq">
                          RBT12 = <strong>{formatMoeda(memoria.rbt12)}</strong>
                        </p>
                      </>
                    )}
                  </div>

                  <div className="sn-ecac-formula__block">
                    <p className="sn-ecac-formula__label">Alíquota efetiva</p>
                    <p className="sn-ecac-formula__text">
                      (RBT12 × Alíq. nominal − Parcela a deduzir) ÷ RBT12
                    </p>
                    <p className="sn-ecac-formula__eq">
                      ({formatMoeda(memoria.rbt12)} × {formatPct(memoria.aliquotaNominal, 4)} −{' '}
                      {formatMoeda(memoria.parcelaADeduzir)}) ÷ {formatMoeda(memoria.rbt12)}
                    </p>
                    {memoria.numeradorAliquota != null && memoria.produtoRbt12Aliq != null && (
                      <p className="sn-ecac-formula__eq sn-ecac-formula__eq--step">
                        = ({formatMoeda(memoria.produtoRbt12Aliq)} −{' '}
                        {formatMoeda(memoria.parcelaADeduzir)}) ÷ {formatMoeda(memoria.rbt12)}
                      </p>
                    )}
                    <p className="sn-ecac-formula__result">
                      = <strong>{formatPct(memoria.aliquotaEfetiva)}</strong>
                    </p>
                  </div>

                  {totalReceita > 0 && (
                    <div className="sn-ecac-formula__block">
                      <p className="sn-ecac-formula__label">DAS estimado</p>
                      <p className="sn-ecac-formula__eq">
                        Receita PA × Alíq. efetiva = {formatMoeda(totalReceita)} ×{' '}
                        {formatPct(memoria.aliquotaEfetiva)} ={' '}
                        <strong>{formatMoeda(memoria.dasEstimado)}</strong>
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {previa && semAtividade && !previa.valoresDevidos?.length && (
              <p className="fis-subtitle sn-wizard__hint sn-ecac-memoria-hint">
                Declaração sem movimento — nenhum tributo devido neste período.
              </p>
            )}

            {previa?.valoresDevidos?.length > 0 && (
              <div className="sn-ecac-memoria-stack">
                {memoria?.tabelaFaixas?.length > 0 && (
                  <div className="sn-previa sn-previa--ecac sn-previa--tabela-sn">
                    <p className="sn-previa__title">
                      Tabela Simples Nacional — Anexo {memoria.anexoEfetivo}
                    </p>
                    <table className="sn-previa__table sn-previa__table--ecac sn-previa__table--faixas">
                      <thead>
                        <tr>
                          <th>Faixa</th>
                          <th>RBT12 até</th>
                          <th>Alíq. nom.</th>
                          <th>Parcela ded.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {memoria.tabelaFaixas.map((f) => (
                          <tr
                            key={f.faixa}
                            className={f.enquadrado ? 'sn-previa__faixa--ativa' : undefined}
                          >
                            <td>{f.faixa}ª</td>
                            <td>{formatFaixaAte(f.rbt12Ate)}</td>
                            <td>{formatPct(f.aliquotaNominal, 4)}</td>
                            <td>{formatMoeda(f.parcelaADeduzir)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {memoria.rbt12Fonte === 'faturamento_3d' && memoria.mesesFaturamento === 0 && (
                      <p className="fis-subtitle sn-wizard__hint sn-ecac-memoria-hint">
                        RBT12 estimado — cadastre o faturamento dos 12 meses anteriores para maior
                        precisão.
                      </p>
                    )}
                  </div>
                )}

                <div className="sn-previa sn-previa--ecac sn-previa--valores-ecac">
                  <div className="sn-valores-ecac__head">
                    <p className="sn-previa__title">Valores devidos</p>
                    {memoria?.aliquotaSobreReceita > 0 && (
                      <p className="sn-ecac-aliquota-receita">
                        Alíquota sobre a receita do mês:{' '}
                        <strong>{formatPct(memoria.aliquotaSobreReceita)}</strong>
                      </p>
                    )}
                  </div>
                  <div className="sn-valores-ecac__scroll">
                    <table className="sn-previa__table sn-previa__table--valores-ecac">
                      <thead>
                        <tr>
                          {tabelaTributos.linhas.map((l) => (
                            <th key={l.codigo}>{l.nome}</th>
                          ))}
                          <th className="sn-valores-ecac__col-total">TOTAL</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          {tabelaTributos.linhas.map((l) => (
                            <td key={l.codigo}>{formatMoeda(l.valor)}</td>
                          ))}
                          <td className="sn-valores-ecac__col-total">
                            <strong>{formatMoeda(tabelaTributos.total)}</strong>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            <div className="fis-actions sn-ecac-actions">
              {!previa && !semAtividade && (
                <button
                  className="fis-btn"
                  type="button"
                  onClick={() => setPasso('receitas')}
                  disabled={carregandoPrev}
                >
                  Voltar para Calcular
                </button>
              )}
              <button
                className="fis-btn fis-btn--ghost"
                type="button"
                onClick={gerarPdfResumo}
                disabled={carregandoPdf || !previa}
              >
                {carregandoPdf ? 'Gerando PDF…' : 'Gerar PDF'}
              </button>
              <button
                className="sn-btn-salvar"
                type="button"
                onClick={abrirConfirmacaoEnvio}
                disabled={
                  carregandoTx ||
                  carregandoPdf ||
                  !previa ||
                  (!semAtividade && !previa?.valoresDevidos?.length) ||
                  retificacaoInutil
                }
              >
                {carregandoTx
                  ? ehRetificadora
                    ? 'Retificando…'
                    : 'Transmitindo…'
                  : ehRetificadora
                    ? 'Retificar'
                    : 'Transmitir'}
              </button>
            </div>

            {transmitido && (
              <div className="sn-pgdas-transmitido fis-result" role="status" aria-live="polite">
                <div className="sn-pgdas-transmitido__hero">
                  <div className="sn-pgdas-transmitido__icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <div className="sn-pgdas-transmitido__head">
                    <p className="sn-pgdas-transmitido__eyebrow">Transmissão concluída</p>
                    <h3 className="sn-pgdas-transmitido__title">
                      PGDAS-D enviado com sucesso
                      {transmitido.mock && (
                        <span className="fis-tag fis-tag--demo">mock</span>
                      )}
                    </h3>
                    {transmitido.idDeclaracao && (
                      <p className="sn-pgdas-transmitido__meta">
                        Declaração nº <strong>{transmitido.idDeclaracao}</strong>
                      </p>
                    )}
                  </div>
                  {(totalDevidoTransmitido > 0 || numeroDasTransmitido) && (
                    <div className="sn-pgdas-transmitido__resumo">
                      {totalDevidoTransmitido > 0 && (
                        <div className="sn-pgdas-transmitido__stat">
                          <span>Total devido</span>
                          <strong>{formatMoeda(totalDevidoTransmitido)}</strong>
                        </div>
                      )}
                      {numeroDasTransmitido && (
                        <div className="sn-pgdas-transmitido__stat">
                          <span>Guia DAS</span>
                          <strong className="sn-pgdas-transmitido__das-num">
                            {numeroDasTransmitido}
                          </strong>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="sn-pgdas-transmitido__actions">
                  {temGuiaParaBaixar && (
                    <button
                      className="sn-btn-salvar sn-pgdas-transmitido__cta"
                      type="button"
                      disabled={carregandoGuia}
                      onClick={baixarGuiaDasTransmitida}
                    >
                      {carregandoGuia ? 'Baixando guia…' : 'Baixar guia DAS'}
                    </button>
                  )}
                  {transmitido.recibo?.pdf && (
                    <button
                      className="fis-btn fis-btn--ghost sn-pgdas-transmitido__sec"
                      type="button"
                      onClick={() =>
                        baixarPdfBase64(transmitido.recibo.pdf, transmitido.recibo.nomeArquivo)
                      }
                    >
                      Baixar recibo
                    </button>
                  )}
                  {transmitido.declaracao?.pdf && (
                    <button
                      className="fis-btn fis-btn--ghost sn-pgdas-transmitido__sec"
                      type="button"
                      onClick={() =>
                        baixarPdfBase64(
                          transmitido.declaracao.pdf,
                          transmitido.declaracao.nomeArquivo
                        )
                      }
                    >
                      Baixar declaração
                    </button>
                  )}
                </div>

                {transmitido.dasErro && !transmitido.guiaDas?.pdf && (
                  <p className="sn-pgdas-transmitido__aviso">
                    A guia não foi gerada automaticamente: {transmitido.dasErro}
                    {temGuiaParaBaixar && ' — tente «Baixar guia DAS» acima.'}
                  </p>
                )}
              </div>
            )}
          </section>
        )}
      </div>
      </div>
    </div>
  );
}
