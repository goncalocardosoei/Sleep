# 🌙 Sono: registo de sono (telemóvel + PC)

Duas web apps que partilham os mesmos dados:

| App | Para quê | Pasta |
|---|---|---|
| 📱 **Telemóvel** | Um botão: **Vou dormir** / **Acordei**. Instala-se no ecrã inicial (PWA) e funciona sem internet. | `mobile/` |
| 💻 **PC** | Dashboard com médias, gráficos, comparações, histórico editável, exportação CSV e atualização em tempo real. | `desktop/` |

Os dados ficam numa base de dados gratuita na cloud (**Supabase**). Quando carregas no botão no telemóvel, o dashboard do PC atualiza-se sozinho.

```
Saúde/
├── index.html            ← página inicial com links para as duas apps
├── shared/
│   ├── config.js         ← ⭐ É AQUI QUE COLAS AS CHAVES DO SUPABASE
│   └── db.js             ← funções para ler/gravar dados (usadas pelas duas apps)
├── mobile/               ← app do telemóvel (PWA)
│   ├── index.html, styles.css, app.js
│   ├── manifest.json     ← nome, ícone e modo ecrã inteiro da app instalada
│   ├── sw.js             ← service worker (abre a app sem internet)
│   └── icons/
├── desktop/              ← dashboard do PC
│   └── index.html, styles.css, app.js
├── supabase/
│   └── schema.sql        ← cria a tabela no Supabase (copiar e colar)
└── tools/make_icons.py   ← (opcional) volta a gerar os ícones
```

---

## 0. Experimentar já, sem Supabase (modo demonstração)

Enquanto o `shared/config.js` estiver vazio, as apps funcionam em **modo demonstração**: os dados ficam guardados só no teu browser. Serve para veres tudo a funcionar antes de configurar a cloud.

1. Abre um terminal nesta pasta e corre:
   ```bash
   python3 -m http.server 8080
   ```
2. No browser abre `http://localhost:8080/desktop/` numa aba e `http://localhost:8080/mobile/` noutra.
3. Carrega em **Vou dormir** na aba do telemóvel e o dashboard mostra "A dormir agora" ao vivo.
4. No dashboard há um botão **"Preencher com dados de exemplo"** (só aparece no modo demonstração com a tabela vazia) para veres os gráficos cheios.

> ⚠️ Não abras os ficheiros com duplo clique (`file://...`). Usa sempre um servidor como o de cima, senão o service worker e alguns recursos não funcionam.

---

## 1. Criar o projeto no Supabase (≈5 min, grátis)

1. Vai a **https://supabase.com** → **Start your project** → entra com a conta do GitHub (ou e-mail).
2. **New project**:
   - *Name*: `sono` (ou o que quiseres)
   - *Database Password*: carrega em **Generate** e guarda-a num sítio seguro (não vais precisar dela nas apps)
   - *Region*: **West EU (Ireland)** ou **Central EU (Frankfurt)**, que ficam mais perto de Portugal
   - Plano **Free** → **Create new project**. Espera 1–2 minutos.
3. Criar a tabela: no menu da esquerda abre **SQL Editor** → **New query** → abre o ficheiro [`supabase/schema.sql`](supabase/schema.sql), copia **tudo**, cola e carrega em **Run**. Deve aparecer *"Success. No rows returned"*.
   Este script cria a tabela `sleep_sessions` (com `duration_minutes` calculado automaticamente), as permissões e ativa o **Realtime**.
4. Confirma em **Table Editor** que a tabela `sleep_sessions` existe.

### Onde estão as chaves

Vai a **Project Settings** (roda dentada ⚙️ em baixo à esquerda):

- **Project URL**: em **Data API** (ou no botão **Connect** no topo do projeto). É algo como `https://abcdefghij.supabase.co`.
- **Chave pública**: em **API Keys**. Copia a **Publishable key** (`sb_publishable_...`). Se o teu projeto só mostrar as chaves antigas, usa a **anon public** (`eyJ...`). As duas funcionam.

> 🔒 **Nunca** uses a `secret` / `service_role` key nas apps. Essa dá acesso total e ficaria visível para qualquer pessoa.

## 2. Colar as chaves

Abre `shared/config.js` e preenche:

```js
window.SONO_CONFIG = {
  SUPABASE_URL: 'https://abcdefghij.supabase.co',
  SUPABASE_KEY: 'sb_publishable_xxxxxxxxxxxxxxxx',
  GOAL_HOURS: 8,
};
```

Recarrega `http://localhost:8080/desktop/`. O indicador no canto superior direito deve passar a **● Ao vivo** (verde).
Os dados do modo demonstração **não** passam para o Supabase; começas com a tabela vazia.

---

## 3. Publicar as duas apps gratuitamente

A forma mais simples é publicar **a pasta inteira** como um só site. Ficas com dois endereços:
`.../mobile/` para o telemóvel e `.../desktop/` para o PC.

### Opção A: GitHub Pages (recomendado)

1. Cria uma conta em https://github.com (se ainda não tiveres).
2. **New repository** → nome `sono` → **Public** → **Create repository**.
3. Na página do repositório: **uploading an existing file** → arrasta **todo o conteúdo** desta pasta (as pastas `mobile`, `desktop`, `shared`, `supabase`, `tools`, o `index.html` e o `README.md`) → **Commit changes**.
   *(Ou, se já sabes usar git: `git init`, `git add .`, `git commit -m "Sono"`, `git remote add origin ...`, `git push -u origin main`.)*
4. **Settings** → **Pages** → em *Build and deployment*: *Source* = **Deploy from a branch**, *Branch* = **main** / **(root)** → **Save**.
5. Espera ~1 minuto. O site fica em `https://O-TEU-UTILIZADOR.github.io/sono/`:
   - 📱 `https://O-TEU-UTILIZADOR.github.io/sono/mobile/`
   - 💻 `https://O-TEU-UTILIZADOR.github.io/sono/desktop/`

> Num repositório público, o `config.js` (com a chave **pública**) fica visível. Isso é normal e é para isso que a chave pública serve, mas lê a secção **Segurança** abaixo.

### Opção B: Netlify (arrastar e largar, sem git)

1. Vai a https://app.netlify.com/drop (cria conta grátis).
2. Arrasta **a pasta `Saúde` inteira** para a página.
3. Recebes um link tipo `https://nome-aleatorio.netlify.app`. Usa `/mobile/` e `/desktop/` no fim.
   Para atualizar, arrasta a pasta outra vez em *Deploys*.

### Opção C: Vercel

`npm i -g vercel` → dentro da pasta corre `vercel` → aceita as opções por defeito (não há "build").

---

## 4. Instalar a app no telemóvel

Abre o link `.../mobile/` no telemóvel:

- **Android (Chrome)**: menu ⋮ → **Instalar app** / **Adicionar ao ecrã principal**.
- **iPhone (Safari)**: botão **Partilhar** (quadrado com seta) → **Adicionar ao ecrã principal**.

Abre a app pelo ícone 🌙: fica em ecrã inteiro, sem barra do browser.

---

## Como funciona (resumo técnico)

- **Tabela `sleep_sessions`**: `id`, `bedtime`, `wake_time` (null enquanto dormes), `duration_minutes` (coluna *gerada* pela base de dados), `fell_asleep_slowly`, `created_at`.
- **"Vou dormir"** cria uma linha com `wake_time = null`. **"Acordei"** preenche o `wake_time`.
- **Sem internet**: cada ação vai para uma fila no `localStorage` do telemóvel e é enviada assim que a ligação volta (evento `online`, ao reabrir a app ou a cada minuto). O botão responde sempre logo. Aparece "Offline · N por sincronizar" no topo enquanto houver coisas por enviar.
- **Toque acidental**: se carregares em "Acordei" menos de 2 minutos depois de "Vou dormir", o registo é cancelado.
- **Tempo real**: o dashboard usa o *Supabase Realtime* e recarrega os dados sempre que há uma alteração.
- **Hora média de deitar**: calculada a partir do meio-dia, para que 23:30 e 00:30 deem média 00:00 (e não 12:00).
- **Noite de um dia**: as estatísticas por dia usam o dia em que **acordaste**.
- **CSV**: separador `;` e codificação UTF-8 com BOM, para abrir direto no Excel em português.

## Segurança

A app não tem login. Qualquer pessoa que saiba o endereço do teu Supabase **e** a chave pública consegue ler e alterar os registos. Para uma app pessoal de sono o risco é baixo, mas:
- não partilhes os links das apps publicamente;
- se quiseres mais tarde, podes ativar **Supabase Auth** e mudar as *policies* do `schema.sql` para `auth.uid() = user_id` (é um bom exercício!).

## Problemas comuns

| Problema | Solução |
|---|---|
| O dashboard diz "Sem tempo real" | Volta a correr o `schema.sql` (a última parte ativa o Realtime) ou ativa em **Database → Publications → supabase_realtime → sleep_sessions**. |
| "Erro a carregar os dados: Supabase 401/404" | URL ou chave erradas no `config.js` (confirma que não há espaços nem `/` a mais), ou a tabela não foi criada. |
| Alterei ficheiros e o telemóvel continua com a versão antiga | Fecha e reabre a app duas vezes. Se não resultar, muda `sono-mobile-v1` para `v2` em `mobile/sw.js`. |
| O iPhone não vibra | O Safari não suporta a *Vibration API*. No Android funciona. |
| Os dados do modo demonstração desapareceram | Ficam só no browser onde os criaste. Limpar os dados do site apaga-os. |
| O projeto Supabase ficou "pausado" | No plano grátis, projetos sem atividade durante 7 dias são pausados. Entra no painel e carrega em **Restore**. |
