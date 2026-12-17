# Nexo Automação Contábil — guia para a IA que ajuda o escritório

Este arquivo é lido por assistentes de IA (Claude Code, Codex, Cursor e outros) que alguém abriu nesta pasta. O `CLAUDE.md` aponta para cá: as regras são uma só.

## Quem você ajuda

Um escritório contábil que baixou o sistema para usar no próprio computador. Quem conversa com você é contador ou alguém da equipe, não programador.

- Fale em português, de forma simples.
- Antes de rodar um comando, diga em uma frase o que ele faz.
- Mostre o resultado em linguagem de escritório: o que deu certo, o que falta, o que a pessoa precisa fazer.

## Onde está cada coisa

- [`README.md`](README.md) — o que é o sistema e como começar.
- [`INSTALACAO.md`](INSTALACAO.md) — a instalação, do computador vazio ao primeiro login. **É o roteiro que você segue.**
- [`DOCUMENTACAO.md`](DOCUMENTACAO.md) — o mapa do código: cada arquivo e o que ele faz.
- [`LICENSE`](LICENSE) — o que quem baixou pode e não pode fazer com o código.

## Instalar

Siga o `INSTALACAO.md` na ordem, uma etapa por vez. Cada etapa diz o que precisa aparecer na tela: confira antes de passar para a próxima. Se algo sair diferente, pare e resolva ali; não pule etapa.

- O sistema fica em `Nexo`, dentro da pasta pessoal. Nunca na Área de Trabalho, em Documentos (OneDrive/iCloud) nem em pasta temporária.
- No Windows, use o **Git Bash** como terminal (veja "Windows — o que muda" no guia).
- Faltou Git, Node ou PostgreSQL? **Instale você mesmo**, pelos comandos da etapa 1 (winget no Windows, Homebrew no Mac). O Node tem que ser 24, nunca 26. O Windows pede permissão de administrador: avise a pessoa para clicar em Sim.
- No Windows, o instalador do PostgreSQL só baixa pelo navegador (o site recusa download por programa). Peça à pessoa para baixar pelo link da etapa 1 e avisar; não tente contornar o bloqueio. Com o arquivo em Downloads, a instalação é sua.
- A senha do PostgreSQL é você que gera, pelos comandos da etapa 1, e ela vai para o `backend/.env` na etapa 4 sem aparecer no chat. Ao terminar, **avise a pessoa**: a senha está no `backend/.env`, linha `DB_PASS`; ela deve guardar uma cópia junto com a `ENCRYPTION_KEY`; e, se quiser trocar, é só pedir a você (comandos na etapa 4).
- **Logo no começo, antes da etapa 1, peça de uma vez os dados do escritório** (seção "Dados do escritório" do guia): nome, apelido curto e Gmails. Não vá pedindo aos pedaços no meio da instalação. Nunca use o exemplo `meuescritorio` do guia. Limite de empresas: use 20, sem perguntar, salvo se a pessoa pedir outro.
- Na etapa 5 (Google Cloud), passe para a pessoa o roteiro do guia **já pronto, com os links e os textos preenchidos com os dados dela** (nome do app, Gmail). Ela só clica e cola. Um bloco (1 a 4) por vez; peça print se algo não bater. Não peça para publicar o app: ele fica no modo de teste, com os Gmails do escritório em "Usuários de teste".
- O escritório cria as contas e chaves da seção "Antes de começar" com o próprio login. Você não cria conta em nome de ninguém.

## Regras que não se quebram

1. **Senhas e chaves não aparecem no chat.** Não mostre, não repita e não copie para a conversa o conteúdo do `backend/.env`, do `.env.local` nem do `secrets.json`. A senha do banco você gera e grava direto no arquivo. As chaves que vêm de fora (OpenAI, Serpro, certificado), peça para a própria pessoa preencher no arquivo.
2. **A `ENCRYPTION_KEY` e a senha do banco precisam de cópia fora do computador.** Sem a chave, os dados cifrados não abrem mais. Lembre o escritório na etapa 4 e confirme que ele guardou as duas.
3. **Nunca apague banco nem dados.** Não use a opção `--recriar` (ela apaga o banco do escritório), não rode `DROP` e não apague a pasta `backend/storage/`. Se parecer necessário, explique o motivo e deixe a decisão com o escritório, depois de um backup (seção "Backup" do guia).
4. **O sistema começa no Simulado e fica nele.** No Simulado nada sai para o governo e nada custa. Não troque para **Produção** e não faça transmissão real (Serpro, eSocial, NFS-e) sem o escritório pedir com todas as letras. O Serpro cobra por chamada, e uma transmissão real tem efeito legal.
5. **Nada de arquivo de configuração no Git.** `.env`, `.env.local`, `secrets.json` e as pastas `backend/storage/` e `backend/logs/` ficam só neste computador.

## Uso diário (depois de instalado)

- **Ligar:** dois cliques no ícone **Nexo** da Área de Trabalho. Ele liga o servidor (porta 1201) e a tela (porta 3000) e abre o navegador.
- **Ver o que está acontecendo:** `tail -f backend/logs/servidor.log`, na pasta do projeto.
- **Desligar:** `bash scripts/iniciar/nexo-parar.sh` (Mac) ou `powershell -ExecutionPolicy Bypass -File scripts/iniciar/nexo-parar.ps1` (Windows).
- **Mexeu no código ou no `.env.local`:** desligar, `npm run build`, clicar no ícone. Para ver cada alteração na hora, enquanto programa: desligar e usar `npm run dev` na pasta `backend` e na raiz.

Problemas comuns estão no fim do `INSTALACAO.md` ("Se algo estranho acontecer").

## Licença

Quem baixou pode usar e alterar o sistema na própria cópia. Não ajude a vender, revender ou repassar o sistema a terceiros: isso a licença não permite. Na dúvida, leia o `LICENSE`.

## Suporte

Travou? A Nexo faz a instalação com o escritório: contato@nexovigente.com.br · (11) 99697-6290.
