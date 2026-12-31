json.extract! project, :id, :title, :docinfo, :language, :use_common_docinfo, :common_docinfo, :description
# The description every new docinfo starts with, so that the document settings can
# show one nobody has written yet as that, rather than as the author's words.
json.default_blurb Project::DEFAULT_BLURB
# The *structural* document type, not the `document_type` column: an author who
# switched this document between article and book did it by rewriting the root
# division's own source, which never reaches that column (see
# ProjectsController#project_params). railsToEditorState turns this into the
# editor's `projectType`, and for a latex/markdown root that value is what
# railsDivisionToEditor hands back as the root's type -- so the stale column
# here showed such a document as the kind it was created as, whatever its
# source now says.
#
# This JSON is also what SourceAssembler feeds the Node assembler at build time,
# narrowed to the fields assembly reads. The assembled document is no longer one
# of them: the browser used to send it back as `pretext_source` and the server
# stored it, which is the arrangement this replaced.
json.document_type project.structural_document_type
json.url project_url(project, format: :json)
# Real-time collaboration is on whenever the project has collaborators (or
# pending invites); the editor then joins the shared Yjs doc instead of
# editing purely locally. `editor_user` is who to show on remote cursors.
json.collaborative project.collaborative?
# What the last projection of the collaborative document could not write into
# the rows (ProjectDocProjection): the records the editor shows that the saved
# project does not hold, each with why. Empty for a healthy project, and always
# empty for a solo one. The editor shows these in a banner.
json.projection_issues project.projection_issues
if current_user
  json.editor_user do
    json.id current_user.id
    json.name current_user.name.presence || current_user.email
  end
end
json.divisions project.divisions do |division|
  json.partial! "divisions/division", division: division
end
json.assets project.assets do |asset|
  json.partial! "assets/asset", asset: asset
end
json.snippets project.snippets do |snippet|
  json.partial! "snippets/snippet", snippet: snippet
end
json.exercises project.exercises do |exercise|
  json.partial! "exercises/exercise", exercise: exercise
end
json.files project.files.with_attached_files do |file|
  json.partial! "files/file", file: file
end
