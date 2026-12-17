/**
 * Gerador XML e-Social — pró-labore LP (S-1.3 v_01_03_00).
 * Calibrado com eventos aceitos pela Receita (set/2025–fev/2026).
 */
const { gerarIdEvento } = require('./esocial-xml-sign.service');
const { calcularProlabore, TETO_INSS_2026 } = require('./esocial-prolabore-calc.service');

const VER_PROC = 'v_S_01_03_00';
const QTD_RUBR_PROLABORE = '220.00';

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function cnpjRaiz(cnpj) {
  return onlyDigits(cnpj).slice(0, 8);
}

function nrInscEstab(cnpj) {
  const d = onlyDigits(cnpj);
  return (d.length >= 14 ? d.slice(0, 14) : d.padEnd(14, '0'));
}

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function perApurFromComp(competencia) {
  const m = String(competencia || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) throw new Error('Competência inválida (use AAAA-MM).');
  return `${m[1]}-${m[2]}`;
}

function perApurFromDate(isoDate) {
  const s = String(isoDate || '').slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})/);
  if (!m) throw new Error('Data de pagamento inválida.');
  return `${m[1]}-${m[2]}`;
}

function padIdeTabRubr(v) {
  return String(v || '1').replace(/\D/g, '').padStart(4, '0').slice(-4);
}

function gerarIdeDmDev(competencia, matricula = '1') {
  const m = String(competencia || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return `MENSAL-${matricula}`;
  return `${m[2]}${m[1]}-MENSAL-${matricula}`;
}

function inssSegurado11(valorBruto) {
  const base = Math.min(Number(valorBruto) || 0, TETO_INSS_2026);
  return round2(base * 0.11);
}

function ideEventoBase(ctx, extra = '') {
  return `<ideEvento><tpAmb>${ctx.tpAmb || 2}</tpAmb><procEmi>1</procEmi><verProc>${VER_PROC}</verProc>${extra}</ideEvento>`;
}

function ideEmpregador(cnpj) {
  return `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>${cnpjRaiz(cnpj)}</nrInsc></ideEmpregador>`;
}

/**
 * NT S-1.3 nº 07/2026 (produção em 23/11/2026): {indOptRegEletron} "deixará de ser
 * informado" no S-1000; o eSocial passou a rejeitar o campo preenchido ("O campo não pode ser
 * preenchido: Opção pelo Registro Eletrônico de Empregados"). A opção não tem efeito desde
 * 02/01/2026 (registro exclusivamente eletrônico — MOS S-1.3, item 12.1). Período anterior
 * ainda leva o campo.
 */
function tagIndOptRegEletron(iniValid, valor) {
  if (String(iniValid || '') >= '2026-01') return '';
  return `          <indOptRegEletron>${valor ?? 0}</indOptRegEletron>\n`;
}

/** Valor de opção do leiaute; fora da lista cai no padrão (primeiro item). */
function opcao(valor, permitidos) {
  const v = valor == null ? '' : String(valor);
  return permitidos.includes(v) ? v : permitidos[0];
}

/**
 * S-1005 {aliqGilrat/fap}: obrigatório quando o estabelecimento não está na tabela FAP
 * (erro 1801). Sem FAP informado o grupo não vai e o eSocial usa o FAP da base.
 */
function blocoAliqGilrat(fap) {
  const n = Number(String(fap ?? '').replace(',', '.'));
  if (!String(fap ?? '').trim() || !Number.isFinite(n) || n < 0.5 || n > 2) return '';
  return `          <aliqGilrat><fap>${n.toFixed(4)}</fap></aliqGilrat>\n`;
}

function gerarS1000(ctx) {
  const { cnpj, iniValid = '2026-05', classTrib = '99' } = ctx;
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtInfoEmpregador/v_S_01_03_00">
  <evtInfoEmpregador Id="${id}">
    ${ideEventoBase(ctx)}
    ${ideEmpregador(cnpj)}
    <infoEmpregador>
      <inclusao>
        <idePeriodo><iniValid>${iniValid}</iniValid></idePeriodo>
        <infoCadastro>
          <classTrib>${classTrib}</classTrib>
          <indCoop>${opcao(ctx.indCoop, ['0', '1', '2', '3'])}</indCoop>
          <indConstr>${opcao(ctx.indConstr, ['0', '1'])}</indConstr>
          <indDesFolha>${opcao(ctx.indDesFolha, ['0', '1', '2'])}</indDesFolha>
${ctx.indPorte === 'S' ? '          <indPorte>S</indPorte>\n' : ''}${tagIndOptRegEletron(iniValid, ctx.indOptRegEletron)}        </infoCadastro>
      </inclusao>
    </infoEmpregador>
  </evtInfoEmpregador>
</eSocial>`;
}

function gerarS1005(ctx) {
  const { cnpj, iniValid = '2026-05', cnaePrep = '7111100' } = ctx;
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const estab = nrInscEstab(cnpj);
  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTabEstab/v_S_01_03_00">
  <evtTabEstab Id="${id}">
    ${ideEventoBase(ctx)}
    ${ideEmpregador(cnpj)}
    <infoEstab>
      <inclusao>
        <ideEstab><tpInsc>1</tpInsc><nrInsc>${estab}</nrInsc><iniValid>${iniValid}</iniValid></ideEstab>
        <dadosEstab>
          <cnaePrep>${onlyDigits(cnaePrep).padStart(7, '0').slice(0, 7)}</cnaePrep>
${blocoAliqGilrat(ctx.fap)}        </dadosEstab>
      </inclusao>
    </infoEstab>
  </evtTabEstab>
</eSocial>`;
}

function gerarS1010Prolabore(ctx) {
  const { cnpj, codRubr = '100', ideTabRubr = '0001', iniValid = '2026-05' } = ctx;
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const tab = padIdeTabRubr(ideTabRubr);
  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTabRubrica/v_S_01_03_00">
  <evtTabRubrica Id="${id}">
    ${ideEventoBase(ctx)}
    ${ideEmpregador(cnpj)}
    <infoRubrica>
      <inclusao>
        <ideRubrica><codRubr>${esc(codRubr)}</codRubr><ideTabRubr>${tab}</ideTabRubr><iniValid>${iniValid}</iniValid></ideRubrica>
        <dadosRubrica>
          <dscRubr>PROLABORE</dscRubr>
          <natRubr>3508</natRubr>
          <tpRubr>1</tpRubr>
          <codIncCP>11</codIncCP>
          <codIncIRRF>11</codIncIRRF>
          <codIncFGTS>00</codIncFGTS>
          <codIncPisPasep>00</codIncPisPasep>
        </dadosRubrica>
      </inclusao>
    </infoRubrica>
  </evtTabRubrica>
</eSocial>`;
}

/** Rubrica 843 — desconto INSS segurado 11% (Domínio chama "INSS EMPREGADOR") */
function gerarS1010InssDesconto(ctx) {
  const { cnpj, iniValid = '2026-05', ideTabRubr = '0001' } = ctx;
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const tab = padIdeTabRubr(ideTabRubr);
  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTabRubrica/v_S_01_03_00">
  <evtTabRubrica Id="${id}">
    ${ideEventoBase(ctx)}
    ${ideEmpregador(cnpj)}
    <infoRubrica>
      <inclusao>
        <ideRubrica><codRubr>843</codRubr><ideTabRubr>${tab}</ideTabRubr><iniValid>${iniValid}</iniValid></ideRubrica>
        <dadosRubrica>
          <dscRubr>INSS EMPREGADOR</dscRubr>
          <natRubr>9201</natRubr>
          <tpRubr>2</tpRubr>
          <codIncCP>31</codIncCP>
          <codIncIRRF>41</codIncIRRF>
          <codIncFGTS>00</codIncFGTS>
          <codIncPisPasep>00</codIncPisPasep>
        </dadosRubrica>
      </inclusao>
    </infoRubrica>
  </evtTabRubrica>
</eSocial>`;
}

function gerarS1010(ctx) {
  return gerarS1010Prolabore(ctx);
}

function gerarS1020(ctx) {
  // codTercs deve ser compatível com o FPAS na Tabela 4 do e-Social (erro 247 se não for).
  // FPAS 515 (empresas em geral) + serviços = 0115. O valor do cadastro da empresa
  // (cfg.codTercs) prevalece; 0115 só entra quando o cadastro não informa.
  const { cnpj, codLotacao = '1', iniValid = '2026-05', fpas = '515', codTercs = '0115' } = ctx;
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTabLotacao/v_S_01_03_00">
  <evtTabLotacao Id="${id}">
    ${ideEventoBase(ctx)}
    ${ideEmpregador(cnpj)}
    <infoLotacao>
      <inclusao>
        <ideLotacao><codLotacao>${esc(codLotacao)}</codLotacao><iniValid>${iniValid}</iniValid></ideLotacao>
        <dadosLotacao>
          <tpLotacao>01</tpLotacao>
          <fpasLotacao><fpas>${fpas}</fpas><codTercs>${codTercs}</codTercs></fpasLotacao>
        </dadosLotacao>
      </inclusao>
    </infoLotacao>
  </evtTabLotacao>
</eSocial>`;
}

function blocoEndereco(dados) {
  if (!dados?.logradouro && !dados?.cep) return '';
  return `<endereco><brasil>
          <dscLograd>${esc(dados.logradouro || 'NAO INFORMADO')}</dscLograd>
          <nrLograd>${esc(dados.numero || 'S/N')}</nrLograd>
          ${dados.complemento ? `<complemento>${esc(dados.complemento)}</complemento>` : ''}
          <bairro>${esc(dados.bairro || 'CENTRO')}</bairro>
          <cep>${onlyDigits(dados.cep).padStart(8, '0').slice(0, 8)}</cep>
          <codMunic>${onlyDigits(dados.cod_munic).padStart(7, '0').slice(0, 7)}</codMunic>
          <uf>${esc((dados.uf || 'SP').slice(0, 2).toUpperCase())}</uf>
        </brasil></endereco>`;
}

function blocoContato(dados) {
  if (!dados?.fone && !dados?.email) return '';
  let s = '<contato>';
  if (dados.fone) s += `<fonePrinc>${onlyDigits(dados.fone).slice(0, 13)}</fonePrinc>`;
  if (dados.email) s += `<emailPrinc>${esc(dados.email)}</emailPrinc>`;
  s += '</contato>';
  return s;
}

function gerarS2300(ctx) {
  const {
    cnpj, cpf, nome, matricula = '1', categoriaEsocial = '722',
    dataInicio, cbo, nmCargo, valor, cadIni = 'N', dados = {},
  } = ctx;
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const estab = nrInscEstab(cnpj);
  const dtInicio = String(dataInicio || '').slice(0, 10);
  const vrSal = Number(valor || 0).toFixed(2);
  const dtNascto = String(dados.dt_nascimento || '').slice(0, 10);
  const sexo = esc(dados.sexo || 'M');
  const racaCor = esc(dados.raca_cor || '1');
  const estCiv = esc(dados.est_civ || '1');
  const grauInstr = esc(dados.grau_instr || '09');
  const cargo = esc(nmCargo || 'SOCIO ADMINISTRADOR');
  const cboCargo = onlyDigits(cbo || '252105').padStart(6, '0').slice(0, 6);

  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTSVInicio/v_S_01_03_00">
  <evtTSVInicio Id="${id}">
    <ideEvento><indRetif>1</indRetif><tpAmb>${ctx.tpAmb || 2}</tpAmb><procEmi>1</procEmi><verProc>${VER_PROC}</verProc></ideEvento>
    ${ideEmpregador(cnpj)}
    <trabalhador>
      <cpfTrab>${onlyDigits(cpf)}</cpfTrab>
      <nmTrab>${esc(nome)}</nmTrab>
      <sexo>${sexo}</sexo>
      <racaCor>${racaCor}</racaCor>
      <estCiv>${estCiv}</estCiv>
      <grauInstr>${grauInstr}</grauInstr>
      <nascimento>
        <dtNascto>${dtNascto}</dtNascto>
        <paisNascto>${dados.pais_nascto || '105'}</paisNascto>
        <paisNac>${dados.pais_nac || '105'}</paisNac>
      </nascimento>
      ${blocoEndereco(dados)}
      ${blocoContato(dados)}
    </trabalhador>
    <infoTSVInicio>
      <cadIni>${cadIni}</cadIni>
      <matricula>${esc(matricula)}</matricula>
      <codCateg>${categoriaEsocial}</codCateg>
      <dtInicio>${dtInicio}</dtInicio>
      <infoComplementares>
        <cargoFuncao><nmCargo>${cargo}</nmCargo><CBOCargo>${cboCargo}</CBOCargo></cargoFuncao>
        <remuneracao><vrSalFx>${vrSal}</vrSalFx><undSalFixo>5</undSalFixo></remuneracao>
        <localTrabGeral><tpInsc>1</tpInsc><nrInsc>${estab}</nrInsc></localTrabGeral>
      </infoComplementares>
    </infoTSVInicio>
  </evtTSVInicio>
</eSocial>`;
}

function gerarS1200(ctx) {
  const {
    cnpj, cpf, matricula, categoriaEsocial = '722', codRubr, ideTabRubr,
    codLotacao, valor, competencia, ideDmDev,
  } = ctx;
  const perApur = perApurFromComp(competencia);
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const vBruto = round2(valor);
  const vInss = inssSegurado11(vBruto);
  const dmDev = ideDmDev || gerarIdeDmDev(competencia, matricula);
  const estab = nrInscEstab(cnpj);
  const tab = padIdeTabRubr(ideTabRubr);

  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtRemun/v_S_01_03_00">
  <evtRemun Id="${id}">
    <ideEvento><indRetif>1</indRetif><indApuracao>1</indApuracao><perApur>${perApur}</perApur><tpAmb>${ctx.tpAmb || 2}</tpAmb><procEmi>1</procEmi><verProc>${VER_PROC}</verProc></ideEvento>
    ${ideEmpregador(cnpj)}
    <ideTrabalhador><cpfTrab>${onlyDigits(cpf)}</cpfTrab></ideTrabalhador>
    <dmDev>
      <ideDmDev>${esc(dmDev)}</ideDmDev>
      <codCateg>${categoriaEsocial}</codCateg>
      <infoPerApur>
        <ideEstabLot>
          <tpInsc>1</tpInsc><nrInsc>${estab}</nrInsc>
          <codLotacao>${esc(codLotacao)}</codLotacao>
          <remunPerApur>
            <matricula>${esc(matricula)}</matricula>
            <itensRemun>
              <codRubr>${esc(codRubr)}</codRubr>
              <ideTabRubr>${tab}</ideTabRubr>
              <qtdRubr>${QTD_RUBR_PROLABORE}</qtdRubr>
              <vrRubr>${vBruto.toFixed(2)}</vrRubr>
              <indApurIR>0</indApurIR>
            </itensRemun>
            <itensRemun>
              <codRubr>843</codRubr>
              <ideTabRubr>${tab}</ideTabRubr>
              <vrRubr>${vInss.toFixed(2)}</vrRubr>
              <indApurIR>0</indApurIR>
            </itensRemun>
          </remunPerApur>
        </ideEstabLot>
      </infoPerApur>
    </dmDev>
  </evtRemun>
</eSocial>`;
}

function gerarS1210(ctx) {
  const {
    cnpj, cpf, competencia, dataPagamento, valor, liquido, ideDmDev,
  } = ctx;
  if (!dataPagamento) throw new Error('Data de pagamento obrigatória para S-1210.');
  const perApurPgto = perApurFromDate(dataPagamento);
  const perRef = perApurFromComp(competencia);
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const dmDev = ideDmDev || gerarIdeDmDev(competencia, ctx.matricula);
  const bruto = round2(valor);
  const inss = inssSegurado11(bruto);
  const vLiq = liquido != null ? round2(liquido) : round2(bruto - inss);

  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtPgtos/v_S_01_03_00">
  <evtPgtos Id="${id}">
    <ideEvento><indRetif>1</indRetif><perApur>${perApurPgto}</perApur><tpAmb>${ctx.tpAmb || 2}</tpAmb><procEmi>1</procEmi><verProc>${VER_PROC}</verProc></ideEvento>
    ${ideEmpregador(cnpj)}
    <ideBenef>
      <cpfBenef>${onlyDigits(cpf)}</cpfBenef>
      <infoPgto>
        <dtPgto>${String(dataPagamento).slice(0, 10)}</dtPgto>
        <tpPgto>1</tpPgto>
        <perRef>${perRef}</perRef>
        <ideDmDev>${esc(dmDev)}</ideDmDev>
        <vrLiq>${vLiq.toFixed(2)}</vrLiq>
      </infoPgto>
    </ideBenef>
  </evtPgtos>
</eSocial>`;
}

function gerarS1299(ctx) {
  const {
    cnpj, competencia, semMovimento = false, tevePagamentoMes = true, transDctfWeb = true,
  } = ctx;
  const perApur = perApurFromComp(competencia);
  const id = gerarIdEvento(1, cnpjRaiz(cnpj));
  const transFlag = transDctfWeb !== false ? 'S' : 'N';

  let evtRemun = 'N';
  let evtPgtos = 'N';
  if (!semMovimento) {
    evtRemun = 'S';
    evtPgtos = tevePagamentoMes ? 'S' : 'N';
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtFechaEvPer/v_S_01_03_00">
  <evtFechaEvPer Id="${id}">
    <ideEvento><indApuracao>1</indApuracao><perApur>${perApur}</perApur><tpAmb>${ctx.tpAmb || 2}</tpAmb><procEmi>1</procEmi><verProc>${VER_PROC}</verProc></ideEvento>
    ${ideEmpregador(cnpj)}
    <infoFech>
      <evtRemun>${evtRemun}</evtRemun>
      <evtPgtos>${evtPgtos}</evtPgtos>
      <evtComProd>N</evtComProd>
      <evtContratAvNP>N</evtContratAvNP>
      <evtInfoComplPer>N</evtInfoComplPer>
      <transDCTFWeb>${transFlag}</transDCTFWeb>
      <naoValid>N</naoValid>
    </infoFech>
  </evtFechaEvPer>
</eSocial>`;
}

const GERADORES = {
  s1000: gerarS1000,
  s1005: gerarS1005,
  s1010: gerarS1010,
  s1010_inss: gerarS1010InssDesconto,
  s1020: gerarS1020,
  s2300: gerarS2300,
  l1_transmitir: (ctx) => [gerarS1200(ctx), gerarS1210(ctx)],
  s1200_transmitir: gerarS1200,
  s1210_transmitir: gerarS1210,
  l2_transmitir: gerarS1299,
};

function gerarXmlPasso(passoId, ctx) {
  const gen = GERADORES[passoId];
  if (!gen) {
    const err = new Error(`Gerador XML não implementado para passo: ${passoId}`);
    err.status = 501;
    throw err;
  }
  return gen(ctx);
}

module.exports = {
  tagIndOptRegEletron,
  gerarXmlPasso,
  gerarS1000,
  gerarS1005,
  gerarS1010,
  gerarS1010Prolabore,
  gerarS1010InssDesconto,
  gerarS1010InssPatronal: gerarS1010InssDesconto,
  padIdeTabRubr,
  gerarIdeDmDev,
  gerarS1020,
  gerarS2300,
  gerarS1200,
  gerarS1210,
  gerarS1299,
  cnpjRaiz,
  inssSegurado11,
};
