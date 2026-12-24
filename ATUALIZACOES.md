# Atualizações — Nexo Automação Contábil

Para quem **já tem o sistema instalado**. Quem está instalando agora já baixa a versão mais nova: siga o [`INSTALACAO.md`](INSTALACAO.md).

## Como atualizar

O passo a passo é sempre o mesmo. Suas empresas, notas, senhas e documentos continuam no computador.

1. Faça o **backup** (seção "Backup" do `INSTALACAO.md`).
2. Desligue o sistema (etapa 7 do `INSTALACAO.md`, "Desligar").
3. Na pasta do projeto, baixe a versão nova e as bibliotecas:

```bash
git pull --ff-only
npm i
cd backend
npm i
cd ..
```

4. Veja na lista abaixo as versões que saíram depois da sua (o número fica no rodapé do sistema; se não aparece, é anterior à 1.1.0). Se alguma tiver **Banco**, rode o comando dela, da mais antiga para a mais nova. Repetir um comando não causa problema.
5. Monte a tela e clique no ícone **Nexo**:

```bash
npm run build
```

Se o `git pull` recusar por causa de um arquivo que você alterou, pare e peça ajuda antes de descartar qualquer coisa.

Usa o Claude Code, o Codex ou o Cursor? Abra a pasta do sistema e peça: "atualize o sistema seguindo o ATUALIZACOES.md".

## Versões

### 1.2.0 — 23/12/2026

- **Aviso de versão nova:** quando sair uma versão, aparece uma janelinha no canto da tela, com o link do que mudou. Ela aparece uma vez por versão; depois fica só o aviso do rodapé.
- **Menu fechado:** o símbolo da Nexo entrou no lugar do "N" solto.
- **Gasto do Serpro no topo:** agora aparece como "Serpro: R$ 0,00 hoje", sem repetir o nome do ambiente.
- **Lucro Presumido:** ao trocar de empresa rápido, o CPF do responsável da empresa anterior não aparece mais.
- **Quadro de sócios:** o link abre só na empresa pedida.
- **Banco:** nada a fazer.

### 1.1.0 — 23/12/2026

- **Financeiro:** baixa de várias contas a pagar de uma vez, por grupo.
- **eSocial:** novos campos do empregador e histórico de folha por mês.
- **DAS e Fator R:** a folha anterior já considera o pró-labore transmitido e as empresas com menos de 12 meses.
- **Notas de serviço:** nota ativa não aparece mais como cancelada em alguns XML municipais.
- **Simulado:** numeração própria, e uma aba antiga não grava mais no ambiente errado.
- **Versão no rodapé:** o sistema mostra a versão instalada e avisa quando sai uma nova. Ele só lê o número no GitHub; nenhum dado do escritório é enviado.
- **Banco:** na pasta do projeto, rode:

```bash
cd backend
node migrations/multi/tenant-114-esocial-folha-empresa-mes.js
cd ..
```

### 1.0.1 — 20/12/2026

- **Comunicados:** edição mais simples, PDF do texto atual sem precisar salvar modelo, cabeçalho e rodapé em todas as páginas.
- **Tela inicial:** barra de módulos mais fácil de arrastar.
- **Banco:** nada a fazer.

### 1.0.0 — 17/12/2026

- Primeira versão pública.
