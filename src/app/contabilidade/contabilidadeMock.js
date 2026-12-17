/**
 * Dados mock — módulo contabilidade (substituir por API).
 * Pipeline mensal: extrato → classificar → lançar → conciliar → fechar balancete.
 */

export const PIPELINE_ETAPAS = [
  { id: 'extrato', label: 'Extrato importado', ordem: 1 },
  { id: 'classificar', label: 'Movimentos classificados', ordem: 2 },
  { id: 'lancar', label: 'Lançamentos no razão', ordem: 3 },
  { id: 'conciliar', label: 'Conciliação bancária', ordem: 4 },
  { id: 'fechar', label: 'Balancete fechado', ordem: 5 },
];

/** Status por empresa/ano/mês — chave `${empresaId}-${ano}-${mes}` */
const MESES_MOCK = {
  '23-2026-1': { etapas: ['extrato', 'classificar', 'lancar', 'conciliar', 'fechar'], fechadoEm: '2026-02-18' },
  '23-2026-2': { etapas: ['extrato', 'classificar', 'lancar', 'conciliar', 'fechar'], fechadoEm: '2026-03-20' },
  '23-2026-3': { etapas: ['extrato', 'classificar', 'lancar', 'conciliar', 'fechar'], fechadoEm: '2026-04-22' },
  '23-2026-4': { etapas: ['extrato', 'classificar', 'lancar'], fechadoEm: null },
  '23-2026-5': { etapas: ['extrato'], fechadoEm: null },
  '22-2026-5': { etapas: ['extrato', 'classificar'], fechadoEm: null },
};

const ULTIMOS_LANCAMENTOS = {
  23: [
    { data: '2026-05-24', historico: 'Pix recebido — Hotmart', debito: '1.1.1.01 Banco PagSeguro', credito: '3.1.1.01 Receita serviços', valor: 4200 },
    { data: '2026-05-24', historico: 'QR Code Pix — Receita Federal', debito: '2.1.3.01 DAS a recolher', credito: '1.1.1.01 Banco PagSeguro', valor: 1500 },
    { data: '2026-05-20', historico: 'Tarifa bancária', debito: '4.2.1.01 Desp. bancárias', credito: '1.1.1.01 Banco PagSeguro', valor: 12.9 },
    { data: '2026-05-15', historico: 'Pix enviado — fornecedor', debito: '4.1.2.01 Desp. operacionais', credito: '1.1.1.01 Banco PagSeguro', valor: 850 },
  ],
  22: [
    { data: '2026-05-10', historico: 'Receita serviços — NFS-e 142', debito: '1.1.1.01 Banco', credito: '3.1.1.01 Receita', valor: 6800 },
  ],
};

const CONTAS_BANCO = {
  23: [{ banco: '290 PagSeguro', conta: '00000-0', saldo: 1500 }],
  22: [{ banco: '341 Itaú', conta: '12345-6', saldo: 45200 }],
};

export function getMesContabil(empresaId, ano, mes) {
  const key = `${empresaId}-${ano}-${mes}`;
  return MESES_MOCK[key] || { etapas: [], fechadoEm: null };
}

export function mesesStatusAno(empresaId, ano, refMes) {
  const hoje = new Date();
  const anoAtual = hoje.getFullYear();
  const mesAtual = hoje.getMonth() + 1;
  return Array.from({ length: 12 }, (_, i) => {
    const mes = i + 1;
    const st = getMesContabil(empresaId, ano, mes);
    const fechado = st.etapas.includes('fechar');
    if (ano < anoAtual || (ano === anoAtual && mes < mesAtual - 1)) {
      if (!fechado && st.etapas.length === 0) return 'atraso';
      if (!fechado) return 'atraso';
      return 'ok';
    }
    if (ano === anoAtual && mes === refMes) return fechado ? 'ok' : 'atual';
    if (fechado) return 'ok';
    if (st.etapas.length > 0) return 'atual';
    return 'futuro';
  });
}

export function contarPendencias(empresaId, ano, refMes) {
  let n = 0;
  for (let m = 1; m <= refMes; m += 1) {
    const st = getMesContabil(empresaId, ano, m);
    if (!st.etapas.includes('fechar')) n += 1;
  }
  return n;
}

export function getUltimosLancamentos(empresaId) {
  return ULTIMOS_LANCAMENTOS[empresaId] || ULTIMOS_LANCAMENTOS[23] || [];
}

export function getContasBanco(empresaId) {
  return CONTAS_BANCO[empresaId] || [];
}

export function getPlanoContasMock() {
  return [
    { codigo: '1', nome: 'ATIVO', analitica: false },
    { codigo: '1.1.1.01', nome: 'Banco conta movimento', analitica: true },
    { codigo: '1.1.2.01', nome: 'Aplicações financeiras', analitica: true },
    { codigo: '2', nome: 'PASSIVO', analitica: false },
    { codigo: '2.1.3.01', nome: 'DAS / impostos a recolher', analitica: true },
    { codigo: '3', nome: 'RECEITAS', analitica: false },
    { codigo: '3.1.1.01', nome: 'Receita de serviços', analitica: true },
    { codigo: '4', nome: 'DESPESAS', analitica: false },
    { codigo: '4.1.2.01', nome: 'Despesas operacionais', analitica: true },
    { codigo: '4.2.1.01', nome: 'Despesas bancárias', analitica: true },
  ];
}

export function getBalanceteMock() {
  return [
    { conta: '1.1.1.01 Banco', debito: 100000, credito: 85000, saldo: 15000 },
    { conta: '3.1.1.01 Receita', debito: 0, credito: 100000, saldo: -100000 },
    { conta: '4.1.2.01 Desp. operacionais', debito: 10000, credito: 0, saldo: 10000 },
    { conta: '2.1.3.01 Impostos a recolher', debito: 1500, credito: 0, saldo: 1500 },
  ];
}

export function getDreMock() {
  return [
    { linha: 'Receita bruta', valor: 100000 },
    { linha: '(-) Deduções', valor: 0 },
    { linha: 'Receita líquida', valor: 100000, destaque: true },
    { linha: '(-) Despesas operacionais', valor: 10000 },
    { linha: '(-) Despesas tributárias', valor: 1500 },
    { linha: 'Resultado do período', valor: 88500, destaque: true },
  ];
}
