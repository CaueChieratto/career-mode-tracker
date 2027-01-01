# Segurança do Frontend, Autenticação, Exclusão e Resiliência — Fase D17

Este documento consolida as melhorias de segurança, confiabilidade e acessibilidade implementadas no frontend do **Career Mode Tracker** na Fase D17.

## 1. Autenticação, Proteção de Rotas e Logout

- **Fonte única de verdade:** Removida a dependência de `localStorage("isLoggedIn")` em `AuthService` (`login`/`register`) e em `Login`. A autenticação passa a ser determinada exclusivamente pelo estado real do Firebase Authentication via `AuthProvider` (`onAuthStateChanged`).
- **Proteção de rotas privadas:** `RequireAuth` protege todas as rotas privadas em `src/App.tsx` (`/CareersPage`, `/Career/:careerId/*`, `/CareerGroup/:groupId/Geral`), exibindo `<Load />` durante a inicialização da sessão e redirecionando usuários não autenticados para `/`.
- **Logout e limpeza de sessão:** `AuthService.logout` executa `signOut(auth)` e limpa caches em memória (`clearSessionCaches`: `clearGettersCache`, `ServiceClubBadges.clearCache`, `FootballDataService.clearCache`, `NavigationSessionStore.clearAll`), além de remover qualquer chave legada `isLoggedIn`, preservando preferências visuais como `theme`.
- **Campo de senha:** `Login` utiliza `type="password"` e `autoComplete="current-password"`.

## 2. Exclusão Segura de Carreiras

- **Remoção do contorno client-side:** `deleteCareerFromFirestore` (`src/common/helpers/Deleters/index.ts`) invoca exclusivamente a Cloud Function `deleteCareerRecursive` tanto em modo Emulator quanto em produção, exigindo `auth.currentUser` e mapeando erros de sessão, permissão, indisponibilidade e timeout.
- **Proteção contra cliques duplicados:** `ServiceCareer.deleteCareer` mantém controle de exclusões em andamento por `careerId` e `DeleteConfirmModal` utiliza guarda síncrona via `useRef`.

## 3. Segurança no Upload de Imagens (Cloudinary)

- **Validação síncrona e binária:** `validateImageFile` valida MIME type permitido (`image/png`, `image/jpeg`, `image/webp`), coerência de extensão e tamanho máximo (`5 MB`). `validateImageFileContent` verifica os *magic bytes* reais do arquivo antes de qualquer envio.
- **Barreira no serviço e timeout:** `CloudinaryService.uploadImage` executa ambas as validações antes de disparar `fetch`, aplica timeout de 20 segundos com `AbortController` e valida a URL `https://` retornada sem expor detalhes internos.

## 4. Resiliência Global e Acessibilidade

- **ErrorBoundary e handlers globais:** `ErrorBoundary` (`src/components/ErrorBoundary`) envolve a raiz da aplicação em `src/main.tsx` com fallback seguro e recuperação sem expor stack traces. `registerGlobalErrorHandlers` captura `error` e `unhandledrejection` com deduplicação de notificações.
- **Acessibilidade e teclado:**
  - `index.html` atualizado para `lang="pt-BR"`.
  - `src/index.css` restaura indicador `:focus-visible` para navegação por teclado.
  - `BottomMenu` utiliza `<nav>` e `<button type="button">` com `aria-label` (incluindo ação de logout quando autenticado).
  - Controles interativos em `Card`, `Statistic`, `CardsModal`, `GroupHeader` e `EmptySlotRow` receberam suporte semântico e de teclado (`Enter`/`Space`).
