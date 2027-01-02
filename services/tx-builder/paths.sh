# Code paths for the newest version of each zx package (Hakuzaru, Sophia and their
# dependencies) that GajuDesk installs. Sourced by run.sh and test.sh.
zx_paths() {
  lib="${ZOMP_DIR:-$HOME/.zx/zomp}/lib/otpr"
  for app in "$lib"/*; do
    printf ' -pa %s/%s/ebin' "$app" "$(ls -1 "$app" | sort -V | tail -1)"
  done
}

# The pinned build in SOPHIA_LIBS, if it's set, or else the zx packages. For test.sh.
lib_paths() {
  if [ -n "${SOPHIA_LIBS:-}" ]; then printf ' -pa %s' "$SOPHIA_LIBS"/lib/*/ebin; else zx_paths; fi
}
