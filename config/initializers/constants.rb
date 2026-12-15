# Refs no record may take, in any project. `pretext-plus` names the folder of a build's
# external directory that ServesBuildFiles answers itself (the footer's icon), which an
# interactive's file folder of the same name would collide with. Mirrored by the
# web-editor's RESERVED_REFS (idRules.ts); __tests__/fixtures/refs.json pins both.
RESERVED_REFS = %w[ pretext-plus ].freeze
REF_REGEX = /\A(?!(?:#{RESERVED_REFS.map { Regexp.escape(_1) }.join("|")})\z)[a-zA-Z\_][a-zA-Z0-9\-\_]*\z/
