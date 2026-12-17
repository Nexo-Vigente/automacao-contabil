# Módulos plugáveis por tenant

Serviços de domínio fiscal/contábil, separados do `nucleo/` (infra compartilhada).
Alinhado a `cerebro-contabil/docs/ARQUITETURA.md` §8.

**Status:** ✅ **O1 concluído** · ✅ **O7-C de-shim** (2026-07-05) — imports diretos em `modulos/`.

| Pasta | Entitlement | Arquivos | Status |
|-------|-------------|----------|--------|
| `reforma/` | `reforma` | 3 | ✅ perfil, simulação, documento PDF |
| `cps/` | `base` | 4 | ✅ escritório-responsável, documento-pdf, cps, cps-gerar |
| `nfse/` | `fiscal` | 2 | ✅ nfse-import, nfse-adn |
| `financeiro/` | `financeiro` | 6 | ✅ financeiro, faturamento*, receita-pdf |
| `contabilidade/` | `contabilidade` | 19 | ✅ extrato, plano, SPED, integração fiscal |
| `esocial/` | `fiscal` | 13 | ✅ pipeline, transmissão, XML, consulta |
| `serpro/` | `fiscal` | 28 | ✅ fiscal/ (auth, config, integra) + PGDAS, LP, SN, MEI |

**Total:** 75 implementações em `modulos/` · shims O1 arquivados em `legado/services/` (O7-C).

## Documentação correlata

| Doc | Conteúdo |
|-----|----------|
| [[MIGRATIONS_MAP]] | Mapa legado → `migrations/multi/` (O2) |
| [[SEGURANCA]] | Modelo de segurança multi-tenant (O3) |
| [[INVENTARIO]] | Inventário backend + status O0–O6 |
| [[DESIGN]] §10 | Layout backend pós-O1/O2 |
| [[MAPA]] | Índice Obsidian de toda a documentação |

## Validação

```bash
cd backend
npm run validar:modulos    # 75/75 modulos OK (imports reais)
npm run prova:isolamento   # T15 isolamento A×B
```

O que permanece em `services/` (núcleo/plataforma): auth, empresas, consultor*, agenda, cnae, notícias, leis, telegram, tenant-public, ia.
