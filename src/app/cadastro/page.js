'use client';

import { Suspense, useState, useRef, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import contabilService from '@/services/contabilService';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import LinkContabilizeiCnae from '@/components/CnaeSearch/LinkContabilizeiCnae';
import './cadastro.css';
import { linkWhatsapp, plataforma } from '@/lib/plataforma';

function formatCnpj(v) {
  const d = (v || '').replace(/\D/g, '');
  if (d.length <= 14) return d;
  return d.slice(0, 14);
}

/** Máscara de exibição (14 → XX.XXX.XXX/XXXX-XX). */
function formatCnpjExibir(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 14) return d || '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatCpfEntrada(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');
}

function cpfValido(v) {
  const cpf = String(v || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const calc = (base, peso) => {
    let soma = 0;
    for (let i = 0; i < base.length; i += 1) soma += Number(base[i]) * (peso - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return calc(cpf.slice(0, 9), 10) === Number(cpf[9]) && calc(cpf.slice(0, 10), 11) === Number(cpf[10]);
}

function loteStatusMeta(status) {
  if (status === 'cadastrando') return { label: 'Cadastrando…', badge: 'ui-badge ui-badge--warn', short: true };
  if (status === 'criada') return { label: 'Cadastrada', badge: 'ui-badge ui-badge--ok', short: true };
  if (status === 'erro') return { label: 'Erro', badge: 'ui-badge ui-badge--err', short: true };
  if (status === 'novo') return { label: 'Nova', badge: 'ui-badge ui-badge--ok', short: true };
  if (status === 'ja_existe') return { label: 'Já na carteira', badge: 'ui-badge', short: true };
  if (status === 'ignorado_cpf') return { label: 'CPF/CEI', badge: 'ui-badge ui-badge--warn', short: true };
  return { label: 'Inválido', badge: 'ui-badge ui-badge--err', short: true };
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function inferirRegime(d) {
  if (d.opcao_pelo_mei) return 'MEI';
  if (d.opcao_pelo_simples && !d.data_exclusao_do_simples) return 'Simples Nacional';
  if (d.data_exclusao_do_simples) return 'Lucro Presumido'; // ou Real; usuário pode ajustar
  return 'Lucro Presumido';
}

function CadastroContent() {
  const searchParams = useSearchParams();
  const quadroId = searchParams.get('quadro_id');
  const { isAuthenticated } = useAuth();
  const [cnpjBusca, setCnpjBusca] = useState('');
  const [buscaFonte, setBuscaFonte] = useState(null); // cnpja | brasilapi
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [dados, setDados] = useState(null);
  const [cpfCliente, setCpfCliente] = useState('');
  const [nomeClientePf, setNomeClientePf] = useState('');
  const [pfSaving, setPfSaving] = useState(false);
  const [pfMsg, setPfMsg] = useState('');

  async function handlePesquisar(e) {
    e.preventDefault();
    const cnpj = formatCnpj(cnpjBusca);
    if (cnpj.length !== 14) {
      setError('Informe um CNPJ com 14 dígitos.');
      return;
    }
    if (!buscaFonte) {
      setError('Selecione a fonte: CNPJá ou BrasilAPI.');
      return;
    }
    setError('');
    setLoading(true);
    setDados(null);
    try {
      const json = await contabilService.consultarCNPJ(cnpj, { fonte_cnpj: buscaFonte });
      setDados(json);
    } catch (err) {
      setError(err.message || 'Erro ao consultar CNPJ');
    } finally {
      setLoading(false);
    }
  }

  // Empresa nova sem consulta → sobe o Comprovante de Inscrição (PDF) e extrai os dados.
  async function handlePdf(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && file.type !== 'application/pdf') { setError('Envie um arquivo PDF.'); return; }
    if (file.size > 5 * 1024 * 1024) { setError('PDF muito grande (máx 5MB).'); return; }
    setError('');
    setLoading(true);
    setDados(null);
    try {
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = () => reject(new Error('Não consegui ler o arquivo.'));
        r.readAsDataURL(file);
      });
      const json = await contabilService.consultarCnpjPdf(base64, file.name);
      setDados(json);
    } catch (err) {
      setError(err.message || 'Não consegui ler o PDF.');
    } finally {
      setLoading(false);
    }
  }

  const d = dados;
  const regimeInferido = d ? inferirRegime(d) : '';

  const [saving, setSaving] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [cadastroMsg, setCadastroMsg] = useState('');
  const [loteLoading, setLoteLoading] = useState(false);
  const [loteAplicando, setLoteAplicando] = useState(false);
  const [loteCadastrandoDoc, setLoteCadastrandoDoc] = useState(null);
  const [loteErro, setLoteErro] = useState('');
  const [lotePreview, setLotePreview] = useState(null);
  const [lotePdfB64, setLotePdfB64] = useState(null);
  const [lotePdfNome, setLotePdfNome] = useState('');
  const [loteResultado, setLoteResultado] = useState(null);
  /** Contagem ao vivo do lote: { feitos, total, criadas, erros } */
  const [loteProgresso, setLoteProgresso] = useState(null);
  /** Fonte do lote: null até o usuário clicar num badge (cnpja | brasilapi). */
  const [loteFonte, setLoteFonte] = useState(null);
  const loteRowRefs = useRef(new Map());
  const loteTableWrapRef = useRef(null);

  /** Mantém a linha ativa visível só dentro da tabela — não mexe no scroll da página. */
  useEffect(() => {
    if (!loteCadastrandoDoc) return;
    const row = loteRowRefs.current.get(loteCadastrandoDoc);
    const wrap = loteTableWrapRef.current;
    if (!row || !wrap) return;

    const run = () => {
      const rowRect = row.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      const pad = 40;
      if (rowRect.top < wrapRect.top + pad) {
        wrap.scrollTop -= wrapRect.top + pad - rowRect.top;
      } else if (rowRect.bottom > wrapRect.bottom - pad) {
        wrap.scrollTop += rowRect.bottom - (wrapRect.bottom - pad);
      }
    };
    // Após paint do status "cadastrando" (altura da linha pode mudar)
    requestAnimationFrame(run);
  }, [loteCadastrandoDoc]);

  function patchLinhaPreview(documento, patch) {
    setLotePreview((prev) => {
      if (!prev) return prev;
      const linhas = prev.linhas.map((l) =>
        l.documento === documento ? { ...l, ...patch } : l
      );
      return {
        ...prev,
        linhas,
        resumo: {
          ...prev.resumo,
          novos: linhas.filter((l) => l.status === 'novo').length,
          ja_existe: linhas.filter((l) => l.status === 'ja_existe').length,
          cadastradas: linhas.filter((l) => l.status === 'criada').length,
          ignorados: linhas.filter((l) => l.status === 'ignorado_cpf' || l.status === 'invalido').length,
          erros: linhas.filter((l) => l.status === 'erro').length,
          total: linhas.length,
        },
      };
    });
  }

  function mapearDadosParaEmpresa(d) {
    const regime = inferirRegime(d);
    const regimeDb = regime === 'MEI' ? 'mei' : regime === 'Simples Nacional' ? 'simples_nacional' : regime === 'Lucro Real' ? 'lucro_real' : 'lucro_presumido';
    return {
      cnpj: String((d.cnpj || '').replace(/\D/g, '')).slice(0, 14),
      razao_social: d.razao_social || '',
      nome_fantasia: d.nome_fantasia || null,
      porte: d.porte || null,
      codigo_porte: d.codigo_porte != null ? d.codigo_porte : null,
      natureza_juridica: d.natureza_juridica || null,
      codigo_natureza_juridica: d.codigo_natureza_juridica != null ? d.codigo_natureza_juridica : null,
      identificador_matriz_filial: d.identificador_matriz_filial != null ? d.identificador_matriz_filial : null,
      descricao_identificador_matriz_filial: d.descricao_identificador_matriz_filial || null,
      descricao_situacao_cadastral: d.descricao_situacao_cadastral || null,
      situacao_cadastral: d.situacao_cadastral != null ? d.situacao_cadastral : null,
      data_situacao_cadastral: d.data_situacao_cadastral || null,
      descricao_motivo_situacao_cadastral: d.descricao_motivo_situacao_cadastral || null,
      data_inicio_atividade: d.data_inicio_atividade || null,
      capital_social: d.capital_social != null ? Number(d.capital_social) : null,
      qualificacao_do_responsavel: d.qualificacao_do_responsavel != null ? d.qualificacao_do_responsavel : null,
      situacao_especial: d.situacao_especial || null,
      data_situacao_especial: d.data_situacao_especial || null,
      nome_cidade_no_exterior: d.nome_cidade_no_exterior || null,
      pais: d.pais || null,
      codigo_pais: d.codigo_pais != null ? d.codigo_pais : null,
      ente_federativo_responsavel: d.ente_federativo_responsavel || null,
      tipo_logradouro: d.descricao_tipo_de_logradouro || d.tipo_logradouro || null,
      logradouro: d.logradouro || null,
      numero: d.numero || null,
      complemento: d.complemento || null,
      bairro: d.bairro || null,
      municipio: d.municipio || null,
      codigo_municipio: d.codigo_municipio != null ? d.codigo_municipio : null,
      codigo_municipio_ibge: d.codigo_municipio_ibge != null ? d.codigo_municipio_ibge : null,
      uf: d.uf || null,
      cep: (d.cep || '').replace(/\D/g, '') || null,
      ddd_telefone_1: d.ddd_telefone_1 || null,
      ddd_telefone_2: d.ddd_telefone_2 || null,
      ddd_fax: d.ddd_fax || null,
      email: d.email || null,
      cnae_fiscal: d.cnae_fiscal != null ? d.cnae_fiscal : null,
      cnae_fiscal_descricao: d.cnae_fiscal_descricao || null,
      cnaes_secundarios: d.cnaes_secundarios || null,
      opcao_pelo_simples: !!d.opcao_pelo_simples,
      data_opcao_simples: d.data_opcao_pelo_simples || null,
      data_exclusao_simples: d.data_exclusao_do_simples || null,
      opcao_pelo_mei: !!d.opcao_pelo_mei,
      data_opcao_mei: d.data_opcao_pelo_mei || null,
      data_exclusao_mei: d.data_exclusao_do_mei || null,
      regime_tributario_anos: d.regime_tributario && d.regime_tributario.length > 0 ? d.regime_tributario : null,
      regime_tributario: regimeDb,
      qsa: d.qsa && d.qsa.length > 0 ? d.qsa : null,
    };
  }

  async function handleCadastrar() {
    if (!d) return;
    setCadastroMsg('');
    setRedirecting(false);
    setSaving(true);
    let redirecionamentoAgendado = false;
    try {
      const payload = mapearDadosParaEmpresa(d);
      if (quadroId) payload.quadro_id = quadroId;
      const empresaCriada = await contabilService.cadastrarEmpresa(payload);
      const empresaId = empresaCriada?.id;
      const destino = quadroId
        ? '/empresas-quadro'
        : empresaId
          ? `/empresas-hub?empresa=${encodeURIComponent(empresaId)}&tab=overview`
          : '/empresas-hub?overview=1';
      setCadastroMsg(
        quadroId
          ? 'Empresa cadastrada com sucesso. Voltando para o Quadro…'
          : empresaId
            ? 'Empresa cadastrada com sucesso. Abrindo o novo cliente…'
            : 'Empresa cadastrada com sucesso. Voltando para Meus clientes…',
      );
      if (typeof window !== 'undefined') {
        redirecionamentoAgendado = true;
        setRedirecting(true);
        setTimeout(() => window.location.assign(destino), 1200);
      }
    } catch (err) {
      setCadastroMsg(err.message || 'Erro ao cadastrar empresa.');
    } finally {
      if (!redirecionamentoAgendado) setSaving(false);
    }
  }

  async function handleCadastrarPessoaFisica(e) {
    e.preventDefault();
    const cpf = cpfCliente.replace(/\D/g, '');
    const nome = nomeClientePf.trim();
    setPfMsg('');
    if (!cpfValido(cpf)) { setPfMsg('Informe um CPF válido.'); return; }
    if (nome.length < 3) { setPfMsg('Informe o nome completo do cliente.'); return; }
    setPfSaving(true);
    try {
      const cliente = await contabilService.cadastrarEmpresa({
        tipo_pessoa: 'PF', cpf, razao_social: nome, nome_fantasia: nome,
        regime_tributario: 'pessoa_fisica', quadro_id: quadroId || undefined,
      });
      setPfMsg('Cliente por CPF cadastrado. Abrindo o Simulador CNPJ Técnico…');
      if (typeof window !== 'undefined') {
        setTimeout(() => window.location.assign(`/empresas-hub?empresa=${encodeURIComponent(cliente.id)}&tab=reforma`), 700);
      }
    } catch (err) { setPfMsg(err.message || 'Erro ao cadastrar cliente por CPF.'); }
    finally { setPfSaving(false); }
  }

  async function handleLotePdf(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && file.type !== 'application/pdf') {
      setLoteErro('Envie um arquivo PDF.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setLoteErro('PDF muito grande (máx 8MB).');
      return;
    }
    setLoteErro('');
    setLotePreview(null);
    setLoteResultado(null);
    setLoteProgresso(null);
    setLoteFonte(null);
    setLoteLoading(true);
    try {
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = () => reject(new Error('Não consegui ler o arquivo.'));
        r.readAsDataURL(file);
      });
      setLotePdfB64(base64);
      setLotePdfNome(file.name);
      const prev = await contabilService.empresasLotePreview(base64, file.name);
      setLotePreview(prev);
    } catch (err) {
      setLoteErro(err.message || 'Não consegui ler a relação.');
      setLotePdfB64(null);
    } finally {
      setLoteLoading(false);
    }
  }

  /**
   * Cadastro em sequência (uma a uma via /lote/aplicar-um).
   * Usa a fonte escolhida nos badges (CNPJá ou BrasilAPI).
   */
  async function handleLoteAplicar() {
    if (!lotePreview?.linhas?.length) return;
    if (!loteFonte) {
      setLoteErro('Selecione a fonte: CNPJá ou BrasilAPI.');
      return;
    }
    await executarLoteAplicar(loteFonte);
  }

  async function handleLoteUma(linha) {
    if (!loteFonte) {
      setLoteErro('Selecione a fonte: CNPJá ou BrasilAPI.');
      return;
    }
    await executarLoteUma(linha, loteFonte);
  }

  async function executarLoteAplicar(fonteCnpj) {
    if (!lotePreview?.linhas?.length) return;
    const fonte = fonteCnpj || 'cnpja';
    const rotuloFonte = fonte === 'cnpja' ? 'CNPJá (tempo real)' : 'BrasilAPI';
    setLoteErro('');
    setLoteResultado(null);
    setLoteAplicando(true);

    const fila = lotePreview.linhas.filter(
      (l) => l.status === 'novo' || (l.status === 'ja_existe' && l.atualizar_numero) || l.status === 'erro'
    );
    const total = fila.length;
    let criadas = 0;
    let numerosAtualizados = 0;
    let erros = 0;
    let feitos = 0;
    setLoteProgresso({ feitos: 0, total, criadas: 0, erros: 0 });
    const pauseMs = fonte === 'brasilapi' ? 350 : 6500;

    try {
      for (const linha of fila) {
        feitos += 1;
        setLoteCadastrandoDoc(linha.documento);
        patchLinhaPreview(linha.documento, {
          status: 'cadastrando',
          erro_linha: null,
          motivo: `Consultando ${rotuloFonte}…`,
        });

        try {
          const out = await contabilService.empresasLoteAplicarUm({
            cnpj: linha.documento,
            numero_empresa: linha.numero_empresa,
            nome_pdf: linha.nome_pdf,
            quadro_id: quadroId || undefined,
            fonte_cnpj: fonte,
          });
          if (out.acao === 'numero_atualizado') {
            numerosAtualizados += 1;
            patchLinhaPreview(linha.documento, {
              status: 'ja_existe',
              empresa_id: out.empresa_id || linha.empresa_id,
              nome_banco: out.nome_banco || out.nome_fantasia || out.razao_social || linha.nome_pdf,
              numero_atual: out.numero_empresa || linha.numero_empresa,
              atualizar_numero: false,
              motivo: `Nº pasta ${out.numero_empresa || linha.numero_empresa} preenchido`,
              erro_linha: null,
            });
          } else {
            criadas += 1;
            patchLinhaPreview(linha.documento, {
              status: 'criada',
              empresa_id: out.empresa_id || null,
              nome_banco: out.nome_fantasia || out.razao_social || linha.nome_pdf,
              numero_atual: out.numero_empresa || linha.numero_empresa,
              atualizar_numero: false,
              motivo: `Cadastrada agora (${rotuloFonte})`,
              erro_linha: null,
            });
          }
        } catch (err) {
          erros += 1;
          patchLinhaPreview(linha.documento, {
            status: 'erro',
            erro_linha: err.message || 'Falha ao cadastrar',
            motivo: err.message || 'Falha ao cadastrar',
          });
        }

        setLoteProgresso({ feitos, total, criadas, erros });
        if (feitos < total) await sleepMs(pauseMs);
      }

      setLoteResultado({
        resumo: {
          criadas,
          numeros_atualizados: numerosAtualizados,
          erros,
          puladas: (lotePreview.resumo?.total || 0) - criadas - numerosAtualizados - erros,
          total: lotePreview.resumo?.total || total,
          fonte_cnpj: fonte,
        },
      });
    } finally {
      setLoteCadastrandoDoc(null);
      setLoteAplicando(false);
    }
  }

  function marcarLinhaCadastrada(linha, out, rotuloFonte) {
    const criada = out.acao !== 'numero_atualizado';
    patchLinhaPreview(linha.documento, {
      status: criada ? 'criada' : 'ja_existe',
      empresa_id: out.empresa_id || linha.empresa_id,
      nome_banco: out.nome_fantasia || out.razao_social || out.nome_banco || linha.nome_pdf,
      numero_atual: out.numero_empresa || linha.numero_empresa,
      atualizar_numero: false,
      motivo: criada ? `Cadastrada agora (${rotuloFonte || 'Receita'})` : 'Já na carteira',
      erro_linha: null,
    });
  }

  async function executarLoteUma(linha, fonteCnpj) {
    if (!linha?.documento) return;
    if (linha.status !== 'novo' && linha.status !== 'erro') return;
    const fonte = fonteCnpj || 'cnpja';
    const rotuloFonte = fonte === 'cnpja' ? 'CNPJá (tempo real)' : 'BrasilAPI';
    setLoteErro('');
    setLoteCadastrandoDoc(linha.documento);
    patchLinhaPreview(linha.documento, {
      status: 'cadastrando',
      erro_linha: null,
      motivo: `Consultando ${rotuloFonte}…`,
    });
    try {
      const out = await contabilService.empresasLoteAplicarUm({
        cnpj: linha.documento,
        numero_empresa: linha.numero_empresa,
        nome_pdf: linha.nome_pdf,
        quadro_id: quadroId || undefined,
        fonte_cnpj: fonte,
      });
      marcarLinhaCadastrada(linha, out, rotuloFonte);
    } catch (err) {
      setLoteErro(err.message || 'Erro ao cadastrar esta empresa.');
      patchLinhaPreview(linha.documento, {
        status: 'erro',
        erro_linha: err.message || 'Falha',
        motivo: err.message || 'Falha',
      });
    } finally {
      setLoteCadastrandoDoc(null);
    }
  }

  if (!isAuthenticated()) {
    return (
      <div className="cadastro-page">
        <h1 className="cadastro-page__title">Pesquise CNPJ na Receita Federal</h1>
        <p className="cadastro-page__subtitle">Informe o CNPJ para consultar os dados oficiais da Receita Federal.</p>
        <LoginPrompt />
      </div>
    );
  }

  return (
    <div className={`cadastro-page${lotePreview ? ' cadastro-page--lote' : ''}`}>
      <h1 className="cadastro-page__title">Pesquise CNPJ na Receita Federal</h1>
      <p className="cadastro-page__subtitle">Informe o CNPJ para consultar os dados oficiais da Receita Federal.</p>

      <form onSubmit={handlePesquisar} className="cadastro-form cadastro-form--busca">
        <label className="cadastro-form__label">CNPJ</label>
        <div className="cadastro-form__row">
          <input
            type="text"
            className="cadastro-form__input"
            placeholder="00.000.000/0001-00 ou apenas números"
            value={cnpjBusca}
            onChange={(e) => setCnpjBusca(formatCnpj(e.target.value))}
            maxLength={18}
          />
          <button type="submit" className="cadastro-form__btn" disabled={loading || loteLoading || loteAplicando}>
            {loading ? 'Buscando...' : 'Pesquisar'}
          </button>
          <label
            className={`cadastro-form__btn cadastro-form__btn--pdf${loading || loteLoading ? ' is-disabled' : ''}`}
            title="Empresa nova? Cadastre pelo Comprovante de Inscrição (PDF) da Receita"
          >
            {loading ? 'Lendo…' : 'Enviar PDF'}
            <input type="file" accept="application/pdf,.pdf" onChange={handlePdf} disabled={loading || loteLoading} hidden />
          </label>
          <label
            className={`cadastro-form__btn cadastro-form__btn--pdf${loteLoading || loteAplicando ? ' is-disabled' : ''}`}
            title="Relação de Empresas do escritório (Apelido + Razão + CNPJ)"
          >
            {loteLoading ? 'Lendo relação…' : 'Relação (lote)'}
            <input
              type="file"
              accept="application/pdf,.pdf"
              onChange={handleLotePdf}
              disabled={loteLoading || loteAplicando}
              hidden
            />
          </label>
        </div>
        <div className="cadastro-lote__fonte cadastro-busca__fonte" role="group" aria-label="Fonte da consulta CNPJ">
          <span className="cadastro-lote__fonte-label">Fonte:</span>
          <button
            type="button"
            className={`cadastro-lote__fonte-badge${buscaFonte === 'cnpja' ? ' is-selected' : ''}`}
            disabled={loading}
            onClick={() => { setBuscaFonte('cnpja'); setError(''); }}
            title="Tempo real · 1 crédito por CNPJ"
          >
            CNPJá
          </button>
          <button
            type="button"
            className={`cadastro-lote__fonte-badge${buscaFonte === 'brasilapi' ? ' is-selected' : ''}`}
            disabled={loading}
            onClick={() => { setBuscaFonte('brasilapi'); setError(''); }}
            title="Grátis · pode estar defasado"
          >
            BrasilAPI
          </button>
          {!buscaFonte && (
            <span className="cadastro-lote__fonte-hint">Selecione antes de pesquisar</span>
          )}
        </div>
        {error && <p className="cadastro-form__error">{error}</p>}
        {loteErro && <p className="cadastro-form__error">{loteErro}</p>}
      </form>

      <form onSubmit={handleCadastrarPessoaFisica} className="cadastro-form cadastro-form--busca cadastro-form--cpf">
        <div className="cadastro-cpf__head">
          <div><strong>Cadastrar cliente por CPF</strong><span>Para preencher e salvar o Simulador CNPJ Técnico.</span></div>
          <span className="ui-badge">Cadastro manual</span>
        </div>
        <div className="cadastro-form__row">
          <label className="cadastro-cpf__campo"><span>CPF</span><input type="text" className="cadastro-form__input"
            value={cpfCliente} onChange={(e) => setCpfCliente(formatCpfEntrada(e.target.value))}
            placeholder="000.000.000-00" inputMode="numeric" autoComplete="off" /></label>
          <label className="cadastro-cpf__campo cadastro-cpf__campo--nome"><span>Nome completo</span><input type="text"
            className="cadastro-form__input" value={nomeClientePf} onChange={(e) => setNomeClientePf(e.target.value)}
            placeholder="Nome do cliente" autoComplete="off" /></label>
          <button type="submit" className="cadastro-form__btn" disabled={pfSaving}>
            {pfSaving ? 'Cadastrando…' : 'Cadastrar CPF'}
          </button>
        </div>
        <p className="cadastro-cpf__nota">A consulta oficial da Receita/Serpro é contratada e exige também a data de nascimento. Nesta etapa, CPF e nome são informados manualmente.</p>
        {pfMsg ? <p className="cadastro-form__error">{pfMsg}</p> : null}
      </form>

      {(lotePreview || loteResultado) && (
      <section className={`cadastro-lote${lotePreview ? ' cadastro-lote--preview' : ''}`}>
        <div className="cadastro-lote__head">
          <h2 className="cadastro-lote__title">Cadastro em lote</h2>
          {lotePreview && (
            <div className="cadastro-lote__chips" aria-label="Resumo do preview">
              <span className="ui-badge">{lotePreview.resumo.total} linhas</span>
              {(lotePreview.resumo.novos > 0 || loteAplicando) && (
                <span className="ui-badge ui-badge--ok">{lotePreview.resumo.novos} novas</span>
              )}
              <span className="ui-badge">
                {(lotePreview.resumo.cadastradas
                  ?? (lotePreview.linhas || []).filter((l) => l.status === 'criada').length)} cadastradas
              </span>
              <span className="ui-badge">{lotePreview.resumo.ja_existe} na carteira</span>
              {(lotePreview.resumo.erros > 0) && (
                <span className="ui-badge ui-badge--err">{lotePreview.resumo.erros} erro(s)</span>
              )}
              <span className="ui-badge ui-badge--warn">{lotePreview.resumo.ignorados} CPF/CEI</span>
              {loteProgresso && (
                <span className="ui-badge ui-badge--warn" title="Progresso do lote">
                  {loteProgresso.feitos}/{loteProgresso.total}
                  {loteAplicando ? '…' : ' ok'}
                </span>
              )}
            </div>
          )}
        </div>

        {lotePreview && (
          <div className="cadastro-lote__box">
            <div className="cadastro-lote__table-wrap ui-scroll-y" ref={loteTableWrapRef}>
              <table className="cadastro-lote__table">
                <thead>
                  <tr>
                    <th className="cadastro-lote__col-num">Nº</th>
                    <th>Nome (PDF)</th>
                    <th className="cadastro-lote__col-doc">CNPJ</th>
                    <th className="cadastro-lote__col-status">Status</th>
                    <th className="cadastro-lote__col-acao">Cadastrar</th>
                  </tr>
                </thead>
                <tbody>
                  {[...lotePreview.linhas]
                    .sort((a, b) => String(a.numero_empresa || '').localeCompare(String(b.numero_empresa || ''), 'pt', { numeric: true }))
                    .map((l) => {
                      const meta = loteStatusMeta(l.status);
                      const busy = loteCadastrandoDoc === l.documento || l.status === 'cadastrando';
                      const podeCadastrar = (l.status === 'novo' || l.status === 'erro') && !loteAplicando;
                      const ok = l.status === 'criada' || l.status === 'ja_existe';
                      return (
                        <tr
                          key={`${l.numero_empresa}-${l.documento}`}
                          ref={(el) => {
                            if (el) loteRowRefs.current.set(l.documento, el);
                            else loteRowRefs.current.delete(l.documento);
                          }}
                          className={`cadastro-lote__row cadastro-lote__row--${l.status}`}
                        >
                          <td className="cadastro-lote__col-num">
                            <span className="cadastro-lote__num">{l.numero_empresa}</span>
                          </td>
                          <td>
                            <span className="cadastro-lote__nome">{l.nome_pdf}</span>
                            {l.nome_banco && (l.status === 'ja_existe' || l.status === 'criada') && (
                              <span className="cadastro-lote__fantasia" title="Nome na carteira">{l.nome_banco}</span>
                            )}
                            {l.erro_linha && (
                              <span className="cadastro-lote__erro-linha" title={l.erro_linha}>{l.erro_linha}</span>
                            )}
                          </td>
                          <td className="cadastro-lote__col-doc">
                            <span className="cadastro-lote__cnpj">{formatCnpjExibir(l.documento)}</span>
                          </td>
                          <td className="cadastro-lote__col-status">
                            <span className={meta.badge} title={l.motivo || meta.label}>{meta.label}</span>
                          </td>
                          <td className="cadastro-lote__col-acao">
                            {podeCadastrar ? (
                              <button
                                type="button"
                                className="cadastro-lote__btn-uma"
                                disabled={busy || !!loteCadastrandoDoc || !loteFonte}
                                onClick={() => handleLoteUma(l)}
                              >
                                {busy ? '…' : l.status === 'erro' ? 'Tentar de novo' : 'Cadastrar'}
                              </button>
                            ) : ok ? (
                              <span className="cadastro-lote__acao-ok" title={l.status === 'criada' ? 'Cadastrada' : 'Já na carteira'} aria-label="ok">✓</span>
                            ) : l.status === 'cadastrando' ? (
                              <span className="cadastro-lote__acao-busy" aria-hidden="true">…</span>
                            ) : l.status === 'erro' ? (
                              <span className="cadastro-lote__acao-err" aria-label="erro">✕</span>
                            ) : (
                              <span className="cadastro-lote__acao-vazia">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            <div className="cadastro-lote__fonte" role="group" aria-label="Fonte da consulta CNPJ">
              <span className="cadastro-lote__fonte-label">Fonte da consulta:</span>
              <button
                type="button"
                className={`cadastro-lote__fonte-badge${loteFonte === 'cnpja' ? ' is-selected' : ''}`}
                disabled={loteAplicando}
                onClick={() => { setLoteFonte('cnpja'); setLoteErro(''); }}
                title="Tempo real · 1 crédito por CNPJ"
              >
                CNPJá
              </button>
              <button
                type="button"
                className={`cadastro-lote__fonte-badge${loteFonte === 'brasilapi' ? ' is-selected' : ''}`}
                disabled={loteAplicando}
                onClick={() => { setLoteFonte('brasilapi'); setLoteErro(''); }}
                title="Grátis · pode estar defasado"
              >
                BrasilAPI
              </button>
              {!loteFonte && (
                <span className="cadastro-lote__fonte-hint">Selecione uma fonte antes de cadastrar</span>
              )}
              {loteFonte === 'cnpja' && (
                <span className="cadastro-lote__fonte-hint">
                  Tempo real · ~
                  {(lotePreview.linhas || []).filter((l) => l.status === 'novo' || l.status === 'erro').length}
                  {' '}crédito(s)
                </span>
              )}
            </div>

            <div className="cadastro-lote__actions">
              {lotePreview.resumo.novos > 0
                || lotePreview.linhas.some((l) => l.status === 'erro')
                || lotePreview.linhas.some((l) => l.atualizar_numero) ? (
                <button
                  type="button"
                  className="ui-btn-primary"
                  disabled={loteAplicando || !loteFonte}
                  onClick={handleLoteAplicar}
                  title={!loteFonte ? 'Selecione CNPJá ou BrasilAPI' : undefined}
                >
                  {loteAplicando && loteProgresso
                    ? `Cadastrando ${loteProgresso.feitos}/${loteProgresso.total}…`
                    : lotePreview.linhas.some((l) => l.status === 'erro') && lotePreview.resumo.novos === 0
                      ? `Tentar de novo ${lotePreview.resumo.erros} erro(s)`
                      : `Confirmar e cadastrar ${lotePreview.resumo.novos} empresa(s)`}
                </button>
              ) : (
                <p className="cadastro-lote__sub">
                  {loteResultado
                    ? 'Lote concluído — confira ✓ / ✕ na tabela.'
                    : 'Nada novo para cadastrar neste PDF.'}
                </p>
              )}
            </div>

            {loteResultado && (
              <div className="cadastro-lote__resultado">
                <p className="cadastro-lote__resumo">
                  Pronto · <strong>{loteResultado.resumo.criadas}</strong> criadas ·{' '}
                  {loteResultado.resumo.numeros_atualizados} nº pasta ·{' '}
                  <strong>{loteResultado.resumo.erros}</strong> erros · {loteResultado.resumo.puladas} puladas
                </p>
                {loteResultado.resumo.erros > 0 && (
                  <ul className="cadastro-lote__erros">
                    {lotePreview.linhas
                      .filter((l) => l.status === 'erro')
                      .map((l) => (
                        <li key={`err-${l.documento}`}>
                          {l.numero_empresa} {formatCnpjExibir(l.documento)}: {l.erro_linha || 'Falha'}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {d && (
        <div className="cadastro-form cadastro-form--dados">
          <section className="cadastro-section">
            <h2 className="cadastro-section__title">Identificação</h2>
            <div className="cadastro-section__grid">
              <div className="cadastro-field">
                <span className="cadastro-field__label">CNPJ</span>
                <span className="cadastro-field__value">{d.cnpj}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Razão social</span>
                <span className="cadastro-field__value">{d.razao_social}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Nome fantasia</span>
                <span className="cadastro-field__value">{d.nome_fantasia || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Porte</span>
                <span className="cadastro-field__value">{d.porte || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Código porte</span>
                <span className="cadastro-field__value">{d.codigo_porte != null ? d.codigo_porte : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Natureza jurídica</span>
                <span className="cadastro-field__value">{d.natureza_juridica || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Código natureza jurídica</span>
                <span className="cadastro-field__value">{d.codigo_natureza_juridica != null ? d.codigo_natureza_juridica : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Matriz/Filial</span>
                <span className="cadastro-field__value">{d.descricao_identificador_matriz_filial || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Identificador matriz/filial</span>
                <span className="cadastro-field__value">{d.identificador_matriz_filial != null ? d.identificador_matriz_filial : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Situação cadastral</span>
                <span className="cadastro-field__value">{d.descricao_situacao_cadastral || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Código situação cadastral</span>
                <span className="cadastro-field__value" title="1=Nula, 2=Ativa, 3=Suspensa, 4=Inapta, 8=Baixada">
                  {d.situacao_cadastral != null
                    ? (d.descricao_situacao_cadastral ? `${d.situacao_cadastral} (${d.descricao_situacao_cadastral})` : d.situacao_cadastral)
                    : '—'}
                </span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data situação cadastral</span>
                <span className="cadastro-field__value">{d.data_situacao_cadastral || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Motivo situação cadastral</span>
                <span className="cadastro-field__value">{d.descricao_motivo_situacao_cadastral || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data início atividade</span>
                <span className="cadastro-field__value">{d.data_inicio_atividade || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Capital social</span>
                <span className="cadastro-field__value">{d.capital_social != null ? `R$ ${Number(d.capital_social).toLocaleString('pt-BR')}` : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Qualificação do responsável</span>
                <span className="cadastro-field__value">{d.qualificacao_do_responsavel != null ? d.qualificacao_do_responsavel : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Situação especial</span>
                <span className="cadastro-field__value">{d.situacao_especial || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data situação especial</span>
                <span className="cadastro-field__value">{d.data_situacao_especial || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Nome cidade no exterior</span>
                <span className="cadastro-field__value">{d.nome_cidade_no_exterior || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">País</span>
                <span className="cadastro-field__value">{d.pais || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Código país</span>
                <span className="cadastro-field__value">{d.codigo_pais != null ? d.codigo_pais : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Ente federativo responsável</span>
                <span className="cadastro-field__value">{d.ente_federativo_responsavel || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Regime (inferido)</span>
                <span className="cadastro-field__value cadastro-field__value--accent">{regimeInferido}</span>
              </div>
            </div>
          </section>

          <section className="cadastro-section">
            <h2 className="cadastro-section__title">Endereço</h2>
            <div className="cadastro-section__grid">
              <div className="cadastro-field">
                <span className="cadastro-field__label">Tipo logradouro</span>
                <span className="cadastro-field__value">{d.descricao_tipo_de_logradouro || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Logradouro</span>
                <span className="cadastro-field__value">{d.logradouro || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Número</span>
                <span className="cadastro-field__value">{d.numero || 'S/N'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Complemento</span>
                <span className="cadastro-field__value">{d.complemento || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Bairro</span>
                <span className="cadastro-field__value">{d.bairro || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Município</span>
                <span className="cadastro-field__value">{d.municipio || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Código município</span>
                <span className="cadastro-field__value">{d.codigo_municipio != null ? d.codigo_municipio : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Código município IBGE</span>
                <span className="cadastro-field__value">{d.codigo_municipio_ibge != null ? d.codigo_municipio_ibge : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">UF</span>
                <span className="cadastro-field__value">{d.uf || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">CEP</span>
                <span className="cadastro-field__value">{d.cep || '—'}</span>
              </div>
            </div>
          </section>

          <section className="cadastro-section">
            <h2 className="cadastro-section__title">Contato</h2>
            <div className="cadastro-section__grid">
              <div className="cadastro-field">
                <span className="cadastro-field__label">Telefone 1</span>
                <span className="cadastro-field__value">{d.ddd_telefone_1 ? `(${d.ddd_telefone_1.slice(0, 2)}) ${d.ddd_telefone_1.slice(2)}` : '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Telefone 2</span>
                <span className="cadastro-field__value">{d.ddd_telefone_2 || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Fax</span>
                <span className="cadastro-field__value">{d.ddd_fax || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">E-mail</span>
                <span className="cadastro-field__value">{d.email || '—'}</span>
              </div>
            </div>
          </section>

          <section className="cadastro-section">
            <h2 className="cadastro-section__title">Atividades econômicas</h2>
            <p className="cadastro-section__hint">
              Ao cadastrar, os anexos do Simples são pré-preenchidos pela base CNAE×Anexo.
              Use <b>Contabilizei</b> ao lado de cada CNAE para validar.
            </p>
            <div className="cadastro-field cadastro-field--block">
              <span className="cadastro-field__label">CNAE principal</span>
              <span className="cadastro-field__value cadastro-field__value--com-acao">
                <span>{d.cnae_fiscal} – {d.cnae_fiscal_descricao || '—'}</span>
                <LinkContabilizeiCnae codigo={d.cnae_fiscal} />
              </span>
            </div>
            {d.cnaes_secundarios && d.cnaes_secundarios.length > 0 && (
              <div className="cadastro-field cadastro-field--block">
                <span className="cadastro-field__label">CNAEs secundários</span>
                <ul className="cadastro-list">
                  {d.cnaes_secundarios.map((c, i) => (
                    <li key={i} className="cadastro-list__item--com-acao">
                      <span>{c.codigo} – {c.descricao}</span>
                      <LinkContabilizeiCnae codigo={c.codigo} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className="cadastro-section">
            <h2 className="cadastro-section__title">Simples Nacional / MEI</h2>
            <div className="cadastro-section__grid">
              <div className="cadastro-field">
                <span className="cadastro-field__label">Opção pelo Simples</span>
                <span className="cadastro-field__value">{d.opcao_pelo_simples ? 'Sim' : 'Não'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data opção Simples</span>
                <span className="cadastro-field__value">{d.data_opcao_pelo_simples || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data exclusão Simples</span>
                <span className="cadastro-field__value">{d.data_exclusao_do_simples || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Opção pelo MEI</span>
                <span className="cadastro-field__value">{d.opcao_pelo_mei ? 'Sim' : 'Não'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data opção MEI</span>
                <span className="cadastro-field__value">{d.data_opcao_pelo_mei || '—'}</span>
              </div>
              <div className="cadastro-field">
                <span className="cadastro-field__label">Data exclusão MEI</span>
                <span className="cadastro-field__value">{d.data_exclusao_do_mei || '—'}</span>
              </div>
            </div>
            <div className="cadastro-field cadastro-field--block">
              <span className="cadastro-field__label">Regime tributário por ano</span>
              {d.regime_tributario && d.regime_tributario.length > 0 ? (
                <ul className="cadastro-list">
                  {d.regime_tributario.map((r, i) => (
                    <li key={i}>{r.ano}: {r.forma_de_tributacao}</li>
                  ))}
                </ul>
              ) : (
                <span className="cadastro-field__value">—</span>
              )}
            </div>
          </section>

          {d.qsa && d.qsa.length > 0 && (
            <section className="cadastro-section">
              <h2 className="cadastro-section__title">Quadro de sócios e administradores (QSA)</h2>
              <div className="cadastro-qsa">
                <table className="cadastro-qsa__table">
                  <thead>
                    <tr>
                      <th>Nome</th>
                      <th>Qualificação</th>
                      <th>Data entrada</th>
                      <th>CPF/CNPJ</th>
                      <th>Faixa etária</th>
                      <th>Nome rep. legal</th>
                      <th>Qualif. rep. legal</th>
                      <th>País</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.qsa.map((s, i) => (
                      <tr key={i}>
                        <td>{s.nome_socio}</td>
                        <td>{s.qualificacao_socio}</td>
                        <td>{s.data_entrada_sociedade || '—'}</td>
                        <td>{s.cnpj_cpf_do_socio || '—'}</td>
                        <td>{s.faixa_etaria || '—'}</td>
                        <td>{s.nome_representante_legal || '—'}</td>
                        <td>{s.qualificacao_representante_legal || '—'}</td>
                        <td>{s.pais || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="cadastro-section" style={{ marginTop: 24, paddingTop: 20, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <button
              type="button"
              className="cadastro-form__btn"
              onClick={handleCadastrar}
              disabled={saving || redirecting}
            >
              {redirecting ? 'Abrindo cliente…' : saving ? 'Cadastrando...' : 'Cadastrar empresa'}
            </button>
            {cadastroMsg && (
              <div className="cadastro-form__msg-wrap" style={{ marginTop: 12 }}>
                <p className="cadastro-form__error" style={{ color: cadastroMsg.startsWith('Empresa') ? 'var(--success, #22c55e)' : undefined }}>
                  {cadastroMsg}
                  {cadastroMsg.includes('Limite de') && cadastroMsg.includes('atingido') && (
                    <>
                      {' '}
                      <a
                        href={linkWhatsapp('Olá! Atingi o limite de empresas cadastradas e gostaria de ampliar.')}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cadastro-form__cta-btn"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                        </svg>
                        Falar com a equipe {plataforma.nome}
                      </a>
                    </>
                  )}
                </p>
              </div>
            )}
          </section>
          {redirecting && (
            <div className="cadastro-redirect" role="status" aria-live="assertive" aria-label="Empresa cadastrada. Abrindo o novo cliente.">
              <div className="cadastro-redirect__box">
                <span className="cadastro-redirect__spinner" aria-hidden="true" />
                <div>
                  <strong>Empresa cadastrada</strong>
                  <span>Abrindo o novo cliente em Meus clientes…</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function CadastroPage() {
  return (
    <Suspense fallback={<div className="cadastro-page"><p>Carregando...</p></div>}>
      <CadastroContent />
    </Suspense>
  );
}
