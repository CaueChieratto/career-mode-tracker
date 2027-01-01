# Arquitetura Firebase Spark + Vercel Hobby — Carrer Mode Tracker

Este documento descreve a migração local do backend do **Career Mode Tracker** para **Firebase Spark (custo zero, sem Blaze)** combinado com **Vercel Hobby Serverless Functions (custo zero, sem cartão)**, preservando integralmente as garantias de segurança implementadas anteriormente.

---

## 1. Separação entre o que já está implementado vs. pendente externo

### Já implementado localmente no repositório
- **9 rotas/operações backend em `api/`** (`api/*.ts` + módulos coesos em `api/_lib/`), sem dependência de `firebase-functions`.
- **Autenticação keyless OIDC/Workload Identity Federation** preparada em `api/_lib/firebaseAdmin.ts` via `@vercel/oidc` e `google-auth-library` (`ExternalAccountClient`), sem arquivo JSON estático de Service Account e com falha fechada caso incompleta fora do Emulator.
- **Segurança unificada nas rotas (`api/_lib/cors.ts`, `api/_lib/security.ts`, `api/_lib/httpWrapper.ts`)**:
  - Verificação de **Firebase ID Token** (`getAdminAuth().verifyIdToken(token, true)`).
  - Verificação obrigatória de **Firebase App Check** (`getAdminAppCheck().verifyToken(token)`) quando `ENABLE_APP_CHECK_ENFORCEMENT="true"`.
  - Allowlist estrita de **CORS** (`ALLOWED_ORIGINS` + domínios Vercel, bloqueando `*` e `localhost` em produção).
  - Restrição de método (`POST` para rotas de usuário; `GET`/`POST` apenas para o Cron).
  - Limite estrito de streaming do corpo da requisição (`64 KiB` para JSON e `4 MiB` para upload).
  - Proteção do endpoint Cron com `Authorization: Bearer ${CRON_SECRET}` via `crypto.timingSafeEqual`.
- **Upload seguro preservado com normalização prévia no navegador (`src/common/validators/imageTransportNormalizer.ts` + `api/_lib/cloudinary/`)**:
  - Limite de seleção no usuário mantido em **5 MiB**.
  - Arquivos válidos `<= 3,5 MiB` são enviados intactos (sem recompressão nem perda de qualidade).
  - Arquivos válidos entre `3,5 MiB` e `5 MiB` passam por normalização progressiva no navegador (WebP/JPEG e ajuste de escala apenas se necessário) até ficarem `<= 3,5 MiB`, garantindo envio `multipart/form-data` dentro do limite de `4,5 MB` do Vercel Hobby.
  - O servidor **nunca confia** na validação/normalização do cliente: valida container real (PNG/JPEG/WEBP), bloqueia poliglotas/executáveis/animações, remove metadados e reencoda via `sharp`, exige reserva em `_uploadReceipts`, aplica `_rateLimits` distribuído no Firestore e valida a resposta do Cloudinary.
- **Exclusão recursiva no servidor (`api/delete-career.ts`)** preservada via `firebase-admin` (`db.recursiveDelete()`), com `maxDuration: 300`, isolada ao `uid` do token autenticado.
- **Frontend adaptado (`src/common/services/VercelApiClient/index.ts`)**: `Deleters`, `FootballDataService`, `ServiceClubBadges` e `CloudinaryService` migrados de `httpsCallable` para `fetch` autenticado contra `/api/*` (com remoção de `firebase/functions` de `src/common/services/Firebase/index.ts`).
- **Configuração `vercel.json`**: rewrite SPA isentando `/api/` (`/((?!api/).*)`), `maxDuration` configurados e cron diário compatível com Hobby (`0 4 * * *`).
- **`scripts/release-preflight.mjs` atualizado**: valida rotas `api/`, isolamento de `firebase-functions`, ausência de `httpsCallable` no frontend, cron diário, presença de env vars em modo `production` e varredura anti-vazamento em `dist/assets/*.js`.

### Pendente de configuração externa (nenhuma ação executada em produção ainda)
1. **Habilitação de APIs no Google Cloud / Firebase (`career-mode-tracker-30015`)** — requer autenticação/execução externa pelo proprietário (hoje `iam`, `sts`, `iamcredentials` e `firebaseappcheck` estão `DISABLED`).
2. **Criação de Workload Identity Pool + OIDC Provider da Vercel** no GCP e vinculação IAM ao Service Account.
3. **Ativação e registro do App Check (reCAPTCHA v3)** para produção e configuração da `VITE_FIREBASE_APPCHECK_SITE_KEY`.
4. **Provisionamento de variáveis de ambiente na Vercel** e vinculação do projeto Vercel no plano **Hobby**.
5. **Publicação de `firestore.rules` e deploy na Vercel** quando autorizado.

---

## 2. Arquitetura final e fluxo de requisições

```text
Navegador (React + Vite SPA na Vercel)
 ├── Leitura/escrita direta por UID ──► Cloud Firestore (Firebase Spark, protegido por firestore.rules)
 ├── Autenticação e App Check       ──► Firebase Auth + reCAPTCHA v3
 └── Chamadas privilegiadas (/api/*)──► Vercel Serverless Functions (Node 22, Hobby R$ 0)
                                          ├── Authorization: Bearer <Firebase ID Token>
                                          ├── X-Firebase-AppCheck: <App Check Token>
                                          ├── Vercel OIDC JWT ──► GCP STS + IAM Credentials ──► Admin SDK (sem JSON estático)
                                          ├── APIs externas seguras (Football Data / Cloudinary)
                                          └── Cron diário (1x/dia, CRON_SECRET) ──► Reconciliação de recibos órfãos
```

---

## 3. Mapeamento das nove Cloud Functions para rotas Vercel

| Cloud Function legada (`functions/src/index.ts`) | Rota Vercel (`api/`) | Método / Segurança | Timeout (`vercel.json`) | Observação |
| --- | --- | --- | --- | --- |
| `getSharedClubCatalog` | `POST /api/shared-club-catalog` | ID Token + App Check + CORS | Padrão | Lê apenas `users/{SHARED_CATALOG_UID}/careers`; retorna somente `{ name, badge, colors }` |
| `getFootballDataTeamsCatalog` | `POST /api/football-data-catalog` | ID Token + App Check + `uid === SHARED_CATALOG_UID` + CORS | Padrão | Segredo `FOOTBALL_DATA_API_TOKEN` restrito ao servidor; rejeita demais UIDs com `403` |
| `deleteCareerRecursive` | `POST /api/delete-career` | ID Token + App Check + CORS + validação estrita de `careerId` | `300s` | Executa `db.recursiveDelete()` no servidor usando exclusivamente o `uid` do token |
| `uploadBadgeImage` | `POST /api/upload-badge-image` | ID Token + App Check + Rate Limit + Recibo prévio + CORS | `30s` | Aceita `multipart/form-data` (`<= 4 MiB`), valida bytes reais, reencoda via `sharp` |
| `confirmBadgePersistence` | `POST /api/confirm-badge-persistence` | ID Token + App Check + Transação `_uploadReceipts` + CORS | Padrão | Lease `begin` / `renew` / `commit` vinculado a `persistenceToken` exclusivo |
| `cleanupFailedBadgeUpload` | `POST /api/cleanup-failed-badge-upload` | ID Token + App Check + Rate Limit + Lock + Varredura Firestore + CORS | Padrão | Só destrói na Cloudinary se não estiver referenciado e possuir recibo elegível |
| `reconcilePendingBadgeUploads` | `POST /api/reconcile-pending-badges` | ID Token (`mode: "user"`) + App Check + Rate Limit + CORS | `60s` | Reconcilia apenas recibos do usuário autenticado; rejeita parâmetros arbitrários |
| `reactivateExhaustedBadgeUploads` | `POST /api/reactivate-exhausted-badges` | ID Token (somente usuário) + App Check + Rate Limit + CORS | `60s` | **Não expõe modo `operator` nem endpoint administrativo global na HTTP pública** |
| `reconcileOrphanBadgeReceiptsScheduled` | `GET` / `POST /api/cron/reconcile-badges` | `Authorization: Bearer ${CRON_SECRET}` (`timingSafeEqual`) | `60s` | Agenda `0 4 * * *` (`1x/dia`); round-robin justo entre usuários com cursor persistido |

---

## 4. Variáveis de ambiente necessárias

### Variáveis públicas de frontend (prefixo `VITE_` — nunca colocar secrets aqui)
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID` (`career-mode-tracker-30015`)
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_MEASUREMENT_ID`
- `VITE_FIREBASE_APPCHECK_SITE_KEY` (chave pública do site reCAPTCHA v3)
- `VITE_CLOUDINARY_CLOUD_NAME`
- *(Removida/proibida)*: `VITE_CLOUDINARY_UPLOAD_PRESET`, `VITE_FOOTBALL_DATA_API_TOKEN`, `VITE_CLOUDINARY_API_SECRET`.

### Variáveis privadas de servidor (Vercel Project Environment Variables — Produção)
- `FIREBASE_PROJECT_ID` (`career-mode-tracker-30015`)
- `GCP_PROJECT_NUMBER` (`429965995253`)
- `GCP_WORKLOAD_IDENTITY_POOL_ID` (ex.: `vercel-pool`)
- `GCP_WORKLOAD_IDENTITY_PROVIDER_ID` (ex.: `vercel-oidc`)
- `GCP_SERVICE_ACCOUNT_EMAIL` (ex.: `firebase-adminsdk-fbsvc@career-mode-tracker-30015.iam.gserviceaccount.com`)
- `SHARED_CATALOG_UID` (UID da conta dona do catálogo compartilhado)
- `FOOTBALL_DATA_API_TOKEN`
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- `CRON_SECRET` (segredo forte aleatório de >= 32 bytes; a Vercel envia automaticamente em chamadas Cron quando configurado no projeto)
- `ALLOWED_ORIGINS` (URL exata de produção separada por vírgula se houver múltiplos domínios)
- `ENABLE_APP_CHECK_ENFORCEMENT` (`"true"` obrigatório em produção)

---

## 5. Configurações externas pendentes (GCP / Firebase / Vercel)

### A. Configuração OIDC / Workload Identity Federation (sem chave JSON)
1. No projeto Vercel (Dashboard → **Settings → Security**), ativar **OIDC Federation** (disponível no plano Hobby).
2. No Google Cloud (`career-mode-tracker-30015`), habilitar gratuitamente as APIs:
   - `iam.googleapis.com`
   - `sts.googleapis.com`
   - `iamcredentials.googleapis.com`
3. Criar um Workload Identity Pool (`vercel-pool`) e um OIDC Provider (`vercel-oidc`):
   - **Issuer URL:** `https://oidc.vercel.com/<seu-escopo-vercel>` (ou emissor informado pela aba OIDC da Vercel)
   - **Attribute mapping:** `google.subject=assertion.sub`
   - **Attribute condition:** restringir ao projeto/owner esperado (`assertion.project_id == '<id-projeto-vercel>'`)
4. Conceder `roles/iam.workloadIdentityUser` na Service Account `firebase-adminsdk-fbsvc@career-mode-tracker-30015.iam.gserviceaccount.com` para o `principalSet` do pool restrito ao `sub`/projeto Vercel.

### B. Configuração App Check (custo zero no Spark)
1. Habilitar a API `firebaseappcheck.googleapis.com` no projeto `career-mode-tracker-30015`.
2. Garantir no Firebase Console (**App Check**) o provedor **reCAPTCHA v3** clássico (1.000.000 de avaliações gratuitas/mês; evitar reCAPTCHA Enterprise caso queira manter cota gratuita ampla sem cobrança).
3. Inserir a Site Key pública em `VITE_FIREBASE_APPCHECK_SITE_KEY` no build da Vercel e definir `ENABLE_APP_CHECK_ENFORCEMENT="true"` nas variáveis de servidor da Vercel.

### C. Configuração Cron na Vercel Hobby
- Definido em `vercel.json` como `"0 4 * * *"` (`1x/dia` às 04:00 UTC).
- **CRON_SECRET:** gerar um segredo forte e cadastrá-lo nas variáveis de ambiente de Produção da Vercel. A Vercel injeta `Authorization: Bearer <CRON_SECRET>` nas execuções agendadas; o endpoint `api/cron/reconcile-badges.ts` rejeita qualquer chamada sem o cabeçalho idêntico validado por `crypto.timingSafeEqual`.
- O cursor persistido (`reconcileCursorState`) em `_uploadReceipts/cloudinaryBadge` garante retomada justa e idempotência mesmo com atrasos de horário da Vercel Hobby ou reexecuções.

---

## 6. Limites gratuitos e restrições do plano Vercel Hobby

- **Firebase Spark (R\$ 0):**
  - Cloud Firestore: **50.000 leituras/dia**, **20.000 escritas/dia**, **20.000 exclusões/dia**, **1 GiB** armazenamento, **10 GiB/mês** egress. Acima disso retorna `RESOURCE_EXHAUSTED` sem cobrança.
  - App Check + Firebase Auth: gratuitos no Spark; `getAppCheck().verifyToken()` sem `{ consume: true }` verifica assinatura via cache JWKS offline sem consumo por chamada.
- **Vercel Hobby (R\$ 0, sem cartão):**
  - **Uso estritamente pessoal e não comercial** (qualquer comercialização/monetização exige plano Pro).
  - **1.000.000 invocações/mês**, **360 GB-horas** de memória provisionada/mês, **4 horas de Active CPU/mês** (atenção ao uso de `sharp`), máx. **2 GB** memória/função, máx. **300s** duração (`Fluid Compute`), bundle até **250 MB** (ou Large Functions beta).
  - **Payload máximo de requisição:** **4,5 MB** (opção `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1` exige planos Pro/Enterprise com 4 GB de memória — indisponível no Hobby). Resolvido sem enfraquecer segurança pelo envio `multipart/form-data` com teto de **4 MiB** no servidor e normalização progressiva no cliente apenas quando `> 3,5 MiB`.
  - **Cron máximo:** **1 execução por dia** (precisão dentro da hora UTC; expressões sub-diárias falham o deploy no Hobby).
  - Ao exceder limites do Hobby, a plataforma pausa/limita até o próximo ciclo, **sem cobrança automática**.

---

## 7. Procedimento de publicação futura (quando autorizado)

1. Concluir os itens pendentes da Seção 5 (GCP APIs, OIDC Pool/Provider, App Check API, variáveis privadas + `VITE_*` na Vercel).
2. Executar validação completa com variáveis reais configuradas:
   - `npm run typecheck && npm run typecheck:tests`
   - `npm run lint`
   - `npm run build`
   - `npm run test:run`
   - `npm run test:integration`
   - `npm run rules:verify -- --rules=firestore.rules --emulator`
   - `node scripts/release-preflight.mjs --mode=production`
3. Publicar regras do Firestore (`firebase deploy --only firestore:rules --project career-mode-tracker-30015`) e realizar o deploy na Vercel (`vercel --prod` ou integração Git autorizada).

---

## 8. Riscos residuais e limitações

1. **Ausência de `maxInstances` no Hobby:** a Vercel Hobby não limita concorrência máxima por endpoint como `maxInstances` nas Cloud Functions; picos de uso ou abuso autenticado consomem as cotas diárias do Firestore Spark (`50k`/`20k`) ou as 4h/mês de Active CPU da Vercel antes da pausa automática.
2. **Janela de limpeza de recibos órfãos ampliada (15 min → 24h):** devido ao limite de `1x/dia` de Cron no Hobby, imagens abandonadas por falha de rede permanecem no Cloudinary por até ~24h até a varredura diária (complementada pela reconciliação sob demanda do usuário).
3. **Dependência do navegador para imagens > 3,5 MiB:** arquivos válidos entre `3,5 MiB` e `5 MiB` dependem do `<canvas>` do navegador para redução abaixo de `3,5 MiB`; se uma imagem extremamente densa não couber em `4 MiB` dentro dos limites de qualidade seguros, o upload é recusado explicitamente antes do envio sem degradar silenciosamente além do limite.
4. **Coexistência temporária de `functions/`:** a pasta `functions/` foi preservada localmente para compatibilidade com a suíte histórica de emuladores e testes D26–D49, mas **não é implantada em produção** no plano Spark.
