/**
 * Serviço e-Social — sócios da carteira + pró-labore mensal.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const empresaSociosService = require('../../services/empresa-socios.service');
const integraContador = require('../serpro/fiscal/integra-contador.service');
const { getConfig } = require('../serpro/fiscal/serpro-config');
const {
  calcularProlabore, regimeIncluiPatronal, cnaeServicoAnexoIV, detalharIrrf, IRRF_TABELA,
} = require('./esocial-prolabore-calc.service');
const { isSimplesNacional } = require('../../utils/regimeTributario');
const { decryptSensitiveFields, decryptSensitiveFieldsArray, decryptSocioRow, encryptSensitiveFields } = require('../../utils/encryptFields');
const { getTenantContext } = require('../../nucleo/tenant/tenant-context');

function contextoEhDemo() {
  return getTenantContext()?.tenant?.ambiente_tipo === 'demo';
}

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/** Normaliza Date/string para YYYY-MM-DD (PostgreSQL DATE). */
function toIsoDate(val) {
  if (val == null || val === '') return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

function normalizeDadosJson(dados) {
  const d = { ...(dados || {}) };
  if (d.dt_nascimento != null && d.dt_nascimento !== '') {
    d.dt_nascimento = toIsoDate(d.dt_nascimento) || d.dt_nascimento;
  }
  if (d.primeiro_mes_prolabore) {
    const m = String(d.primeiro_mes_prolabore).trim().match(/^(\d{4})-(\d{2})$/);
    d.primeiro_mes_prolabore = m ? `${m[1]}-${m[2]}` : d.primeiro_mes_prolabore;
  }
  return d;
}

function parseCompetencia(v) {
  const s = String(v || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}`;
  const m2 = s.match(/^(\d{4})(\d{2})$/);
  if (m2) return `${m2[1]}-${m2[2]}`;
  return null;
}

/** Último dia útil do mês da competência (padrão Domínio Folha — Guia Pagamentos). */
function ultimoDiaUtilCompetencia(ano, mes) {
  let dia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  let dow = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  while (dow === 0 || dow === 6) {
    dia -= 1;
    dow = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  }
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** S-1210 dtPgto — mesmo mês da competência, último dia útil (regime típico LP pró-labore). */
function dataPagamentoPadrao(competencia) {
  const comp = parseCompetencia(competencia);
  if (!comp) return null;
  const [y, m] = comp.split('-').map(Number);
  return ultimoDiaUtilCompetencia(y, m);
}

function competenciaAtual() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function rowToSocioDto(row, empresa) {
  const dados = row.dados_json && typeof row.dados_json === 'object' ? row.dados_json : {};
  if (typeof row.dados_json === 'string') {
    try { Object.assign(dados, JSON.parse(row.dados_json)); } catch (_) {}
  }
  const cpfOk = onlyDigits(row.cpf).length === 11;
  const cadastroOk = !!(
    row.ativo_esocial &&
    cpfOk &&
    row.nome?.trim() &&
    row.pro_labore_mensal > 0 &&
    row.data_inicio_esocial &&
    row.categoria_esocial &&
    dados.sexo &&
    dados.dt_nascimento &&
    dados.grau_instr &&
    dados.raca_cor
  );
  const pendencias = [];
  if (!row.ativo_esocial) pendencias.push('Marcar como ativo no e-Social');
  if (!row.nome?.trim()) pendencias.push('Nome completo');
  if (!cpfOk) pendencias.push('CPF completo');
  if (!row.data_inicio_esocial) pendencias.push('Data início contrato');
  if (!row.pro_labore_mensal || Number(row.pro_labore_mensal) <= 0) pendencias.push('Valor pró-labore');
  if (!dados.sexo) pendencias.push('Sexo');
  if (!dados.dt_nascimento) pendencias.push('Data nascimento');
  if (!dados.grau_instr) pendencias.push('Grau instrução');
  if (!dados.raca_cor) pendencias.push('Raça / cor');

  return {
    id: row.id,
    empresaId: row.empresa_id,
    ordem: row.ordem,
    razaoSocial: empresa?.razao_social || '',
    nomeFantasia: empresa?.nome_fantasia || '',
    cnpj: empresa?.cnpj || '',
    regime: empresa?.regime_tributario || '',
    municipio: empresa?.municipio || '',
    uf: empresa?.uf || '',
    nome: row.nome || '',
    cpf: row.cpf || '',
    qualificacao: row.qualificacao || '',
    dataEntrada: toIsoDate(row.data_entrada) || '',
    ativoEsocial: !!row.ativo_esocial,
    proLaboreMensal: row.pro_labore_mensal != null ? Number(row.pro_labore_mensal) : null,
    dataInicioEsocial: toIsoDate(row.data_inicio_esocial) || '',
    nis: row.nis || '',
    cbo: row.cbo || '',
    categoriaEsocial: row.categoria_esocial || '722',
    categoriaSefip: row.categoria_sefip || '11',
    matricula: row.matricula || '',
    codRubrica: row.cod_rubrica || '100',
    ideTabRubr: row.ide_tab_rubr || '0001',
    codLotacao: row.cod_lotacao || '1',
    nmCargo: row.nm_cargo || '',
    dados,
    cadastroOk,
    pendencias,
    camposObrigatorios: ['nome', 'cpf', 'dataInicioEsocial', 'proLaboreMensal', 'dados.sexo', 'dados.dt_nascimento', 'dados.grau_instr', 'dados.raca_cor'],
  };
}

function completarSocioDemo(dto) {
  const out = { ...dto };
  out.ativoEsocial = true;
  out.cpf = `900${String(out.id).padStart(8, '0').slice(-8)}`;
  out.dataInicioEsocial = out.dataInicioEsocial || '2025-01-01';
  out.categoriaEsocial = out.categoriaEsocial || '722';
  out.dados = {
    ...(out.dados || {}),
    sexo: out.dados?.sexo || (out.id % 2 ? 'M' : 'F'),
    dt_nascimento: out.dados?.dt_nascimento || '1985-05-15',
    grau_instr: out.dados?.grau_instr || '09',
    raca_cor: out.dados?.raca_cor || '01',
  };
  out.cadastroOk = true;
  out.pendencias = [];
  return out;
}

function mergeDadosEmpresa(dados, empresa) {
  if (!empresa) return dados;
  const d = { ...dados };
  if (!d.logradouro && empresa.logradouro) d.logradouro = empresa.logradouro;
  if (!d.numero && empresa.numero) d.numero = empresa.numero;
  if (!d.complemento && empresa.complemento) d.complemento = empresa.complemento;
  if (!d.bairro && empresa.bairro) d.bairro = empresa.bairro;
  if (!d.cep && empresa.cep) d.cep = empresa.cep;
  if (!d.cod_munic && empresa.codigo_municipio_ibge) d.cod_munic = String(empresa.codigo_municipio_ibge);
  if (!d.uf && empresa.uf) d.uf = empresa.uf;
  return d;
}

async function garantirSociosEmpresa(empresaId, userId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const existentes = await empresaSociosService.listarPorEmpresa(empresaId);
  if (existentes.length > 0) return empresa;

  const qsa = Array.isArray(empresa.qsa) ? empresa.qsa : [];
  if (qsa.length === 0) return empresa;

  await empresaSociosService.sincronizarDeQsa(empresaId, qsa);
  return empresa;
}

async function listarSociosCarteira(userId, opts = {}) {
  const { busca = '', soAtivos = false, competencia = competenciaAtual() } = opts;
  const ambienteDemo = opts.ambienteDemo === true || contextoEhDemo();
  const comp = parseCompetencia(competencia) || competenciaAtual();

  const empresasRes = await pool.query(
    `SELECT DISTINCT e.id, e.cnpj, e.razao_social, e.nome_fantasia, e.regime_tributario, e.municipio, e.uf
     FROM empresas e
     ${ambienteDemo ? '' : `LEFT JOIN empresa_modulos_implementacao emi
       ON emi.empresa_id = e.id AND emi.modulo = 'esocial'
     WHERE emi.status IS NULL OR emi.status = 'ATIVO'
     `}
     ORDER BY e.razao_social`
  );

  const empresas = decryptSensitiveFieldsArray('empresas', empresasRes.rows);

  const linhas = [];
  for (const emp of empresas) {
    await garantirSociosEmpresa(emp.id, userId);
    const socios = await empresaSociosService.listarPorEmpresa(emp.id);
    for (const row of socios) {
      if (soAtivos && !row.ativo_esocial && !ambienteDemo) continue;
      const dto = ambienteDemo
        ? completarSocioDemo(rowToSocioDto(row, emp))
        : rowToSocioDto(row, emp);

      const proRes = await pool.query(
        `SELECT * FROM empresa_prolabore_mensal
         WHERE socio_id = $1 AND competencia = $2`,
        [row.id, comp]
      );
      const pro = proRes.rows[0];
      dto.competencia = comp;
      dto.prolaboreMes = pro
        ? {
          id: pro.id,
          valor: pro.valor != null ? Number(pro.valor) : null,
          inssSocio: pro.inss_socio != null ? Number(pro.inss_socio) : null,
          inssPatronal: pro.inss_patronal != null ? Number(pro.inss_patronal) : null,
          irrf: pro.irrf != null ? Number(pro.irrf) : null,
          liquido: pro.liquido != null ? Number(pro.liquido) : null,
          status: pro.status,
          etapaAtual: pro.etapa_atual,
          protocolo: pro.protocolo,
        }
        : null;

      const termo = String(busca || '').trim().toLowerCase();
      if (termo) {
        const hay = [
          dto.nome, dto.razaoSocial, dto.nomeFantasia, dto.cnpj, dto.cpf, dto.municipio,
        ].join(' ').toLowerCase();
        if (!hay.includes(termo)) continue;
      }
      linhas.push(dto);
    }
  }

  const resumo = {
    total: linhas.length,
    ativos: linhas.filter((l) => l.ativoEsocial).length,
    cadastroOk: linhas.filter((l) => l.cadastroOk).length,
    pendentesMes: linhas.filter((l) => l.ativoEsocial && (!l.prolaboreMes || l.prolaboreMes.status !== 'transmitido')).length,
  };

  return { competencia: comp, linhas, resumo };
}

/**
 * Matrícula do S-2300 é única por empregador. Sócio sem matrícula gravada recebe a
 * menor livre, na ordem dos sócios da empresa — antes todos viravam "1".
 * @returns {Map<number,string>} matrícula efetiva de cada sócio da empresa
 */
async function matriculasEfetivas(empresaId) {
  const res = await pool.query(
    `SELECT id, matricula FROM empresa_socios WHERE empresa_id = $1 ORDER BY ordem NULLS LAST, id`,
    [empresaId]
  );
  const usadas = new Set(res.rows.map((r) => String(r.matricula || '').trim()).filter(Boolean));
  const efetivas = new Map();
  let n = 1;
  for (const r of res.rows) {
    const gravada = String(r.matricula || '').trim();
    if (gravada) { efetivas.set(r.id, gravada); continue; }
    while (usadas.has(String(n))) n += 1;
    usadas.add(String(n));
    efetivas.set(r.id, String(n));
  }
  return efetivas;
}

async function matriculasDosOutrosSocios(empresaId, socioId) {
  const efetivas = await matriculasEfetivas(empresaId);
  efetivas.delete(Number(socioId));
  return new Set(efetivas.values());
}

async function proximaMatriculaLivre(empresaId, socioId) {
  const efetivas = await matriculasEfetivas(empresaId);
  const propria = efetivas.get(Number(socioId));
  efetivas.delete(Number(socioId));
  const outras = new Set(efetivas.values());
  if (propria && !outras.has(propria)) return propria;
  let n = 1;
  while (outras.has(String(n))) n += 1;
  return String(n);
}

async function buscarSocio(socioId, userId, { ambienteDemo = false } = {}) {
  ambienteDemo = ambienteDemo || contextoEhDemo();
  const res = await pool.query(
    `SELECT s.*, e.id AS emp_id, e.cnpj, e.razao_social, e.nome_fantasia,
            e.regime_tributario, e.municipio, e.uf, e.logradouro, e.numero, e.complemento,
            e.bairro, e.cep, e.codigo_municipio_ibge
     FROM empresa_socios s
     INNER JOIN empresas e ON e.id = s.empresa_id
     WHERE s.id = $1`,
    [socioId]
  );
  const row = res.rows[0];
  if (!row) return null;
  const socioDec = decryptSocioRow(row);
  const empDec = decryptSensitiveFields('empresas', {
    id: row.emp_id,
    cnpj: row.cnpj,
    razao_social: row.razao_social,
    nome_fantasia: row.nome_fantasia,
    regime_tributario: row.regime_tributario,
    municipio: row.municipio,
    uf: row.uf,
    logradouro: row.logradouro,
    numero: row.numero,
    complemento: row.complemento,
    bairro: row.bairro,
    cep: row.cep,
    codigo_municipio_ibge: row.codigo_municipio_ibge,
  });
  const empresa = {
    id: empDec.id,
    cnpj: empDec.cnpj,
    razao_social: empDec.razao_social,
    nome_fantasia: empDec.nome_fantasia,
    regime_tributario: empDec.regime_tributario,
    municipio: empDec.municipio,
    uf: empDec.uf,
    logradouro: empDec.logradouro,
    numero: empDec.numero,
    complemento: empDec.complemento,
    bairro: empDec.bairro,
    cep: empDec.cep,
    codigo_municipio_ibge: empDec.codigo_municipio_ibge,
  };
  const dto = rowToSocioDto(socioDec, empresa);
  dto.dados = mergeDadosEmpresa(dto.dados, empresa);
  if (!dto.matricula) dto.matricula = await proximaMatriculaLivre(empresa.id, socioId);
  if (!dto.codLotacao) dto.codLotacao = '1';
  if (!dto.ideTabRubr || dto.ideTabRubr === '1') dto.ideTabRubr = '0001';
  if (!dto.cbo) dto.cbo = '252105';
  if (!dto.nmCargo) dto.nmCargo = 'SOCIO ADMINISTRADOR';
  if (!dto.categoriaEsocial) dto.categoriaEsocial = '722';
  if (!dto.categoriaSefip) dto.categoriaSefip = '11';
  if (!dto.codRubrica) dto.codRubrica = '100';
  if (!dto.qualificacao) dto.qualificacao = 'Qualificado';
  if (!dto.dados.cad_ini) dto.dados.cad_ini = 'N';
  if (!dto.dados.pais_nascto) dto.dados.pais_nascto = '105';
  if (!dto.dados.pais_nac) dto.dados.pais_nac = '105';
  if (!dto.dados.est_civ) dto.dados.est_civ = '1';
  if (!dto.dados.grau_instr) dto.dados.grau_instr = '09';
  return ambienteDemo ? completarSocioDemo(dto) : dto;
}

function isAnamneseCompleta(dados) {
  const d = dados || {};
  return !!(d.prolabore_ja_recebeu && d.esocial_outro_contador);
}

async function atualizarSocio(socioId, userId, body) {
  const atual = await buscarSocio(socioId, userId);
  if (!atual) return null;

  const dados = normalizeDadosJson({ ...(atual.dados || {}), ...(body.dados || {}) });
  let proLabore = atual.proLaboreMensal;
  if (body.proLaboreMensal != null && body.proLaboreMensal !== '') {
    proLabore = Number(String(body.proLaboreMensal).replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(proLabore)) {
      const err = new Error('Pró-labore mensal inválido.');
      err.status = 400;
      throw err;
    }
  }

  const dataInicio = body.dataInicioEsocial != null && body.dataInicioEsocial !== ''
    ? toIsoDate(body.dataInicioEsocial)
    : toIsoDate(atual.dataInicioEsocial);

  if (body.matricula != null && String(body.matricula).trim() !== '') {
    const usadas = await matriculasDosOutrosSocios(atual.empresaId, socioId);
    if (usadas.has(String(body.matricula).trim())) {
      const err = new Error(`A matrícula ${String(body.matricula).trim()} já é de outro sócio desta empresa. Use ${await proximaMatriculaLivre(atual.empresaId, socioId)}.`);
      err.status = 409;
      throw err;
    }
  }

  const nomeGravar = body.nome ?? atual.nome;
  const cpfGravar = body.cpf ? onlyDigits(body.cpf).slice(0, 11) : atual.cpf;
  const nisGravar = body.nis ? onlyDigits(body.nis).slice(0, 11) : atual.nis || null;
  const encSocio = encryptSensitiveFields('empresa_socios', {
    nome: nomeGravar,
    cpf: cpfGravar,
    nis: nisGravar,
  });

  await pool.query(
    `UPDATE empresa_socios SET
      nome = COALESCE($1, nome),
      cpf = COALESCE($2, cpf),
      qualificacao = COALESCE($3, qualificacao),
      ativo_esocial = COALESCE($4, ativo_esocial),
      pro_labore_mensal = COALESCE($5, pro_labore_mensal),
      data_inicio_esocial = COALESCE($6, data_inicio_esocial),
      nis = COALESCE($7, nis),
      cbo = COALESCE($8, cbo),
      categoria_esocial = COALESCE($9, categoria_esocial),
      categoria_sefip = COALESCE($10, categoria_sefip),
      matricula = COALESCE($11, matricula),
      cod_rubrica = COALESCE($12, cod_rubrica),
      ide_tab_rubr = COALESCE($13, ide_tab_rubr),
      cod_lotacao = COALESCE($14, cod_lotacao),
      nm_cargo = COALESCE($15, nm_cargo),
      dados_json = $16::jsonb,
      atualizado_em = NOW()
     WHERE id = $17`,
    [
      encSocio.nome ?? nomeGravar,
      encSocio.cpf ?? cpfGravar,
      body.qualificacao ?? atual.qualificacao,
      body.ativoEsocial != null ? !!body.ativoEsocial : atual.ativoEsocial,
      proLabore,
      dataInicio,
      encSocio.nis ?? nisGravar,
      body.cbo ? onlyDigits(body.cbo).slice(0, 6) : atual.cbo || null,
      body.categoriaEsocial ?? atual.categoriaEsocial,
      body.categoriaSefip ?? atual.categoriaSefip,
      body.matricula != null ? body.matricula : (atual.matricula || null),
      body.codRubrica ?? atual.codRubrica,
      body.ideTabRubr != null ? body.ideTabRubr : (atual.ideTabRubr || '0001'),
      body.codLotacao != null ? body.codLotacao : (atual.codLotacao || '1'),
      body.nmCargo != null ? body.nmCargo : (atual.nmCargo || null),
      JSON.stringify(dados),
      socioId,
    ]
  );

  return buscarSocio(socioId, userId);
}

/**
 * Resolve se a CPP patronal (20%) incide sobre o pró-labore desta empresa.
 * LP/LR → sempre; Simples → só Anexo IV (busca os anexos pelos CNAEs); MEI → nunca.
 */
async function resolverPatronalProlabore(socio, userId) {
  const regime = socio?.regime || '';
  let anexos = [];
  if (isSimplesNacional(regime)) {
    try {
      const empresa = await empresasService.buscarPorId(socio.empresaId, userId);
      if (empresa) {
        // require tardio evita ciclo de dependência com quadro.service
        const quadroService = require('../../services/quadro.service');
        anexos = await quadroService.getAnexosFromEmpresa(empresa);

        // Override §5º-C: advocacia/vigilância/limpeza/construção são Anexo IV por lei,
        // mesmo que a tabela de CNAE classifique como III/V (fator R). Garante a CPP à parte.
        const codigos = [];
        if (empresa.cnae_fiscal) codigos.push(empresa.cnae_fiscal);
        if (Array.isArray(empresa.cnaes_secundarios)) {
          empresa.cnaes_secundarios.forEach((c) => codigos.push(c?.codigo || c));
        }
        if (codigos.some((c) => cnaeServicoAnexoIV(c)) && !anexos.includes('IV')) {
          anexos = [...anexos, 'IV'];
        }
      }
    } catch (_e) {
      anexos = []; // sem anexos → helper decide pelo regime (Simples sem Anexo IV = não recolhe)
    }
  }
  return regimeIncluiPatronal({ regime, anexos });
}

async function getProlaboreMes(socioId, userId, competencia) {
  const comp = parseCompetencia(competencia);
  if (!comp) {
    const err = new Error('Competência inválida (use AAAA-MM).');
    err.status = 400;
    throw err;
  }
  const socio = await buscarSocio(socioId, userId);
  if (!socio) return null;

  const res = await pool.query(
    `SELECT * FROM empresa_prolabore_mensal WHERE socio_id = $1 AND competencia = $2`,
    [socioId, comp]
  );
  let row = res.rows[0];
  if (!row) {
    const valor = socio.proLaboreMensal || 0;
    const ins = await pool.query(
      `INSERT INTO empresa_prolabore_mensal (empresa_id, socio_id, competencia, valor, status, etapa_atual)
       VALUES ($1,$2,$3,$4,'rascunho',1) RETURNING *`,
      [socio.empresaId, socioId, comp, valor || null]
    );
    row = ins.rows[0];
  }

  const patronal = await resolverPatronalProlabore(socio, userId);

  const valorNum = row.valor != null ? Number(row.valor) : (socio.proLaboreMensal || 0);
  const inssSocioNum = row.inss_socio != null ? Number(row.inss_socio) : null;
  const baseIrrf = inssSocioNum != null ? Math.max(0, valorNum - inssSocioNum) : valorNum;
  const irrfDet = detalharIrrf(baseIrrf, valorNum);

  return {
    socio,
    competencia: comp,
    prolabore: {
      id: row.id,
      valor: row.valor != null ? Number(row.valor) : socio.proLaboreMensal,
      inssSocio: inssSocioNum,
      inssPatronal: row.inss_patronal != null ? Number(row.inss_patronal) : null,
      irrf: row.irrf != null ? Number(row.irrf) : null,
      liquido: row.liquido != null ? Number(row.liquido) : null,
      status: row.status,
      etapaAtual: row.etapa_atual,
      protocolo: row.protocolo,
      recibo: row.recibo,
      observacao: row.observacao,
      dataPagamento: toIsoDate(row.data_pagamento),
      dataPagamentoSugerida: dataPagamentoPadrao(comp),
      ideDmDev: row.ide_dm_dev || '1',
      patronal,
      baseIrrf: Math.round(baseIrrf * 100) / 100,
      faixaIrrf: irrfDet.faixaIrrf,
      aliqIrrf: irrfDet.aliqIrrf,
      regraIrrf: irrfDet.regraIrrf,
      redutorIrrf: irrfDet.redutorIrrf,
      irrfTabela: IRRF_TABELA,
    },
  };
}

async function calcularProlaboreMes(socioId, userId, competencia, valorInformado) {
  const ctx = await getProlaboreMes(socioId, userId, competencia);
  if (!ctx) return null;

  const valor = valorInformado != null ? valorInformado : ctx.prolabore.valor;
  const patronal = ctx.prolabore.patronal || await resolverPatronalProlabore(ctx.socio, userId);
  const calc = calcularProlabore(valor, { temPatronal: patronal.incide });
  const dataPgto = dataPagamentoPadrao(competencia);

  await pool.query(
    `UPDATE empresa_prolabore_mensal SET
      valor = $1, inss_socio = $2, inss_patronal = $3, irrf = $4, liquido = $5,
      data_pagamento = $7,
      status = 'calculado', etapa_atual = GREATEST(etapa_atual, 2), atualizado_em = NOW()
     WHERE id = $6`,
    [calc.valor, calc.inssSocio, calc.inssPatronal, calc.irrf, calc.liquido, ctx.prolabore.id, dataPgto]
  );

  return getProlaboreMes(socioId, userId, competencia);
}

async function avancarEtapaProlabore(socioId, userId, competencia, { etapa, status, protocolo, observacao }) {
  const ctx = await getProlaboreMes(socioId, userId, competencia);
  if (!ctx) return null;

  const novaEtapa = etapa != null ? Number(etapa) : ctx.prolabore.etapaAtual + 1;
  const novoStatus = status || ctx.prolabore.status;

  await pool.query(
    `UPDATE empresa_prolabore_mensal SET
      etapa_atual = $1, status = $2,
      protocolo = COALESCE($3, protocolo),
      observacao = COALESCE($4, observacao),
      atualizado_em = NOW()
     WHERE id = $5`,
    [novaEtapa, novoStatus, protocolo || null, observacao || null, ctx.prolabore.id]
  );

  return getProlaboreMes(socioId, userId, competencia);
}

function situacaoProlaboreLabel(status, recibo) {
  const mock = recibo && String(recibo).startsWith('MOCK');
  if (status === 'fechado_receita') return mock ? 'Encerrado (sandbox)' : 'Encerrado';
  if (status === 'calculado') return 'Calculado';
  if (status === 'transmitido') return 'Transmitido';
  if (status === 'erro') return 'Erro';
  return 'Pendente';
}

function origemProlabore(recibo, protocolo, ecacOrigem) {
  if (ecacOrigem && ecacOrigem !== '—') return ecacOrigem;
  const r = String(recibo || '');
  const p = String(protocolo || '');
  if (r.startsWith('MOCK') || p.startsWith('MOCK')) return 'Simulado';
  if (r && !r.startsWith('MOCK')) return 'eSocial';
  return '—';
}

function situacaoProlaboreEcac(ecacItem, localStatus, recibo) {
  if (ecacItem?.temEsocial && ecacItem.situacaoDctf === 'ativa') {
    const mock = recibo && String(recibo).startsWith('MOCK');
    return {
      situacao: 'fechado_receita',
      situacaoLabel: mock ? 'Encerrado (sandbox)' : 'Encerrado (e-CAC)',
      encerrado: true,
    };
  }
  if (ecacItem?.situacaoDctf === 'em_andamento') {
    return {
      situacao: localStatus || 'pendente',
      situacaoLabel: 'Em andamento (DCTFWeb)',
      encerrado: false,
    };
  }
  return {
    situacao: localStatus || 'pendente',
    situacaoLabel: situacaoProlaboreLabel(localStatus || 'pendente', recibo),
    encerrado: localStatus === 'fechado_receita',
  };
}

/** Lista DCTFWeb no e-CAC (Serpro) — só declarações com eSocial (pró-labore/folha).
 * Meses só-MIT ficam na aba Lucro Presumido / MIT, igual a lista "Apurações MIT". */
async function listarProlaboreHistoricoEmpresa(userId, empresaId, ano) {
  const y = Number(ano);
  if (!Number.isFinite(y) || y < 2000 || y > 2100) {
    const err = new Error('Ano inválido.');
    err.status = 400;
    throw err;
  }

  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) {
    const err = new Error(
      'Consulta indisponível — configure certificado Serpro e procuração e-CAC (00103).'
    );
    err.status = 503;
    throw err;
  }

  const res = await integraContador.listarIndiceDctfEcacAno(empresa.cnpj, y);
  const todas = res.declaracoes || [];
  // Só meses com eSocial; débito exibido = folha/pró-labore (não soma MIT/PIS/COFINS).
  const declaracoes = todas
    .filter((d) => d.temEsocial)
    .map((d) => {
      const debitoFolha = d.debitoEsocial != null ? Number(d.debitoEsocial) : null;
      return {
        ...d,
        debitoTotalDctf: d.debitoApurado != null ? Number(d.debitoApurado) : null,
        debitoApurado: debitoFolha != null ? debitoFolha : d.debitoApurado,
        debitoEsocial: debitoFolha,
      };
    });

  return {
    empresaId,
    cnpj: empresa.cnpj,
    ano: y,
    declaracoes,
    mock: !!res.mock,
    consultadoEm: res.consultadoEm,
  };
}

module.exports = {
  competenciaAtual,
  listarSociosCarteira,
  buscarSocio,
  atualizarSocio,
  getProlaboreMes,
  calcularProlaboreMes,
  avancarEtapaProlabore,
  listarProlaboreHistoricoEmpresa,
  isAnamneseCompleta,
  dataPagamentoPadrao,
  toIsoDate,
};
