# Desktop Scroll — build / install helpers. GNU make.
#
#   make schema   compile the GSettings schema into schemas/gschemas.compiled
#   make zip      build dist/desktop-scroll@addadi.shell-extension.zip (e.g.o.g bundle)
#   make install  copy the extension into the per-user extensions directory
#   make enable / disable / log
#
# NOTE: GNOME Shell only scans the extensions directories at login, and GJS
# caches extension modules by URL. A newly installed UUID or a code change is
# therefore picked up by re-logging in — or, for a first load, from Looking
# Glass (see README.md, "Development").

UUID           := desktop-scroll@addadi
EXTENSIONS_DIR := $(HOME)/.local/share/gnome-shell/extensions
SCHEMA_DIR     := schemas
FILES          := extension.js prefs.js metadata.json $(SCHEMA_DIR)

.PHONY: all schema zip install uninstall enable disable log clean

all: zip

schema:
	glib-compile-schemas --strict --targetdir=$(SCHEMA_DIR) $(SCHEMA_DIR)

zip: schema
	mkdir -p dist
	gnome-extensions pack --force --out-dir=dist --schema=$(SCHEMA_DIR)/org.gnome.shell.extensions.desktop-scroll.gschema.xml .
	@unzip -l dist/$(UUID).shell-extension.zip | awk 'NR > 3 && $$4 && $$4 !~ /-/ {print "  " $$4}'

install: schema
	mkdir -p $(EXTENSIONS_DIR)/$(UUID)
	cp -r $(FILES) $(EXTENSIONS_DIR)/$(UUID)/
	@echo "Installed to $(EXTENSIONS_DIR)/$(UUID) (takes effect at next login)"

uninstall:
	gnome-extensions uninstall $(UUID) || true
	rm -rf $(EXTENSIONS_DIR)/$(UUID)

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

log:
	journalctl --user -b --grep='desktop-scroll' -f

clean:
	rm -rf dist $(SCHEMA_DIR)/gschemas.compiled
