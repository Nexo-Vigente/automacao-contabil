/** Utilitários do formulário contratante Serpro (config escritório). */

export function formatCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export function formatCpf(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  if (d.length !== 11) return d;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function formatCep(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 8);
  if (d.length !== 8) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

export function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

export function formatDataIso(d) {
  if (!d) return '—';
  try {
    return new Date(d).toLocaleDateString('pt-BR');
  } catch {
    return '—';
  }
}

/** Endereço em uma linha (PDFs / banco) a partir dos campos separados. */
export function montarEnderecoPartes({
  tipoLogradouro = '',
  logradouro = '',
  numero = '',
  complemento = '',
  bairro = '',
  municipio = '',
  uf = '',
  cep = '',
} = {}) {
  const cepDigits = onlyDigits(cep);
  const cepFmt = cepDigits.length === 8 ? formatCep(cepDigits) : String(cep || '').trim();
  const log = [tipoLogradouro, logradouro].filter(Boolean).join(' ').trim();
  const bairroTxt = String(bairro || '').trim();
  const parts = [
    log || null,
    numero ? `nº ${String(numero).trim()}` : null,
    complemento ? String(complemento).trim() : null,
    bairroTxt
      ? (/^bairro\b/i.test(bairroTxt) ? bairroTxt : `bairro ${bairroTxt}`)
      : null,
    municipio && uf
      ? `${String(municipio).trim()}/${String(uf).trim().toUpperCase()}`
      : municipio || uf || null,
    cepFmt ? `CEP ${cepFmt}` : null,
  ].filter(Boolean);
  return parts.join(', ');
}

/**
 * Quebra texto legado de endereço em campos (melhor esforço).
 * Aceita formatos tipo: "Rua X, nº 10, bairro Y, Cidade/SP, CEP 00000-000"
 */
export function parseEnderecoTexto(texto) {
  const raw = String(texto || '').trim();
  const vazio = {
    tipoLogradouro: '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    municipio: '',
    uf: '',
    cep: '',
  };
  if (!raw) return vazio;

  let rest = raw;
  let cep = '';
  const cepM = rest.match(/\bCEP\s*([\d.\-]+)\b/i) || rest.match(/\b(\d{5})-?(\d{3})\b/);
  if (cepM) {
    const digits = onlyDigits(cepM[1] + (cepM[2] || ''));
    if (digits.length === 8) cep = formatCep(digits);
    rest = rest.replace(cepM[0], '').replace(/,\s*,/g, ',').replace(/,\s*$/, '').trim();
  }

  let municipio = '';
  let uf = '';
  const munUf = rest.match(/,\s*([^,/]+)\s*\/\s*([A-Za-z]{2})\s*$/);
  if (munUf) {
    municipio = munUf[1].trim();
    uf = munUf[2].trim().toUpperCase();
    rest = rest.slice(0, munUf.index).replace(/,\s*$/, '').trim();
  } else {
    const munUf2 = rest.match(/\b([A-Za-zÀ-ú\s]+)\s*\/\s*([A-Za-z]{2})\b/);
    if (munUf2) {
      municipio = munUf2[1].trim();
      uf = munUf2[2].trim().toUpperCase();
      rest = rest.replace(munUf2[0], '').replace(/,\s*,/g, ',').replace(/^,\s*|,\s*$/g, '').trim();
    }
  }

  let bairro = '';
  const bairroM = rest.match(/,\s*bairro\s+([^,]+)/i) || rest.match(/\bbairro\s+([^,]+)/i);
  if (bairroM) {
    bairro = bairroM[1].trim();
    rest = rest.replace(bairroM[0], '').replace(/,\s*,/g, ',').replace(/^,\s*|,\s*$/g, '').trim();
  }

  let numero = '';
  const numM = rest.match(/,?\s*n[º°o.]?\s*(\S+)/i);
  if (numM) {
    numero = numM[1].replace(/,$/, '').trim();
    rest = rest.replace(numM[0], '').replace(/,\s*,/g, ',').replace(/^,\s*|,\s*$/g, '').trim();
  }

  let tipoLogradouro = '';
  let logradouro = rest;
  const tipoM = rest.match(
    /^(Rua|Avenida|Av\.?|Alameda|Travessa|Rodovia|Estrada|Praça|Pça\.?|Largo|Viela)\s+(.+)$/i,
  );
  if (tipoM) {
    tipoLogradouro = tipoM[1].replace(/\.$/, '');
    if (/^av$/i.test(tipoLogradouro)) tipoLogradouro = 'Avenida';
    logradouro = tipoM[2].trim();
  }

  return {
    tipoLogradouro,
    logradouro,
    numero,
    complemento: '',
    bairro,
    municipio,
    uf,
    cep,
  };
}

/** Preenche campos a partir da resposta da Receita (consulta CNPJ). */
export function enderecoCamposDaReceita(d) {
  if (!d) {
    return parseEnderecoTexto('');
  }
  return {
    tipoLogradouro: String(d.descricao_tipo_de_logradouro || d.tipo_logradouro || '').trim(),
    logradouro: String(d.logradouro || '').trim(),
    numero: String(d.numero || '').trim(),
    complemento: String(d.complemento || '').trim(),
    bairro: String(d.bairro || '').trim(),
    municipio: String(d.municipio || '').trim(),
    uf: String(d.uf || '').trim().toUpperCase(),
    cep: formatCep(d.cep || ''),
  };
}

export function montarEnderecoReceita(d) {
  if (!d) return '';
  return montarEnderecoPartes(enderecoCamposDaReceita(d));
}

export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const b64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(b64);
    };
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

export function aplicarPrefill(setters, prefill) {
  if (!prefill) return;
  if (prefill.razaoSocial) setters.setRazaoSocial(prefill.razaoSocial);
  if (prefill.nomeFantasia) setters.setNomeFantasia(prefill.nomeFantasia);
  if (prefill.cnpj) setters.setCnpj(formatCnpj(prefill.cnpj));
  if (prefill.endereco) {
    if (typeof setters.setEnderecoCampos === 'function') {
      setters.setEnderecoCampos(parseEnderecoTexto(prefill.endereco));
    } else if (typeof setters.setEndereco === 'function') {
      setters.setEndereco(prefill.endereco);
    }
  }
  if (prefill.consumerKey) setters.setConsumerKey(prefill.consumerKey);
  if (prefill.consumerSecret) setters.setConsumerSecret(prefill.consumerSecret);
  if (prefill.senhaCertificado) setters.setSenhaCert(prefill.senhaCertificado);
  if (prefill.contadorNome) setters.setContadorNome(prefill.contadorNome);
  if (prefill.contadorCpf) setters.setContadorCpf(formatCpf(prefill.contadorCpf));
  if (prefill.contadorCrc) setters.setContadorCrc(prefill.contadorCrc);
  if (prefill.certificadoNomeArquivo) {
    setters.setCertArquivoHint(prefill.certificadoNomeArquivo);
  }
}
