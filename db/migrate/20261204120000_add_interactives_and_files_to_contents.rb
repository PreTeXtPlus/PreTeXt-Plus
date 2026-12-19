# frozen_string_literal: true

# Two new kinds of content: interactives and files.
#
# An interactive (kind 5) is what a <plus:interactive> places: a Doenet
# activity, which until now was an exercise row (4) told apart only by its
# `source_format` (7 doenetml), or an <interactive> the author writes, whose
# `source` is the element's PreTeXt body. The Doenet rows already stored are
# moved across here; from now on Content keeps a DoenetML record an interactive
# on every write (Content#keep_doenet_an_interactive).
#
# A file (kind 6, `project_file`) is something an interactive loads from the external directory
# -- a script, a stylesheet, a GeoGebra file -- named by its `path` there. Only
# a file has a path, and every file has one, unique in its project.
#
# The update is SQL, without loading a record: nothing an author wrote changes,
# and what a project assembles to is the same, so no timestamp moves and no build
# is stale. Collaborative documents need nothing: an interactive stays in the
# document's exercises map.
class AddInteractivesAndFilesToContents < ActiveRecord::Migration[8.1]
  def up
    add_column :contents, :path, :string
    add_index :contents, %i[ project_id path ], unique: true, where: "path IS NOT NULL",
      name: "index_contents_on_project_id_and_path"
    add_check_constraint :contents, "(kind = 6) = (path IS NOT NULL)", name: "contents_only_a_file_has_a_path"

    say_with_time "moving Doenet activities to the interactive kind" do
      update("UPDATE contents SET kind = 5 WHERE kind = 4 AND source_format = 7")
    end
  end

  def down
    execute("DELETE FROM contents WHERE kind = 6")
    update("UPDATE contents SET kind = 4 WHERE kind = 5")
    remove_check_constraint :contents, name: "contents_only_a_file_has_a_path"
    remove_index :contents, name: "index_contents_on_project_id_and_path"
    remove_column :contents, :path
  end
end
