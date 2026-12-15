# The folder of every build's external directory that holds the app's own files (see
# PretextPlusFiles). Here rather than there because REF_REGEX needs it at boot.
PRETEXT_PLUS_DIR = "pretext-plus".freeze

# Refs no record may take, in any project: PRETEXT_PLUS_DIR, which an interactive's file
# folder of the same name would collide with. Mirrored by the web-editor's RESERVED_REFS
# (idRules.ts); __tests__/fixtures/refs.json pins both.
RESERVED_REFS = [ PRETEXT_PLUS_DIR ].freeze
REF_REGEX = /\A(?!(?:#{RESERVED_REFS.map { Regexp.escape(_1) }.join("|")})\z)[a-zA-Z\_][a-zA-Z0-9\-\_]*\z/
