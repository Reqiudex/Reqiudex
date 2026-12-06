#!/usr/bin/env bash
# Paso 4: envía cada post del plan a Postiz con su CLI.
#   1) `postiz upload` de cada archivo → se usa el `.path` devuelto (nunca rutas locales)
#   2) `postiz posts:create --json` con el contenido, los adjuntos y settings de LinkedIn
#   3) marca el post como publicado en state/estado.json
#
# Variables de entorno:
#   POSTIZ_API_KEY      API key de tu Postiz (Settings → Public API)
#   POSTIZ_API_URL      URL del backend, p. ej. https://postiz.cerice360.com/api
#   POSTIZ_LINKEDIN_ID  ID del canal de LinkedIn (postiz integrations:list)
#   DRY_RUN=1           no llama a Postiz; solo muestra lo que haría
#   DRY_RUN_MARCAR=1    (con DRY_RUN) igual marca los posts en estado.json, para probar la no repetición
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="${LINKEDIN_OUT:-$DIR/out}"
PLAN="$OUT/plan.json"
CONFIG="${LINKEDIN_CONFIG:-$DIR/config.json}"
ESTADO="${LINKEDIN_ESTADO:-$DIR/state/estado.json}"
DRY_RUN="${DRY_RUN:-0}"

log() { echo "[linkedin] $*"; }
# El CLI imprime una línea de estado ("✅ ...") antes del JSON: nos quedamos solo con el JSON
solo_json() { sed -n '/^[[:space:]]*[{[]/,$p'; }

command -v jq >/dev/null || { echo "Falta jq"; exit 1; }
[ -f "$PLAN" ] || { echo "No existe $PLAN; ejecuta antes recolectar.mjs"; exit 1; }

TOTAL=$(jq '.posts | length' "$PLAN")
if [ "$TOTAL" -eq 0 ]; then log "Nada que publicar."; exit 0; fi

MODO=$(jq -r '.modo // "draft"' "$CONFIG")
case "$MODO" in draft|schedule) ;; *) echo "config.json: \"modo\" debe ser \"draft\" o \"schedule\""; exit 1;; esac
ESPERA=$(jq -r '.programacion.minutos_espera // 20' "$CONFIG")
SEPARACION=$(jq -r '.programacion.separacion_horas // 3' "$CONFIG")

if [ "$DRY_RUN" != "1" ]; then
  : "${POSTIZ_API_KEY:?Falta el secreto POSTIZ_API_KEY}"
  : "${POSTIZ_API_URL:?Falta el secreto POSTIZ_API_URL}"
  : "${POSTIZ_LINKEDIN_ID:?Falta el secreto POSTIZ_LINKEDIN_ID}"
  command -v postiz >/dev/null || { echo "Falta el CLI de Postiz (npm i -g postiz)"; exit 1; }
  export POSTIZ_API_KEY
  POSTIZ_API_URL="${POSTIZ_API_URL%/}"
  export POSTIZ_API_URL

  # Comprueba la conexión y el canal. En Postiz autoalojado el backend vive en /api:
  # si la URL no responde tal cual, se prueba agregando /api.
  if ! LISTA=$(postiz integrations:list 2>/dev/null | solo_json) || [ -z "$LISTA" ]; then
    if [[ "$POSTIZ_API_URL" != */api ]]; then
      export POSTIZ_API_URL="$POSTIZ_API_URL/api"
      LISTA=$(postiz integrations:list | solo_json) || { echo "No se pudo conectar con Postiz. Revisa POSTIZ_API_URL y POSTIZ_API_KEY."; exit 1; }
      log "Aviso: POSTIZ_API_URL necesitaba terminar en /api. Actualiza el secreto para evitar este reintento."
    else
      echo "No se pudo conectar con Postiz. Revisa POSTIZ_API_URL y POSTIZ_API_KEY."; exit 1
    fi
  fi
  CANAL=$(echo "$LISTA" | jq -r --arg id "$POSTIZ_LINKEDIN_ID" '
    (if type=="array" then . else (.integrations // .data // []) end)
    | map(select(.id == $id)) | first // empty
    | "\(.identifier // .providerIdentifier // "?")|\(.name // "?")|\(.disabled // false)"')
  [ -n "$CANAL" ] || { echo "POSTIZ_LINKEDIN_ID no coincide con ningún canal de Postiz (revisa 'postiz integrations:list')."; exit 1; }
  IFS='|' read -r PROV NOMBRE DESACTIVADO <<<"$CANAL"
  log "Canal: $NOMBRE ($PROV)"
  [ "$DESACTIVADO" = "true" ] && { echo "El canal de LinkedIn está desactivado en Postiz."; exit 1; }
  case "$PROV" in linkedin|linkedin-page) ;; *) log "Aviso: el canal no parece de LinkedIn (proveedor: $PROV).";; esac
  [ "$PROV" = "linkedin-page" ] && TIPO_SETTINGS="linkedin-page" || TIPO_SETTINGS="linkedin"
else
  log "DRY_RUN=1: no se contactará a Postiz."
  TIPO_SETTINGS="linkedin"
fi

AHORA_EPOCH=$(date -u +%s)
for i in $(seq 0 $((TOTAL - 1))); do
  POST=$(jq ".posts[$i]" "$PLAN")
  ID=$(echo "$POST" | jq -r '.id')
  TIPO=$(echo "$POST" | jq -r '.tipo')
  CONTENIDO=$(echo "$POST" | jq -r '.contenido_html // empty')
  [ -n "$CONTENIDO" ] || { log "Sin texto para $ID; se omite."; continue; }

  # Ya publicado (por ejemplo, si otra ejecución terminó antes)
  if jq -e --arg id "$ID" '.publicados[$id]' "$ESTADO" >/dev/null 2>&1; then
    log "Ya estaba publicado: $ID"; continue
  fi

  # Fecha: borrador → en unos minutos; programado → escalonado para no publicar todo junto
  if [ "$MODO" = "schedule" ]; then
    SEG=$(( AHORA_EPOCH + ESPERA * 60 + i * SEPARACION * 3600 ))
  else
    SEG=$(( AHORA_EPOCH + ESPERA * 60 ))
  fi
  FECHA=$(date -u -d "@$SEG" +%Y-%m-%dT%H:%M:%S.000Z)

  # 1) Subir adjuntos y quedarnos con el .path que devuelve Postiz
  IMAGENES='[]'
  while IFS= read -r ARCHIVO; do
    [ -n "$ARCHIVO" ] || continue
    [ -f "$ARCHIVO" ] || { log "No existe $ARCHIVO; se omite."; continue; }
    if [ "$DRY_RUN" = "1" ]; then
      RUTA="https://postiz.ejemplo/uploads/$(basename "$ARCHIVO")"
    else
      RES=$(postiz upload "$ARCHIVO" | solo_json)
      RUTA=$(echo "$RES" | jq -r '.path // empty')
      [ -n "$RUTA" ] || { echo "Postiz no devolvió .path al subir $(basename "$ARCHIVO")"; echo "$RES" | head -c 400; exit 1; }
    fi
    IMAGENES=$(echo "$IMAGENES" | jq --arg p "$RUTA" --arg n "$(basename "$ARCHIVO")" \
      '. + [{id: ($n | gsub("[^a-zA-Z0-9]"; "") | .[0:16]), path: $p}]')
    log "Subido $(basename "$ARCHIVO") → $RUTA"
  done < <(echo "$POST" | jq -r '.adjuntos[]?')

  # 2) Crear el post (JSON completo, para conservar saltos de línea y caracteres especiales)
  CUERPO="$OUT/postiz-$i.json"
  jq -n \
    --arg tipo "$MODO" --arg fecha "$FECHA" --arg canal "${POSTIZ_LINKEDIN_ID:-canal-de-prueba}" \
    --arg contenido "$CONTENIDO" --argjson imagenes "$IMAGENES" --arg st "$TIPO_SETTINGS" '
    {
      type: $tipo,
      date: $fecha,
      shortLink: false,
      tags: [],
      posts: [{
        integration: { id: $canal },
        value: [{ content: $contenido, image: $imagenes }],
        settings: { __type: $st }
      }]
    }' > "$CUERPO"

  if [ "$DRY_RUN" = "1" ]; then
    log "[seco] Crearía $MODO para $ID con fecha $FECHA y $(echo "$IMAGENES" | jq length) adjunto(s)"
    POSTIZ_ID="seco"
    [ "${DRY_RUN_MARCAR:-0}" = "1" ] || continue
  else
    RES=$(postiz posts:create --json "$CUERPO" | solo_json)
    POSTIZ_ID=$(echo "$RES" | jq -r '(if type=="array" then .[0] else . end) | (.postId // .id // .group // "ok")')
    log "Creado en Postiz ($MODO): $ID → $POSTIZ_ID"
  fi

  # 3) Guardar en el estado (y, si es resumen, marcar sus PRs como resumidos)
  TMP=$(mktemp)
  jq --arg id "$ID" --arg pid "$POSTIZ_ID" --arg modo "$MODO" --arg tipo "$TIPO" \
     --arg fecha "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --argjson post "$POST" '
    .publicados = (.publicados // {})
    | .resumidos = (.resumidos // {})
    | .publicados[$id] = { fecha: $fecha, tipo: $tipo, modo: $modo, postiz: $pid }
    | if $tipo == "resumen" then
        reduce ($post.items[]?.id) as $pr (.; .resumidos[$pr] = $post.semana)
      else . end' "$ESTADO" > "$TMP" && mv "$TMP" "$ESTADO"
done

TMP=$(mktemp)
jq --arg f "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '.ultima_ejecucion = $f' "$ESTADO" > "$TMP" && mv "$TMP" "$ESTADO"
log "Listo."
