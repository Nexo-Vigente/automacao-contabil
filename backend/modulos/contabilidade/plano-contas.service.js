/**
 * Plano de contas — referencial SPED oficial (U100) + extensões por cliente.
 * Sintéticas copiadas do referencial; analíticas criadas sob demanda com referencial_codigo obrigatório.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const { assertEmpresa } = require('./contabilidade.helpers');
const { SPED_REF, BANCOS_FEBRABAN, REGRAS_PADRAO } = require('./sped-referencial.constants');
const { decryptSensitiveFields, decryptSocioRow } = require('../../utils/encryptFields');

const JSON_REFERENCIAL = path.join(__dirname, '..', '..', 'data', 'contabilidade', 'plano_referencial_sped.json');

function carregarJsonReferencial() {
  return JSON.parse(fs.readFileSync(JSON_REFERENCIAL, 'utf8'));
}

function shapeConta(row) {
  if (!row) return null;
  return {
    id: row.id,
    codigo: row.codigo,
    descricao: row.descricao,
    nome: row.descricao,
    tipo: row.tipo,
    nivel: row.nivel,
    analitica: row.analitica,
    paiId: row.pai_id,
    referencialCodigo: row.referencial_codigo,
    origem: row.origem,
    slug: row.slug,
    ativo: row.ativo,
  };
}

function nivelCodigo(codigo) {
  return codigo.split('.').length;
}

async function temPlanoEmpresa(empresaId) {
  const r = await pool.query(
    'SELECT 1 FROM empresa_plano_conta WHERE empresa_id = $1 LIMIT 1',
    [empresaId]
  );
  return r.rowCount > 0;
}

async function buscarReferencial(codigo, client = pool) {
  const r = await client.query(
    'SELECT * FROM plano_contas_referencial WHERE codigo = $1',
    [codigo]
  );
  return r.rows[0] || null;
}

async function buscarContaPorCodigo(empresaId, codigo, client = pool) {
  const r = await client.query(
    `SELECT * FROM empresa_plano_conta
     WHERE empresa_id = $1 AND codigo = $2 AND ativo = true`,
    [empresaId, codigo]
  );
  return r.rows[0] || null;
}

async function buscarContaPorSlug(empresaId, slug, client = pool) {
  const r = await client.query(
    `SELECT * FROM empresa_plano_conta
     WHERE empresa_id = $1 AND slug = $2 AND ativo = true`,
    [empresaId, slug]
  );
  return r.rows[0] || null;
}

async function buscarPaiEmpresa(empresaId, referencialCodigo, client = pool) {
  const ref = await buscarReferencial(referencialCodigo, client);
  if (!ref) throw new Error(`Conta referencial ${referencialCodigo} não encontrada no SPED.`);

  const paiRef = ref.pai_codigo;
  if (!paiRef) return null;

  const paiEmpresa = await buscarContaPorCodigo(empresaId, paiRef, client);
  if (paiEmpresa) return paiEmpresa.id;

  const paiRefRow = await buscarReferencial(paiRef, client);
  if (paiRefRow && !paiRefRow.analitica) {
    const r = await client.query(
      `SELECT id FROM empresa_plano_conta
       WHERE empresa_id = $1 AND codigo = $2 AND ativo = true`,
      [empresaId, paiRef]
    );
    if (r.rows[0]) return r.rows[0].id;
  }
  return null;
}

async function proximoCodigoExtensao(empresaId, referencialCodigo, client = pool) {
  const prefix = `${referencialCodigo}.`;
  const r = await client.query(
    `SELECT codigo FROM empresa_plano_conta
     WHERE empresa_id = $1 AND codigo LIKE $2
     ORDER BY codigo`,
    [empresaId, `${prefix}%`]
  );
  return proximoCodigoFilhoDireto(
    referencialCodigo,
    r.rows.map((row) => row.codigo)
  );
}

/**
 * Calcula somente filhos diretos no formato `.0001`.
 *
 * Uma conta criada manualmente pode ter descendentes (`.0001.0001`). Esses
 * códigos não participam da sequência do referencial pai. Tratar o sufixo
 * inteiro como Number transformava `0001.0001` em ponto flutuante e produzia
 * códigos como `2.0000999999999998`, maiores que o VARCHAR(30).
 */
function proximoCodigoFilhoDireto(referencialCodigo, codigos = []) {
  const prefix = `${referencialCodigo}.`;
  const usados = codigos
    .map((codigo) => String(codigo || ''))
    .filter((codigo) => codigo.startsWith(prefix))
    .map((codigo) => codigo.slice(prefix.length))
    .filter((sufixo) => /^\d{4}$/.test(sufixo))
    .map(Number);
  const proximo = (usados.length ? Math.max(...usados) : 0) + 1;
  return `${referencialCodigo}.${String(proximo).padStart(4, '0')}`;
}

function ehContaBancariaDireta(codigo, referencialCodigo = SPED_REF.BANCO_MOVIMENTO) {
  const prefixo = `${referencialCodigo}.`;
  if (!String(codigo || '').startsWith(prefixo)) return false;
  return !String(codigo).slice(prefixo.length).includes('.');
}

function slugDeterministico(referencialCodigo, descricao) {
  const norm = String(descricao || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `auto:${String(referencialCodigo).replace(/\./g, '-')}:${norm || 'conta'}`;
}

async function ensureContaExtensao(empresaId, {
  referencialCodigo,
  descricao,
  slug,
  client = pool,
}) {
  if (!referencialCodigo) throw new Error('referencialCodigo é obrigatório.');
  const desc = String(descricao || '').trim();
  if (!desc) throw new Error('Descrição é obrigatória para conta analítica.');

  const slugFinal = slug || slugDeterministico(referencialCodigo, desc);

  if (slugFinal) {
    const existente = await buscarContaPorSlug(empresaId, slugFinal, client);
    if (existente) return shapeConta(existente);
  }

  const ref = await buscarReferencial(referencialCodigo, client);
  if (!ref || !ref.analitica) {
    throw new Error(`Referencial ${referencialCodigo} inválido ou não é analítico.`);
  }

  const paiRef = await ensureReferencialNoPlano(empresaId, referencialCodigo, client);

  // Duas integrações podem pedir a mesma extensão ao mesmo tempo. O UNIQUE de
  // (empresa_id, codigo) protege o dado; o retry transforma a corrida em
  // idempotência, sem deixar a mensagem técnica do PostgreSQL escapar.
  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    const codigo = await proximoCodigoExtensao(empresaId, referencialCodigo, client);
    try {
      const ins = await client.query(
        `INSERT INTO empresa_plano_conta
          (empresa_id, codigo, descricao, tipo, nivel, analitica, pai_id, referencial_codigo, origem, slug)
         VALUES ($1, $2, $3, $4, $5, true, $6, $7, 'extensao', $8)
         RETURNING *`,
        [empresaId, codigo, desc, ref.tipo, nivelCodigo(codigo), paiRef?.id || null, referencialCodigo, slugFinal]
      );
      return shapeConta(ins.rows[0]);
    } catch (err) {
      if (err?.code !== '23505') throw err;
      const criadaEmParalelo = slugFinal
        ? await buscarContaPorSlug(empresaId, slugFinal, client)
        : null;
      if (criadaEmParalelo) return shapeConta(criadaEmParalelo);
      if (tentativa === 2) {
        const conflito = new Error('Outra operação criou esta conta ao mesmo tempo. Atualize o plano e tente novamente.');
        conflito.status = 409;
        throw conflito;
      }
    }
  }

  throw new Error('Não foi possível criar a conta analítica.');
}

/** Garante a conta analítica do referencial no plano da empresa (pai das subcontas). */
async function ensureReferencialNoPlano(empresaId, referencialCodigo, client = pool) {
  const existente = await buscarContaPorCodigo(empresaId, referencialCodigo, client);
  if (existente) return existente;
  const ref = await buscarReferencial(referencialCodigo, client);
  if (!ref) throw new Error(`Conta referencial ${referencialCodigo} não encontrada no SPED.`);
  const paiId = await buscarPaiEmpresa(empresaId, referencialCodigo, client);
  const ins = await client.query(
    `INSERT INTO empresa_plano_conta
      (empresa_id, codigo, descricao, tipo, nivel, analitica, pai_id, referencial_codigo, origem)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'referencial')
     ON CONFLICT (empresa_id, codigo) DO UPDATE SET
       descricao = EXCLUDED.descricao,
       tipo = EXCLUDED.tipo,
       nivel = EXCLUDED.nivel,
       analitica = EXCLUDED.analitica
     RETURNING *`,
    [
      empresaId,
      ref.codigo,
      ref.descricao,
      ref.tipo,
      ref.nivel,
      !!ref.analitica,
      paiId,
      ref.codigo,
    ]
  );
  return ins.rows[0];
}

async function resolveContaPorReferencial(empresaId, referencialCodigo, opts = {}) {
  const { descricao, slug, client = pool } = opts;
  if (slug) {
    const porSlug = await buscarContaPorSlug(empresaId, slug, client);
    if (porSlug) return shapeConta(porSlug);
  }
  const ref = await buscarReferencial(referencialCodigo, client);
  if (!ref) throw new Error(`Referencial SPED ${referencialCodigo} não encontrado.`);
  return ensureContaExtensao(empresaId, {
    referencialCodigo,
    descricao: descricao || ref.descricao,
    slug,
    client,
  });
}

function nomeBanco(bancoCodigo, bancoNome) {
  const cod = bancoCodigo ? String(bancoCodigo).padStart(3, '0').slice(-3) : null;
  if (bancoNome && !/^Banco \d+$/.test(bancoNome)) return bancoNome.trim();
  if (cod && BANCOS_FEBRABAN[cod]) return BANCOS_FEBRABAN[cod];
  if (cod && BANCOS_FEBRABAN[bancoCodigo]) return BANCOS_FEBRABAN[bancoCodigo];
  if (bancoCodigo) return `Banco ${bancoCodigo}`;
  return 'Conta bancária';
}

/** Atualiza descrição das subcontas bancárias a partir de conta_bancaria (ex.: PagSeguro). */
async function sincronizarNomesBancos(empresaId, client = pool) {
  const r = await client.query(
    `SELECT cb.banco_codigo, cb.banco_nome, cb.descricao, cb.numero, cb.agencia, cb.conta_plano_id
     FROM conta_bancaria cb
     WHERE cb.empresa_id = $1 AND cb.ativo = true AND cb.conta_plano_id IS NOT NULL`,
    [empresaId]
  );
  for (const row of r.rows) {
    let cod = row.banco_codigo;
    const hint = `${row.banco_nome || ''} ${row.descricao || ''}`;
    if (/pagseguro|pagbank/i.test(hint)) cod = cod || '290';
    if (/mercado\s*pago/i.test(hint)) cod = cod || '323';
    const nome = nomeBanco(cod, row.banco_nome);
    await client.query(
      'UPDATE empresa_plano_conta SET descricao = $1 WHERE id = $2',
      [nome, row.conta_plano_id]
    );
    await client.query(
      `UPDATE conta_bancaria SET banco_nome = $1, banco_codigo = COALESCE(banco_codigo, $2)
       WHERE conta_plano_id = $3`,
      [nome, cod, row.conta_plano_id]
    );
  }
}

async function ensureContaBanco(empresaId, { bancoCodigo, bancoNome, numero, agencia }, client = pool) {
  const nome = nomeBanco(bancoCodigo, bancoNome);
  const identificador = numero || agencia || String(nome || 'conta')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const slug = `banco:${bancoCodigo || 'x'}:${identificador || 'default'}`;

  const existente = await buscarContaPorSlug(empresaId, slug, client);
  if (existente && existente.descricao !== nome) {
    await client.query(
      'UPDATE empresa_plano_conta SET descricao = $1 WHERE id = $2',
      [nome, existente.id]
    );
    existente.descricao = nome;
    return shapeConta(existente);
  }

  return resolveContaPorReferencial(empresaId, SPED_REF.BANCO_MOVIMENTO, {
    descricao: nome,
    slug,
    client,
  });
}

async function ensureContaDespesa(empresaId, { referencialCodigo, nome, slug }, client = pool) {
  return resolveContaPorReferencial(empresaId, referencialCodigo, {
    descricao: nome,
    slug,
    client,
  });
}

async function inicializarPlanoEmpresa(empresaId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // A Visão geral pode pedir a inicialização do mesmo plano em leituras paralelas.
    // Serializa somente por empresa até a transação terminar.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext('contabilidade:plano'), $1::integer)`,
      [empresaId]
    );
    const existe = await client.query(
      'SELECT 1 FROM empresa_plano_conta WHERE empresa_id = $1 LIMIT 1',
      [empresaId]
    );
    await sincronizarReferencialDoJson(empresaId, client);
    if (existe.rowCount) {
      await sincronizarSinteticasFaltantes(empresaId, client);
      await client.query('COMMIT');
      return { jaExistia: true, contas: 0 };
    }

    const ref = await client.query(
      `SELECT codigo, descricao, tipo, nivel, analitica, pai_codigo
       FROM plano_contas_referencial
       WHERE analitica = false
       ORDER BY nivel, codigo`
    );
    const idByCodigo = {};
    let inseridas = 0;
    for (const c of ref.rows) {
      const paiId = c.pai_codigo ? idByCodigo[c.pai_codigo] || null : null;
      const ins = await client.query(
        `INSERT INTO empresa_plano_conta
          (empresa_id, codigo, descricao, tipo, nivel, analitica, pai_id, referencial_codigo, origem)
         VALUES ($1, $2, $3, $4, $5, false, $6, $7, 'referencial')
         RETURNING id, codigo`,
        [empresaId, c.codigo, c.descricao, c.tipo, c.nivel, paiId, c.codigo]
      );
      idByCodigo[ins.rows[0].codigo] = ins.rows[0].id;
      inseridas += 1;
    }

    for (const regra of REGRAS_PADRAO) {
      await client.query(
        `INSERT INTO regra_classificacao_extrato
          (empresa_id, nome, padrao, conta_debito_referencial, conta_credito_referencial,
           despesa_slug, despesa_nome, prioridade)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          empresaId,
          regra.nome,
          regra.padrao,
          regra.contaDebitoReferencial,
          regra.contaCreditoReferencial,
          regra.despesaSlug || null,
          regra.despesaNome || null,
          regra.prioridade,
        ]
      );
    }

    await sincronizarRegrasSocios(empresaId, client);

    await client.query('COMMIT');
    return { jaExistia: false, contas: inseridas, regras: REGRAS_PADRAO.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Plano da empresa **mais as vagas do referencial ainda não abertas**.
 *
 * A empresa nasce só com o esqueleto sintético: as analíticas do referencial
 * SPED aparecem conforme a integração precisa delas. Sem mostrar as vagas, a
 * árvore fica só de títulos e o usuário não tem onde criar nada.
 *
 * A vaga vem com `disponivel: true` e `id: null`: é uma conta do referencial
 * que existe no catálogo e ainda não foi aberta nesta empresa. A tela mostra
 * a linha com «criar conta analítica»; quem consome conta de verdade
 * (selects de lançamento, relatórios) filtra por `disponivel !== true`.
 */
async function listarPlano(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (!(await temPlanoEmpresa(empresaId))) {
    await inicializarPlanoEmpresa(empresaId);
  }
  const r = await pool.query(
    `SELECT * FROM empresa_plano_conta
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY codigo`,
    [empresaId]
  );
  const contas = r.rows.map(shapeConta);
  const existentes = new Set(contas.map((c) => c.codigo));

  const vagas = carregarJsonReferencial()
    .filter((ref) => ref.analitica && !existentes.has(ref.codigo))
    .map((ref) => ({
      id: null,
      codigo: ref.codigo,
      descricao: ref.descricao,
      nome: ref.descricao,
      tipo: ref.tipo,
      nivel: ref.nivel ?? ref.codigo.split('.').length,
      analitica: true,
      paiId: null,
      referencialCodigo: ref.codigo,
      origem: 'referencial',
      slug: null,
      ativo: true,
      disponivel: true,
    }));

  return [...contas, ...vagas].sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
}

async function listarRegras(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (!(await temPlanoEmpresa(empresaId))) await inicializarPlanoEmpresa(empresaId);
  const r = await pool.query(
    `SELECT * FROM regra_classificacao_extrato
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY prioridade, id`,
    [empresaId]
  );
  return r.rows.map((row) => ({
    id: row.id,
    nome: row.nome,
    padrao: row.padrao,
    contaDebitoReferencial: row.conta_debito_referencial,
    contaCreditoReferencial: row.conta_credito_referencial,
    despesaSlug: row.despesa_slug,
    despesaNome: row.despesa_nome,
    prioridade: row.prioridade,
  }));
}

function contaEhSubconta(conta) {
  if (!conta?.analitica) return false;
  if (conta.origem === 'extensao') return true;
  const ref = conta.referencial_codigo || conta.referencialCodigo;
  const cod = conta.codigo;
  return !!(ref && cod && cod !== ref && cod.startsWith(`${ref}.`));
}

async function buscarContaPorId(empresaId, contaId, client = pool) {
  const r = await client.query(
    `SELECT * FROM empresa_plano_conta
     WHERE empresa_id = $1 AND id = $2 AND ativo = true`,
    [empresaId, contaId]
  );
  return r.rows[0] || null;
}

async function atualizarConta(userId, empresaId, contaId, dados) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const conta = await buscarContaPorId(empresaId, contaId);
  if (!conta) throw new Error('Conta não encontrada.');
  if (!contaEhSubconta(conta)) {
    throw new Error('Só é possível renomear subcontas (extensões do plano).');
  }

  const descricao = String(dados.descricao || '').trim();
  if (!descricao) throw new Error('Nome da subconta é obrigatório.');

  const r = await pool.query(
    `UPDATE empresa_plano_conta SET descricao = $1 WHERE id = $2 AND empresa_id = $3 RETURNING *`,
    [descricao, contaId, empresaId]
  );
  return shapeConta(r.rows[0]);
}

async function criarConta(userId, empresaId, dados) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  await inicializarPlanoEmpresa(empresaId);

  const referencialCodigo = String(dados.referencialCodigo || '').trim();
  const descricao = String(dados.descricao || '').trim();
  if (!referencialCodigo || !descricao) {
    throw new Error('referencialCodigo (SPED) e descrição são obrigatórios.');
  }

  return ensureContaExtensao(empresaId, {
    referencialCodigo,
    descricao,
    slug: dados.slug || null,
  });
}

/* ------------------------------------------------------------------ *
 * CRUD da árvore do plano (tela) — criar / sugerir código / renomear /
 * inativar. Tudo escopado por empresa_id: o mesmo id de conta pode existir
 * em outro tenant, então id sozinho nunca é chave de acesso.
 * ------------------------------------------------------------------ */

/** Igual a buscarContaPorId, mas traz também as inativas (uso/histórico não some ao inativar). */
async function buscarContaDaEmpresa(empresaId, contaId, client = pool) {
  const r = await client.query(
    'SELECT * FROM empresa_plano_conta WHERE empresa_id = $1 AND id = $2',
    [empresaId, contaId]
  );
  return r.rows[0] || null;
}

/** Existência por código ignorando `ativo`: a UNIQUE (empresa_id, codigo) vale para conta inativa também. */
async function codigoJaUsado(empresaId, codigo, client = pool) {
  const r = await client.query(
    'SELECT 1 FROM empresa_plano_conta WHERE empresa_id = $1 AND codigo = $2 LIMIT 1',
    [empresaId, codigo]
  );
  return r.rowCount > 0;
}

/**
 * Próximo código que *seria* gerado, sem gravar nada.
 * A tela precisa exibir o código antes do usuário confirmar; se criássemos a
 * conta só para mostrar, todo cancelamento deixaria conta órfã no plano.
 * `paiCodigo` cobre o caso da árvore, onde o usuário clica num nó e não
 * necessariamente conhece o código referencial SPED por trás dele.
 */
async function sugerirCodigo(empresaId, { referencialCodigo, paiCodigo } = {}, client = pool) {
  const refInformado = String(referencialCodigo || '').trim();
  const paiInformado = String(paiCodigo || '').trim();
  const baseCodigo = paiInformado || refInformado;
  if (!baseCodigo) throw new Error('Informe referencialCodigo ou paiCodigo.');

  // O vínculo fiscal é sempre validado pelo referencial SPED. Já a numeração
  // pode nascer sob uma subconta existente quando o usuário clicou em “+ sub”.
  const ref = await buscarReferencial(refInformado || baseCodigo, client);
  if (ref && !ref.analitica) {
    // Sintética é rubrica de agrupamento do SPED: pendurar lançamento nela quebra o balancete.
    throw new Error(`Conta ${refInformado || baseCodigo} é sintética — escolha uma conta analítica para criar a subconta.`);
  }
  if (!ref) {
    // Não é referencial: só aceita se for conta da própria empresa (evita palpite de código de outro tenant).
    const daEmpresa = await buscarContaPorCodigo(empresaId, baseCodigo, client);
    if (!daEmpresa) throw new Error(`Conta ${baseCodigo} não encontrada no plano desta empresa.`);
  }
  if (paiInformado && paiInformado !== refInformado) {
    const paiDaEmpresa = await buscarContaPorCodigo(empresaId, paiInformado, client);
    if (!paiDaEmpresa) throw new Error(`Conta pai ${paiInformado} não encontrada no plano desta empresa.`);
  }

  const codigo = await proximoCodigoExtensao(empresaId, baseCodigo, client);
  return {
    codigo,
    referencialCodigo: refInformado || baseCodigo,
    automatico: true,
  };
}

/** Pai real na árvore: o nó imediatamente acima do código digitado, se já existir na empresa. */
async function paiPorCodigo(empresaId, codigo, fallbackId, client = pool) {
  const partes = String(codigo).split('.');
  if (partes.length > 1) {
    const paiCod = partes.slice(0, -1).join('.');
    const pai = await buscarContaPorCodigo(empresaId, paiCod, client);
    if (pai) return pai.id;
  }
  return fallbackId || null;
}

/**
 * Cria subconta analítica sob um referencial SPED.
 * Sem `codigo` reusa ensureContaExtensao (idempotente por slug — reimportação
 * não duplica conta). Com `codigo` o contador assume o controle da numeração,
 * então aí a checagem de duplicidade e de prefixo é feita na mão.
 */
async function criarSubconta(userId, empresaId, dados = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  await inicializarPlanoEmpresa(empresaId);

  const referencialCodigo = String(dados.referencialCodigo || '').trim();
  const descricao = String(dados.descricao || '').trim();
  const codigo = String(dados.codigo || '').trim();

  if (!referencialCodigo) throw new Error('referencialCodigo (SPED) é obrigatório.');
  if (!descricao) throw new Error('Descrição da subconta é obrigatória.');
  if (descricao.length > 255) throw new Error('Descrição deve ter no máximo 255 caracteres.');

  // Abrir a "vaga" do referencial: a conta já existe no catálogo SPED e só não
  // foi materializada nesta empresa. Não é subconta nova — o código e o nome
  // vêm do próprio referencial, então não há o que inventar.
  if (dados.abrirReferencial === true) {
    const ref = await buscarReferencial(referencialCodigo);
    if (!ref) throw new Error(`Conta ${referencialCodigo} não existe no referencial SPED.`);
    if (!ref.analitica) {
      throw new Error(`A conta ${referencialCodigo} é sintética — só totaliza, não é aberta para lançamento.`);
    }
    const conta = await ensureReferencialNoPlano(empresaId, referencialCodigo);
    return shapeConta(conta);
  }

  if (!codigo) {
    return ensureContaExtensao(empresaId, {
      referencialCodigo,
      descricao,
      slug: dados.slug || null,
    });
  }

  const prefixo = `${referencialCodigo}.`;
  if (!codigo.startsWith(prefixo)) {
    throw new Error(`O código deve começar com ${prefixo} (subconta de ${referencialCodigo}).`);
  }
  const sufixo = codigo.slice(prefixo.length);
  if (!/^[A-Za-z0-9]+(\.[A-Za-z0-9]+)*$/.test(sufixo)) {
    throw new Error('Código inválido — use apenas números/letras separados por ponto (ex.: 0001).');
  }
  if (
    referencialCodigo === SPED_REF.BANCO_MOVIMENTO
    && !ehContaBancariaDireta(codigo, referencialCodigo)
  ) {
    throw new Error(
      `Conta bancária deve ser criada diretamente sob ${SPED_REF.BANCO_MOVIMENTO} — Bancos Conta Movimento.`
    );
  }
  if (codigo.length > 30) throw new Error('Código deve ter no máximo 30 caracteres.');
  if (await codigoJaUsado(empresaId, codigo)) {
    throw new Error(`Já existe conta com o código ${codigo} nesta empresa.`);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ref = await buscarReferencial(referencialCodigo, client);
    if (!ref || !ref.analitica) {
      throw new Error(`Referencial ${referencialCodigo} inválido ou não é analítico.`);
    }
    const refNoPlano = await ensureReferencialNoPlano(empresaId, referencialCodigo, client);
    const paiId = await paiPorCodigo(empresaId, codigo, refNoPlano?.id, client);

    // Slug determinístico é a chave de reuso das integrações; se já estiver tomado,
    // desempata pelo código para não roubar o slug de outra conta.
    let slug = dados.slug || slugDeterministico(referencialCodigo, descricao);
    if (await buscarContaPorSlug(empresaId, slug, client)) {
      slug = `${slug}:${codigo}`.slice(0, 80);
    }

    const ins = await client.query(
      `INSERT INTO empresa_plano_conta
        (empresa_id, codigo, descricao, tipo, nivel, analitica, pai_id, referencial_codigo, origem, slug)
       VALUES ($1, $2, $3, $4, $5, true, $6, $7, 'extensao', $8)
       RETURNING *`,
      [empresaId, codigo, descricao, ref.tipo, nivelCodigo(codigo), paiId, referencialCodigo, slug]
    );
    await client.query('COMMIT');
    return shapeConta(ins.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err?.code === '23505') {
      const conflito = new Error(`Já existe conta com o código ${codigo} nesta empresa. Atualize o plano para ver o registro atual.`);
      conflito.status = 409;
      throw conflito;
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Renomeia (só a descrição) uma conta do plano.
 * Conta `origem='referencial'` é cópia do plano SPED oficial: o nome dela é
 * ressincronizado do JSON a cada inicialização e o SPED/balancete casa por esse
 * nome — renomear seria perdido no próximo sync e desalinharia o referencial.
 */
async function renomearConta(userId, empresaId, contaId, dados = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const conta = await buscarContaDaEmpresa(empresaId, contaId);
  if (!conta) throw new Error('Conta não encontrada nesta empresa.');
  if (conta.origem === 'referencial') {
    throw new Error(
      `A conta ${conta.codigo} faz parte do plano referencial SPED e não pode ser renomeada. Crie uma subconta com o nome desejado.`
    );
  }

  const descricao = String(dados.descricao || '').trim();
  if (!descricao) throw new Error('Nome da conta é obrigatório.');
  if (descricao.length > 255) throw new Error('Descrição deve ter no máximo 255 caracteres.');

  const r = await pool.query(
    'UPDATE empresa_plano_conta SET descricao = $1 WHERE id = $2 AND empresa_id = $3 RETURNING *',
    [descricao, contaId, empresaId]
  );
  return shapeConta(r.rows[0]);
}

/**
 * Quantos lançamentos usam a conta e quando foi o último.
 * A tela mostra isso antes de oferecer o botão de inativar — o contador precisa
 * saber que está mexendo em conta com movimento, não descobrir pelo erro.
 * Escopado pela empresa do lançamento, não só pela conta.
 */
async function contarUsoConta(empresaId, contaId, client = pool) {
  const conta = await buscarContaDaEmpresa(empresaId, contaId, client);
  if (!conta) throw new Error('Conta não encontrada nesta empresa.');

  const r = await client.query(
    // to_char: DATE volta como Date do node-pg e sofre fuso ao serializar; a tela quer só AAAA-MM-DD.
    `SELECT COUNT(*)::int AS lancamentos, to_char(MAX(l.data), 'YYYY-MM-DD') AS ultimo_uso
       FROM lancamento_partida lp
       JOIN lancamento l ON l.id = lp.lancamento_id
      WHERE lp.conta_id = $1 AND l.empresa_id = $2`,
    [contaId, empresaId]
  );
  const filhas = await client.query(
    `SELECT COUNT(*)::int AS total FROM empresa_plano_conta
      WHERE empresa_id = $1 AND pai_id = $2 AND ativo = true`,
    [empresaId, contaId]
  );
  return {
    contaId: conta.id,
    codigo: conta.codigo,
    lancamentos: r.rows[0]?.lancamentos || 0,
    ultimoUso: r.rows[0]?.ultimo_uso || null,
    filhasAtivas: filhas.rows[0]?.total || 0,
    podeInativar:
      conta.ativo
      && conta.analitica
      && (r.rows[0]?.lancamentos || 0) === 0
      && (filhas.rows[0]?.total || 0) === 0,
  };
}

/**
 * Inativa a conta (ativo=false). Nunca DELETE: partida contábil referencia
 * conta_id e o razão de anos anteriores tem que continuar legível.
 * Conta com lançamento fica bloqueada — sumir com ela da árvore esconderia
 * saldo que ainda aparece no balancete.
 */
async function inativarConta(userId, empresaId, contaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const conta = await buscarContaDaEmpresa(empresaId, contaId);
  if (!conta) throw new Error('Conta não encontrada nesta empresa.');
  if (!conta.ativo) return shapeConta(conta);

  if (!conta.analitica) {
    // Sintética sustenta a hierarquia do SPED: inativar quebraria o caminho das filhas.
    throw new Error(`A conta ${conta.codigo} é sintética (estrutura do plano) e não pode ser inativada.`);
  }

  const uso = await contarUsoConta(empresaId, contaId);
  if (uso.lancamentos > 0) {
    const quando = uso.ultimoUso ? ` (último em ${uso.ultimoUso})` : '';
    throw new Error(
      `A conta ${conta.codigo} tem ${uso.lancamentos} lançamento(s)${quando} e não pode ser inativada. Estorne ou reclassifique os lançamentos primeiro.`
    );
  }
  if (uso.filhasAtivas > 0) {
    throw new Error(
      `A conta ${conta.codigo} tem ${uso.filhasAtivas} subconta(s) ativa(s). Inative as subcontas primeiro.`
    );
  }

  const r = await pool.query(
    'UPDATE empresa_plano_conta SET ativo = false WHERE id = $1 AND empresa_id = $2 RETURNING *',
    [contaId, empresaId]
  );
  return shapeConta(r.rows[0]);
}

/**
 * UPSERT do JSON SPED em `plano_contas_referencial` + alinha nomes das sintéticas
 * da empresa (origem=referencial). Sem isso, contas novas do JSON não resolvem.
 */
async function sincronizarReferencialDoJson(empresaId, client = pool) {
  const contas = carregarJsonReferencial();
  for (const c of contas) {
    await client.query(
      `INSERT INTO plano_contas_referencial
        (codigo, descricao, tipo, nivel, analitica, pai_codigo, versao_sped, plano_sped)
       VALUES ($1, $2, $3, $4, $5, $6, '2025', 'P150')
       ON CONFLICT (codigo) DO UPDATE SET
         descricao = EXCLUDED.descricao,
         tipo = EXCLUDED.tipo,
         nivel = EXCLUDED.nivel,
         analitica = EXCLUDED.analitica,
         pai_codigo = EXCLUDED.pai_codigo`,
      [c.codigo, c.descricao, c.tipo, c.nivel, !!c.analitica, c.pai || null]
    );
  }
  if (empresaId) {
    await client.query(
      `UPDATE empresa_plano_conta epc
       SET descricao = ref.descricao,
           tipo = ref.tipo,
           nivel = ref.nivel,
           analitica = ref.analitica
       FROM plano_contas_referencial ref
       WHERE epc.empresa_id = $1
         AND epc.origem = 'referencial'
         AND epc.codigo = ref.codigo
         AND (
           epc.descricao IS DISTINCT FROM ref.descricao
           OR epc.tipo IS DISTINCT FROM ref.tipo
           OR epc.analitica IS DISTINCT FROM ref.analitica
         )`,
      [empresaId]
    );
  }
}

/** Insere sintéticas do referencial que ainda não existem no plano da empresa (ex.: após atualizar JSON). */
async function sincronizarSinteticasFaltantes(empresaId, client = pool) {
  const ref = await client.query(
    `SELECT codigo, descricao, tipo, nivel, pai_codigo
     FROM plano_contas_referencial
     WHERE analitica = false
     ORDER BY nivel, codigo`
  );
  const existentes = await client.query(
    'SELECT id, codigo FROM empresa_plano_conta WHERE empresa_id = $1',
    [empresaId]
  );
  const idByCodigo = Object.fromEntries(existentes.rows.map((r) => [r.codigo, r.id]));
  for (const c of ref.rows) {
    if (idByCodigo[c.codigo]) continue;
    const paiId = c.pai_codigo ? idByCodigo[c.pai_codigo] || null : null;
    const ins = await client.query(
      `INSERT INTO empresa_plano_conta
        (empresa_id, codigo, descricao, tipo, nivel, analitica, pai_id, referencial_codigo, origem)
       VALUES ($1, $2, $3, $4, $5, false, $6, $7, 'referencial')
       ON CONFLICT (empresa_id, codigo) DO UPDATE SET
         descricao = EXCLUDED.descricao,
         tipo = EXCLUDED.tipo,
         nivel = EXCLUDED.nivel,
         analitica = false,
         pai_id = COALESCE(EXCLUDED.pai_id, empresa_plano_conta.pai_id),
         referencial_codigo = EXCLUDED.referencial_codigo
       RETURNING id, codigo`,
      [empresaId, c.codigo, c.descricao, c.tipo, c.nivel, paiId, c.codigo]
    );
    idByCodigo[ins.rows[0].codigo] = ins.rows[0].id;
  }
}

/** Alinha tipo das subcontas ao referencial P150 (corrige receita gravada como D). */
async function sincronizarTiposContasReferencial(empresaId, client = pool) {
  await client.query(
    `UPDATE empresa_plano_conta epc
     SET tipo = ref.tipo
     FROM plano_contas_referencial ref
     WHERE epc.empresa_id = $1
       AND epc.referencial_codigo = ref.codigo
       AND epc.tipo IS DISTINCT FROM ref.tipo`,
    [empresaId]
  );
}

async function reinicializarPlanoEmpresa(empresaId, client = pool) {
  await client.query('DELETE FROM regra_classificacao_extrato WHERE empresa_id = $1', [empresaId]);
  await client.query('DELETE FROM empresa_plano_conta WHERE empresa_id = $1', [empresaId]);
  await client.query(
    'UPDATE conta_bancaria SET conta_plano_id = NULL WHERE empresa_id = $1',
    [empresaId]
  );
  return inicializarPlanoEmpresa(empresaId);
}

async function sincronizarRegrasSocios(empresaId, client = pool) {
  const r = await client.query(
    `SELECT nome FROM empresa_socios WHERE empresa_id = $1 AND COALESCE(TRIM(nome), '') <> ''`,
    [empresaId]
  );
  const nomes = r.rows.map((row) => String(decryptSocioRow(row).nome || '').trim()).filter(Boolean);

  // Empresário individual / sociedade nomeada pelo titular: a razão social é o
  // nome da própria pessoa, então movimentos para esse nome são conta de sócios
  // (retirada/aporte), não despesa — vale mesmo sem cadastro em empresa_socios.
  const emp = await client.query('SELECT razao_social FROM empresas WHERE id = $1', [empresaId]);
  const empRow = emp.rows[0] ? decryptSensitiveFields('empresas', emp.rows[0]) : null;
  // Algumas razões trazem o CNPJ na frente do nome — remove o prefixo.
  const razao = String(empRow?.razao_social || '').replace(/^[\d.\/\s-]+/, '').trim();
  const palavras = razao.split(/\s+/).filter(Boolean);
  const pareceNomePessoa = razao
    && /^[A-Za-zÀ-ÿ\s]+$/.test(razao)
    && palavras.length >= 2 && palavras.length <= 5
    && !/\b(ltda|me|epp|s\.?a|eireli|consultoria|engenharia|comercio|com[eé]rcio|servi[cç]os|tecnologia|constru[cç][aã]o|consorcio|cons[oó]rcio|realty)\b/i.test(razao);
  if (pareceNomePessoa) nomes.push(razao);

  const unicos = [...new Set(nomes)];
  await client.query(
    `DELETE FROM regra_classificacao_extrato
     WHERE empresa_id = $1 AND nome LIKE 'Movimento sócio%'`,
    [empresaId]
  );
  if (!unicos.length) return;

  const escaped = unicos.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  // grupo SEM (?i): o classificador remove só o (?i) inicial e aplica flag 'i'.
  // Reusar um base com (?i) deixaria um (?i) no meio → RegExp inválida → regra ignorada.
  const grp = `(${escaped})`;

  await client.query(
    `INSERT INTO regra_classificacao_extrato
      (empresa_id, nome, padrao, conta_debito_referencial, conta_credito_referencial,
       despesa_slug, despesa_nome, prioridade)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      empresaId,
      'Movimento sócio — saída',
      `(?i)${grp}.*(enviad|env\\b|d[eé]bito)|(?:pix|pagamento).*env.*${grp}`,
      SPED_REF.SOCIOS_CC,
      SPED_REF.BANCO_MOVIMENTO,
      'socio:cc',
      'Sócios – conta corrente',
      5,
    ]
  );
  await client.query(
    `INSERT INTO regra_classificacao_extrato
      (empresa_id, nome, padrao, conta_debito_referencial, conta_credito_referencial,
       despesa_slug, despesa_nome, prioridade)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      empresaId,
      'Movimento sócio — entrada',
      `(?i)${grp}.*(receb|cr[eé]dito)|(?:pix|pagamento).*receb.*${grp}`,
      SPED_REF.BANCO_MOVIMENTO,
      SPED_REF.SOCIOS_CC,
      'socio:cc',
      'Sócios – conta corrente',
      5,
    ]
  );
}

async function atualizarRegrasPadraoExtrato(empresaId, client = pool) {
  await client.query(
    `DELETE FROM regra_classificacao_extrato
     WHERE empresa_id = $1 AND nome NOT LIKE 'Movimento sócio%'`,
    [empresaId]
  );
  for (const regra of REGRAS_PADRAO) {
    await client.query(
      `INSERT INTO regra_classificacao_extrato
        (empresa_id, nome, padrao, conta_debito_referencial, conta_credito_referencial,
         despesa_slug, despesa_nome, prioridade)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        empresaId,
        regra.nome,
        regra.padrao,
        regra.contaDebitoReferencial,
        regra.contaCreditoReferencial,
        regra.despesaSlug || null,
        regra.despesaNome || null,
        regra.prioridade,
      ]
    );
  }
  await sincronizarRegrasSocios(empresaId, client);
}

async function garantirSlugsRegras(empresaId, client = pool) {
  await atualizarRegrasPadraoExtrato(empresaId, client);
}

module.exports = {
  shapeConta,
  inicializarPlanoEmpresa,
  reinicializarPlanoEmpresa,
  listarPlano,
  atualizarConta,
  buscarContaPorId,
  contaEhSubconta,
  buscarContaPorCodigo,
  buscarContaPorSlug,
  buscarReferencial,
  ensureContaExtensao,
  ensureContaBanco,
  ensureContaDespesa,
  sincronizarNomesBancos,
  garantirSlugsRegras,
  atualizarRegrasPadraoExtrato,
  sincronizarRegrasSocios,
  sincronizarReferencialDoJson,
  sincronizarSinteticasFaltantes,
  sincronizarTiposContasReferencial,
  ensureReferencialNoPlano,
  resolveContaPorReferencial,
  listarRegras,
  criarConta,
  sugerirCodigo,
  criarSubconta,
  renomearConta,
  inativarConta,
  contarUsoConta,
  proximoCodigoFilhoDireto,
  ehContaBancariaDireta,
  nomeBanco,
  REGRAS_PADRAO,
  SPED_REF,
};
