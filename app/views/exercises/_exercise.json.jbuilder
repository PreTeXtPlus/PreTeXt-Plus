# `kind`: "exercise", or "interactive" for a Doenet activity or a JavaScript
# interactive. It follows from `source_format` (Content#take_kind_from_format),
# so it is here to be read, never sent back.
json.extract! exercise, :id, :ref, :kind, :title, :source, :source_format, :attrs
