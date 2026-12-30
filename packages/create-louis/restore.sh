#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Louis : restauration d'une sauvegarde faite par backup.sh
#
#   BACKUP_PASSPHRASE=… ./restore.sh backups/louis-<date>
#
# La base est restaurée à part, puis prend la place de l'actuelle, qui est
# renommée et gardée. En cas d'erreur pendant la restauration de la base, rien
# n'a changé. Les documents sont remis dans le stockage, sans effacer ceux qui
# s'y trouvent.
#
# Sur une nouvelle machine : docs/admin/backups.md
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE doit être définie (celle de la sauvegarde)}"
[ $# -eq 1 ] || { echo "Usage : BACKUP_PASSPHRASE=… ./restore.sh backups/louis-<date>" >&2; exit 2; }

fail() { echo "[restore] ÉCHEC : $*" >&2; exit 1; }

# Accepte aussi le nom complet d'un des trois fichiers.
BASE="${1%.gpg}"; BASE="${BASE%.dump}"; BASE="${BASE%.files.tar}"; BASE="${BASE%.env}"
BASE="$(cd "$(dirname "$BASE")" && pwd)/$(basename "$BASE")"
cd "${LOUIS_DIR:-$(dirname "$0")}"

command -v gpg >/dev/null || fail "gpg est absent (macOS : brew install gnupg, Debian/Ubuntu : apt install gnupg)."
[ -f .env ] || fail "pas de fichier .env dans $PWD. Indiquez le dossier d'installation avec LOUIS_DIR."
for f in dump files.tar; do [ -f "$BASE.$f.gpg" ] || fail "$BASE.$f.gpg est introuvable."; done

DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
compose() { $DOCKER compose -f docker-compose.prod.yml "$@"; }
psql_() { compose exec -T postgres psql -U louis -d "$1" -qX -v ON_ERROR_STOP=1 -c "$2"; }
decrypt() {
  gpg --batch --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 "$1" \
    3< <(printf '%s' "$BACKUP_PASSPHRASE")
}
encryption_key() { sed -n 's/^ENCRYPTION_KEY=//p' | tr -d '\r"'"'"; }

echo "[restore] vérification des fichiers"
for f in dump files.tar; do
  decrypt "$BASE.$f.gpg" >/dev/null || fail "$BASE.$f.gpg est illisible (mauvaise passphrase ou fichier abîmé)."
done

if [ -f "$BASE.env.gpg" ]; then
  OLD_KEY="$(decrypt "$BASE.env.gpg" | encryption_key)" || fail "$BASE.env.gpg est illisible."
  [ "$OLD_KEY" = "$(encryption_key < .env)" ] || fail "l'ENCRYPTION_KEY de la sauvegarde n'est pas celle de $PWD/.env.
  Les documents restaurés seraient illisibles. Recopiez cette seule ligne de
  $BASE.env.gpg dans .env, puis recommencez."
else
  echo "[restore] ATTENTION : $BASE.env.gpg est absent. Vérifiez que l'ENCRYPTION_KEY du .env est celle de la sauvegarde, sinon les documents seront illisibles."
fi

cat <<MSG

  Louis va être arrêté, et sa base remplacée par la sauvegarde :
    $BASE
  La base actuelle sera renommée et gardée. Ce qui a été créé depuis la
  sauvegarde ne sera plus visible dans Louis.

MSG
printf 'Tapez RESTAURER pour continuer : '
read -r answer || true
[ "$answer" = "RESTAURER" ] || { echo; echo "Annulé, rien n'a été modifié."; exit 1; }

compose stop app
# Si la suite échoue avant l'échange des bases, l'app repart telle quelle.
trap 'psql_ postgres "DROP DATABASE IF EXISTS louis_restore" || true; compose start minio app || true' EXIT
compose up -d --wait postgres minio

echo "[restore] base de données"
psql_ postgres "DROP DATABASE IF EXISTS louis_restore"
psql_ postgres "CREATE DATABASE louis_restore"
decrypt "$BASE.dump.gpg" |
  compose exec -T postgres pg_restore -U louis -d louis_restore --no-owner --no-acl --exit-on-error --single-transaction ||
  fail "la base n'a pas pu être restaurée. L'actuelle est intacte."

echo "[restore] documents"
compose stop minio
decrypt "$BASE.files.tar.gpg" | $DOCKER cp -a - "$(compose ps -a -q minio):/" ||
  fail "les documents n'ont pas pu être restaurés. La base actuelle est intacte."

KEPT="louis_avant_$(date -u +%Y%m%d_%H%M%S)"
psql_ postgres "BEGIN; ALTER DATABASE louis RENAME TO $KEPT; ALTER DATABASE louis_restore RENAME TO louis; COMMIT" ||
  fail "la base restaurée n'a pas pu prendre la place de l'actuelle, qui est intacte."
trap - EXIT

echo "[restore] redémarrage"
compose up -d || fail "la sauvegarde est restaurée, mais Louis ne démarre pas : $DOCKER compose -f docker-compose.prod.yml logs migrate app"

cat <<MSG

[restore] terminé. Vérifiez Louis, puis supprimez l'ancienne base :
  $DOCKER compose -f docker-compose.prod.yml exec postgres dropdb -U louis $KEPT
MSG
