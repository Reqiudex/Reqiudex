# Guía completa: tu actividad de GitHub en LinkedIn, sola

Todo funciona en línea: **GitHub Actions** busca tu actividad y arma los posts, y **Postiz** (en tu Coolify) los guarda como borradores o los publica en LinkedIn. No depende de que tu PC esté prendida.

```
GitHub Actions (09:17 y 18:17, hora de Bolivia)
  1. recolectar.mjs → busca PRs fusionados (últimos 7 días) y releases
  2. medios.mjs     → tarjeta 1200×627 + captura + video de 13 s (si hay demo)
  3. texto.mjs      → texto en español (Claude o plantilla)
  4. publicar.sh    → postiz upload + postiz posts:create  →  Postiz (Coolify)  →  LinkedIn
  5. guarda linkedin/state/estado.json con [skip ci] para no repetir nada
```

---

## 1. Desplegar Postiz en Coolify

**Antes:** Postiz necesita varios contenedores: la app, PostgreSQL, Redis, Temporal y Elasticsearch. Su documentación lo probó en una máquina con **2 GB de RAM y 2 vCPU**. Revisa la memoria libre del servidor (`free -h`). Si queda poca, aplica primero tu plan de `~/LIMPIEZA_CONTENEDORES.md` o usa otro servidor.

1. **DNS:** crea un registro `A` para `postiz.cerice360.com` (o el subdominio que elijas) que apunte a la IP del servidor de Coolify.
2. En Coolify: **Projects → tu proyecto → + New → Service** y busca **Postiz** (es una plantilla incluida en Coolify).
   - Si no aparece, elige **Docker Compose Empty** y pega `postiz-coolify/docker-compose.postiz-coolify.yml`.
3. En el servicio **postiz**, en el campo **Domains**, escribe `https://postiz.cerice360.com`. Coolify crea el certificado HTTPS solo.
4. En **Environment Variables**, completa estas variables. Coolify genera las contraseñas solo.

   | Variable de Coolify | Valor |
   |---|---|
   | `SERVICE_LINKEDIN_ID` | *Client ID* de tu app de LinkedIn (paso 2) |
   | `SERVICE_LINKEDIN_SECRET` | *Client Secret* de tu app de LinkedIn (paso 2) |
   | `DISABLE_REGISTRATION` | déjala en `false` hasta crear tu cuenta y luego cámbiala a `true` |

   La plantilla de Coolify pasa esos valores a las variables que Postiz espera: `LINKEDIN_CLIENT_ID` y `LINKEDIN_CLIENT_SECRET`.
5. Pulsa **Deploy**. El primer arranque tarda unos minutos porque Temporal y Elasticsearch se inicializan.
6. Abre `https://postiz.cerice360.com` y crea tu cuenta. Después cambia `DISABLE_REGISTRATION` a `true` y vuelve a desplegar para que nadie más pueda registrarse.

> La plantilla de Coolify fija la imagen `ghcr.io/gitroomhq/postiz-app:v2.26.0`. Puedes subir la versión cambiando la etiqueta de la imagen.

---

## 2. Crear la app de LinkedIn

**Requisito de LinkedIn:** toda app debe estar asociada a una **Página de LinkedIn** (de empresa). Si no tienes una, créala antes en LinkedIn → *Para empresas* → *Crear una página de empresa* (por ejemplo, "CERICE 360").

1. Entra a <https://www.linkedin.com/developers/apps> → **Create app**.
   - *App name:* por ejemplo "Publicador CERICE 360".
   - *LinkedIn Page:* tu página.
   - *App logo:* cualquier logo cuadrado tuyo.
   - Acepta los términos → **Create app**.
2. En la pestaña **Settings**, junto a la página asociada, pulsa **Verify**. LinkedIn genera un enlace. Ábrelo con la cuenta administradora de la página y aprueba.
3. En la pestaña **Products**, solicita:
   - **Share on LinkedIn** (aprobación inmediata)
   - **Sign In with LinkedIn using OpenID Connect** (aprobación inmediata)
   - **Advertising API**. La documentación de Postiz la pide para que el token se renueve solo. Requiere llenar un formulario y LinkedIn la aprueba aparte. Sin ella Postiz funciona, pero cuando el token de LinkedIn venza (suele durar unos 60 días) tendrás que reconectar el canal en Postiz.
4. En la pestaña **Auth**:
   - En **Authorized redirect URLs for your app**, agrega exactamente:
     ```
     https://postiz.cerice360.com/integrations/social/linkedin
     ```
     Si también vas a publicar en la página de empresa, agrega:
     ```
     https://postiz.cerice360.com/integrations/social/linkedin-page
     ```
   - Revisa que en **OAuth 2.0 scopes** aparezcan `openid`, `profile` y `w_member_social`. Para los scopes de organización (`r_basicprofile`, `rw_organization_admin`, `w_organization_social`, `r_organization_social`) hace falta la Advertising API. Si falta alguno, Postiz muestra el error `NotEnoughScopes`.
   - Copia el **Client ID** y el **Client Secret** (Primary Client Secret) a las variables de Coolify del paso 1.4 y vuelve a desplegar.

---

## 3. Conectar LinkedIn en Postiz y obtener la API key

1. En Postiz: **Add Channel → LinkedIn** (tu perfil personal). Autoriza la conexión.
2. En Postiz → **Settings**, en la sección de la **API pública (Public API)**, copia tu **API key**.
3. Desde cualquier computadora con Node:
   ```bash
   npm i -g postiz
   bash scripts/3_canal_postiz.sh https://postiz.cerice360.com/api
   ```
   El script pide la API key de forma oculta, lista tus canales, muestra `postiz integrations:settings` del canal de LinkedIn y te da el **ID del canal**.

> **URL del backend:** en Postiz autoalojado la API vive bajo **`/api`**. El CLI arma las direcciones como `POSTIZ_API_URL + /public/v1/...`, así que el secreto debe ser `https://postiz.cerice360.com/api`. Si te olvidas del `/api`, `publicar.sh` lo detecta, lo agrega y avisa en el log.

---

## 4. Token de GitHub (GH_PAT)

En <https://github.com/settings/personal-access-tokens/new> (*Fine-grained token*):

- **Token name:** `linkedin-lector`
- **Resource owner:** `Reqiudex`
- **Expiration:** la que prefieras (por ejemplo, 1 año; anótala para renovarlo)
- **Repository access:** **All repositories**
- **Permissions → Repository permissions:**
  - **Contents:** `Read-only`
  - **Pull requests:** `Read-only`
  - **Metadata:** `Read-only` (se marca solo)
- No marques nada más. **Generate token** y cópialo.

Sin GH_PAT el workflow usa el token de Actions y solo ve tus repos públicos.

---

## 5. Instalar en Reqiudex/Reqiudex

```bash
gh repo clone Reqiudex/Reqiudex ~/Reqiudex
bash scripts/1_instalar_en_repo.sh ~/Reqiudex     # copia todo y hace un commit local (no sube nada)
cd ~/Reqiudex && git show --stat                  # revisa
git push                                          # cuando estés conforme
```

Esto agrega:

```
.github/workflows/linkedin.yml
linkedin/recolectar.mjs  medios.mjs  texto.mjs  publicar.sh  comun.mjs
linkedin/config.json     package.json  package-lock.json
linkedin/plantillas/tarjeta.html
linkedin/state/estado.json
linkedin/pruebas/        (prueba local sin red)
linkedin/GUIA_LINKEDIN.md
.gitignore               (+ .env*, linkedin/out/, linkedin/node_modules/, linkedin/pruebas/salida/)
```

## 6. Secretos y permisos en GitHub

```bash
bash scripts/2_configurar_github.sh
```

El script activa **Settings → Actions → General → Workflow permissions → Read and write** y te pide cada secreto de forma oculta. Las claves no quedan en archivos ni en el historial.

| Secreto | Valor |
|---|---|
| `GH_PAT` | token del paso 4 |
| `POSTIZ_API_URL` | `https://postiz.cerice360.com/api` |
| `POSTIZ_API_KEY` | API key de Postiz (paso 3) |
| `POSTIZ_LINKEDIN_ID` | ID del canal (paso 3) |
| `ANTHROPIC_API_KEY` | opcional: así Claude (`claude-sonnet-5-5`) redacta los textos |

Si prefieres hacerlo a mano: github.com/Reqiudex/Reqiudex → **Settings → Secrets and variables → Actions → New repository secret**.

---

## 7. Configuración (`linkedin/config.json`)

| Campo | Qué hace |
|---|---|
| `modo` | `"draft"` (por defecto): crea **borradores** en Postiz para que los apruebes. `"schedule"`: se publican solos. |
| `demos` | `{"nombre-repo": "https://url-de-la-demo"}`: activa la captura y el video de 13 s para ese repo. |
| `ignorar` | repos que nunca se publican (ya incluye pagina-amorcito, Cookies-Hoho, pokepagina y CLI-Anything). |
| `etiqueta` | etiqueta del PR que lo convierte en post individual (`linkedin`). |
| `resumen` | día del resumen (`1` = lunes), mínimo de PRs (`2`) y si se muestran títulos de repos privados (`false`). |
| `programacion` | minutos de espera y horas entre posts cuando `modo` es `schedule` (para no publicar todo junto). |
| `max_posts_por_ejecucion` | tope por ejecución; lo que sobra queda para la siguiente. |
| `texto` | modelo de Claude, largo de 600 a 1000 caracteres, máximo de emojis y hashtags base. |

### Qué se publica

| Caso | Post | Medios |
|---|---|---|
| PR tuyo fusionado en un repo **público de otra persona** | "Aporte open source" con enlace al PR | tarjeta |
| PR en un repo tuyo con la etiqueta **`linkedin`** | post individual con enlace (si el repo es público) | tarjeta; si hay demo, **un solo video** (intro con la tarjeta + recorrido de la página). Si la demo falla: tarjeta + captura |
| **Release** nuevo en un repo tuyo | "Nueva versión publicada" | tarjeta |
| El resto de tus PRs | un **resumen los lunes**, solo si hay 2 o más | tarjeta con la lista |

Nunca se enlazan repos privados. En el resumen, los PRs privados cuentan, pero no muestran título ni nombre.

---

## 8. Probar

**Sin red ni Postiz** (en tu PC o en cualquier lado):
```bash
cd linkedin && npm ci && npx playwright install chromium && npm run prueba
```
Simula GitHub, genera tarjetas, video y textos en `linkedin/pruebas/salida/out/`, comprueba las reglas y que una segunda ejecución no repita nada. Si tienes `postiz` instalado, también prueba `publicar.sh` con el CLI real contra un Postiz simulado.

**Ensayo en GitHub sin enviar nada:** Actions → *LinkedIn · actividad de GitHub* → **Run workflow** con *Ensayo* marcado. También puedes usar `gh workflow run linkedin.yml -f dry_run=true`. Las imágenes quedan en el artifact.

**Prueba real de punta a punta:**
```bash
bash scripts/4_probar_en_github.sh
```
El script crea `Reqiudex/prueba-linkedin`, abre un PR con la etiqueta `linkedin`, te pide confirmación para fusionarlo, ejecuta el workflow, sigue los logs, descarga el artifact y lo ejecuta otra vez para comprobar que no se repite. Después revisa el borrador en Postiz.

---

## 9. Uso diario

- **Aprobar borradores:** en Postiz, abre el borrador desde el calendario, revisa el texto y los adjuntos, y prográmalo o publícalo. Desde la terminal también puedes pasarlo de borrador a programado con `postiz posts:status <id>`.
- **Publicación automática:** en `linkedin/config.json`, cambia `"modo": "draft"` a `"modo": "schedule"` y haz commit.
- **Ver qué pasó:** pestaña **Actions** del repo. Cada ejecución muestra el plan en el resumen y guarda las imágenes y videos 7 días como artifact.
- **Forzar el resumen:** Run workflow con *Generar el resumen semanal* marcado.
- **Volver a publicar algo:** borra su entrada en `linkedin/state/estado.json`.

---

## 10. Imágenes de perfil

- **Social preview de los repos:** GitHub **no tiene API** para subirla, así que va a mano. En cada repo: **Settings → General → Social preview → Edit → Upload an image** (PNG/JPG de menos de 1 MB; recomendado 1280×640).
- **Banner de LinkedIn (1584×396):** LinkedIn → tu perfil → ícono de lápiz sobre la portada → **Upload photo**.

---

## Problemas comunes

| Síntoma | Solución |
|---|---|
| `No se pudo conectar con Postiz` | revisa `POSTIZ_API_URL` (con `/api`) y `POSTIZ_API_KEY` |
| `POSTIZ_LINKEDIN_ID no coincide` | vuelve a ejecutar `scripts/3_canal_postiz.sh` y actualiza el secreto |
| `NotEnoughScopes` al conectar LinkedIn | faltan productos o scopes en la app (paso 2) |
| El canal pide reconectar cada ~2 meses | falta aprobar la Advertising API |
| No aparece nada | no hubo actividad nueva en 7 días; revisa el resumen de la ejecución |
| El commit del estado falla | activa *Read and write* en Workflow permissions |
| Video ausente | la demo no cargó en 45 s o `video.activo` está en `false`; el post sale con tarjeta y captura |
