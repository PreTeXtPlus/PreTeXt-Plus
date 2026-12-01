# frozen_string_literal: true

# Give interactives a kind of their own.
#
# A Doenet activity and a JavaScript interactive were exercise rows told apart
# only by `source_format` (7 doenetml, 9 javascript). They are now
# `kind: interactive` (5); an exercise (4) is PreTeXt only. Content derives the
# kind from the format on every write from here on
# (Content#take_kind_from_format); this brings the rows already stored into line.
#
# In SQL, without loading a record: nothing an author wrote changes, and what a
# project assembles to is the same, so no timestamp moves and no build is stale.
# Collaborative documents need nothing: an interactive stays in the document's
# exercises map, and the projection writes it back as the kind its format says.
class MakeInteractivesAKindOfContent < ActiveRecord::Migration[8.1]
  def up
    say_with_time "moving Doenet activities and JavaScript interactives to the interactive kind" do
      update("UPDATE contents SET kind = 5 WHERE kind = 4 AND source_format IN (7, 9)")
    end
  end

  def down
    update("UPDATE contents SET kind = 4 WHERE kind = 5")
  end
end
