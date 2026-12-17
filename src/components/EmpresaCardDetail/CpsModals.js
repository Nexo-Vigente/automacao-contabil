'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import contabilService from '@/services/contabilService';
import { FiscalToolbar, FiscalToolbarActions } from '@/components/Fiscal/FiscalToolbar';
import {
  markCpsGenerated,
  markCpsSigned,
  clearCpsSigned,
  readCpsDraft,
  writeCpsDraft,
  CPS_DRAFT_VERSION,
  setCpsReturnAfterSocio,
  readCpsReturnAfterSocio,
  clearCpsReturnAfterSocio,
} from './cpsStorage';
import './CpsModals.css';

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function formatCpf(v) {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length !== 11) return v || '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatCepMask(v) {
  const d = onlyDigits(v).slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function isoLocalToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Monta o texto de endereço do representante para o contrato (uma linha). */
function buildEnderecoRepresentante(parts) {
  const {
    logradouro,
    numero,
    complemento,
    bairro,
    cidade,
    uf,
    cepDigits,
    cepFormatted,
  } = parts;
  const log = String(logradouro || '').trim();
  const num = String(numero || '').trim();
  const comp = String(complemento || '').trim();
  const bai = String(bairro || '').trim();
  const cid = String(cidade || '').trim();
  const u = String(uf || '').trim().toUpperCase();
  const chunks = [];
  if (log) {
    chunks.push(num ? `${log}, n° ${num}` : log);
  } else if (num) {
    chunks.push(`n° ${num}`);
  }
  if (comp) chunks.push(comp);
  if (bai) chunks.push(bai);
  if (cid && u) chunks.push(`${cid}/${u}`);
  else if (cid) chunks.push(cid);
  else if (u) chunks.push(u);
  if (cepDigits.length === 8 && cepFormatted) chunks.push(`CEP ${cepFormatted}`);
  const s = chunks.join(', ').trim();
  return s || undefined;
}

function pickSocio(empresa) {
  const list = listSociosFromEmpresa(empresa);
  if (!list.length) {
    return { nome: '', cpf: '', qualificacao: 'empresário(a)', index: null };
  }
  const best = list.find((s) => s.cpfOk) || list[0];
  return { nome: best.nome, cpf: best.cpfOk ? best.cpf : '', qualificacao: best.qualificacao, index: best.index };
}

function listSociosFromEmpresa(empresa) {
  const qsa = empresa?.qsa;
  if (!Array.isArray(qsa)) return [];
  return qsa
    .map((s, index) => {
      const cpfRaw = s.cnpj_cpf_do_socio || '';
      const cpfDigits = onlyDigits(cpfRaw);
      const nome = (s.nome_socio || '').trim();
      return {
        index,
        nome,
        cpf: cpfDigits.length === 11 ? formatCpf(cpfRaw) : String(cpfRaw).trim(),
        cpfOk: cpfDigits.length === 11,
        qualificacao: (s.qualificacao_socio || 'empresário(a)').trim() || 'empresário(a)',
      };
    })
    .filter((s) => s.nome || s.cpf);
}

function enderecoEmpresaParaRepresentante(empresa) {
  if (!empresa) return {};
  const cepDigits = onlyDigits(empresa.cep);
  const tipo = String(empresa.tipo_logradouro || '').trim();
  const log = String(empresa.logradouro || '').trim();
  const logradouro = [tipo, log].filter(Boolean).join(' ').trim();
  return {
    logradouro,
    numero: String(empresa.numero || '').trim(),
    complemento: String(empresa.complemento || '').trim(),
    bairro: String(empresa.bairro || '').trim(),
    cidade: String(empresa.municipio || '').trim(),
    uf: String(empresa.uf || '').trim().toUpperCase().slice(0, 2),
    cep: cepDigits.length === 8 ? formatCepMask(cepDigits) : String(empresa.cep || '').trim(),
  };
}

function enderecoRepresentanteVazio(end) {
  return !String(end?.logradouro || '').trim()
    && !String(end?.bairro || '').trim()
    && !String(end?.cidade || '').trim()
    && !onlyDigits(end?.cep || '').length;
}

/**
 * Modal CPS em split-view: esquerda (plano + representante), direita (prévia documento + exportar PDF).
 */
export default function CpsModals({
  open,
  onClose,
  empresa,
  empresaId,
  onMetaChange,
  onPersistedSnapshot,
  onIrCadastrarSocio,
  /** Se definido (ex.: `cps_ci`), esconde o seletor de modelo. */
  varianteFixa = null,
  /** Honorários livres, sem catálogo de planos. */
  honorariosLivres = false,
  embutido = false,
}) {
  const [plans, setPlans] = useState([]);
  const [modeloTenant, setModeloTenant] = useState(null);
  const [modeloCarregado, setModeloCarregado] = useState(false);
  const [escopoContrato, setEscopoContrato] = useState('completo');
  const [organizacaoCrc, setOrganizacaoCrc] = useState('');
  const [valorEscalonado, setValorEscalonado] = useState([]);
  const [planId, setPlanId] = useState('');
  const [valorCustom, setValorCustom] = useState('');
  const [funcionariosCustom, setFuncionariosCustom] = useState('');
  const [repNome, setRepNome] = useState('');
  const [repCpf, setRepCpf] = useState('');
  const [repLogradouro, setRepLogradouro] = useState('');
  const [repNumero, setRepNumero] = useState('');
  const [repComplemento, setRepComplemento] = useState('');
  const [repBairro, setRepBairro] = useState('');
  const [repCidade, setRepCidade] = useState('');
  const [repUf, setRepUf] = useState('');
  const [repCep, setRepCep] = useState('');
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [cepMsg, setCepMsg] = useState(null);
  const [repQualificacao, setRepQualificacao] = useState('empresário(a)');
  const [selectedSocioIndex, setSelectedSocioIndex] = useState(null);
  const [regimeContrato, setRegimeContrato] = useState('simples_nacional');
  const [qtdFuncionarios, setQtdFuncionarios] = useState('');
  const [dataInicioVigencia, setDataInicioVigencia] = useState('');
  const [dataAssinatura, setDataAssinatura] = useState('');
  const [diaVencimentoHonorarios, setDiaVencimentoHonorarios] = useState('20');
  const [pagamentoMetodo, setPagamentoMetodo] = useState('pix');
  /** Modelos contábeis, apoio administrativo e licença da plataforma com acompanhamento ativo. */
  const [cpsVariant, setCpsVariant] = useState(varianteFixa || 'cps_3d');
  // Campos exclusivos do apoio administrativo (cps_co).
  const [contadorItens, setContadorItens] = useState([]); // ids dos sub-itens marcados
  const [contadorValor, setContadorValor] = useState(''); // preço livre
  const [contadorDiaVisita, setContadorDiaVisita] = useState('terças-feiras');
  const [contadorModulos, setContadorModulos] = useState([]); // catálogo (módulos > itens)
  const [plataformaModulos, setPlataformaModulos] = useState([]);
  const [plataformaItensPadrao, setPlataformaItensPadrao] = useState([]);
  const [plataformaItens, setPlataformaItens] = useState([]);
  const [plataformaValorMensal, setPlataformaValorMensal] = useState('');
  const [plataformaValorImplantacao, setPlataformaValorImplantacao] = useState('');
  const ehContador = cpsVariant === 'cps_co';
  const ehPlataforma = cpsVariant === 'cps_plataforma';
  const ehContratoLivre = ehContador || ehPlataforma;
  const formHonorariosLivres = honorariosLivres && !ehContratoLivre;
  const [texto, setTexto] = useState('');
  const [editRaw, setEditRaw] = useState(false);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [loadingGerar, setLoadingGerar] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [erro, setErro] = useState(null);
  const [mounted, setMounted] = useState(false);
  const cepFetchLock = useRef(false);
  /** Evita reaplicar defaults/rascunho várias vezes no mesmo ciclo aberto + empresaId. */
  const cpsFormInitRef = useRef(null);
  const prevServerSnapAtRef = useRef(null);

  const socioDefault = useMemo(() => (empresa ? pickSocio(empresa) : null), [empresa]);
  const sociosLista = useMemo(() => (empresa ? listSociosFromEmpresa(empresa) : []), [empresa]);
  const planoAtual = useMemo(() => plans.find((p) => p.id === planId), [plans, planId]);
  const ehPlanoCustom = formHonorariosLivres || planoAtual?.requires_custom === true;
  const planosVisiveis = useMemo(() => {
    if (regimeContrato === 'lucro_presumido') {
      return plans.filter((p) => p.requires_custom);
    }
    return plans;
  }, [plans, regimeContrato]);
  const maxFunPlano = planoAtual?.max_funcionarios;

  function aplicarEnderecoEmpresa() {
    if (!empresa) return;
    const end = enderecoEmpresaParaRepresentante(empresa);
    setRepLogradouro(end.logradouro || '');
    setRepNumero(end.numero || '');
    setRepComplemento(end.complemento || '');
    setRepBairro(end.bairro || '');
    setRepCidade(end.cidade || '');
    setRepUf(end.uf || '');
    setRepCep(end.cep || '');
  }

  function aplicarSocioRepresentante(socio, { preencherEndereco = true } = {}) {
    if (!socio) return;
    setSelectedSocioIndex(socio.index);
    setRepNome(socio.nome || '');
    setRepCpf(socio.cpfOk ? socio.cpf : socio.cpf || '');
    setRepQualificacao(socio.qualificacao || 'empresário(a)');
    if (preencherEndereco) aplicarEnderecoEmpresa();
  }

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) {
      prevServerSnapAtRef.current = null;
      return;
    }
    const at = empresa?.cps_snapshot?.updated_at ?? null;
    if (at != null && at !== prevServerSnapAtRef.current) {
      cpsFormInitRef.current = null;
      prevServerSnapAtRef.current = at;
    }
  }, [open, empresa?.cps_snapshot?.updated_at]);

  useEffect(() => {
    if (!open) return;
    cpsFormInitRef.current = null;
    setTexto('');
    setEditRaw(false);
    setErro(null);
    setCepMsg(null);
    setBuscandoCep(false);
    setModeloTenant(null);
    setModeloCarregado(false);
    let ativo = true;
    contabilService.getCpsPlans().then((res) => {
      if (!ativo) return;
      setModeloTenant(res.modelo || null);
      setModeloCarregado(true);
    }).catch(() => {
      if (ativo) setErro('Não foi possível carregar o modelo do escritório. Feche e reabra a CPS para tentar novamente.');
    });
    if (honorariosLivres) {
      setPlans([{ id: 'custom', requires_custom: true, label: 'Honorários livres' }]);
      setPlanId('custom');
      setLoadingPlans(false);
    } else {
      setLoadingPlans(true);
      contabilService
        .getCpsPlans()
        .then((res) => {
          const list = Array.isArray(res?.plans) ? res.plans : [];
          setPlans(list);
        })
        .catch(() => setPlans([]))
        .finally(() => setLoadingPlans(false));
      contabilService
        .getCpsContadorServicos()
        .then((res) => {
          const mods = Array.isArray(res?.modulos) ? res.modulos : [];
          setContadorModulos(mods);
          setPlataformaModulos(Array.isArray(res?.plataforma_modulos) ? res.plataforma_modulos : []);
          const defaults = Array.isArray(res?.plataforma_itens_padrao) ? res.plataforma_itens_padrao : [];
          setPlataformaItensPadrao(defaults);
          setPlataformaItens((prev) => (prev.length ? prev : defaults));
        })
        .catch(() => {
          setContadorModulos([]);
          setPlataformaModulos([]);
          setPlataformaItensPadrao([]);
        });
    }
    return () => { ativo = false; };
  }, [open, empresaId, empresa?.regime_tributario, honorariosLivres]);

  useEffect(() => {
    if (!open || loadingPlans || plans.length === 0) return;
    const returnSocio = empresaId != null && readCpsReturnAfterSocio(empresaId);
    const initKey = `${empresaId}:${sociosLista.length}:${returnSocio ? 'ret' : '0'}`;
    if (cpsFormInitRef.current === initKey) return;
    cpsFormInitRef.current = initKey;

    const hoje = isoLocalToday();
    const serverSnap = empresa?.cps_snapshot;
    const serverDraft =
      serverSnap?.draft && serverSnap.draft.v === CPS_DRAFT_VERSION ? serverSnap.draft : null;
    const localDraft = readCpsDraft(empresaId);
    const localOk = localDraft && localDraft.v === CPS_DRAFT_VERSION;
    const draft = serverDraft || (localOk ? localDraft : null);
    setEscopoContrato(draft?.escopoContrato || 'completo');
    setOrganizacaoCrc(draft?.organizacaoCrc || '');
    setValorEscalonado(draft?.valorEscalonado || []);
    const contractTextFromServer =
      serverDraft && serverSnap?.contract_text && String(serverSnap.contract_text).trim()
        ? String(serverSnap.contract_text)
        : '';

    function planFitsRegime(plan, regime) {
      if (!plan) return false;
      if (regime === 'lucro_presumido') return plan.requires_custom === true;
      return true;
    }

    function applyDefaultsNoDraft() {
      // Endereço do representante = endereço da empresa (sócio continua manual).
      aplicarEnderecoEmpresa();
      setQtdFuncionarios('');
      setDataInicioVigencia(hoje);
      setDataAssinatura(hoje);
      setDiaVencimentoHonorarios('20');
      setPagamentoMetodo('pix');
      contabilService
        .getEscritorioMarca()
        .then((m) => {
          const met = m?.pagamentoMetodo;
          if (met === 'boleto' || met === 'cartao' || met === 'pix') {
            setPagamentoMetodo(met);
          }
        })
        .catch(() => {});
      setValorCustom('');
      setFuncionariosCustom(honorariosLivres ? '0' : '');
      setCpsVariant(varianteFixa || 'cps_3d');
      // Defaults cps_co
      setContadorItens([]);
      setContadorValor('');
      setContadorDiaVisita('terças-feiras');
      setPlataformaItens(plataformaItensPadrao);
      setPlataformaValorMensal('');
      setPlataformaValorImplantacao('');

      const empReg = empresa?.regime_tributario;
      const presumidoNoCadastro = empReg === 'lucro_presumido' || empReg === 'lucro_real';
      if (honorariosLivres) {
        setRegimeContrato(presumidoNoCadastro ? 'lucro_presumido' : 'simples_nacional');
        setPlanId('custom');
        setQtdFuncionarios('0');
      } else if (presumidoNoCadastro && plans.some((p) => p.id === 'custom')) {
        setRegimeContrato('lucro_presumido');
        setPlanId('custom');
      } else {
        setRegimeContrato('simples_nacional');
        setPlanId(plans[0]?.id || '');
      }
      if (socioDefault?.nome || socioDefault?.cpf) {
        aplicarSocioRepresentante(
          sociosLista.find((s) => s.index === socioDefault.index) || sociosLista[0],
          { preencherEndereco: true },
        );
      } else {
        setRepNome('');
        setRepCpf('');
        setRepQualificacao('empresário(a)');
        setSelectedSocioIndex(null);
      }
    }

    if (draft && draft.v === CPS_DRAFT_VERSION) {
      const rc = draft.regimeContrato === 'lucro_presumido' ? 'lucro_presumido' : 'simples_nacional';
      setRegimeContrato(rc);

      const p = plans.find((x) => x.id === draft.planId);
      const resolvedPlanId = p && planFitsRegime(p, rc) ? draft.planId : null;
      if (!resolvedPlanId) {
        if (rc === 'lucro_presumido' && plans.some((pl) => pl.id === 'custom')) {
          setPlanId('custom');
        } else {
          const vis = rc === 'lucro_presumido' ? plans.filter((pl) => pl.requires_custom) : plans;
          setPlanId(vis[0]?.id || plans[0]?.id || '');
        }
      } else {
        setPlanId(resolvedPlanId);
      }

      setRepNome(String(draft.repNome ?? ''));
      setRepCpf(String(draft.repCpf ?? ''));
      setRepQualificacao(String(draft.repQualificacao || 'empresário(a)'));
      const endDraft = {
        logradouro: String(draft.repLogradouro ?? ''),
        numero: String(draft.repNumero ?? ''),
        complemento: String(draft.repComplemento ?? ''),
        bairro: String(draft.repBairro ?? ''),
        cidade: String(draft.repCidade ?? ''),
        uf: String(draft.repUf ?? ''),
        cep: String(draft.repCep ?? ''),
      };
      // Rascunho antigo sem endereço: completa com o da empresa.
      if (enderecoRepresentanteVazio(endDraft)) {
        aplicarEnderecoEmpresa();
      } else {
        setRepLogradouro(endDraft.logradouro);
        setRepNumero(endDraft.numero);
        setRepComplemento(endDraft.complemento);
        setRepBairro(endDraft.bairro);
        setRepCidade(endDraft.cidade);
        setRepUf(endDraft.uf);
        setRepCep(endDraft.cep);
      }
      setValorCustom(String(draft.valorCustom ?? ''));
      setFuncionariosCustom(String(draft.funcionariosCustom ?? ''));
      setQtdFuncionarios(
        draft.qtdFuncionarios === undefined || draft.qtdFuncionarios === null
          ? ''
          : String(draft.qtdFuncionarios),
      );

      const di = String(draft.dataInicioVigencia || '').trim();
      setDataInicioVigencia(/^\d{4}-\d{2}-\d{2}$/.test(di) ? di : hoje);
      const da = String(draft.dataAssinatura || '').trim();
      setDataAssinatura(/^\d{4}-\d{2}-\d{2}$/.test(da) ? da : hoje);

      const dvh = parseInt(String(draft.diaVencimentoHonorarios ?? '').replace(/\D/g, ''), 10);
      setDiaVencimentoHonorarios(!Number.isNaN(dvh) && dvh >= 1 && dvh <= 31 ? String(dvh) : '20');
      {
        const pm = String(draft.pagamentoMetodo || '').toLowerCase();
        setPagamentoMetodo(pm === 'boleto' || pm === 'cartao' ? pm : 'pix');
      }
      const dv = draft.cpsVariant;
      setCpsVariant(
        varianteFixa
          ? varianteFixa
          : dv === 'cps_plataforma'
            ? 'cps_plataforma'
            : dv === 'cps_co'
            ? 'cps_co'
            : dv === 'cps_ci'
              ? 'cps_ci'
              : 'cps_3d',
      );
      // contadorItens (novo) ou contadorServicos (compat com draft antigo)
      const itensDraft = Array.isArray(draft.contadorItens)
        ? draft.contadorItens
        : (Array.isArray(draft.contadorServicos) ? draft.contadorServicos : []);
      setContadorItens(itensDraft);
      setContadorValor(String(draft.contadorValor ?? ''));
      setContadorDiaVisita(String(draft.contadorDiaVisita || 'terças-feiras'));
      setPlataformaItens(Array.isArray(draft.plataformaItens) ? draft.plataformaItens : plataformaItensPadrao);
      setPlataformaValorMensal(String(draft.plataformaValorMensal ?? ''));
      setPlataformaValorImplantacao(String(draft.plataformaValorImplantacao ?? ''));
      if (contractTextFromServer) setTexto(contractTextFromServer);
    } else {
      applyDefaultsNoDraft();
    }

    const list = listSociosFromEmpresa(empresa);
    if (list.length) {
      const repFromDraft = draft && String(draft.repNome || '').trim();
      if (returnSocio || !repFromDraft) {
        if (returnSocio) clearCpsReturnAfterSocio(empresaId);
        const best = list.find((s) => s.cpfOk) || list[0];
        aplicarSocioRepresentante(best, { preencherEndereco: true });
      } else {
        const hit = list.find((s) => s.nome === String(draft.repNome).trim());
        setSelectedSocioIndex(hit?.index ?? null);
        // Draft com sócio mas endereço vazio → usa o da empresa.
        if (enderecoRepresentanteVazio({
          logradouro: draft?.repLogradouro,
          bairro: draft?.repBairro,
          cidade: draft?.repCidade,
          cep: draft?.repCep,
        })) {
          aplicarEnderecoEmpresa();
        }
      }
    } else {
      setSelectedSocioIndex(null);
      // Sem sócio: sócio fica em branco; endereço já veio da empresa.
      aplicarEnderecoEmpresa();
    }
  }, [open, loadingPlans, plans, empresaId, empresa?.regime_tributario, socioDefault, sociosLista.length, empresa?.cps_snapshot, empresa, varianteFixa, honorariosLivres, plataformaItensPadrao]);

  useEffect(() => {
    if (!open || loadingPlans || plans.length === 0) return;
    if (regimeContrato === 'lucro_presumido' && plans.some((p) => p.id === 'custom') && planId !== 'custom') {
      setPlanId('custom');
    }
  }, [open, loadingPlans, regimeContrato, planId, plans]);

  function buildCpsDraftPayload() {
    return {
      ...(modeloTenant ? { escopoContrato, organizacaoCrc, valorEscalonado, modelo: modeloTenant } : {}),
      v: CPS_DRAFT_VERSION,
      planId,
      valorCustom,
      funcionariosCustom,
      repNome,
      repCpf,
      repLogradouro,
      repNumero,
      repComplemento,
      repBairro,
      repCidade,
      repUf,
      repCep,
      repQualificacao,
      regimeContrato,
      qtdFuncionarios,
      dataInicioVigencia,
      dataAssinatura,
      diaVencimentoHonorarios,
      pagamentoMetodo,
      cpsVariant,
      // Campos exclusivos do CPS Contador (cps_co)
      contadorItens,
      contadorValor,
      contadorDiaVisita,
      plataformaItens,
      plataformaValorMensal,
      plataformaValorImplantacao,
      savedAt: new Date().toISOString(),
    };
  }

  function persistCpsDraft() {
    if (empresaId == null) return;
    writeCpsDraft(empresaId, buildCpsDraftPayload());
  }

  function handleIrCadastrarSocio() {
    persistCpsDraft();
    if (empresaId != null) setCpsReturnAfterSocio(empresaId);
    onIrCadastrarSocio?.();
  }

  function handleFechar() {
    persistCpsDraft();
    onClose();
  }

  async function buscarCepViaCep() {
    const d = onlyDigits(repCep);
    setCepMsg(null);
    if (d.length !== 8) {
      setCepMsg('Informe o CEP com 8 dígitos.');
      return;
    }
    if (cepFetchLock.current) return;
    cepFetchLock.current = true;
    setBuscandoCep(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${d}/json/`);
      if (!res.ok) throw new Error('http');
      const j = await res.json();
      if (j.erro) {
        setCepMsg('CEP não encontrado.');
        return;
      }
      const cepFmt = `${d.slice(0, 5)}-${d.slice(5)}`;
      setRepCep(cepFmt);
      setRepLogradouro(j.logradouro ? String(j.logradouro).trim() : '');
      setRepBairro(j.bairro ? String(j.bairro).trim() : '');
      setRepCidade(j.localidade ? String(j.localidade).trim() : '');
      setRepUf(j.uf ? String(j.uf).trim().toUpperCase().slice(0, 2) : '');
      setRepNumero('');
      setRepComplemento('');
      setCepMsg('Dados do CEP preenchidos. Informe o número e ajuste se precisar.');
    } catch {
      setCepMsg('Não foi possível consultar o CEP. Verifique a conexão e tente de novo.');
    } finally {
      setBuscandoCep(false);
      cepFetchLock.current = false;
    }
  }

  function handleCepBlur() {
    const d = onlyDigits(repCep);
    if (d.length === 8) {
      buscarCepViaCep();
    }
  }

  function representanteEnderecoParaApi() {
    const cepD = onlyDigits(repCep);
    return buildEnderecoRepresentante({
      logradouro: repLogradouro,
      numero: repNumero,
      complemento: repComplemento,
      bairro: repBairro,
      cidade: repCidade,
      uf: repUf,
      cepDigits: cepD,
      cepFormatted: cepD.length === 8 ? formatCepMask(cepD) : '',
    });
  }

  function buildPreviewPayload() {
    if (ehPlataforma) {
      const mensal = parseFloat(String(plataformaValorMensal).replace(/\s/g, '').replace(',', '.'));
      const implantacao = parseFloat(String(plataformaValorImplantacao).replace(/\s/g, '').replace(',', '.'));
      const dvh = parseInt(String(diaVencimentoHonorarios).replace(/\D/g, ''), 10);
      return {
        empresa_id: empresaId,
        cps_variant: 'cps_plataforma',
        valor_mensal: Number.isNaN(mensal) ? 0 : mensal,
        valor_implantacao: Number.isNaN(implantacao) ? 0 : implantacao,
        plataforma_itens: plataformaItens,
        dia_vencimento_honorarios: !Number.isNaN(dvh) && dvh >= 1 && dvh <= 31 ? dvh : 20,
        pagamento_metodo: pagamentoMetodo === 'boleto' || pagamentoMetodo === 'cartao' ? pagamentoMetodo : 'pix',
        data_inicio_vigencia: dataInicioVigencia.trim() || undefined,
        data_assinatura: dataAssinatura.trim() || undefined,
        representante_nome: repNome.trim() || undefined,
        representante_cpf: repCpf.trim() || undefined,
        representante_endereco: representanteEnderecoParaApi(),
        representante_qualificacao: repQualificacao.trim() || undefined,
      };
    }
    if (ehContador) {
      const v = parseFloat(String(contadorValor).replace(/\s/g, '').replace(',', '.'));
      const dvh = parseInt(String(diaVencimentoHonorarios).replace(/\D/g, ''), 10);
      return {
        empresa_id: empresaId,
        cps_variant: 'cps_co',
        valor_mensal: Number.isNaN(v) ? 0 : v,
        contador_itens: contadorItens,
        dia_visita_semanal: contadorDiaVisita || 'terças-feiras',
        dia_vencimento_honorarios: !Number.isNaN(dvh) && dvh >= 1 && dvh <= 31 ? dvh : 20,
        pagamento_metodo: pagamentoMetodo === 'boleto' || pagamentoMetodo === 'cartao' ? pagamentoMetodo : 'pix',
        data_inicio_vigencia: dataInicioVigencia.trim() || undefined,
        data_assinatura: dataAssinatura.trim() || undefined,
        representante_nome: repNome.trim() || undefined,
        representante_cpf: repCpf.trim() || undefined,
        representante_endereco: representanteEnderecoParaApi(),
        representante_qualificacao: repQualificacao.trim() || undefined,
      };
    }
    const payload = {
      ...(modeloTenant ? { escopo_contrato: escopoContrato, organizacao_crc: organizacaoCrc, valor_escalonado: valorEscalonado } : {}),
      empresa_id: empresaId,
      plan_id: formHonorariosLivres ? 'custom' : planId,
      representante_nome: repNome.trim() || undefined,
      representante_cpf: repCpf.trim() || undefined,
      representante_endereco: representanteEnderecoParaApi(),
      representante_qualificacao: repQualificacao.trim() || undefined,
      regime_contratacao: regimeContrato === 'lucro_presumido' ? 'lucro_presumido' : 'simples_nacional',
      data_inicio_vigencia: dataInicioVigencia.trim() || undefined,
      data_assinatura: dataAssinatura.trim() || undefined,
      dia_vencimento_honorarios: (() => {
        const d = parseInt(String(diaVencimentoHonorarios).replace(/\D/g, ''), 10);
        if (Number.isNaN(d) || d < 1 || d > 31) return 20;
        return d;
      })(),
      pagamento_metodo: pagamentoMetodo === 'boleto' || pagamentoMetodo === 'cartao' ? pagamentoMetodo : 'pix',
      cps_variant: varianteFixa || cpsVariant,
    };
    const qf = String(qtdFuncionarios).trim();
    if (qf !== '') {
      payload.quantidade_funcionarios_folha = parseInt(qf.replace(/\D/g, ''), 10);
    }
    if (formHonorariosLivres || ehPlanoCustom) {
      payload.valor_mensal = parseFloat(String(valorCustom).replace(/\s/g, '').replace(',', '.'), 10);
      payload.funcionarios_max = parseInt(String(funcionariosCustom).replace(/\D/g, ''), 10);
    }
    return payload;
  }

  async function handleAtualizarPrevia() {
    if (!empresaId) {
      setErro('Empresa inválida.');
      return;
    }
    if (ehContratoLivre) {
      if (ehPlataforma) {
        const mensal = parseFloat(String(plataformaValorMensal).replace(/\s/g, '').replace(',', '.'));
        const implantacao = parseFloat(String(plataformaValorImplantacao).replace(/\s/g, '').replace(',', '.'));
        if (!plataformaItens.length) {
          setErro('Selecione ao menos um serviço contratado.');
          return;
        }
        if ((Number.isNaN(mensal) || mensal <= 0) && (Number.isNaN(implantacao) || implantacao <= 0)) {
          setErro('Informe a mensalidade e/ou o valor único da implantação.');
          return;
        }
      }
      const v = parseFloat(String(contadorValor).replace(/\s/g, '').replace(',', '.'));
      if (ehContador && (Number.isNaN(v) || v <= 0)) {
        setErro('Informe o valor mensal (preço livre).');
        return;
      }
      setErro(null);
      setLoadingGerar(true);
      try {
        const res = await contabilService.gerarCpsPreview({
          ...buildPreviewPayload(),
          cps_form_draft: buildCpsDraftPayload(),
        });
        setTexto(res.text || '');
        setEditRaw(false);
        markCpsGenerated(empresaId);
        persistCpsDraft();
        onMetaChange?.();
        onPersistedSnapshot?.();
      } catch (e) {
        setErro(e.message || 'Erro ao gerar contrato.');
      } finally {
        setLoadingGerar(false);
      }
      return;
    }
    if (!planId) {
      setErro('Selecione o plano.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataInicioVigencia.trim())) {
      setErro('Informe a data de início da vigência (formato AAAA-MM-DD).');
      return;
    }
    if (dataAssinatura.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(dataAssinatura.trim())) {
      setErro('Data da assinatura inválida (use AAAA-MM-DD ou deixe em branco para hoje no servidor).');
      return;
    }
    const dvh = parseInt(String(diaVencimentoHonorarios).replace(/\D/g, ''), 10);
    if (Number.isNaN(dvh) || dvh < 1 || dvh > 31) {
      setErro('Dia de vencimento dos honorários inválido (informe de 1 a 31 — cláusula 7ª).');
      return;
    }
    if (ehPlanoCustom) {
      const v = parseFloat(String(valorCustom).replace(/\s/g, '').replace(',', '.'), 10);
      const n = parseInt(String(funcionariosCustom).replace(/\D/g, ''), 10);
      if (Number.isNaN(v) || v <= 0) {
        setErro('Informe o valor mensal.');
        return;
      }
      if (Number.isNaN(n) || n < 0 || String(funcionariosCustom).trim() === '') {
        setErro('Informe a quantidade máxima de funcionários (0 ou mais).');
        return;
      }
      const qf = String(qtdFuncionarios).trim();
      if (qf === '') {
        setErro('Informe quantos funcionários há na folha na data do contrato (0 se nenhum).');
        return;
      }
      const q = parseInt(qf.replace(/\D/g, ''), 10);
      if (Number.isNaN(q) || q < 0 || (!modeloTenant?.permiteExcedentes && q > n)) {
        setErro(`Quantidade na folha deve ser entre 0 e ${n} (máx. do personalizado).`);
        return;
      }
    } else if (regimeContrato === 'simples_nacional') {
      const qf = String(qtdFuncionarios).trim();
      if (qf === '') {
        setErro('Informe quantos funcionários há na folha (0 se nenhum).');
        return;
      }
      const q = parseInt(qf.replace(/\D/g, ''), 10);
      if (Number.isNaN(q) || q < 0) {
        setErro('Quantidade de funcionários inválida.');
        return;
      }
      if (typeof maxFunPlano === 'number' && q > maxFunPlano) {
        setErro(`Quantidade acima do limite do plano (máx. ${maxFunPlano}).`);
        return;
      }
    }
    setErro(null);
    setLoadingGerar(true);
    try {
      const res = await contabilService.gerarCpsPreview({
        ...buildPreviewPayload(),
        cps_form_draft: buildCpsDraftPayload(),
      });
      setTexto(res.text || '');
      setEditRaw(false);
      markCpsGenerated(empresaId);
      persistCpsDraft();
      onMetaChange?.();
      onPersistedSnapshot?.();
    } catch (e) {
      setErro(e.message || 'Erro ao gerar contrato.');
    } finally {
      setLoadingGerar(false);
    }
  }

  async function handlePdf() {
    if (!empresaId || !texto.trim() || !modeloCarregado) return;
    setErro(null);
    setLoadingPdf(true);
    try {
      const pdfBody = {
        ...buildPreviewPayload(),
        contract_text: texto,
        cps_form_draft: buildCpsDraftPayload(),
      };
      const blob = await contabilService.gerarCpsPdf(pdfBody);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CPS-${empresaId}-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      onPersistedSnapshot?.();
    } catch (e) {
      setErro(e.message || 'Erro ao gerar PDF.');
    } finally {
      setLoadingPdf(false);
    }
  }

  function handleMarcarAssinado() {
    markCpsSigned(empresaId);
    onMetaChange?.();
  }

  function handleDesmarcarAssinado() {
    clearCpsSigned(empresaId);
    onMetaChange?.();
  }

  if (!mounted || !open || !empresaId) return null;

  const nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social || 'Empresa';

  const ui = (
    <div
      className={`cps-modals-backdrop${embutido ? ' cps-modals-backdrop--embutido' : ''}`}
      role="presentation"
      onClick={embutido ? undefined : handleFechar}
    >
      <div
        className="cps-modals cps-modals-split"
        role="dialog"
        aria-labelledby="cps-split-title"
        onClick={(e) => e.stopPropagation()}
      >
        {embutido ? (
          <FiscalToolbar className="sn-view-toolbar cps-doc-faixa">
            <span className="sn-view-toolbar__title" id="cps-split-title">Gerar CPS</span>
            {!varianteFixa && (
              <div className="cps-doc-faixa__modelos" role="group" aria-label="Modelo do contrato">
                <button
                  type="button"
                  className={`cfg-hub-btn${cpsVariant === 'cps_3d' ? ' cfg-hub-btn--on' : ''}`}
                  title="Portal e contabilidade."
                  onClick={() => {
                    if (cpsVariant === 'cps_3d') return;
                    setCpsVariant('cps_3d');
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Portal e contabilidade
                </button>
                <button
                  type="button"
                  className={`cfg-hub-btn${cpsVariant === 'cps_ci' ? ' cfg-hub-btn--on' : ''}`}
                  title="Só contabilidade — sem portal; PDF com marca do escritório."
                  onClick={() => {
                    if (cpsVariant === 'cps_ci') return;
                    setCpsVariant('cps_ci');
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Só contabilidade
                </button>
                <button
                  type="button"
                  className={`cfg-hub-btn${cpsVariant === 'cps_co' ? ' cfg-hub-btn--on' : ''}`}
                  title="Apoio administrativo e suporte de TI, com preço livre. Sem responsabilidade técnica contábil."
                  onClick={() => {
                    if (cpsVariant === 'cps_co') return;
                    setCpsVariant('cps_co');
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Apoio administrativo
                </button>
                <button
                  type="button"
                  className={`cfg-hub-btn${cpsVariant === 'cps_plataforma' ? ' cfg-hub-btn--on' : ''}`}
                  title="Licença da plataforma, com acompanhamento ativo e valores livres."
                  onClick={() => {
                    if (cpsVariant === 'cps_plataforma') return;
                    setCpsVariant('cps_plataforma');
                    setPlataformaItens((prev) => (prev.length ? prev : plataformaItensPadrao));
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Plataforma
                </button>
              </div>
            )}
            <FiscalToolbarActions>
              <button type="button" className="fis-btn fis-btn--ghost" onClick={handleFechar}>
                Voltar
              </button>
            </FiscalToolbarActions>
          </FiscalToolbar>
        ) : (
        <header className="cps-modals-split__topbar">
          <div className="cps-modals-split__topbar-text">
            <h2 id="cps-split-title">Gerar CPS</h2>
            <p>Configure à esquerda; à direita a prévia simula o documento final. Depois exporte o PDF.</p>
            {!varianteFixa && (
            <div className="cps-modals-split__variant" role="group" aria-label="Modelo do contrato">
              <span className="cps-modals-split__variant-label">Modelo</span>
              <div className="cps-modals-split__variant-btns">
                <button
                  type="button"
                  className={`cps-modals-split__variant-btn ${cpsVariant === 'cps_3d' ? 'cps-modals-split__variant-btn--on' : ''}`}
                  onClick={() => {
                    if (cpsVariant === 'cps_3d') return;
                    setCpsVariant('cps_3d');
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Portal e contabilidade
                </button>
                <button
                  type="button"
                  className={`cps-modals-split__variant-btn ${cpsVariant === 'cps_ci' ? 'cps-modals-split__variant-btn--on' : ''}`}
                  onClick={() => {
                    if (cpsVariant === 'cps_ci') return;
                    setCpsVariant('cps_ci');
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Só contabilidade
                </button>
                <button
                  type="button"
                  className={`cps-modals-split__variant-btn ${cpsVariant === 'cps_co' ? 'cps-modals-split__variant-btn--on' : ''}`}
                  onClick={() => {
                    if (cpsVariant === 'cps_co') return;
                    setCpsVariant('cps_co');
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Apoio administrativo
                </button>
                <button
                  type="button"
                  className={`cps-modals-split__variant-btn ${cpsVariant === 'cps_plataforma' ? 'cps-modals-split__variant-btn--on' : ''}`}
                  onClick={() => {
                    if (cpsVariant === 'cps_plataforma') return;
                    setCpsVariant('cps_plataforma');
                    setPlataformaItens((prev) => (prev.length ? prev : plataformaItensPadrao));
                    setTexto('');
                    setEditRaw(false);
                  }}
                >
                  Plataforma
                </button>
              </div>
              <span className="cps-modals-split__variant-hint" title="Portal e contabilidade · Só contabilidade · Apoio administrativo · Licença da plataforma, com acompanhamento ativo e implantação opcional.">
                {cpsVariant === 'cps_3d'
                  ? 'Portal e contabilidade.'
                  : cpsVariant === 'cps_ci'
                    ? 'Só contabilidade, sem portal. O PDF usa a marca do escritório.'
                    : cpsVariant === 'cps_co'
                      ? 'Apoio administrativo e suporte de TI, com preço livre. Sem responsabilidade técnica contábil.'
                      : 'Licença da plataforma, com acompanhamento ativo. Mensalidade e implantação com valores livres.'}
              </span>
            </div>
            )}
          </div>
          <button type="button" className="cps-modals-btn--close" onClick={handleFechar} aria-label="Fechar">
            ×
          </button>
        </header>
        )}

        {erro ? (
          <div className="cps-modals-split__alert" role="alert">
            {erro}
          </div>
        ) : null}

        <div className="cps-modals-split__main">
          <aside className="cps-modals-split__left">
            <div className="cps-modals-split__left-scroll">
              <p className="cps-modals-split__empresa-tag" title={nomeEmpresa}>
                {nomeEmpresa}
              </p>
              {loadingPlans ? (
                <div className="cps-m-spinner-wrap">
                  <div className="cps-m-spinner" />
                </div>
              ) : ehContador ? (
                <>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Escopo (cláusula 2ª) — selecione os módulos e itens contratados</span>
                    <p className="cps-m-field-hint cps-m-field-hint--muted" style={{ marginTop: 4 }}>
                      Marque apenas o que você efetivamente fará pra esse cliente. Itens não marcados <strong>não entram no contrato</strong>.
                      Sem nada marcado = escopo aberto sob demanda.
                    </p>
                    <div className="cps-co-modulos" style={{ marginTop: 10 }}>
                      {contadorModulos.map((mod) => {
                        const itensIds = mod.itens.map((i) => i.id);
                        const marcadosNoMod = itensIds.filter((id) => contadorItens.includes(id));
                        const todosMarcados = marcadosNoMod.length === itensIds.length;
                        const algunsMarcados = marcadosNoMod.length > 0 && !todosMarcados;
                        return (
                          <fieldset key={mod.id} className="cps-co-modulo" style={{ border: '1px solid var(--border, rgba(255,255,255,0.08))', borderRadius: 8, padding: '10px 12px', margin: '0 0 10px' }}>
                            <legend style={{ padding: '0 6px', fontSize: 12, fontWeight: 700, color: 'var(--accent, #c6a23a)' }}>
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                                <input
                                  type="checkbox"
                                  checked={todosMarcados}
                                  ref={(el) => { if (el) el.indeterminate = algunsMarcados; }}
                                  onChange={(e) => {
                                    setContadorItens((prev) => {
                                      if (e.target.checked) {
                                        return Array.from(new Set([...prev, ...itensIds]));
                                      }
                                      return prev.filter((id) => !itensIds.includes(id));
                                    });
                                  }}
                                />
                                {mod.label} <span style={{ opacity: 0.7, fontWeight: 500 }}>({marcadosNoMod.length}/{itensIds.length})</span>
                              </label>
                            </legend>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                              {mod.itens.map((it) => {
                                const checked = contadorItens.includes(it.id);
                                return (
                                  <label key={it.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12.5, padding: '2px 0', cursor: 'pointer' }}>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        setContadorItens((prev) =>
                                          e.target.checked ? [...prev, it.id] : prev.filter((x) => x !== it.id),
                                        );
                                      }}
                                      style={{ marginTop: 2 }}
                                    />
                                    <span>{it.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </fieldset>
                        );
                      })}
                    </div>
                  </div>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Valor mensal (R$)</span>
                    <input
                      type="text"
                      className="cps-m-input"
                      inputMode="decimal"
                      placeholder="Ex.: 550"
                      value={contadorValor}
                      onChange={(e) => setContadorValor(e.target.value)}
                    />
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      Preço livre do contrato.
                    </p>
                  </div>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Dia da visita semanal</span>
                    <input
                      type="text"
                      className="cps-m-input"
                      placeholder="Ex.: terças-feiras"
                      value={contadorDiaVisita}
                      onChange={(e) => setContadorDiaVisita(e.target.value)}
                    />
                  </div>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Dia do vencimento</span>
                    <input
                      type="text"
                      className="cps-m-input cps-m-input--dia-venc"
                      inputMode="numeric"
                      placeholder="1 a 31"
                      value={diaVencimentoHonorarios}
                      onChange={(e) =>
                        setDiaVencimentoHonorarios(e.target.value.replace(/\D/g, '').slice(0, 2))
                      }
                    />
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      Dia do mês em que o cliente paga você. Use <strong>31</strong> para vencer sempre no último dia do mês.
                    </p>
                  </div>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Forma de pagamento</span>
                    <select
                      className="cps-m-input"
                      value={pagamentoMetodo}
                      onChange={(e) => {
                        const v = e.target.value;
                        setPagamentoMetodo(v === 'boleto' || v === 'cartao' ? v : 'pix');
                      }}
                      aria-label="Forma de pagamento deste contrato"
                    >
                      <option value="pix">PIX</option>
                      <option value="boleto">Boleto</option>
                      <option value="cartao">Cartão</option>
                    </select>
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      Só deste cliente. Se PIX, a chave vem da marca do escritório (Config).
                    </p>
                  </div>
                  <div className="cps-m-field cps-m-field--vigencia">
                    <span className="cps-m-label">Datas</span>
                    <div className="cps-m-input-row cps-m-input-row--labeled">
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Início da vigência</span>
                        <input
                          type="date"
                          className="cps-m-input cps-m-input--date"
                          value={dataInicioVigencia}
                          onChange={(e) => setDataInicioVigencia(e.target.value)}
                        />
                      </div>
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Data da assinatura (rodapé)</span>
                        <input
                          type="date"
                          className="cps-m-input cps-m-input--date"
                          value={dataAssinatura}
                          onChange={(e) => setDataAssinatura(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="cps-m-field cps-m-field--rep">
                    <span className="cps-m-label">Representante da CONTRATANTE (opcional)</span>
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      Para empresário individual fica "representada por si própria" se vazio.
                    </p>
                    <div className="cps-m-input-stack">
                      <input
                        className="cps-m-input"
                        placeholder="Nome completo (opcional)"
                        value={repNome}
                        onChange={(e) => setRepNome(e.target.value)}
                        autoComplete="name"
                      />
                      <input
                        className="cps-m-input"
                        placeholder="CPF (opcional)"
                        value={repCpf}
                        onChange={(e) => setRepCpf(e.target.value)}
                        inputMode="numeric"
                        autoComplete="off"
                      />
                    </div>
                  </div>
                </>
              ) : ehPlataforma ? (
                <>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Serviços contratados</span>
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      O modelo já marca a licença da plataforma e o acompanhamento ativo. Implantação e projetos adicionais são opcionais.
                    </p>
                    <div className="cps-co-modulos">
                      {plataformaModulos.map((mod) => {
                        const itensIds = mod.itens.map((item) => item.id);
                        const marcadosNoMod = itensIds.filter((id) => plataformaItens.includes(id));
                        const todosMarcados = marcadosNoMod.length === itensIds.length;
                        const algunsMarcados = marcadosNoMod.length > 0 && !todosMarcados;
                        return (
                          <fieldset key={mod.id} className="cps-co-modulo">
                            <legend>
                              <label className="cps-co-modulo__titulo">
                                <input
                                  type="checkbox"
                                  checked={todosMarcados}
                                  ref={(el) => { if (el) el.indeterminate = algunsMarcados; }}
                                  onChange={(e) => {
                                    setPlataformaItens((prev) => (
                                      e.target.checked
                                        ? Array.from(new Set([...prev, ...itensIds]))
                                        : prev.filter((id) => !itensIds.includes(id))
                                    ));
                                  }}
                                />
                                {mod.label} <span className="cps-co-modulo__contador">({marcadosNoMod.length}/{itensIds.length})</span>
                              </label>
                            </legend>
                            <div className="cps-co-modulo__itens">
                              {mod.itens.map((item) => (
                                <label key={item.id} className="cps-co-modulo__item">
                                  <input
                                    type="checkbox"
                                    checked={plataformaItens.includes(item.id)}
                                    onChange={(e) => {
                                      setPlataformaItens((prev) => (
                                        e.target.checked
                                          ? Array.from(new Set([...prev, item.id]))
                                          : prev.filter((id) => id !== item.id)
                                      ));
                                    }}
                                  />
                                  <span>{item.label}</span>
                                </label>
                              ))}
                            </div>
                          </fieldset>
                        );
                      })}
                    </div>
                  </div>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Valores livres</span>
                    <div className="cps-m-input-row cps-m-input-row--labeled">
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Mensalidade (R$)</span>
                        <input
                          type="text"
                          className="cps-m-input"
                          inputMode="decimal"
                          placeholder="Digite o valor negociado"
                          value={plataformaValorMensal}
                          onChange={(e) => setPlataformaValorMensal(e.target.value)}
                        />
                      </div>
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Implantação — valor único (R$)</span>
                        <input
                          type="text"
                          className="cps-m-input"
                          inputMode="decimal"
                          placeholder="Digite o valor negociado"
                          value={plataformaValorImplantacao}
                          onChange={(e) => setPlataformaValorImplantacao(e.target.value)}
                        />
                      </div>
                    </div>
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      A implantação é opcional. Se cobrar, marque ao menos um item de implantação ou projeto.
                    </p>
                  </div>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Vencimento e forma de pagamento</span>
                    <div className="cps-m-input-row cps-m-input-row--labeled">
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Dia do vencimento</span>
                        <input
                          type="text"
                          className="cps-m-input cps-m-input--dia-venc"
                          inputMode="numeric"
                          placeholder="1 a 31"
                          value={diaVencimentoHonorarios}
                          onChange={(e) => setDiaVencimentoHonorarios(e.target.value.replace(/\D/g, '').slice(0, 2))}
                        />
                      </div>
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Forma de pagamento</span>
                        <select
                          className="cps-m-input"
                          value={pagamentoMetodo}
                          onChange={(e) => {
                            const value = e.target.value;
                            setPagamentoMetodo(value === 'boleto' || value === 'cartao' ? value : 'pix');
                          }}
                        >
                          <option value="pix">PIX</option>
                          <option value="boleto">Boleto</option>
                          <option value="cartao">Cartão</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  <div className="cps-m-field cps-m-field--vigencia">
                    <span className="cps-m-label">Datas</span>
                    <div className="cps-m-input-row cps-m-input-row--labeled">
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Início da vigência</span>
                        <input
                          type="date"
                          className="cps-m-input cps-m-input--date"
                          value={dataInicioVigencia}
                          onChange={(e) => setDataInicioVigencia(e.target.value)}
                        />
                      </div>
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Data da assinatura</span>
                        <input
                          type="date"
                          className="cps-m-input cps-m-input--date"
                          value={dataAssinatura}
                          onChange={(e) => setDataAssinatura(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="cps-m-field cps-m-field--rep">
                    <span className="cps-m-label">Representante da CONTRATANTE</span>
                    <div className="cps-m-input-stack">
                      <input
                        className="cps-m-input"
                        placeholder="Nome completo"
                        value={repNome}
                        onChange={(e) => setRepNome(e.target.value)}
                        autoComplete="name"
                      />
                      <input
                        className="cps-m-input"
                        placeholder="CPF"
                        value={repCpf}
                        onChange={(e) => setRepCpf(e.target.value)}
                        inputMode="numeric"
                        autoComplete="off"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="cps-m-field">
                    <span className="cps-m-label">Regime no contrato</span>
                    <div className="cps-m-regime-row">
                      <label className="cps-m-regime-opt">
                        <input
                          type="radio"
                          name="cps-regime"
                          checked={regimeContrato === 'simples_nacional'}
                          onChange={() => {
                            setRegimeContrato('simples_nacional');
                            if (formHonorariosLivres) {
                              setPlanId('custom');
                              return;
                            }
                            setPlanId((prev) => {
                              if (prev !== 'custom') return prev;
                              const first = plans.find((x) => !x.requires_custom);
                              return first?.id || prev;
                            });
                          }}
                        />
                        <span>
                          {formHonorariosLivres
                            ? 'Simples Nacional'
                            : 'Simples Nacional — planos R$ 197,90 / R$ 300 / R$ 500 ou personalizado'}
                        </span>
                      </label>
                      <label className="cps-m-regime-opt">
                        <input
                          type="radio"
                          name="cps-regime"
                          checked={regimeContrato === 'lucro_presumido'}
                          onChange={() => {
                            setRegimeContrato('lucro_presumido');
                            setPlanId('custom');
                          }}
                        />
                        <span>
                          {formHonorariosLivres
                            ? 'Lucro Presumido'
                            : 'Lucro Presumido — use plano personalizado (valor e teto de funcionários)'}
                        </span>
                      </label>
                    </div>
                    {formHonorariosLivres ? (
                      <p className="cps-m-field-hint cps-m-field-hint--muted">
                        Contrato de contabilidade do escritório — honorários livres, sem tabela de planos.
                      </p>
                    ) : null}
                  </div>
                  {!formHonorariosLivres && (
                  <div className="cps-m-field cps-m-field--planos">
                    <span className="cps-m-label">Plano e honorários</span>
                    <div className="cps-m-planos-list" role="radiogroup" aria-label="Plano mensal">
                      {planosVisiveis.map((p) => (
                        <label key={p.id} className="cps-m-plano">
                          <input
                            type="radio"
                            name="cps-plan-modal"
                            value={p.id}
                            checked={planId === p.id}
                            onChange={() => setPlanId(p.id)}
                          />
                          <span className="cps-m-plano-copy">
                            <strong className="cps-m-plano-preco">{p.valor_formatado}</strong>
                            <span className="cps-m-plano-desc">{p.label}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                  )}
                  {(formHonorariosLivres || ehPlanoCustom) && (
                    <div className="cps-m-field cps-m-field--custom">
                      <span className="cps-m-label">{formHonorariosLivres ? 'Honorários mensais' : 'Plano personalizado'}</span>
                      <div className="cps-m-input-row cps-m-input-row--labeled">
                        <div className="cps-m-cell">
                          <span className="cps-m-field-sublabel">Valor mensal (R$)</span>
                          <input
                            type="text"
                            className="cps-m-input"
                            inputMode="decimal"
                            placeholder="Ex.: 300"
                            value={valorCustom}
                            onChange={(e) => {
                              const valor = e.target.value;
                              setValorCustom(valor);
                              setValorEscalonado((faixas) => faixas.length ? [{ ...faixas[0], valor: valor.replace(',', '.') }, ...faixas.slice(1)] : faixas);
                            }}
                          />
                        </div>
                        <div className="cps-m-cell">
                          <span className="cps-m-field-sublabel">{modeloTenant ? 'Funcionários incluídos nos honorários' : 'Máx. funcionários na folha'}</span>
                          <input
                            type="text"
                            className="cps-m-input"
                            inputMode="numeric"
                            placeholder="Ex.: 3"
                            value={funcionariosCustom}
                            onChange={(e) => setFuncionariosCustom(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                  {modeloTenant && (
                    <div className="cps-m-field">
                      <span className="cps-m-label">Condições do modelo do escritório</span>
                      <div className="cps-m-input-row cps-m-input-row--labeled">
                        <label className="cps-m-cell">
                          <span className="cps-m-field-sublabel">Serviços contratados</span>
                          <select className="cps-m-input" value={escopoContrato} onChange={(e) => setEscopoContrato(e.target.value)}>
                            <option value="completo">Contrato completo</option>
                            <option value="somente_departamento_pessoal">Somente Departamento Pessoal</option>
                          </select>
                        </label>
                        <label className="cps-m-cell">
                          <span className="cps-m-field-sublabel">CRC da organização contábil</span>
                          <input className="cps-m-input" value={modeloTenant.organizacaoCrc || organizacaoCrc} readOnly={!!modeloTenant.organizacaoCrc} onChange={(e) => setOrganizacaoCrc(e.target.value)} placeholder="Registro do escritório no CRC" />
                        </label>
                      </div>
                      <p className="cps-m-field-hint">Cadastre o CRC da organização na Configuração do escritório para reutilizá-lo em todas as CPS. O CRC profissional continua identificando a responsável técnica. O valor por funcionário excedente deve ser previamente acordado com o cliente.</p>
                      <div className="cps-m-input-row cps-m-input-row--labeled">
                        <label className="cps-m-cell">
                          <span className="cps-m-field-sublabel">Nova mensalidade a partir de (opcional)</span>
                          <input type="month" className="cps-m-input" value={valorEscalonado[1]?.desde || ''} onChange={(e) => {
                            const desde = e.target.value;
                            if (!desde) { setValorEscalonado([]); return; }
                            const date = new Date(`${desde}-01T12:00:00Z`);
                            date.setUTCMonth(date.getUTCMonth() - 1);
                            setValorEscalonado([{ ate: date.toISOString().slice(0, 7), valor: String(valorCustom).replace(',', '.') }, { desde, valor: valorEscalonado[1]?.valor || '' }]);
                          }} />
                        </label>
                        <label className="cps-m-cell">
                          <span className="cps-m-field-sublabel">Nova mensalidade (R$)</span>
                          <input className="cps-m-input" inputMode="decimal" disabled={!valorEscalonado.length} value={valorEscalonado[1]?.valor || ''} onChange={(e) => setValorEscalonado([{ ...valorEscalonado[0], valor: String(valorCustom).replace(',', '.') }, { ...valorEscalonado[1], valor: e.target.value.replace(',', '.') }])} />
                        </label>
                      </div>
                    </div>
                  )}
                  <div className="cps-m-field cps-m-field--vigencia">
                    <span className="cps-m-label">Vigência, assinatura e vencimento</span>
                    <div className="cps-m-input-row cps-m-input-row--labeled">
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Início da vigência</span>
                        <input
                          type="date"
                          className="cps-m-input cps-m-input--date"
                          value={dataInicioVigencia}
                          onChange={(e) => setDataInicioVigencia(e.target.value)}
                        />
                      </div>
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Data da assinatura (rodapé)</span>
                        <input
                          type="date"
                          className="cps-m-input cps-m-input--date"
                          value={dataAssinatura}
                          onChange={(e) => setDataAssinatura(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="cps-m-input-row cps-m-input-row--vencimento">
                      <div className="cps-m-cell cps-m-cell--vencimento">
                        <span className="cps-m-field-sublabel">Dia vencimento (cláusula 7ª)</span>
                        <input
                          type="text"
                          className="cps-m-input cps-m-input--dia-venc"
                          inputMode="numeric"
                          placeholder="1 a 31"
                          autoComplete="off"
                          value={diaVencimentoHonorarios}
                          onChange={(e) =>
                            setDiaVencimentoHonorarios(e.target.value.replace(/\D/g, '').slice(0, 2))
                          }
                          aria-label="Dia do mês para vencimento dos honorários"
                        />
                      </div>
                      <div className="cps-m-cell">
                        <span className="cps-m-field-sublabel">Forma de pagamento</span>
                        <select
                          className="cps-m-input"
                          value={pagamentoMetodo}
                          onChange={(e) => {
                            const v = e.target.value;
                            setPagamentoMetodo(v === 'boleto' || v === 'cartao' ? v : 'pix');
                          }}
                          aria-label="Forma de pagamento deste contrato"
                        >
                          <option value="pix">PIX</option>
                          <option value="boleto">Boleto</option>
                          <option value="cartao">Cartão</option>
                        </select>
                      </div>
                    </div>
                    <p className="cps-m-field-hint cps-m-field-hint--muted">
                      No contrato: vencimento todo dia <strong>{diaVencimentoHonorarios || '…'}</strong> do mês
                      subsequente; pagamento via{' '}
                      <strong>
                        {pagamentoMetodo === 'boleto' ? 'boleto' : pagamentoMetodo === 'cartao' ? 'cartão' : 'PIX'}
                      </strong>
                      {pagamentoMetodo === 'pix' ? ' (chave da marca do escritório)' : ''}. Cláusula 11ª: início da
                      vigência; rodapé: data de assinatura. Rescisão com <strong>30 dias</strong> de aviso,{' '}
                      <strong>sem multa</strong>.
                    </p>
                  </div>
                  {(ehPlanoCustom || (regimeContrato === 'simples_nacional' && !ehPlanoCustom)) && (
                    <div className="cps-m-field">
                      <span className="cps-m-label">Funcionários na folha (na data do contrato)</span>
                      <input
                        className="cps-m-input"
                        type="text"
                        inputMode="numeric"
                        placeholder={
                          ehPlanoCustom
                            ? `Quantidade atual (0 ao máx. personalizado)`
                            : `0 a ${maxFunPlano ?? '—'} conforme o plano`
                        }
                        value={qtdFuncionarios}
                        onChange={(e) => setQtdFuncionarios(e.target.value.replace(/\D/g, ''))}
                      />
                      {!ehPlanoCustom && typeof maxFunPlano === 'number' ? (
                        <p className="cps-m-field-hint cps-m-field-hint--muted">
                          Plano selecionado permite até <strong>{maxFunPlano}</strong> funcionário(s) na folha.
                        </p>
                      ) : null}
                    </div>
                  )}
                  <div className="cps-m-field cps-m-field--rep">
                    <span className="cps-m-label">Representante da contratante</span>
                    {sociosLista.length > 0 ? (
                      <div className="cps-m-socios-pick">
                        <span className="cps-m-sublabel">Sócios cadastrados — clique para preencher o contrato</span>
                        <ul className="cps-m-socios-list" role="list">
                          {sociosLista.map((s) => (
                            <li key={s.index}>
                              <button
                                type="button"
                                className={`cps-m-socio-chip${selectedSocioIndex === s.index ? ' cps-m-socio-chip--ativo' : ''}`}
                                onClick={() => aplicarSocioRepresentante(s, { preencherEndereco: true })}
                              >
                                <span className="cps-m-socio-chip__nome">{s.nome || 'Sem nome'}</span>
                                <span className={`cps-m-socio-chip__cpf${s.cpfOk ? '' : ' cps-m-socio-chip__cpf--pendente'}`}>
                                  {s.cpfOk ? s.cpf : 'CPF pendente — complete no cadastro'}
                                </span>
                                <span className="cps-m-socio-chip__qual">{s.qualificacao}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                        <button type="button" className="cps-modals-btn cps-modals-btn--ghost cps-m-socios-add" onClick={handleIrCadastrarSocio}>
                          + Cadastrar outro sócio na Configuração
                        </button>
                      </div>
                    ) : (
                      <div className="cps-m-socios-empty">
                        <p className="cps-m-socios-empty__text">
                          Nenhum sócio no cadastro da empresa. Cadastre o representante no QSA para gerar o CPS.
                        </p>
                        <button type="button" className="cps-modals-btn cps-modals-btn--primary" onClick={handleIrCadastrarSocio}>
                          Cadastrar sócio na Configuração
                        </button>
                      </div>
                    )}
                    <div className="cps-m-input-stack">
                      <input
                        className="cps-m-input"
                        placeholder="Nome completo"
                        value={repNome}
                        onChange={(e) => setRepNome(e.target.value)}
                        autoComplete="name"
                      />
                      <div className="cps-m-input-row">
                        <input
                          className="cps-m-input"
                          placeholder="CPF"
                          value={repCpf}
                          onChange={(e) => setRepCpf(e.target.value)}
                          inputMode="numeric"
                          autoComplete="off"
                        />
                        <input
                          className="cps-m-input"
                          placeholder="Qualificação (ex.: empresário)"
                          value={repQualificacao}
                          onChange={(e) => setRepQualificacao(e.target.value)}
                          autoComplete="off"
                        />
                      </div>
                      <div className="cps-m-cep-row">
                        <input
                          className="cps-m-input"
                          placeholder="CEP"
                          value={repCep}
                          onChange={(e) => {
                            setRepCep(formatCepMask(e.target.value));
                            setCepMsg(null);
                          }}
                          onBlur={handleCepBlur}
                          inputMode="numeric"
                          autoComplete="postal-code"
                          maxLength={9}
                          aria-describedby="cps-cep-hint"
                        />
                        <button
                          type="button"
                          className="cps-modals-btn cps-modals-btn--cep"
                          onClick={buscarCepViaCep}
                          disabled={buscandoCep || onlyDigits(repCep).length !== 8}
                        >
                          {buscandoCep ? 'Buscando...' : 'Buscar CEP'}
                        </button>
                      </div>
                      {cepMsg ? (
                        <p id="cps-cep-hint" className={`cps-m-cep-hint ${cepMsg.includes('preenchidos') ? 'cps-m-cep-hint--ok' : 'cps-m-cep-hint--info'}`}>
                          {cepMsg}
                        </p>
                      ) : (
                        <p id="cps-cep-hint" className="cps-m-cep-hint cps-m-cep-hint--muted">
                          Digite o CEP e saia do campo ou clique em Buscar — logradouro, bairro, cidade e UF serão preenchidos (ViaCEP).
                        </p>
                      )}
                      <span className="cps-m-sublabel">
                        Endereço do representante
                        {' '}
                        <em style={{ fontWeight: 400, opacity: 0.85 }}>(pré-preenchido com o da empresa)</em>
                      </span>
                      <input
                        className="cps-m-input"
                        placeholder="Logradouro (rua, avenida…)"
                        value={repLogradouro}
                        onChange={(e) => setRepLogradouro(e.target.value)}
                        autoComplete="address-line1"
                      />
                      <div className="cps-m-input-row">
                        <input
                          className="cps-m-input"
                          placeholder="Número"
                          value={repNumero}
                          onChange={(e) => setRepNumero(e.target.value)}
                          autoComplete="address-line2"
                        />
                        <input
                          className="cps-m-input"
                          placeholder="Complemento (apto, bloco…)"
                          value={repComplemento}
                          onChange={(e) => setRepComplemento(e.target.value)}
                          autoComplete="off"
                        />
                      </div>
                      <input
                        className="cps-m-input"
                        placeholder="Bairro"
                        value={repBairro}
                        onChange={(e) => setRepBairro(e.target.value)}
                        autoComplete="address-level3"
                      />
                      <div className="cps-m-input-row cps-m-input-row--cidade-uf">
                        <input
                          className="cps-m-input"
                          placeholder="Cidade"
                          value={repCidade}
                          onChange={(e) => setRepCidade(e.target.value)}
                          autoComplete="address-level2"
                        />
                        <input
                          className="cps-m-input cps-m-input--uf"
                          placeholder="UF"
                          value={repUf}
                          onChange={(e) => setRepUf(e.target.value.replace(/\d/g, '').toUpperCase().slice(0, 2))}
                          autoComplete="address-level1"
                          maxLength={2}
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
            <footer className="cps-modals-split__left-foot">
              <button type="button" className="cps-modals-btn cps-modals-btn--ghost" onClick={handleFechar}>
                Fechar
              </button>
              <button
                type="button"
                className="cps-modals-btn cps-modals-btn--primary"
                onClick={handleAtualizarPrevia}
                disabled={
                  loadingGerar ||
                  !modeloCarregado ||
                  loadingPlans ||
                  (ehContador
                    ? !String(contadorValor).trim()
                    : ehPlataforma
                      ? !plataformaItens.length || (!String(plataformaValorMensal).trim() && !String(plataformaValorImplantacao).trim())
                      : !planId || (ehPlanoCustom && (!valorCustom.trim() || String(funcionariosCustom).trim() === '')))
                }
              >
                {loadingGerar ? 'Gerando prévia...' : 'Atualizar prévia'}
              </button>
            </footer>
          </aside>

          <section className="cps-modals-split__right" aria-label="Prévia do contrato">
            <div className="cps-modals-split__preview-toolbar">
              <div className="cps-modals-split__preview-toolbar-text">
                <span className="cps-modals-split__preview-title">Prévia do contrato</span>
                <span className="cps-modals-split__preview-hint">Visualização aproximada do texto que irá no PDF</span>
              </div>
              <div className="cps-modals-split__preview-actions">
                <button
                  type="button"
                  className="cps-modals-btn cps-modals-btn--primary cps-modals-btn--export"
                  onClick={handlePdf}
                  disabled={loadingPdf || !texto.trim()}
                >
                  {loadingPdf ? 'Exportando...' : 'Exportar PDF'}
                </button>
                <button type="button" className="cps-modals-btn" onClick={handleMarcarAssinado}>
                  Marcar assinado
                </button>
                <button type="button" className="cps-modals-btn cps-modals-btn--ghost" onClick={handleDesmarcarAssinado}>
                  Desmarcar assinatura
                </button>
              </div>
            </div>

            <div className="cps-modals-doc-wrap">
              {!texto.trim() && !loadingGerar ? (
                <div className="cps-modals-doc-empty">
                  <p className="cps-modals-doc-empty__title">Nenhuma prévia ainda</p>
                  <p className="cps-modals-doc-empty__text">
                    Preencha o plano e o representante à esquerda e clique em <strong>Atualizar prévia</strong>.
                  </p>
                </div>
              ) : loadingGerar && !texto.trim() ? (
                <div className="cps-modals-doc-empty">
                  <div className="cps-m-spinner" />
                  <p className="cps-modals-doc-empty__text">Gerando texto do contrato…</p>
                </div>
              ) : (
                <div className="cps-modals-doc__chrome">
                  <div className="cps-modals-doc__paper">
                    {editRaw ? (
                      <textarea
                        className="cps-modals-doc__editor"
                        value={texto}
                        onChange={(e) => setTexto(e.target.value)}
                        spellCheck={false}
                        aria-label="Texto integral do contrato"
                      />
                    ) : (
                      <pre className="cps-modals-doc__pre">{texto}</pre>
                    )}
                  </div>
                  <button
                    type="button"
                    className="cps-modals-doc__toggle-edit"
                    onClick={() => setEditRaw((v) => !v)}
                  >
                    {editRaw ? 'Só visualização' : 'Editar texto integral'}
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );

  if (embutido) return ui;
  return createPortal(ui, document.body);
}
