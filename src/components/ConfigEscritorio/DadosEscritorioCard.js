'use client';

/**
 * Dados do escritório — identidade + marca PDF + cores escolhíveis + preview.
 * Endereço em campos separados + busca CEP (ViaCEP) e preenchimento via CNPJ.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import {
  formatCnpj,
  formatCpf,
  formatCep,
  onlyDigits,
  montarEnderecoPartes,
  parseEnderecoTexto,
  enderecoCamposDaReceita,
  readFileAsBase64,
} from './escritorio-form-utils';
import './config-escritorio.css';

/** Cor do texto sobre um fundo: escuro em fundo claro, branco em fundo escuro. */
function textoSobre(hex) {
  const m = String(hex || '').match(/^#?([0-9a-f]{6})$/i);
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? '#1f2733' : '#fff';
}

/** Miniatura de uma página de PDF com as cores atuais — muda enquanto se edita. */
function PreviewDocumento({ logo, linha1, linha2, corCabecalho, corFilete, corTitulos, nomeEscritorio }) {
  const textoCab = textoSobre(corCabecalho);
  return (
    <div className="esc-doc-preview" aria-label="Prévia do cabeçalho dos PDFs">
      <div className="esc-doc-preview__head" style={{ background: corCabecalho, color: textoCab }}>
        <div className="esc-doc-preview__brand">
          {logo ? <img src={logo} alt="" /> : <span className="esc-doc-preview__logo-vazio" style={{ borderColor: corFilete }} />}
          <div>
            <b style={{ color: textoCab }}>{linha1 || 'Linha 1'}</b>
            <small style={{ color: corFilete }}>{linha2 || 'Linha 2'}</small>
          </div>
        </div>
        <span className="esc-doc-preview__tag" style={{ background: corFilete, color: textoSobre(corFilete) }}>
          <b>CPS</b>
          <small>CONTRATO</small>
        </span>
      </div>
      <div className="esc-doc-preview__rule" style={{ background: corFilete }} />
      <div className="esc-doc-preview__body">
        <div className="esc-doc-preview__title" style={{ color: corTitulos }}>Contrato de Prestação de Serviços</div>
        <div className="esc-doc-preview__line esc-doc-preview__line--curta" />
        <div className="esc-doc-preview__sec">
          <span style={{ background: corFilete }} />
          <b style={{ color: corTitulos }}>CLÁUSULA PRIMEIRA — DO OBJETO</b>
        </div>
        <div className="esc-doc-preview__line" />
        <div className="esc-doc-preview__line" />
        <div className="esc-doc-preview__line esc-doc-preview__line--media" />
      </div>
      <div className="esc-doc-preview__foot">{nomeEscritorio || 'Nome do escritório'}</div>
    </div>
  );
}

function normalizarHex(v, fallback) {
  const s = String(v || '').trim().replace(/\s+/g, '');
  const m = s.match(/^#?([0-9a-fA-F]{6})$/);
  if (m) return `#${m[1].toLowerCase()}`;
  const m3 = s.match(/^#?([0-9a-fA-F]{3})$/);
  if (m3) {
    const [a, b, c] = m3[1].toLowerCase();
    return `#${a}${a}${b}${b}${c}${c}`;
  }
  return fallback;
}

/** Extrai #rrggbb de texto colado (aceita “#2B75B2”, “2B75B2”, com espaços). */
function extrairHex(texto) {
  const s = String(texto || '').trim();
  const direto = normalizarHex(s, null);
  if (direto) return direto;
  const m = s.match(/#?[0-9a-fA-F]{6}/);
  return m ? normalizarHex(m[0], null) : null;
}

function CampoCor({ label, value, onChange, disabled }) {
  const hexValido = normalizarHex(value, '#15223f');
  // Draft livre: antes o onChange só aceitava 6 dígitos prontos e
  // revertia p/ a cor antiga a cada tecla/cola incompleta → impossível editar.
  const [draft, setDraft] = useState(hexValido);

  useEffect(() => {
    setDraft(normalizarHex(value, '#15223f'));
  }, [value]);

  return (
    <label className="esc-field cfg-cor-field">
      <span>{label}</span>
      <div className="cfg-cor-row">
        <input
          type="color"
          className="cfg-cor-picker"
          value={hexValido}
          disabled={disabled}
          onChange={(e) => {
            const n = normalizarHex(e.target.value, hexValido);
            setDraft(n);
            onChange(n);
          }}
          aria-label={label}
        />
        <input
          className="ui-input cfg-cor-hex"
          value={draft}
          disabled={disabled}
          maxLength={7}
          spellCheck={false}
          inputMode="text"
          autoComplete="off"
          placeholder="#2b75b2"
          onChange={(e) => {
            let raw = e.target.value.replace(/\s+/g, '');
            if (raw && !raw.startsWith('#')) raw = `#${raw}`;
            const digits = raw.slice(1).replace(/[^0-9a-fA-F]/g, '').slice(0, 6);
            const next = raw === '' ? '' : `#${digits}`;
            setDraft(next === '#' ? '#' : next);
            if (/^#[0-9a-fA-F]{6}$/.test(next)) {
              onChange(next.toLowerCase());
            }
          }}
          onPaste={(e) => {
            const colado = extrairHex(e.clipboardData?.getData('text'));
            if (!colado) return;
            e.preventDefault();
            setDraft(colado);
            onChange(colado);
          }}
          onBlur={() => {
            const n = normalizarHex(draft, hexValido);
            setDraft(n);
            onChange(n);
          }}
        />
      </div>
    </label>
  );
}

const ENDERECO_VAZIO = {
  tipoLogradouro: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  municipio: '',
  uf: '',
  cep: '',
};

export default function DadosEscritorioCard({ onSaved }) {
  const [carregando, setCarregando] = useState(true);
  const [buscandoCnpj, setBuscandoCnpj] = useState(false);
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [cepMsg, setCepMsg] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [editando, setEditando] = useState(true);
  const [marcaCompleta, setMarcaCompleta] = useState(false);
  const cepLock = useRef(false);

  const [razaoSocial, setRazaoSocial] = useState('');
  const [nomeFantasia, setNomeFantasia] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [end, setEnd] = useState({ ...ENDERECO_VAZIO });
  const [contadorNome, setContadorNome] = useState('');
  const [contadorCpf, setContadorCpf] = useState('');
  const [contadorCrc, setContadorCrc] = useState('');
  const [organizacaoCrc, setOrganizacaoCrc] = useState('');
  const [marcaLinha1, setMarcaLinha1] = useState('');
  const [marcaLinha2, setMarcaLinha2] = useState('');
  const [corPrimaria, setCorPrimaria] = useState('#15223f');
  const [corBarra, setCorBarra] = useState('#c6a23a');
  const [corAccent, setCorAccent] = useState('#15223f');
  const [pagamentoMetodo, setPagamentoMetodo] = useState('pix');
  const [pixChave, setPixChave] = useState('');
  const [foro, setForo] = useState('');
  const [temLogo, setTemLogo] = useState(false);
  const [logoFile, setLogoFile] = useState(null);
  const [logoPreview, setLogoPreview] = useState('');
  const [logoVersao, setLogoVersao] = useState(0);
  const [logoHint, setLogoHint] = useState('');

  const patchEnd = useCallback((campo, valor) => {
    setEnd((prev) => ({ ...prev, [campo]: valor }));
  }, []);

  const aplicar = useCallback((data) => {
    setLogoFile(null);
    if (!data?.configurado) {
      setMarcaCompleta(false);
      setEditando(true);
      return;
    }
    setRazaoSocial(data.razaoSocial || '');
    setNomeFantasia(data.nomeFantasia || '');
    setCnpj(formatCnpj(data.cnpj || ''));
    setEnd(parseEnderecoTexto(data.endereco || ''));
    setContadorNome(data.contadorNome || '');
    setContadorCpf(formatCpf(data.contadorCpf || ''));
    setContadorCrc(data.contadorCrc || '');
    setOrganizacaoCrc(data.organizacaoCrc || '');
    setMarcaLinha1(data.marcaLinha1 || '');
    setMarcaLinha2(data.marcaLinha2 || '');
    setCorPrimaria(normalizarHex(data.corPrimaria, '#15223f'));
    setCorBarra(normalizarHex(data.corBarra, '#c6a23a'));
    // Títulos: se ainda igual ao filete (cadastro antigo), usa a cor do cabeçalho — evita título “sumir” no branco.
    {
      const barra = normalizarHex(data.corBarra, '#c6a23a');
      const accentRaw = normalizarHex(data.corAccent || '', null);
      const primaria = normalizarHex(data.corPrimaria, '#15223f');
      const accent = accentRaw && accentRaw !== barra ? accentRaw : primaria;
      setCorAccent(accent);
    }
    setPixChave(data.pixChave || '');
    setPagamentoMetodo(
      data.pagamentoMetodo === 'boleto' || data.pagamentoMetodo === 'cartao'
        ? data.pagamentoMetodo
        : 'pix',
    );
    setForo(data.foro || '');
    setTemLogo(!!data.temLogo);
    setLogoHint(data.temLogo ? (data.logoArquivo || 'logo cadastrado') : '');
    setMarcaCompleta(!!data.marcaCompleta);
    setCepMsg('');
    if (data.marcaCompleta) setEditando(false);
    else setEditando(true);
  }, []);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const data = await contabilService.getEscritorioMarca();
      aplicar(data);
    } catch (e) {
      notificarToast(e.message || 'Erro ao carregar dados.', 'erro');
    } finally {
      setCarregando(false);
    }
  }, [aplicar]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // Miniatura do logo: o arquivo escolhido agora ou, se não houver, o que já está salvo.
  useEffect(() => {
    let url = '';
    let cancelado = false;
    if (logoFile) {
      url = URL.createObjectURL(logoFile);
      setLogoPreview(url);
    } else if (temLogo) {
      setLogoPreview('');
      contabilService.getEscritorioMarcaLogoBlob()
        .then((blob) => {
          if (cancelado || !blob) return;
          url = URL.createObjectURL(blob);
          setLogoPreview(url);
        })
        .catch(() => { if (!cancelado) setLogoPreview(''); });
    } else {
      setLogoPreview('');
    }
    return () => {
      cancelado = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [logoFile, temLogo, logoVersao]);

  async function montarPayload() {
    const endereco = montarEnderecoPartes(end);
    const payload = {
      razaoSocial: razaoSocial.trim(),
      nomeFantasia: nomeFantasia.trim(),
      cnpj,
      endereco,
      contadorNome: contadorNome.trim(),
      contadorCpf,
      contadorCrc: contadorCrc.trim(),
      organizacaoCrc: organizacaoCrc.trim(),
      marcaLinha1: marcaLinha1.trim(),
      marcaLinha2: marcaLinha2.trim(),
      corPrimaria: normalizarHex(corPrimaria, '#15223f'),
      corBarra: normalizarHex(corBarra, '#c6a23a'),
      corAccent: normalizarHex(corAccent, '#15223f'),
      pagamentoMetodo,
      pixChave: pagamentoMetodo === 'pix' ? pixChave.trim() : '',
      foro: foro.trim(),
    };
    if (logoFile) {
      payload.logoBase64 = await readFileAsBase64(logoFile);
      payload.logoNome = logoFile.name || 'logo.png';
    }
    return payload;
  }

  async function buscarCepViaCep() {
    if (!editando) return;
    const digits = onlyDigits(end.cep);
    if (digits.length !== 8) {
      setCepMsg('Informe um CEP com 8 dígitos.');
      return;
    }
    if (cepLock.current) return;
    cepLock.current = true;
    setBuscandoCep(true);
    setCepMsg('');
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = await res.json();
      if (data?.erro) {
        setCepMsg('CEP não encontrado na ViaCEP.');
        return;
      }
      setEnd((prev) => ({
        ...prev,
        cep: formatCep(digits),
        logradouro: data.logradouro || prev.logradouro,
        bairro: data.bairro || prev.bairro,
        municipio: data.localidade || prev.municipio,
        uf: (data.uf || prev.uf || '').toUpperCase(),
        tipoLogradouro: prev.tipoLogradouro,
        complemento: data.complemento || prev.complemento,
      }));
      setCepMsg('Endereço preenchido pelo CEP.');
      notificarToast('Endereço preenchido pelo CEP.');
    } catch {
      setCepMsg('Falha ao consultar ViaCEP.');
      notificarToast('Falha ao consultar ViaCEP.', 'erro');
    } finally {
      setBuscandoCep(false);
      cepLock.current = false;
    }
  }

  function handleCepChange(e) {
    if (!editando) return;
    patchEnd('cep', formatCep(e.target.value));
    setCepMsg('');
  }

  function handleCepBlur() {
    if (!editando) return;
    if (onlyDigits(end.cep).length === 8) buscarCepViaCep();
  }

  async function handlePesquisarCnpj(e) {
    e?.preventDefault?.();
    if (!editando) return;
    const digits = cnpj.replace(/\D/g, '');
    if (digits.length !== 14) {
      notificarToast('Informe um CNPJ com 14 dígitos.', 'erro');
      return;
    }
    setBuscandoCnpj(true);
    try {
      const d = await contabilService.consultarCNPJ(digits);
      aplicarDadosReceita(d, digits, 'Endereço preenchido pela Receita (CNPJ). Ajuste se estiver desatualizado ou use Buscar CEP.');
      notificarToast('Dados do CNPJ preenchidos — confira o endereço.');
    } catch (err) {
      notificarToast(err.message || 'Erro ao consultar CNPJ.', 'erro');
    } finally {
      setBuscandoCnpj(false);
    }
  }

  function aplicarDadosReceita(d, digits, msgEndereco) {
    setRazaoSocial(d.razao_social || razaoSocial);
    setNomeFantasia(
      d.nome_fantasia || d.razao_social?.split(/\s+/).slice(0, 3).join(' ') || nomeFantasia,
    );
    setCnpj(formatCnpj(d.cnpj || digits));
    setEnd(enderecoCamposDaReceita(d));
    setCepMsg(msgEndereco);
  }

  // Mesmo envio de Leis e ferramentas > Consulta CNPJ: Comprovante de Inscrição (PDF) da Receita.
  async function handleEnviarPdfCnpj(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!editando || !file || buscandoCnpj || salvando) return;
    if (file.type && file.type !== 'application/pdf') {
      notificarToast('Envie um arquivo PDF.', 'erro');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      notificarToast('PDF muito grande (máx 5MB).', 'erro');
      return;
    }
    setBuscandoCnpj(true);
    try {
      const base64 = await readFileAsBase64(file);
      const d = await contabilService.consultarCnpjPdf(base64, file.name);
      if (onlyDigits(d?.cnpj).length !== 14) throw new Error('O PDF não contém um CNPJ válido.');
      aplicarDadosReceita(d, onlyDigits(d.cnpj), 'Endereço preenchido pelo Comprovante de Inscrição (PDF). Ajuste se estiver desatualizado ou use Buscar CEP.');
      notificarToast('Dados do PDF preenchidos — confira o endereço.');
    } catch (err) {
      notificarToast(err.message || 'Não consegui ler o PDF.', 'erro');
    } finally {
      setBuscandoCnpj(false);
    }
  }

  async function handlePreview() {
    setPreviewing(true);
    try {
      const payload = await montarPayload();
      const { blob } = await contabilService.previewEscritorioMarca(payload);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      notificarToast(err.message || 'Erro ao gerar preview.', 'erro');
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSalvar(e) {
    e?.preventDefault?.();
    if (!editando || buscandoCnpj || salvando) return;
    const cnpjDigits = onlyDigits(cnpj);
    if (cnpjDigits.length > 0 && cnpjDigits.length !== 14) {
      notificarToast('CNPJ incompleto — use 14 dígitos ou deixe em branco no rascunho.', 'erro');
      return;
    }
    const cpfDigits = onlyDigits(contadorCpf);
    if (cpfDigits.length > 0 && cpfDigits.length !== 11) {
      notificarToast('CPF incompleto — use 11 dígitos ou deixe em branco no rascunho.', 'erro');
      return;
    }
    setSalvando(true);
    try {
      const payload = await montarPayload();
      const data = await contabilService.salvarEscritorioMarca(payload);
      setLogoVersao((v) => v + 1);
      aplicar(data);
      notificarToast(
        data.marcaCompleta
          ? 'Dados salvos — PDFs liberados.'
          : 'Rascunho salvo. Pode continuar depois — PDFs só liberam com marca completa (inclui logo).',
      );
      onSaved?.(data);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('escritorio-dados-changed'));
      }
    } catch (err) {
      notificarToast(err.message || 'Erro ao salvar.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  const travado = !editando;

  return (
    <section className="cfg-card" aria-labelledby="cfg-dados-title">
      <header className="cfg-card__head">
        <h2 id="cfg-dados-title" className="cfg-card__title">
          Dados do escritório
        </h2>
        <p className="cfg-card__sub">
          Identidade + marca dos PDFs. Pode salvar rascunho por partes — PDFs só liberam com tudo completo.
          {' '}
          {marcaCompleta ? (
            <span className="cfg-ambiente-badge cfg-ambiente-badge--simulado">PDFs OK</span>
          ) : (
            <span className="cfg-ambiente-badge cfg-ambiente-badge--testes">Rascunho</span>
          )}
        </p>
      </header>

      {carregando ? (
        <p className="cfg-card__body esc-form__msg">Carregando…</p>
      ) : (
        <form onSubmit={handleSalvar} noValidate>
          <div className="cfg-card__body">
            <h3 className="esc-sec__title">1. Identificação</h3>
            <div className="esc-cnpj-row" style={{ marginBottom: 12 }}>
              <label className="esc-field esc-cnpj-row__field">
                <span>CNPJ</span>
                <input className="ui-input" value={cnpj} disabled={travado}
                  onChange={(e) => setCnpj(formatCnpj(e.target.value))} />
              </label>
              {editando && (
                <button type="button" className="ui-btn-primary esc-cnpj-row__btn"
                  onClick={handlePesquisarCnpj}
                  disabled={buscandoCnpj || cnpj.replace(/\D/g, '').length !== 14}>
                  {buscandoCnpj ? 'Consultando…' : 'Pesquisar CNPJ'}
                </button>
              )}
              {editando && (
                <label
                  className={`ui-btn-ghost esc-cnpj-row__btn${buscandoCnpj ? ' is-disabled' : ''}`}
                  title="Preencher pelo Comprovante de Inscrição (PDF) da Receita"
                  aria-disabled={buscandoCnpj}
                >
                  Enviar PDF
                  <input type="file" accept="application/pdf,.pdf" onChange={handleEnviarPdfCnpj}
                    disabled={buscandoCnpj} hidden />
                </label>
              )}
            </div>
            <div className="esc-grid">
              <label className="esc-field esc-field--full">
                <span>Razão social</span>
                <input className="ui-input" value={razaoSocial} disabled={travado}
                  onChange={(e) => setRazaoSocial(e.target.value)} />
              </label>
              <label className="esc-field esc-field--full">
                <span>Nome fantasia / header</span>
                <input className="ui-input" value={nomeFantasia} disabled={travado}
                  onChange={(e) => setNomeFantasia(e.target.value)} />
              </label>
            </div>

            <h3 className="esc-sec__title" style={{ marginTop: 16 }}>Endereço</h3>
            <p className="cfg-serpro-meta" style={{ marginBottom: 10 }}>
              Use <b>Pesquisar CNPJ</b> (Receita), <b>Enviar PDF</b> (Comprovante de Inscrição) ou <b>Buscar CEP</b> (ViaCEP). Ajuste se estiver desatualizado.
            </p>
            <div className="esc-cnpj-row" style={{ marginBottom: 8 }}>
              <label className="esc-field esc-cnpj-row__field">
                <span>CEP</span>
                <input
                  className="ui-input"
                  value={end.cep}
                  disabled={travado}
                  onChange={handleCepChange}
                  onBlur={handleCepBlur}
                  placeholder="00000-000"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={9}
                />
              </label>
              {editando && (
                <button
                  type="button"
                  className="ui-btn-ghost esc-cnpj-row__btn"
                  onClick={buscarCepViaCep}
                  disabled={buscandoCep || onlyDigits(end.cep).length !== 8}
                >
                  {buscandoCep ? 'Buscando…' : 'Buscar CEP'}
                </button>
              )}
            </div>
            {cepMsg ? (
              <p className={`esc-cep-hint${cepMsg.includes('preenchido') ? ' esc-cep-hint--ok' : ''}`}>
                {cepMsg}
              </p>
            ) : null}
            <div className="esc-grid">
              <label className="esc-field">
                <span>Tipo (Rua, Av.…)</span>
                <input className="ui-input" value={end.tipoLogradouro} disabled={travado}
                  onChange={(e) => patchEnd('tipoLogradouro', e.target.value)}
                  placeholder="Avenida" />
              </label>
              <label className="esc-field esc-field--full">
                <span>Logradouro</span>
                <input className="ui-input" value={end.logradouro} disabled={travado}
                  onChange={(e) => patchEnd('logradouro', e.target.value)} />
              </label>
              <label className="esc-field">
                <span>Número</span>
                <input className="ui-input" value={end.numero} disabled={travado}
                  onChange={(e) => patchEnd('numero', e.target.value)} />
              </label>
              <label className="esc-field">
                <span>Complemento</span>
                <input className="ui-input" value={end.complemento} disabled={travado}
                  onChange={(e) => patchEnd('complemento', e.target.value)} />
              </label>
              <label className="esc-field">
                <span>Bairro</span>
                <input className="ui-input" value={end.bairro} disabled={travado}
                  onChange={(e) => patchEnd('bairro', e.target.value)} />
              </label>
              <label className="esc-field">
                <span>Município</span>
                <input className="ui-input" value={end.municipio} disabled={travado}
                  onChange={(e) => patchEnd('municipio', e.target.value)} />
              </label>
              <label className="esc-field">
                <span>UF</span>
                <input className="ui-input" value={end.uf} disabled={travado}
                  onChange={(e) => patchEnd('uf', e.target.value.toUpperCase().slice(0, 2))}
                  maxLength={2} />
              </label>
            </div>

            <h3 className="esc-sec__title" style={{ marginTop: 20 }}>2. Contador responsável</h3>
            <div className="esc-grid">
              <label className="esc-field esc-field--full">
                <span>Nome completo</span>
                <input className="ui-input" value={contadorNome} disabled={travado}
                  onChange={(e) => setContadorNome(e.target.value)} />
              </label>
              <label className="esc-field">
                <span>CPF</span>
                <input className="ui-input" value={contadorCpf} disabled={travado}
                  onChange={(e) => setContadorCpf(formatCpf(e.target.value))} />
              </label>
              <label className="esc-field">
                <span>CRC profissional</span>
                <input className="ui-input" value={contadorCrc} disabled={travado}
                  placeholder="UF-número, ex.: SP-123456/O-1"
                  onChange={(e) => setContadorCrc(e.target.value.toUpperCase())} />
              </label>
              <label className="esc-field">
                <span>CRC da organização contábil</span>
                <input className="ui-input" value={organizacaoCrc} disabled={travado}
                  placeholder="UF-número, ex.: SP-012345/O-1"
                  onChange={(e) => setOrganizacaoCrc(e.target.value.toUpperCase())} />
              </label>
            </div>

            <h3 className="esc-sec__title" style={{ marginTop: 20 }}>3. Cabeçalho dos PDFs</h3>
            <div className="esc-grid">
              <label className="esc-field">
                <span>Linha 1</span>
                <input className="ui-input" value={marcaLinha1} disabled={travado}
                  onChange={(e) => setMarcaLinha1(e.target.value)}
                  placeholder="" />
              </label>
              <label className="esc-field">
                <span>Linha 2</span>
                <input className="ui-input" value={marcaLinha2} disabled={travado}
                  onChange={(e) => setMarcaLinha2(e.target.value)}
                  placeholder="" />
              </label>
              <label className="esc-field">
                <span>Método de recebimento</span>
                <select
                  className="ui-input"
                  value={pagamentoMetodo}
                  disabled={travado}
                  onChange={(e) => {
                    const v = e.target.value;
                    setPagamentoMetodo(
                      v === 'boleto' || v === 'cartao' ? v : 'pix',
                    );
                  }}
                >
                  <option value="pix">PIX</option>
                  <option value="boleto">Boleto</option>
                  <option value="cartao">Cartão</option>
                </select>
              </label>
              {pagamentoMetodo === 'pix' && (
                <label className="esc-field">
                  <span>Chave PIX</span>
                  <input className="ui-input" value={pixChave} disabled={travado}
                    onChange={(e) => setPixChave(e.target.value)}
                    placeholder="" />
                </label>
              )}
              <label className="esc-field esc-field--full">
                <span>Foro</span>
                <input className="ui-input" value={foro} disabled={travado}
                  onChange={(e) => setForo(e.target.value)} />
              </label>
              <label className="esc-field esc-field--full">
                <span>Logo (PNG transparente · máx. 3 MB){temLogo && !logoFile ? ' — já cadastrado' : ''}</span>
                <div className="esc-logo-row">
                  <input type="file" accept=".png,.webp,image/png,image/webp"
                    disabled={travado}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setLogoFile(f);
                      setLogoHint(f ? f.name : (temLogo ? 'logo cadastrado' : ''));
                    }} />
                  {logoPreview ? (
                    <span className="esc-logo-thumb" style={{ background: corPrimaria || undefined }} title="Logo sobre a cor do cabeçalho">
                      <img src={logoPreview} alt="Logo do escritório" />
                    </span>
                  ) : null}
                </div>
                <small className="cfg-serpro-meta">
                  {logoHint ? `${logoHint} · ` : ''}
                  Use PNG com fundo transparente — no cabeçalho escuro o fundo branco some o logo.
                </small>
              </label>
            </div>

            <h3 className="esc-sec__title" style={{ marginTop: 20 }}>4. Cores do documento</h3>
            <div className="esc-grid">
              <CampoCor
                label="Cabeçalho (fundo do topo)"
                value={corPrimaria}
                onChange={setCorPrimaria}
                disabled={travado}
              />
              <CampoCor
                label="Filete / destaques (barrinhas)"
                value={corBarra}
                onChange={setCorBarra}
                disabled={travado}
              />
              <CampoCor
                label="Títulos e letras"
                value={corAccent}
                onChange={setCorAccent}
                disabled={travado}
              />
            </div>
            <p className="cfg-serpro-meta" style={{ marginTop: 8 }}>
              Cabeçalho = fundo da barra do topo · Filete = barrinhas e filete dourado · Títulos = nome do documento e títulos de seção (não misturam). Use “Ver preview PDF” para conferir (não é contrato real).
            </p>
            <PreviewDocumento
              logo={logoPreview}
              linha1={marcaLinha1}
              linha2={marcaLinha2}
              corCabecalho={corPrimaria}
              corFilete={corBarra}
              corTitulos={corAccent}
              nomeEscritorio={nomeFantasia || razaoSocial}
            />
          </div>

          <div className="cfg-card__foot">
            <div className="esc-form__foot-actions">
              <button
                type="button"
                className="ui-btn-ghost"
                onClick={handlePreview}
                disabled={previewing || buscandoCnpj || salvando}
              >
                {previewing ? 'Gerando preview…' : 'Ver preview PDF'}
              </button>
              {travado ? (
                <button type="button" className="ui-btn-ghost" onClick={() => setEditando(true)}>
                  Editar
                </button>
              ) : (
                <>
                  {marcaCompleta ? (
                    <button type="button" className="ui-btn-ghost"
                      disabled={buscandoCnpj || salvando} onClick={() => { setEditando(false); carregar(); }}>
                      Cancelar
                    </button>
                  ) : null}
                  <button type="submit" className="ui-btn-primary" disabled={salvando || buscandoCnpj}>
                    {salvando
                      ? 'Salvando…'
                      : (marcaCompleta ? 'Salvar' : 'Salvar rascunho')}
                  </button>
                </>
              )}
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
