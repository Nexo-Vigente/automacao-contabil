/** Metadados por envelope, independentes do tamanho do bloco de revisão. */
export function metaArquivoTexto(res, file, rotulo) {
  return {
    header: res.header,
    trailer: res.trailer,
    competencia: res.competencia,
    nomeArquivo: file.name,
    arquivo: rotulo || file.name,
    formato: res.formato,
    importacaoZerada: !!res.importacaoZerada,
    recebidas: (res.formato === 'sp_txt' || res.formato === 'sp_csv') && /^NFSe_R_/i.test(file.name),
    temErros: res.status === 'erro' || (res.itens || []).some((i) => i.status === 'erro'),
  };
}

export function competenciasZeradasTexto(arquivos = []) {
  const comMovimento = new Set(arquivos.filter((m) => !m.recebidas && !m.importacaoZerada).map((m) => m.competencia));
  const vistos = new Set();
  return arquivos.filter((m) => {
    if (!m.importacaoZerada || m.recebidas || m.temErros || !m.competencia
      || comMovimento.has(m.competencia) || vistos.has(m.competencia)) return false;
    vistos.add(m.competencia);
    return true;
  });
}
