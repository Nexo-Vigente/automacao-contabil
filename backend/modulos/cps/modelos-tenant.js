const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../../data/cps/tenants');

/** O slug vem do contexto autenticado, nunca de um campo modelo enviado pelo cliente. */
function carregar(slug) {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(String(slug || ''))) return null;
  const file = path.join(ROOT, slug, 'cps.txt');
  let source;
  try { source = fs.readFileSync(file, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  const match = source.match(/^@modelo ([a-z0-9_-]+) v(\d+)\r?\n/);
  if (!match) throw new Error(`Cabeçalho inválido no modelo CPS de ${slug}.`);
  let body = source.slice(match[0].length).trim();
  const permiteExcedentes = body.startsWith('@funcionarios_excedentes permitidos');
  if (permiteExcedentes) body = body.slice(body.indexOf('\n') + 1).trim();
  return { id: match[1], version: Number(match[2]), permiteExcedentes, source: body };
}

function render(model, variables) {
  return model.source.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(variables, key)) throw new Error(`Campo desconhecido no modelo CPS: ${key}`);
    return String(variables[key] ?? '');
  });
}

module.exports = { carregar, render };
