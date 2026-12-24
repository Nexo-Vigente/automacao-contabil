# Instalação — Nexo Automação Contábil

Este guia leva do computador vazio até o primeiro login, no Mac ou no Windows. Siga na ordem: cada etapa diz o que faz e o que precisa aparecer na tela antes de seguir.

Prefere que a Nexo faça? Fale com contato@nexovigente.com.br ou (11) 99697-6290. A gente instala, configura o escritório, treina a equipe e dá suporte.

### Instalar com ajuda de uma IA

Se você usa o Claude Code, o Codex ou o Cursor, abra uma conversa nova e cole:

```
Quero instalar o sistema Nexo Automação Contábil neste computador, para o meu escritório.

Crie uma pasta chamada Nexo dentro da minha pasta pessoal e faça tudo dentro dela. Não use pasta temporária.

O código está em: https://github.com/Nexo-Vigente/automacao-contabil

Baixe o código nessa pasta. Depois de baixar, leia o AGENTS.md e o INSTALACAO.md e siga o guia desde a etapa 1, uma etapa por vez, me explicando de forma simples o que vai fazer.

Não sou programador. Se o computador for Windows, use o Git Bash como terminal.
```

A IA segue este guia e as regras do `AGENTS.md`: instala os programas, escolhe a senha do banco sem mostrar no chat e começa no Simulado.

## Antes de começar — contas e chaves

Tudo é criado na conta **do seu escritório**.

### Dados do escritório

Tenha em mãos desde o começo. São usados nas etapas 4 a 6:

| Dado | Exemplo | Onde aparece |
| --- | --- | --- |
| Nome do escritório | Silva Contabilidade | No topo do sistema. Dá para trocar depois, em Configurações |
| Apelido curto, sem espaço e sem acento, em minúsculas | `silvacontabil` | Nome do banco do escritório. Não muda depois |
| Gmail de cada pessoa que vai entrar | `pessoa@gmail.com` | Só esses e-mails conseguem fazer login. Dá para liberar outros depois |

### Obrigatório

| Item | Onde | Para quê |
| --- | --- | --- |
| Gmail de cada pessoa que vai usar | gmail.com (quase sempre já existe) | É com ele que a pessoa entra no sistema |
| Projeto de login no Google Cloud | console.cloud.google.com (grátis, sem cartão) | Libera o "Entrar com Google" (etapa 5) |
| Senha do PostgreSQL | Gerada na instalação (etapa 1) e gravada no `backend/.env` | Acesso ao banco de dados. Ninguém precisa decorar |

### Já funciona, sem cadastro

- **BrasilAPI** — consulta de CNPJ no cadastro de empresa.
- **ViaCEP** — endereço completo pelo CEP.

### Opcional — só se o escritório for usar

| Item | Onde | O que vai no sistema | Custo |
| --- | --- | --- | --- |
| Serpro Integra Contador (PGDAS-D, DAS, DCTFWeb, MEI, situação fiscal, caixa postal) | loja.serpro.gov.br | `SERPRO_CONSUMER_KEY`, `SERPRO_CONSUMER_SECRET`, `SERPRO_CNPJ_CONTRATANTE` | Pago por consulta |
| Certificado digital e-CNPJ A1 do escritório | Certificadora | Arquivo `.pfx` em `SERPRO_CERT_PATH` e senha em `SERPRO_CERT_PASSWORD`. Serve também ao eSocial e à NFS-e | Pago |
| Procuração eletrônica de cada cliente para o escritório | e-CAC | Nada no sistema. Sem ela o Serpro recusa a consulta daquele cliente | Grátis |
| SIEG (cofre de XML) | app.sieg.com > Minha Conta | Chave colada na tela do sistema, em Configurações | Assinatura SIEG |
| Chave de IA (Consultor, Leitor de Lei, extrato com IA) | platform.openai.com ou console.anthropic.com | `OPENAI_API_KEY` ou `ANTHROPIC_API_KEY` | Pago por uso |
| CNPJá (CNPJ em tempo real) | cnpja.com | `CNPJA_API_KEY` | Pago |
| Telegram (avisos) | @BotFather no Telegram | Token colado na tela do sistema | Grátis |

Nada disso trava a instalação. Sem essas chaves o sistema abre e a carteira funciona; cada função opcional só fica desligada.

## Etapa 1 — Conferir o computador

Abra o Terminal (no Windows, o **Git Bash**; veja a seção Windows abaixo) e rode:

```bash
git --version
node -v
pg_isready -h localhost -p 5432
```

Precisa aparecer:

- a versão do Git;
- Node `v24.22.1` ou mais novo, sempre antes do `v26`;
- `accepting connections` (ou `aceitando conexões`) em `localhost:5432`.

Se algum responder `command not found` (Mac) ou `não é reconhecido` (Windows), instale o que faltou. A IA pode instalar sozinha; o Windows pede permissão de administrador: clique em **Sim**.

**Git**

- Windows: `winget install --id Git.Git -e --accept-package-agreements --accept-source-agreements`
- Mac: o próprio `git --version` oferece instalar.

**Node.js 24** — do `v24.22.1` em diante, sempre antes do `v26`. Atenção: hoje a versão "LTS" recomendada no site do Node já é a 26, e o sistema não roda nela. Instale a 24 pelo número:

- Windows: `winget install --id OpenJS.NodeJS.24 -e --accept-package-agreements --accept-source-agreements` (o pacote `OpenJS.NodeJS.LTS` já entrega a 26). Na instalação manual (nodejs.org), deixe desmarcada a caixa "Automatically install the necessary tools": o sistema não precisa delas.
- Mac: `brew install node@24` (ou `nvm install 24`).

**PostgreSQL, porta 5432** — a senha do usuário `postgres` não precisa ser decorada: ela é gerada aqui, fica guardada num arquivo da sua pasta pessoal até a etapa 4 e então passa a morar só no `backend/.env`. Não mostre a senha no chat nem na tela.

Windows: o site do instalador oficial (EnterpriseDB) recusa download feito por programa (erro 403, pelo winget e pelo curl). Por isso **este é o único download feito pela pessoa, no navegador**:

1. Abra https://www.enterprisedb.com/downloads/postgres-postgresql-downloads no navegador.
2. Na linha da versão **17**, coluna **Windows x86-64**, clique em baixar e espere chegar a 100% (uns 350 MB) na pasta **Downloads**. Não abra o arquivo.

Depois, no Git Bash, a instalação continua sem janela (troque o nome do arquivo pelo que foi baixado):

```bash
SENHA="$(openssl rand -hex 24 | tr -d '\r\n')"
printf '%s' "$SENHA" > ~/.nexo-postgres-senha
~/Downloads/postgresql-17.12-4-windows-x64.exe --mode unattended --unattendedmodeui none \
  --superpassword "$SENHA" --serverport 5432
unset SENHA
echo 'export PATH="$PATH:/c/Program Files/PostgreSQL/17/bin"' >> ~/.bashrc
```

O Windows pede permissão de administrador: clique em **Sim**.

A última linha põe o `pg_isready` e o `pg_dump` no Git Bash: o instalador do PostgreSQL no Windows não faz isso. Se instalou outra versão, troque o `17` pela pasta que existe em `C:\Program Files\PostgreSQL`.

Mac:

```bash
brew install postgresql@17
brew services start postgresql@17
echo 'export PATH="$(brew --prefix postgresql@17)/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
SENHA="$(openssl rand -hex 24 | tr -d '\r\n')"
printf '%s' "$SENHA" > ~/.nexo-postgres-senha
createuser -s postgres 2>/dev/null
psql -q -d postgres -c "ALTER USER postgres PASSWORD '$SENHA'"
unset SENHA
```

Instalou o PostgreSQL pelo instalador do site, com uma senha sua? Também serve: na etapa 4 você mesmo coloca essa senha no `DB_PASS`.

Feche o Terminal, abra outro e rode os três comandos de novo. Só siga quando os três responderem.

## Windows — o que muda

O guia vale para Mac e Windows. No Windows:

1. Use o **Git Bash** (vem junto com o Git) como Terminal. O Prompt de Comando e o PowerShell não entendem a barra invertida `\` que quebra um comando em várias linhas (etapa 6).
2. Pule as linhas `nvm use`: o Node instalado na etapa 1 já é a versão certa.
3. `npm run dev`, `npm run build` e `tail -f` funcionam igual ao Mac, no Git Bash. O ícone tem um script próprio para o Windows (etapa 7).
4. O sistema usa o programa `openssl` para ler e assinar com o certificado digital. No Windows ele vem com o Git: o Git Bash já o enxerga, e o ícone da etapa 7 o entrega ao servidor sozinho.
5. O servidor só aceita conexões do próprio computador. Se o Firewall do Windows perguntar sobre o Node, escolha só **Redes privadas**.
6. Se `pg_isready` ou `pg_dump` não forem reconhecidos, falta a pasta `bin` do PostgreSQL no PATH do Git Bash: rode a linha `echo 'export PATH=...' >> ~/.bashrc` da etapa 1 e abra outro Git Bash.

## Etapa 2 — Baixar o código

O sistema fica numa pasta fixa, **Nexo**, dentro da sua pasta pessoal (no Windows, `C:\Users\<você>\Nexo`). Não use a Área de Trabalho nem Documentos: quase sempre estão no OneDrive ou no iCloud, que sincronizariam centenas de milhares de arquivos e mandariam para a nuvem o `.env` com as senhas e os documentos dos clientes. Também não use pasta temporária. O ícone do dia a dia é que fica na Área de Trabalho (etapa 7).

```bash
mkdir -p ~/Nexo
cd ~/Nexo
git clone https://github.com/Nexo-Vigente/automacao-contabil.git
cd automacao-contabil
```

## Etapa 3 — Instalar as bibliotecas

Na pasta do projeto (se `nvm` não existir, pule essa linha):

```bash
nvm use
npm i
```

Depois, no servidor:

```bash
cd backend
nvm use
npm i
cd ..
```

Por fim, ainda na pasta do projeto, baixe o navegador escondido que gera os PDFs (Puppeteer, uns 150 MB, uma vez só):

```bash
cd backend
npx puppeteer browsers install chrome
cd ..
```

Deu certo quando ele imprime `chrome@...` e um caminho. Esse passo é obrigatório: as versões novas do npm bloqueiam o download automático que o `npm i` fazia antes. Sem ele, nenhum PDF é gerado.

Os avisos de `audit` no fim do `npm i` são comuns e não impedem nada. Não rode `npm audit fix`: ele troca versões e pode quebrar o sistema.

## Etapa 4 — Configurar

### Servidor (`backend/.env`)

Copie o modelo:

```bash
cp backend/.env.example backend/.env
```

Gere as chaves internas do sistema (dentro de `backend`):

```bash
cd backend
npm run seguranca:criar-secrets
cd ..
```

Ele cria um arquivo `secrets.json` e mostra onde ficou. **Guarde uma cópia da `ENCRYPTION_KEY` fora do computador**: sem ela, os dados cifrados do banco não abrem.

Abra `backend/.env` num editor de texto e preencha:

```bash
PORT=1201
NODE_ENV=development

DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASS=(a senha da etapa 1; veja abaixo)

DB_CENTRAL=nexo_central
DB_REFERENCIA=nexo_referencia
DEV_TENANT=meuescritorio
DB_NAME=plataforma_meuescritorio

SECRETS_FILE=o caminho do secrets.json gerado acima
GOOGLE_CLIENT_ID=o Client ID da etapa 5
ALLOWED_ORIGINS=http://localhost:3000

SERPRO_MOCK=true
```

A senha do banco gerada na etapa 1 entra sozinha, sem aparecer na tela, depois que o resto estiver preenchido:

```bash
SENHA="$(tr -d '\r\n' < ~/.nexo-postgres-senha)"
sed -i.bak "s|^DB_PASS=.*|DB_PASS=$SENHA|" backend/.env && rm backend/.env.bak
unset SENHA
rm ~/.nexo-postgres-senha
```

Daí em diante ela fica no `backend/.env`, na linha `DB_PASS`. **Guarde uma cópia dela junto com a da `ENCRYPTION_KEY`**, fora do computador (num gerenciador de senhas, por exemplo): é só abrir o `backend/.env` e copiar.

Quer trocar a senha do banco? Peça à IA, ou rode na pasta do projeto:

```bash
NOVA="$(openssl rand -hex 24 | tr -d '\r\n')"
export PGPASSWORD="$(grep '^DB_PASS=' backend/.env | cut -d= -f2- | tr -d '\r')"
psql -h localhost -U postgres -d postgres -q -c "ALTER USER postgres PASSWORD '$NOVA'"
sed -i.bak "s|^DB_PASS=.*|DB_PASS=$NOVA|" backend/.env && rm backend/.env.bak
unset NOVA PGPASSWORD
```

Depois, desligue e ligue o sistema de novo (etapa 7) e atualize a cópia guardada.

`meuescritorio` é só o exemplo: troque pelo apelido curto do **seu** escritório (a IA deve perguntar e nunca usar o exemplo), sem espaço e sem acento (o "slug"). Use o mesmo na etapa 6.

Em vez de `SECRETS_FILE`, você pode copiar `JWT_SECRET`, `ENCRYPTION_KEY` e `APP_SECRET` do `secrets.json` direto para o `.env`.

### Tela (`.env.local`)

Crie o arquivo `.env.local` na pasta do projeto com:

```bash
NEXT_PUBLIC_API_URL=http://localhost:1201
NEXT_PUBLIC_GOOGLE_CLIENT_ID=o mesmo Client ID do servidor
```

## Etapa 5 — Login com Google

A pessoa entra no sistema com o Gmail que já usa. Só entra quem estiver liberado em dois lugares: nos usuários de teste do Google (bloco 4 abaixo) e na lista do sistema (etapa 6).

O login usa um projeto no Google Cloud **da conta do seu escritório**. É grátis e não pede cartão. Siga clique por clique, sempre logado com o Gmail do escritório. Os nomes dos botões estão como aparecem no Google em português.

**1. Criar o projeto**

1. Abra https://console.cloud.google.com/projectcreate (na primeira vez, aceite os termos e clique em **Concordar e continuar**).
2. Em **Nome do projeto**, digite `Nexo – <nome do escritório>`.
3. Clique em **Criar** e espere o aviso de projeto criado (uns 30 segundos).
4. No sino de notificações, clique em **Selecionar projeto**. O nome do projeto passa a aparecer no topo da página.

**2. Configurar a tela de login**

1. Abra https://console.cloud.google.com/auth/overview e clique em **Começar** (ou **Primeiros passos**).
2. **Informações do app:** em **Nome do app**, digite `Nexo – <nome do escritório>` (é o nome que aparece na tela "Fazer login com o Google"); em **E-mail para suporte do usuário**, escolha o Gmail do escritório na lista. Clique em **Próxima**.
3. **Público-alvo:** marque **Externo**. Clique em **Próxima**.
4. **Dados de contato** (para onde o Google manda avisos sobre este login, como mudança de regra ou bloqueio): digite o Gmail do escritório, aperte Enter e digite também `contato@nexovigente.com.br`. Com os dois, o escritório e a Nexo recebem os avisos, e a Nexo consegue ajudar se o login parar. Clique em **Próxima**.
5. **Concluir:** marque que concorda com a política de dados do Google. Clique em **Continuar** e depois em **Criar**.

Não coloque logo: com logo, o Google exige uma verificação que leva dias.

**3. Criar a chave do login (Client ID)**

1. Abra https://console.cloud.google.com/auth/clients/create
2. Em **Tipo de aplicativo**, escolha **Aplicativo da Web**.
3. Em **Nome**, digite `Nexo`.
4. Em **Origens JavaScript autorizadas**, clique em **+ Adicionar URI** e digite `http://localhost:3000`.
5. Deixe **URIs de redirecionamento autorizados** em branco. Clique em **Criar**.
6. Copie o **ID do cliente** que aparece na janela (termina em `.apps.googleusercontent.com`). Ele não é senha: pode passar para a IA.

**4. Liberar os Gmails do escritório**

O app fica no modo de teste do Google. Não precisa publicar nem preencher domínio, links ou logo: basta dizer quais Gmails podem entrar (até 100).

1. Abra https://console.cloud.google.com/auth/audience
2. Role até **Usuários de teste** e clique em **+ Adicionar usuários**.
3. Digite os Gmails de quem vai usar o sistema (os mesmos da etapa 6) e clique em **Salvar**.

Pessoa nova na equipe? Adicione o Gmail aqui e na lista do sistema.

**5. Colocar no sistema**

O ID do cliente vai em dois arquivos, igual nos dois: `GOOGLE_CLIENT_ID` no `backend/.env` e `NEXT_PUBLIC_GOOGLE_CLIENT_ID` no `.env.local`.

Não apague esse projeto depois: sem ele ninguém entra no sistema.

## Etapa 6 — Criar os bancos do escritório

Na pasta `backend`, com o sistema desligado:

```bash
npm run casca:multi-tenant
```

Cria a estrutura vazia: um banco de controle (quem pode entrar) e um banco de referência.

```bash
npm run popular:referencia
```

Enche a referência com fonte pública: CNAE, leis e agenda. Demora e usa internet. Não traz dado de cliente.

```bash
npm run provisionar:escritorio -- \
  --slug meuescritorio \
  --nome "Nome do Escritório" \
  --emails "pessoa@gmail.com" \
  --max-empresas 20
```

Cria o banco do seu escritório, grava o nome e libera os Gmail informados. Vários e-mails vão separados por vírgula. `--max-empresas` é o teto de empresas na carteira; 20 serve para começar e pode ser maior.

Nunca use a opção `--recriar`: ela apaga o banco cujo nome está no `.env`.

## Etapa 7 — Ligar o sistema

### Primeira vez: o build e o ícone

Na pasta do projeto, monte a tela (leva alguns minutos):

```bash
npm run build
```

Depois crie o ícone **Nexo** na Área de Trabalho.

Mac:

```bash
bash scripts/iniciar/criar-icone-mac.sh
```

Windows (no Git Bash):

```bash
powershell -ExecutionPolicy Bypass -File scripts/iniciar/criar-icone-windows.ps1
```

### Todo dia

Dois cliques no ícone **Nexo**. Ele liga o servidor e a tela, sem janela de terminal, e abre http://localhost:3000 no navegador. Clicar de novo com tudo ligado só abre o navegador.

O sistema fica ligado até o computador desligar. Fechar o navegador não desliga.

Se a tela mostrar erro de conexão ou "Token não fornecido", o servidor não está ligado, ou ninguém fez login ainda. Não é um código para colar.

### Ver o que está acontecendo (logs)

O que antes aparecia no terminal agora é anotado em `backend/logs/servidor.log` (servidor) e `backend/logs/tela.log` (tela). Para acompanhar ao vivo, na pasta do projeto:

```bash
tail -f backend/logs/servidor.log
```

No Windows, o mesmo comando funciona no Git Bash. Fechar essa janela só para de mostrar; o sistema continua ligado.

### Desligar

Mac: `bash scripts/iniciar/nexo-parar.sh` · Windows: `powershell -ExecutionPolicy Bypass -File scripts/iniciar/nexo-parar.ps1`

### Mexeu no código?

O ícone usa o build. Uma alteração no código só aparece depois de desligar, rodar `npm run build` de novo e clicar no ícone.

O mesmo vale para o `.env.local`, que entra no build. Mudou só o `backend/.env`? Basta desligar e clicar no ícone.

Para ver cada alteração na hora, enquanto programa, desligue o Nexo e use o modo de desenvolvimento, com dois terminais: `npm run dev` na pasta `backend` e `npm run dev` na pasta do projeto. Para desligar, Ctrl+C em cada terminal.

## Etapa 8 — Conferir

1. Servidor em 1201 e tela em 3000 de pé.
2. O login entra com um Gmail da lista e recusa um Gmail que não está nela. Para testar a recusa do sistema, use um Gmail que esteja em "Usuários de teste" do Google mas não na lista do sistema; um Gmail fora do Google é barrado antes, pelo próprio Google. Sem um segundo Gmail, pule este teste.
3. A carteira abre vazia.
4. Cadastrar uma empresa busca o CNPJ pela BrasilAPI.
5. Um CEP de oito dígitos preenche rua, bairro e cidade.
6. Em Configurações do escritório, preencha razão social, CNPJ e logo do seu escritório.

## Simulado e Produção

O sistema começa no **Simulado**. Nele, Serpro (Simples, MEI, Lucro Presumido, Situação fiscal, Caixa postal), eSocial, Auditoria e emissão de NFS-e respondem com dados fictícios, e nada sai para o governo. A leitura de notas (Portal Nacional e SIEG) é real.

Para trocar, clique no nome do escritório no topo da tela e escolha **Simulado** ou **Produção**. A Produção só aceita a troca depois que a chave do Serpro, a senha, o certificado e a senha do certificado estiverem salvos.

Cada ambiente guarda as próprias entregas: o que foi feito no Simulado não aparece em Produção, e vice-versa. Empresas, notas e contabilidade são as mesmas nos dois.

## Backup

O backup fica numa pasta separada, `~/Nexo/backups/AAAAMMDD`, fora da pasta do sistema. Rode na pasta do projeto; a senha vem do `backend/.env`, sem aparecer. Troque `meuescritorio` pelo apelido do escritório:

```bash
DATA=$(date +%Y%m%d); DESTINO=~/Nexo/backups/$DATA; mkdir -p "$DESTINO"
export PGPASSWORD="$(grep '^DB_PASS=' backend/.env | cut -d= -f2- | tr -d '\r')"
pg_dump -h localhost -U postgres -F c -f "$DESTINO/backup-meuescritorio-$DATA.dump" plataforma_meuescritorio
pg_dump -h localhost -U postgres -F c -f "$DESTINO/backup-central-$DATA.dump" nexo_central
unset PGPASSWORD
cp -R backend/storage "$DESTINO/storage"
```

São três coisas:
- o banco do escritório: empresas, faturamento, eSocial e financeiro;
- o banco de controle: o escritório e os Gmails liberados;
- a pasta `storage`: logo, certificados, guias, recibos, PDFs e anexos das empresas. O banco guarda só o nome desses arquivos.

O banco de referência não entra: ele é refeito a qualquer momento com `npm run popular:referencia`.

Para o backup proteger de verdade:
- **Copie a pasta `~/Nexo/backups` para fora do computador**: pendrive, HD externo ou Drive do escritório. Backup que fica só no computador se perde junto com ele.
- **Guarde junto a cópia da `ENCRYPTION_KEY` e da senha do banco (`DB_PASS`).** Os dados das empresas estão criptografados: sem a chave, o backup não serve para nada.

## Atualizar para a versão nova

O sistema instalado não se atualiza sozinho. Quando sair uma versão nova:

1. Faça o **backup** da seção acima.
2. Desligue o sistema (etapa 7, "Desligar").
3. Na pasta do projeto, baixe a versão nova e as bibliotecas:

```bash
git pull --ff-only
npm i
cd backend
npm i
```

4. Ainda na pasta `backend`, atualize o banco do escritório (é o que está em `DB_NAME`, no `backend/.env`):

```bash
node migrations/multi/tenant-113-empresas-qsa-cifrado.js
node migrations/multi/tenant-114-esocial-folha-empresa-mes.js
cd ..
```

O primeiro protege o CPF dos sócios no banco; o segundo cria a tabela do histórico de folha do eSocial. Os dois podem ser repetidos sem problema: o que já foi feito não é refeito, e nenhum cadastro é apagado.

5. Monte a tela de novo e clique no ícone **Nexo**:

```bash
npm run build
```

O `backend/.env`, o banco e a pasta `storage` continuam como estavam. Se o `git pull` recusar por causa de um arquivo que você alterou, pare e peça ajuda antes de descartar qualquer coisa.

## Se algo estranho acontecer

- **A tela mostra outro escritório ou outro login:** o navegador guardou dados de uma instalação anterior em `localhost:3000`. Use uma janela anônima ou apague os dados do site.
- **Nenhum PDF é gerado:** rode `npx puppeteer browsers install chrome` na pasta `backend` (etapa 3).
- **O servidor lista o que falta ao ligar:** é o `.env` incompleto. Volte à etapa 4.

Travou em alguma etapa? A Nexo faz a instalação com você: contato@nexovigente.com.br · (11) 99697-6290.
